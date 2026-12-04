"""POST /classify: a good image gets a well-formed answer; bad uploads get a clear error."""

import base64
import csv
import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import MAX_UPLOAD_BYTES, app, get_classifier

ROOT = Path(__file__).resolve().parents[1]
SPLIT = ROOT / "ml" / "data" / "split.csv"
IMAGES = ROOT / "ml" / "data" / "raw" / "images"

client = TestClient(app)


def png_bytes(size: tuple[int, int] = (300, 300), colour: str = "black") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, colour).save(buf, "PNG")
    return buf.getvalue()


def test_health_reports_the_model():
    body = client.get("/health").json()
    clf = get_classifier()
    assert body["model"] == (clf.name if clf else None)


def test_text_file_is_rejected():
    r = client.post("/classify", files={"file": ("notes.txt", b"hello, not a picture", "text/plain")})
    assert r.status_code == 415
    assert "not an image" in r.json()["detail"]


def test_text_file_pretending_to_be_an_image_is_rejected():
    r = client.post("/classify", files={"file": ("photo.jpg", b"hello, not a picture", "image/jpeg")})
    assert r.status_code == 415


def test_damaged_image_is_rejected():
    broken = png_bytes()[:200]  # a real PNG header, then the file stops
    r = client.post("/classify", files={"file": ("broken.png", broken, "image/png")})
    assert r.status_code == 400
    assert "damaged" in r.json()["detail"]


def test_file_over_8_mb_is_rejected():
    big = b"\xff\xd8\xff" + b"0" * MAX_UPLOAD_BYTES  # just over 8 MB
    r = client.post("/classify", files={"file": ("huge.jpg", big, "image/jpeg")})
    assert r.status_code == 413
    assert "8 MB" in r.json()["detail"]


def test_empty_file_is_rejected():
    r = client.post("/classify", files={"file": ("empty.png", b"", "image/png")})
    assert r.status_code == 400


needs_model = pytest.mark.skipif(get_classifier() is None, reason="trained weights are not installed")


@needs_model
def test_classify_returns_top3_heatmap_and_threshold():
    r = client.post("/classify", files={"file": ("black.png", png_bytes(), "image/png")})
    assert r.status_code == 200
    body = r.json()
    clf = get_classifier()
    assert len(body["top3"]) == 3
    probs = [g["prob"] for g in body["top3"]]
    assert probs == sorted(probs, reverse=True)
    assert {g["id"] for g in body["top3"]} <= set(clf.classes)
    assert body["threshold"] == clf.threshold
    assert body["face_detected"] is False  # a black square has no face
    assert body["is_unknown"] == (probs[0] < clf.threshold)
    assert body["known_classes"] == len(clf.classes)
    heat = Image.open(io.BytesIO(base64.b64decode(body["gradcam_png_base64"])))
    assert heat.size == (224, 224)


def a_test_photo(cls: str) -> Path | None:
    """One test-split photo of a class, if the (uncommitted) dataset is on this machine."""
    if not SPLIT.exists():
        return None
    with SPLIT.open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["class"] == cls and row["split"] == "test" and row["view"] == "whole":
                path = IMAGES / cls / row["file"]
                if path.exists():
                    return path
    return None


@needs_model
@pytest.mark.skipif(a_test_photo("saturn") is None, reason="dataset images are not on this machine")
def test_known_saturn_photo_is_classified_as_saturn():
    path = a_test_photo("saturn")
    r = client.post("/classify", files={"file": (path.name, path.read_bytes(), "image/jpeg")})
    assert r.status_code == 200
    body = r.json()
    assert body["top3"][0]["id"] == "saturn"
    assert body["top3"][0]["name"] == "Saturn"  # name comes from objects.json
    assert not body["is_unknown"]
    assert not body["face_detected"]


def a_portrait_taken_for_a_planet() -> Path | None:
    """A photo of a person the classifier alone accepted as a space object, but which has a clear face
    (ml/results/face_check.json), if the (uncommitted) photos are on this machine."""
    check = ROOT / "ml" / "results" / "face_check.json"
    if not check.exists():
        return None
    result = json.loads(check.read_text(encoding="utf-8"))
    for item in result["people"]["accepted_before"]:
        path = ROOT / "ml" / "data" / "raw" / item["file"]
        if item["face"] >= result["face_threshold"] and path.exists():
            return path
    return None


@needs_model
@pytest.mark.skipif(a_portrait_taken_for_a_planet() is None, reason="photos of people are not on this machine")
@pytest.mark.skipif(get_classifier() is None or get_classifier().faces is None, reason="face model not installed")
def test_portrait_is_not_a_space_object():
    path = a_portrait_taken_for_a_planet()
    r = client.post("/classify", files={"file": (path.name, path.read_bytes(), "image/jpeg")})
    assert r.status_code == 200
    body = r.json()
    assert body["top3"][0]["prob"] >= body["threshold"]  # confident enough to pass the old check alone
    assert body["face_detected"]
    assert body["is_unknown"]


def test_only_jpeg_png_and_webp_are_opened():
    """Real images in other formats are refused before any decoding (Pillow's rarer readers are never used)."""
    for fmt, mime in [("TIFF", "image/tiff"), ("BMP", "image/bmp"), ("GIF", "image/gif"), ("JPEG2000", "image/jp2")]:
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (200, 120, 40)).save(buf, fmt)
        r = client.post("/classify", files={"file": (f"photo.{fmt.lower()}", buf.getvalue(), mime)})
        assert r.status_code == 415, fmt
        assert "JPEG, PNG or WebP" in r.json()["detail"]
    for fmt in ("JPEG", "PNG", "WEBP"):
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (200, 120, 40)).save(buf, fmt)
        r = client.post("/classify", files={"file": (f"photo.{fmt.lower()}", buf.getvalue(), f"image/{fmt.lower()}")})
        assert r.status_code in (200, 503), fmt  # 503 only where no weights are installed
