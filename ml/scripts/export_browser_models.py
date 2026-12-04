"""Export the models for the browser version of AstroLens (ONNX, run by onnxruntime-web).

Part "classifier":
  EfficientNet-B0 -> frontend/public/models/classifier.onnx, with two outputs:
    logits (1, C)        the class scores, exactly as in PyTorch;
    cams   (1, C, 7, 7)  one heatmap per class: the last feature maps weighted by that class's weights.
  Why the heatmaps need no gradients here: the network ends in "average the 7 x 7 maps, then one linear
  layer", so the gradient of class c's score with respect to map k is the same in every cell
  (weight[c, k] / 49). Grad-CAM's per-map weight is therefore weight[c, k] / 49, and Grad-CAM equals
  ReLU(sum_k weight[c, k] * map_k) up to a positive factor, which disappears when the map is divided by
  its maximum. So the browser shows the same heatmap as the server, from a plain forward pass.

  PyTorch's answer for every test photo goes to ml/results/classifier_reference.json, for the browser
  check (frontend/scripts/check-browser.mjs).

  Check (written to ml/results/browser_export_check.json): the ONNX model and PyTorch on every test
  photo, with the same preprocessing. Same top-1, largest probability difference, and how closely the
  heatmaps match the server's Grad-CAM.

Usage (from the project root):
    python ml/scripts/export_browser_models.py --part classifier
"""

import argparse
import csv
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.cv.classifier import Classifier, eval_transform  # noqa: E402
from app.cv.gradcam import forward_with_cam  # noqa: E402

OUT = ROOT / "frontend" / "public" / "models"
RESULTS = ROOT / "ml" / "results"
RAW = ROOT / "ml" / "data" / "raw" / "images"
SPLIT = ROOT / "ml" / "data" / "split.csv"
OPSET = 17


class WithCams(nn.Module):
    """EfficientNet-B0 that also returns one class-weighted heatmap per class."""

    def __init__(self, model: nn.Module) -> None:
        super().__init__()
        self.model = model
        self.weight = model.classifier[1].weight  # (C, 1280)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        maps = self.model.features(x)  # (1, 1280, 7, 7)
        logits = self.model.classifier(torch.flatten(self.model.avgpool(maps), 1))  # dropout is off in eval mode
        cams = torch.einsum("ck,bkhw->bchw", self.weight, maps)
        return logits, cams


def test_images() -> list[tuple[Path, str]]:
    with SPLIT.open(encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r["split"] == "test"]
    return [(RAW / r["class"] / r["file"], r["class"]) for r in rows]


def export_classifier() -> dict:
    import onnx
    import onnxruntime as ort
    from PIL import Image

    clf = Classifier(device="cpu")
    net = WithCams(clf.model).eval()
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "classifier.onnx"
    torch.onnx.export(net, torch.zeros(1, 3, 224, 224), str(path), input_names=["image"],
                      output_names=["logits", "cams"], opset_version=OPSET, dynamo=False)
    onnx.checker.check_model(str(path))

    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    transform = eval_transform()
    same_top1 = correct_torch = correct_onnx = 0
    max_prob_diff, cam_corr, times, reference = 0.0, [], [], []
    images = test_images()
    for file, label in images:
        x = transform(Image.open(file).convert("RGB")).unsqueeze(0)
        logits_t, gradcam = forward_with_cam(clf.model, x)
        start = time.perf_counter()
        logits_o, cams_o = session.run(None, {"image": x.numpy()})
        times.append((time.perf_counter() - start) * 1000)
        p_t = torch.softmax(logits_t, 1)[0].numpy()
        p_o = torch.softmax(torch.from_numpy(logits_o), 1)[0].numpy()
        top_t, top_o = int(p_t.argmax()), int(p_o.argmax())
        reference.append({"file": f"{label}/{file.name}", "label": label, "top1": clf.classes[top_t],
                          "prob": round(float(p_t[top_t]), 6)})
        same_top1 += top_t == top_o
        correct_torch += clf.classes[top_t] == label
        correct_onnx += clf.classes[top_o] == label
        max_prob_diff = max(max_prob_diff, float(np.abs(p_t - p_o).max()))
        cam = np.maximum(cams_o[0, top_o], 0)
        cam = cam / cam.max() if cam.max() > 0 else cam
        g = gradcam.numpy().ravel()
        if g.std() > 0 and cam.std() > 0:
            cam_corr.append(float(np.corrcoef(g, cam.ravel())[0, 1]))
    n = len(images)
    (RESULTS / "classifier_reference.json").write_text(json.dumps(reference, indent=0), encoding="utf-8")
    return {
        "model_file": "frontend/public/models/classifier.onnx",
        "size_mb": round(path.stat().st_size / 1e6, 2),
        "opset": OPSET,
        "test_photos": n,
        "same_top1_as_pytorch": f"{same_top1} of {n}",
        "top1_accuracy_pytorch": round(correct_torch / n, 4),
        "top1_accuracy_onnx": round(correct_onnx / n, 4),
        "largest_probability_difference": round(max_prob_diff, 6),
        "heatmap_vs_gradcam_correlation_min": round(min(cam_corr), 4),
        "heatmap_vs_gradcam_correlation_median": round(float(np.median(cam_corr)), 4),
        "onnx_cpu_ms_median": round(float(np.median(times)), 1),
        "note": "Same preprocessing (PyTorch/PIL) for both; the browser's own resizing is checked separately.",
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--part", choices=["classifier"], required=True)
    args = ap.parse_args()
    RESULTS.mkdir(exist_ok=True)
    out_file = RESULTS / "browser_export_check.json"
    results = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if args.part == "classifier":
        results["classifier"] = export_classifier()
    out_file.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results[args.part], indent=2))


if __name__ == "__main__":
    main()
