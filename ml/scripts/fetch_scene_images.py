"""Download the images the 3D scene needs and record their licences.

- Planets, Sun and Moon: map textures by Solar System Scope (CC BY 4.0), hosted on Wikimedia Commons.
- The other moons (added Nov 17): global surface maps from NASA/JPL/USGS spacecraft mosaics on Wikimedia
  Commons (public domain), or colour maps built from them (CC BY-SA 3.0), listed in MOON_MAPS.
- Nebulae and clusters: the lead image of the object's Wikipedia article (the Wikipedia link
  already listed in that object's `sources` in objects.json), hosted on Wikimedia Commons.

Every file is saved as frontend/public/textures/<object id>.jpg, so the page finds it by id.
The script prints a Markdown table of sources and licences to paste into ml/data/SOURCES.md.

Usage (from the project root):
    python ml/scripts/fetch_scene_images.py
    python ml/scripts/fetch_scene_images.py --only=io,europa   # just these objects
"""

import io
import json
import math
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import quote, unquote, urlencode

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
OBJECTS = ROOT / "backend" / "app" / "data" / "objects.json"
OUT_DIR = ROOT / "frontend" / "public" / "textures"

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
WIKI_SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary/"
# Wikimedia blocks some HTTP libraries by fingerprint; Python's built-in urllib is accepted.
HEADERS = {"User-Agent": "AstroLensAssetFetcher/0.1 (student project, one-off download)"}

# Requested widths; Commons rounds up to its standard thumbnail sizes (1280 and 960 px).
PLANET_WIDTH = 1024  # equirectangular map, about 1024 x 512 is enough for small spheres
SPRITE_WIDTH = 512  # nebula / cluster picture shown as a flat glowing sprite

# Solar System Scope names some maps differently from our ids.
TEXTURE_NAME = {"earth": "earth daymap", "venus": "venus atmosphere"}
EXTRA_FILES = {"saturn_ring.png": "Solarsystemscope texture 2k saturn ring alpha.png"}
# Global maps of the moons (equirectangular, about 2:1), chosen on Commons for a free licence.
MOON_MAPS = {
    "phobos": "Phobos Viking Mosaic DLRcontrol 7200.jpg",
    "deimos": "Deimos map by Askaniy.png",  # realistic grey; the older colour map is small and too brown
    "io": "Io from Galileo and Voyager missions.jpg",  # USGS mosaic PIA09257, see EQUAL_AREA
    "europa": "Jupiter II-Europa map NASA JPL Voyager.jpg",  # seamless, grey; coloured by COLOUR_RAMP
    "ganymede": "Ganymede map by Askaniy.png",
    "callisto": "Callisto map by Askaniy.png",  # complete; the Voyager map has large blank areas
    "titan": "Titan map April 2011 full.png",
    "enceladus": "Enceladus Color Map.jpg",
    "mimas": "Map of Mimas colorized 2014-04 PIA18437.jpg",
    "rhea": "Rhea Color Map.jpg",
    "iapetus": "Iapetus Color Map.jpg",
    "miranda": "Miranda map.jpg",  # sharper mosaic of the same Voyager 2 images
    "ariel": "Ariel map JPL USGS.jpg",
    "titania": "Titania map JPL USGS.jpg",
    "oberon": "Oberon map JPL USGS.jpg",
    "triton": "Triton map no grid.jpg",
}
MOON_SIZE = (2048, 1024)  # every moon map is stored at this size
MOON_DOWNLOAD_WIDTH = 2560  # a width Commons keeps ready-made thumbnails for; smaller files come at full size
# Maps with areas no spacecraft has imaged, stored as black: Voyager 2 saw only the southern halves of the
# Uranian moons and Triton. Each unmapped point is filled with the surface at the opposite point of the globe
# (which is in the mapped half), so the sphere does not look cut in half; the two are never in view together.
# Where the opposite point is unmapped too, the average colour of the surface is used. A display choice, not data.
FILL_UNMAPPED = {"miranda", "ariel", "titania", "oberon", "triton"}
UNMAPPED_BELOW = 10  # brightness (0-255) of the black "no data" areas
EDGE_TRIM = 14  # pixels of the ragged data edge dropped before filling
SOURCE_SKIP = 0.08  # share of the map height skipped past the data's edge on the side the fill is taken from
FEATHER = 8  # pixels over which the fill blends into the data
SEAM = 2  # columns at the left and right edges blended together (some maps draw a line there)
# Titan's map shows its surface (Cassini radar and infrared), which is hidden from the eye by an orange haze.
# The scene shows it as seen: the haze colour, with a faint trace of the surface (a display choice).
HAZE = {"titan": ((210, 154, 69), 0.15)}  # colour, share of surface detail kept
# Grey maps given the moon's colour as seen: each brightness is mapped along a ramp of colours (dark to bright).
# Europa is icy cream with reddish-brown lines and chaos regions (as in NASA's realistic-colour mosaic PIA19048).
COLOUR_RAMP = {"europa": [(0.0, (120, 82, 58)), (0.35, (180, 148, 120)), (0.65, (228, 222, 210)), (1.0, (250, 250, 247))]}
# Maps in an equal-area cylindrical projection (width = pi x height, centred on 180 degrees) with a 30-degree
# grid drawn on: the grid is painted out and the map reprojected to the 2:1 layout the spheres use, centred
# on 0 degrees like the other maps. Io's USGS mosaic is sharper and seamless, so it is worth the extra step.
EQUAL_AREA = {"io"}
MAP_WIDTH = {"io": 3840}  # download width; the largest Commons serves for this file
EQUAL_AREA_OUT = (2048, 1024)
POLAR_FADE = (76, 84)  # latitudes (degrees) where the blend into a plain polar cap starts and ends


