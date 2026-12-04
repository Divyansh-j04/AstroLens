"""Collect free-licence photos of people from Wikimedia Commons, for testing the "not a space object" check.

Close-up faces first ("Human faces", "Close-up portraits"), then ordinary portraits. These photos are a
TEST set only: nothing is trained or tuned on them (the face cut-off is checked on space photos,
ml/scripts/eval_faces.py). JPEG only, at least 256 px, licence checked with licences.py.

Writes the photos to ml/data/raw/people/ (not committed) and their title, page, author and licence to
ml/data/manifest_people.csv (saved after every photo, so a stopped run keeps its records). Commons
categories change over time, so a later run may pick different photos.

Usage (from the project root):
    python ml/scripts/collect_people.py
"""

import csv
import random
from pathlib import Path

import collect
from licences import licence_ok

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "ml" / "data" / "raw" / "people"
MANIFEST = ROOT / "ml" / "data" / "manifest_people.csv"
SOURCES = {"Human faces": 50, "Close-up portraits": 11, "Portraits of women": 35, "Portraits of men": 35,
           "Portrait photographs": 30}
PAGES = 2  # newest 100 files per category (sorted by upload time), then a random pick
SEED = 7
FIELDS = ["file", "class", "set", "title", "page", "author", "licence", "width", "height"]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    rng = random.Random(SEED)
    rows: list[dict] = []

    def write() -> None:
        with MANIFEST.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=FIELDS)
            w.writeheader()
            w.writerows(rows)

    for category, wanted in SOURCES.items():
        files = collect.files_with_info({"generator": "categorymembers", "gcmtitle": f"Category:{category}",
                                         "gcmtype": "file", "gcmlimit": 50, "gcmsort": "timestamp"}, max_pages=PAGES)
        files = [f for f in files if f["mime"] == "image/jpeg" and min(f["width"], f["height"]) >= collect.MIN_SIDE
                 and licence_ok(f["licence"], f["author"])]
        got = 0
        for f in rng.sample(files, len(files)):
            if got >= wanted:
                break
            name = collect.file_name("person", f["title"])
            if name in {r["file"] for r in rows}:  # the same file can sit in two categories
                continue
            try:
                if not (OUT / name).exists():
                    collect.save(f, OUT / name)
            except Exception as err:  # noqa: BLE001 - one bad download should not stop the run
                print(f"  skip {f['title'][:60]}: {err}")
                continue
            rows.append({"file": name, "class": category, "set": "people",
                         **{k: f[k] for k in ("title", "page", "author", "licence", "width", "height")}})
            got += 1
            write()
        print(f"{category}: {got} photos ({len(files)} eligible)")
    write()
    print(f"Wrote {len(rows)} rows to {MANIFEST.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
