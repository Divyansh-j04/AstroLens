"""Download the YuNet face detector used to reject photos of people (backend/app/cv/faces.py).

YuNet (OpenCV Zoo, MIT licence, Shiqi Yu): a 230 KB ONNX model. The file is checked against its
SHA-256 before it is saved, and lands in backend/weights/ (not committed, like the other weights).
The browser version gets a copy from ml/scripts/export_browser_models.py --part faces.

Usage (from the project root):
    python ml/scripts/fetch_face_model.py
"""

import hashlib
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.cv.faces import MODEL_FILE  # noqa: E402

URL = "https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx"
SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"


def main() -> None:
    if MODEL_FILE.exists() and hashlib.sha256(MODEL_FILE.read_bytes()).hexdigest() == SHA256:
        print(f"{MODEL_FILE.relative_to(ROOT)} is already in place")
        return
    with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "AstroLens"}), timeout=60) as r:
        data = r.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SHA256:
        sys.exit(f"Downloaded file has SHA-256 {digest}, expected {SHA256}; not saved.")
    MODEL_FILE.parent.mkdir(parents=True, exist_ok=True)
    MODEL_FILE.write_bytes(data)
    print(f"Saved {MODEL_FILE.relative_to(ROOT)} ({len(data):,} bytes, SHA-256 checked)")


if __name__ == "__main__":
    main()
