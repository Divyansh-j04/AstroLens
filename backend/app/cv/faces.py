"""Face check: a photo with a clear human face is not a space object.

Why it is needed: the classifier only knows its 14 objects, so it always picks the closest one. A
close-up face (a rounded, shaded shape filling the frame, with brows, eyes and mouth stacked like cloud
bands) is closest to Jupiter, sometimes above the confidence threshold (ml/results/face_check.json).

YuNet (OpenCV Zoo, MIT licence) finds faces. Its ONNX file has a fixed 640 x 640 input: the photo is
scaled so its longer side is 640 (Pillow bilinear), placed in the top-left corner of a black square,
and given as BGR values 0-255. Each of its 8,400 candidate boxes gets a face score sqrt(cls * obj), as
in OpenCV's own YuNet code; only the highest score is needed here, so boxes and landmarks are ignored.
The browser version does the same steps in frontend/src/browser/faces.js.
"""

from pathlib import Path

import numpy as np
from PIL import Image

MODEL_FILE = Path(__file__).resolve().parents[2] / "weights" / "face_detection_yunet_2023mar.onnx"
INPUT_SIZE = 640
STRIDES = (8, 16, 32)


def letterbox(image: Image.Image) -> np.ndarray:
    """The detector's input: longer side scaled to 640, top-left on black, BGR, shape (1, 3, 640, 640)."""
    image = image.convert("RGB")
    scale = INPUT_SIZE / max(image.size)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    canvas = Image.new("RGB", (INPUT_SIZE, INPUT_SIZE))
    canvas.paste(image.resize(size, Image.BILINEAR), (0, 0))
    return np.ascontiguousarray(np.asarray(canvas, dtype=np.float32)[:, :, ::-1].transpose(2, 0, 1)[None])


class FaceDetector:
    """Loads YuNet once; score() is the highest face score in a photo (0 to 1)."""

    def __init__(self, model_file: Path = MODEL_FILE) -> None:
        import onnxruntime as ort

        self.session = ort.InferenceSession(str(model_file), providers=["CPUExecutionProvider"])
        self.output_names = [o.name for o in self.session.get_outputs()]

    def score(self, image: Image.Image) -> float:
        out = dict(zip(self.output_names, self.session.run(None, {"input": letterbox(image)})))
        return max(
            float(np.sqrt(np.clip(out[f"cls_{s}"], 0, 1) * np.clip(out[f"obj_{s}"], 0, 1)).max()) for s in STRIDES
        )
