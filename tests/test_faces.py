"""The face check: its input matches YuNet's format, and its settings are sensible."""

import json

import numpy as np
import pytest
from PIL import Image

from app.cv.classifier import CONFIG_FILE
from app.cv.faces import INPUT_SIZE, MODEL_FILE, FaceDetector, letterbox


def test_letterbox_scales_the_longer_side_and_pads_with_black():
    x = letterbox(Image.new("RGB", (1280, 640), (255, 0, 0)))  # a wide red photo
    assert x.shape == (1, 3, INPUT_SIZE, INPUT_SIZE)
    assert x.dtype == np.float32
    top, bottom = x[0, :, :320, :], x[0, :, 320:, :]  # 1280 x 640 -> 640 x 320, top-left
    assert (top[2] == 255).all() and (top[0] == 0).all() and (top[1] == 0).all()  # BGR order: red is last
    assert (bottom == 0).all()  # black padding


def test_config_has_a_face_cut_off_between_0_and_1():
    config = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    if "face_threshold" not in config:
        pytest.skip("face check not set up: run ml/scripts/eval_faces.py")
    assert 0 < config["face_threshold"] < 1
    assert config["face_model"] == MODEL_FILE.name


@pytest.mark.skipif(not MODEL_FILE.exists(), reason="face model not installed: run ml/scripts/fetch_face_model.py")
def test_plain_images_have_no_face():
    detector = FaceDetector()
    for colour in ("black", "white", "orange"):
        assert 0 <= detector.score(Image.new("RGB", (500, 400), colour)) < 0.5
