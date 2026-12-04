"""The face check: its cut-off, and how the "not a space object" decision changes with it.

Rule (server: backend/app/main.py, browser: frontend/src/browser/classifier.js): a photo is "not one of my
objects" when the best guess is below the confidence threshold (as before) OR YuNet finds a face with a
score of at least face_threshold.

1. Cut-off, chosen on space photos only (train + validation): the highest face score any of them gets,
   plus a margin of 0.02, rounded up to the next 0.05. So the check rejects none of the photos the model
   learned from, with room to spare. (OpenCV's own default, 0.9, missed clear close-up faces scoring
   0.85 to 0.9; space photos stay far below that.) Nothing is tuned on the photos of people.
2. Effect, measured on the test photos (space photos wrongly rejected), the unknown-object set of
   ml/scripts/evaluate.py, and the photos of people (ml/scripts/collect_people.py): rejected before and
   after, and what the classifier guessed for the people.
3. Raising the confidence threshold instead: for each cut-off, the share of correctly classified
   VALIDATION photos it keeps, and how many people it would still accept (test photos reported alongside).

Writes ml/results/face_check.json (with every photo's face score, used by frontend/scripts/check-browser.mjs)
and adds face_model, face_threshold and face_threshold_source to backend/app/data/classifier.json.

Usage (from the project root, after fetch_face_model.py and collect_people.py):
    python ml/scripts/eval_faces.py
"""

import collections
import csv
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.cv.classifier import CONFIG_FILE, Classifier  # noqa: E402
from app.cv.faces import MODEL_FILE, FaceDetector  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from licences import licence_ok  # noqa: E402

DATA = ROOT / "ml" / "data"
RAW = DATA / "raw"
RESULTS = ROOT / "ml" / "results"
FACE_MARGIN = 0.02  # above the highest face score of any training or validation space photo
FACE_STEP = 0.05  # then rounded up to a multiple of this
RAISED_THRESHOLDS = [0.46, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9]


def read_csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def unknown_set() -> list[Path]:
    """The unknown-object photos, chosen exactly as ml/scripts/evaluate.py does."""
    excluded = {r["file"] for r in read_csv(DATA / "review_excluded.csv")} if (DATA / "review_excluded.csv").exists() else set()
    rows = [r for m in ("manifest.csv", "manifest_unknown.csv") if (DATA / m).exists() for r in read_csv(DATA / m)
            if r["set"] == "unknown" and r["file"] not in excluded and licence_ok(r["licence"], r.get("author", ""))]
    return [RAW / "unknown" / r["file"] for r in rows]


def main() -> None:
    if not MODEL_FILE.exists():
        sys.exit("No face model: run python ml/scripts/fetch_face_model.py first.")
    clf = Classifier()
    faces = FaceDetector()
    split = read_csv(DATA / "split.csv")
    space = {s: [(RAW / "images" / r["class"] / r["file"], r["class"]) for r in split if r["split"] == s]
             for s in ("train", "val", "test")}
    people_rows = read_csv(DATA / "manifest_people.csv")
    people = [(RAW / "people" / r["file"], r["class"]) for r in people_rows]
    unknown = [(p, "") for p in unknown_set()]

    def run(items: list[tuple[Path, str]], classify: bool = True) -> list[dict]:
        out = []
        for path, label in items:
            image = Image.open(path).convert("RGB")
            row = {"file": f"{path.parent.name}/{path.name}", "label": label, "face": round(faces.score(image), 4)}
            if classify:
                top = clf.predict(image)
                row.update(top1=top[0][0], prob=round(top[0][1], 4))
            out.append(row)
        return out

    # 1. The cut-off, on space photos the model was trained and validated on.
    train, val = run(space["train"], classify=False), run(space["val"])
    highest = max(r["face"] for r in train + val)
    face_threshold = round(math.ceil((highest + FACE_MARGIN) / FACE_STEP) * FACE_STEP, 2)
    if face_threshold >= 1:
        sys.exit(f"A space photo has face score {highest}: no cut-off below 1 leaves room; the face check cannot be used.")

    # 2. The effect.
    test, unk, ppl = run(space["test"]), run(unknown), run(people)
    conf_reject = lambda r: r["prob"] < clf.threshold  # noqa: E731
    face_reject = lambda r: r["face"] >= face_threshold  # noqa: E731

    def summary(rows: list[dict]) -> dict:
        return {"photos": len(rows),
                "rejected_before": sum(conf_reject(r) for r in rows),
                "rejected_after": sum(conf_reject(r) or face_reject(r) for r in rows),
                "faces_found": sum(face_reject(r) for r in rows)}

    test_correct = [r for r in test if r["top1"] == r["label"]]
    accepted_people = [r for r in ppl if not conf_reject(r)]
    by_category = collections.defaultdict(list)
    for r, row in zip(ppl, people_rows):
        by_category[row["class"]].append(r)

    # 3. Raising the confidence threshold instead.
    val_correct = [r for r in val if r["top1"] == r["label"]]
    raised = [{
        "threshold": t,
        "val_correct_kept": f"{sum(r['prob'] >= t for r in val_correct)} of {len(val_correct)}",
        "test_correct_kept": f"{sum(r['prob'] >= t for r in test_correct)} of {len(test_correct)}",
        "people_accepted": f"{sum(r['prob'] >= t for r in ppl)} of {len(ppl)}",
    } for t in RAISED_THRESHOLDS]

    result = {
        "script": "ml/scripts/eval_faces.py",
        "rule": f"not one of my objects if top-1 confidence < {clf.threshold} or face score >= {face_threshold}",
        "face_model": "YuNet 2023mar (OpenCV Zoo, MIT licence), backend/weights/face_detection_yunet_2023mar.onnx",
        "face_threshold": face_threshold,
        "face_threshold_rule": f"highest face score on training and validation space photos + {FACE_MARGIN}, rounded up to {FACE_STEP}",
        "space_photos_checked_for_the_cut_off": len(train) + len(val),
        "highest_face_score_on_space_photos": {"train_and_val": highest, "test": max(r["face"] for r in test)},
        "space_photos_scoring_0.5_or_more": sum(r["face"] >= 0.5 for r in train + val + test),
        "test_set": {**summary(test), "correct_before": sum(not conf_reject(r) and r["top1"] == r["label"] for r in test),
                     "correct_after": sum(not conf_reject(r) and not face_reject(r) and r["top1"] == r["label"] for r in test)},
        "unknown_set": summary(unk),
        "people": {
            **summary(ppl),
            "by_category": {c: summary(v) for c, v in by_category.items()},
            "top1_guess_for_people": dict(collections.Counter(r["top1"] for r in ppl).most_common()),
            "accepted_before": [{k: r[k] for k in ("file", "top1", "prob", "face")} for r in accepted_people],
            "still_accepted_after": [{k: r[k] for k in ("file", "top1", "prob", "face")}
                                     for r in accepted_people if not face_reject(r)],
        },
        "raising_the_confidence_threshold_instead": raised,
        "face_scores": {"test": [{k: r[k] for k in ("file", "face")} for r in test],
                        "people": [{k: r[k] for k in ("file", "face", "top1", "prob")} for r in ppl]},
    }
    (RESULTS / "face_check.json").write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")

    config = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    config.update(face_model=MODEL_FILE.name, face_threshold=face_threshold,
                  face_threshold_source="ml/results/face_check.json (chosen on training and validation space photos)")
    CONFIG_FILE.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")

    print(json.dumps({k: v for k, v in result.items() if k != "face_scores"}, indent=1))


if __name__ == "__main__":
    main()