def fetch(url: str) -> bytes:
    """GET a URL; if Wikimedia says "too many requests" (429), wait and try again."""
    for attempt in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as err:
            if err.code != 429 or attempt == 7:
                raise
            wait = int(err.headers.get("Retry-After") or 10 * (attempt + 1))
            print(f"  rate limited, waiting {wait} s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError("unreachable")


def commons_info(file_title: str, width: int) -> dict:
    """Ask Commons for a resized copy of a file plus its licence and author."""
    params = {
        "action": "query",
        "titles": f"File:{file_title}",
        "prop": "imageinfo",
        "iiprop": "url|extmetadata",
        "iiurlwidth": width,
        "format": "json",
    }
    pages = json.loads(fetch(f"{COMMONS_API}?{urlencode(params)}"))["query"]["pages"]
    info = next(iter(pages.values()))["imageinfo"][0]
    meta = info["extmetadata"]

    def clean(key: str) -> str:
        text = meta.get(key, {}).get("value", "")
        return re.sub(r"<[^>]+>", "", text).strip().replace("\n", " ").replace("|", "/")

    return {
        "thumb": info["thumburl"],
        "page": info["descriptionurl"],
        "licence": clean("LicenseShortName"),
        "author": clean("Artist")[:120],
    }


def lead_image_title(wiki_url: str) -> str:
    """File name of the main picture at the top of a Wikipedia article."""
    article = wiki_url.rsplit("/", 1)[-1]
    summary = json.loads(fetch(WIKI_SUMMARY + quote(unquote(article))))
    src = summary["originalimage"]["source"]
    # .../commons/thumb/0/00/Crab_Nebula.jpg/3840px-Crab_Nebula.jpg  or  .../commons/a/ab/Name.jpg
    match = re.search(r"/commons/(?:thumb/)?[0-9a-f]/[0-9a-f]{2}/([^/?]+)", src)
    if not match:
        raise ValueError(f"cannot read the file name from {src}")
    return unquote(match.group(1)).replace("_", " ")


def download(url: str, dst: Path) -> int:
    """Save the image; .jpg outputs are re-encoded as real JPEGs (some Commons thumbs are PNG)."""
    data = fetch(url)
    if dst.suffix == ".jpg":
        Image.open(io.BytesIO(data)).convert("RGB").save(dst, "JPEG", quality=85)
    else:
        dst.write_bytes(data)
    return dst.stat().st_size


def fill_unmapped(path: Path) -> float:
    """Fill the map's black no-data areas (Voyager 2 saw only the southern halves) with real surface from the
    other side of the globe. In each column the unmapped strip, from the north pole down to where the data starts,
    is filled with the mapped strip half a turn of longitude away, from the south pole up to a little before
    its data ends, stretched to fit. So each point shows terrain near its opposite point, which is never in view at the
    same time, and the fill meets the data with no gap. Leftover holes get the surface's average colour.
    A few pixels of the ragged data edge are dropped first. Returns the share of the map that was filled."""
    rgb = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
    h, w = rgb.shape[:2]
    rgb[:, :SEAM] = rgb[:, w - SEAM :] = (rgb[:, SEAM : SEAM + 1] + rgb[:, w - SEAM - 1 : w - SEAM]) / 2  # wrap seam
    black = Image.fromarray(((rgb.mean(2) < UNMAPPED_BELOW) * 255).astype(np.uint8))
    blank = np.asarray(black.filter(ImageFilter.GaussianBlur(4)), dtype=np.float32) > 127  # drops small specks
    if not blank[0].any():
        return 0.0
    # Only the blank strip from the north pole down is unmapped (plus a few rows of its ragged edge);
    # dark spots inside the data, such as crater floors, stay as they are.
    edge = np.where(blank[0], np.where(blank.all(0), h, (~blank).argmax(0)), 0)  # first data row in each column
    rows = np.arange(h, dtype=np.float32)[:, None]
    area = rows < np.where(edge > 0, np.minimum(edge + EDGE_TRIM, h), 0)
    # black no-data specks left along the ragged edge (too small to survive the blur above)
    specks = (np.asarray(black) > 0) & (rows < np.where(edge > 0, edge + 4 * EDGE_TRIM, 0))
    area |= np.asarray(Image.fromarray((specks * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0
    mean = rgb[~area].mean(0)

    # where the data starts in each column, smoothed round the globe, then the stretched source rows
    start = area.sum(0).astype(np.float32)
    kernel = np.ones(w // 64) / (w // 64)
    start = np.convolve(np.concatenate([start[-len(kernel):], start, start[:len(kernel)]]), kernel, "same")[len(kernel):-len(kernel)]
    opposite = (np.arange(w) + w // 2) % w
    # first row used on the other side: past the strip by the data's edge, which Voyager saw near the limb (smeared)
    first = np.minimum(start[opposite] + round(SOURCE_SKIP * h), h - 1)
    below_edge = np.minimum(rows, start)  # just below the data's edge (the blend zone): the other side's edge
    source = (h - 1) - below_edge * ((h - 1) - first) / np.maximum(start, 1)  # north pole -> south pole, edge -> edge
    top = np.clip(np.floor(source).astype(int), 0, h - 1)
    below = np.minimum(top + 1, h - 1)
    f = (source - top)[..., None]
    cols = np.broadcast_to(opposite, (h, w))
    fill = rgb[top, cols] * (1 - f) + rgb[below, cols] * f
    hole = area[top, cols]  # the other side is unmapped there too
    fill[hole] = mean

    weight = np.asarray(Image.fromarray((area * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(FEATHER)),
                        dtype=np.float32)[..., None] / 255
    weight = np.maximum(weight, area[..., None])  # fully filled inside, blended only at the edge
    out = rgb * (1 - weight) + fill * weight
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(path, "JPEG", quality=85)
    return float(area.mean())


def paint_out_grid(rgb: np.ndarray) -> np.ndarray:
    """Replace the equal-area map's 30-degree grid lines (and its edge border) with a blend of the pixels
    either side. Line positions follow from the projection: x every 30 degrees of longitude, y = sin(latitude)."""
    out = rgb.copy()
    h, w = out.shape[:2]

    def blend(index, lo: int, hi: int, size: int) -> None:  # lines lo..hi; columns wrap round the seam
        before, after = index((lo - 1) % size).copy(), index((hi + 1) % size).copy()
        for i, k in enumerate(range(lo, hi + 1), 1):
            index(k % size)[...] = before + (after - before) * i / (hi - lo + 2)

    for k in range(12):
        x = round(k * w / 12)
        reach = 6 if k == 0 else 3  # the border at the left and right edges is wider
        blend(lambda c: out[:, c], x - reach, x + reach, w)
    for lat in (60, 30, 0, -30, -60):
        y = round((1 - math.sin(math.radians(lat))) / 2 * h)
        blend(lambda r: out[r], y - 3, y + 3, h)
    out[:5] = out[5]  # top and bottom border rows: copy the nearest clean row
    out[h - 5 :] = out[h - 6]
    return out


def equal_area_to_equirect(path: Path) -> None:
    """Paint out the grid, then reproject an equal-area map (y = sin latitude) to equirectangular
    (y = latitude) and centre it on 0 degrees longitude."""
    rgb = paint_out_grid(np.asarray(Image.open(path).convert("RGB"), dtype=np.float32))
    width, height = EQUAL_AREA_OUT
    rgb = np.asarray(Image.fromarray(rgb.clip(0, 255).astype(np.uint8)).resize((width, rgb.shape[0]), Image.LANCZOS),
                     dtype=np.float32)
    lat = np.radians(90 - (np.arange(height) + 0.5) * 180 / height)
    y = ((1 - np.sin(lat)) / 2 * rgb.shape[0] - 0.5).clip(0, rgb.shape[0] - 1)
    top = np.floor(y).astype(int)
    below = np.minimum(top + 1, rgb.shape[0] - 1)
    f = (y - top)[:, None, None]
    out = np.roll(rgb[top] * (1 - f) + rgb[below] * f, width // 2, axis=1)  # centred on 180 -> centred on 0
    # Near the poles the equal-area map has only a few rows, which stretch into streaks: from POLAR_FADE
    # degrees on, blend into the average colour of the band just below (a display choice, as in fill_unmapped).
    deg = np.degrees(np.abs(lat))
    for north in (True, False):
        side = (lat > 0) == north
        band = side & (deg > POLAR_FADE[0] - 6) & (deg < POLAR_FADE[0])
        mean = out[band].reshape(-1, 3).mean(0)
        weight = np.clip((deg - POLAR_FADE[0]) / (POLAR_FADE[1] - POLAR_FADE[0]), 0, 1) * side
        weight = (weight * weight * (3 - 2 * weight))[:, None, None]  # smoothstep
        out = out * (1 - weight) + mean * weight
    Image.fromarray(out.clip(0, 255).astype(np.uint8)).save(path, "JPEG", quality=85)


def resize_map(path: Path) -> None:
    """Store a moon map at MOON_SIZE."""
    with Image.open(path) as img:
        if img.size == MOON_SIZE:
            return
        img = img.convert("RGB").resize(MOON_SIZE, Image.LANCZOS)
    img.save(path, "JPEG", quality=85)


def colour_ramp(path: Path, stops: list[tuple[float, tuple[int, int, int]]]) -> None:
    """Colour a grey map: each brightness (stretched to 0-1 between the 1st and 99th percentile) is mapped
    along the colour stops."""
    grey = np.asarray(Image.open(path).convert("L"), dtype=np.float32)
    low, high = np.percentile(grey, [1, 99])
    level = np.clip((grey - low) / max(high - low, 1.0), 0, 1)
    at = [s[0] for s in stops]
    out = np.stack([np.interp(level, at, [s[1][c] for s in stops]) for c in range(3)], axis=-1)
    Image.fromarray(out.clip(0, 255).astype(np.uint8)).save(path, "JPEG", quality=85)


def add_haze(path: Path, colour: tuple[int, int, int], detail: float) -> None:
    """Paint the map in the haze colour, keeping `detail` of the surface's brightness variation."""
    grey = np.asarray(Image.open(path).convert("L"), dtype=np.float32) / 255
    shade = (1 - detail) + detail * (grey / max(float(grey.mean()), 1e-6))
    out = np.asarray(colour, dtype=np.float32) * shade[..., None]
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(path, "JPEG", quality=85)


def is_placeholder(path: Path) -> bool:
    """Plain-colour stand-ins (ml/scripts/make_placeholder_textures.py) carry a JPEG comment saying so."""
    with Image.open(path) as img:
        return img.info.get("comment") == b"placeholder"


def main() -> None:
    objects = json.loads(OBJECTS.read_text(encoding="utf-8"))
    only = next((a.split("=", 1)[1].split(",") for a in sys.argv[1:] if a.startswith("--only=")), None)
    if only:
        objects = [o for o in objects if o["id"] in only]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[str] = []

    jobs: list[tuple[str, str, int]] = []  # (output file, Commons file title, width)
    for obj in objects:
        if obj["id"] in MOON_MAPS:
            jobs.append((f"{obj['id']}.jpg", MOON_MAPS[obj["id"]], MAP_WIDTH.get(obj["id"], MOON_DOWNLOAD_WIDTH)))
        elif obj["scene_mode"] == "solar_system":
            name = TEXTURE_NAME.get(obj["id"], obj["id"])
            jobs.append((f"{obj['id']}.jpg", f"Solarsystemscope texture 2k {name}.jpg", PLANET_WIDTH))
        else:
            wiki = next(str(s) for s in obj["sources"] if "wikipedia.org/wiki/" in str(s))
            jobs.append((f"{obj['id']}.jpg", lead_image_title(wiki), SPRITE_WIDTH))
    for out_name, title in ({} if only else EXTRA_FILES).items():
        jobs.append((out_name, title, PLANET_WIDTH))

    for out_name, title, width in jobs:
        info = commons_info(title, width)  # licence and author, also for files already here
        if only and (OUT_DIR / out_name).exists() and not is_placeholder(OUT_DIR / out_name):
            size = (OUT_DIR / out_name).stat().st_size  # downloaded by an earlier, interrupted run
        else:
            size = download(info["thumb"], OUT_DIR / out_name)
            body = out_name.removesuffix(".jpg")
            if body in EQUAL_AREA:
                equal_area_to_equirect(OUT_DIR / out_name)
            if body in MOON_MAPS:
                resize_map(OUT_DIR / out_name)
            if body in FILL_UNMAPPED:
                filled = fill_unmapped(OUT_DIR / out_name)
                print(f"  {out_name}: filled {filled:.0%} of the map (no data)", file=sys.stderr)
            if body in COLOUR_RAMP:
                colour_ramp(OUT_DIR / out_name, COLOUR_RAMP[body])
            if body in HAZE:
                add_haze(OUT_DIR / out_name, *HAZE[body])
            size = (OUT_DIR / out_name).stat().st_size
        print(f"{out_name:<24} {size / 1024:7.0f} KB  {info['licence']:<14} {title}", file=sys.stderr)
        rows.append(f"| `{out_name}` | [{title}]({info['page']}) | {info['author']} | {info['licence']} |")
        time.sleep(8 if only else 2)  # be polite to Wikimedia

    print("| File | Commons source | Author | Licence |")
    print("| --- | --- | --- | --- |")
    print("\n".join(rows))


if __name__ == "__main__":
    main()
