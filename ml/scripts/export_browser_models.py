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

Part "embedder":
  The fine-tuned MiniLM (backend/weights/minilm-astro) -> frontend/public/models/minilm/:
    model.onnx       text -> one normalised 384-number vector (the averaging over word pieces and the
                     length-1 scaling are inside the model), weights stored as 8-bit integers
                     (onnxruntime's dynamic quantization: 90 MB -> about 23 MB);
    tokenizer.json   the same tokenizer file the Python model uses (read by @huggingface/tokenizers);
  and frontend/public/models/aliases.json + aliases.bin: every object name and nickname from
  objects.json with its vector, computed by that same 8-bit model, so the browser compares like with like.
  Check: how close the 8-bit vectors are to PyTorch's, and the 47 command phrases of
  ml/data/eval/commands.json run through the server's matching rules with the 8-bit model
  (ml/results/navigate_reference.json is written for the browser check).

Usage (from the project root):
    python ml/scripts/export_browser_models.py --part classifier
    python ml/scripts/export_browser_models.py --part embedder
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


class Pooled(nn.Module):
    """MiniLM plus sentence-transformers' last two steps: average the word-piece vectors (ignoring
    padding), then scale to length 1. Output: (batch, 384)."""

    def __init__(self, bert: nn.Module) -> None:
        super().__init__()
        self.bert = bert

    def forward(self, input_ids, attention_mask, token_type_ids):
        hidden = self.bert(input_ids=input_ids, attention_mask=attention_mask,
                           token_type_ids=token_type_ids).last_hidden_state
        mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
        mean = (hidden * mask).sum(1) / mask.sum(1).clamp(min=1e-9)
        return torch.nn.functional.normalize(mean, p=2, dim=1)


class OnnxEmbedder:
    """Python twin of the browser's embedder: same tokenizer file, same ONNX model, same engine."""

    def __init__(self, model_file: Path, tokenizer_file: Path) -> None:
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.session = ort.InferenceSession(str(model_file), providers=["CPUExecutionProvider"])
        self.tokenizer = Tokenizer.from_file(str(tokenizer_file))

    def __call__(self, texts: list[str]) -> np.ndarray:
        out = []
        for text in texts:  # one at a time, as the browser does (no padding)
            enc = self.tokenizer.encode(text)
            feed = {name: np.array([values], dtype=np.int64) for name, values in
                    (("input_ids", enc.ids), ("attention_mask", enc.attention_mask), ("token_type_ids", enc.type_ids))}
            out.append(self.session.run(None, feed)[0][0])
        return np.array(out, dtype=np.float32)


def write_vectors(stem: Path, entries: list[dict], vectors: np.ndarray, extra: dict) -> None:
    """entries -> <stem>.json; vectors -> <stem>.bin (float32, row after row, little-endian)."""
    stem.with_suffix(".bin").write_bytes(vectors.astype("<f4").tobytes())
    stem.with_suffix(".json").write_text(json.dumps({**extra, "dim": int(vectors.shape[1]), "count": len(entries),
                                                     "entries": entries}, ensure_ascii=False), encoding="utf-8")


def export_embedder() -> dict:
    import logging
    import shutil
    import tempfile

    import onnx
    from onnxruntime.quantization import QuantType, quantize_dynamic

    from app.main import object_tuple
    from app.nlp import embedder, navigator

    embedder.use_model("fine-tuned")
    st = embedder.get_model()
    folder = OUT / "minilm"
    folder.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.TemporaryDirectory()  # the full-size model is only compared, never published
    full = Path(tmp.name) / "model-fp32.onnx"
    net = Pooled(st[0].auto_model).eval()
    dummy = tuple(torch.ones(1, 8, dtype=torch.int64) for _ in range(3))
    axes = {"input_ids": {0: "batch", 1: "tokens"}, "attention_mask": {0: "batch", 1: "tokens"},
            "token_type_ids": {0: "batch", 1: "tokens"}, "embedding": {0: "batch"}}
    torch.onnx.export(net, dummy, str(full), input_names=["input_ids", "attention_mask", "token_type_ids"],
                      output_names=["embedding"], dynamic_axes=axes, opset_version=OPSET, dynamo=False)
    onnx.checker.check_model(str(full))
    small = folder / "model.onnx"
    logging.getLogger().setLevel(logging.WARNING)  # the quantizer logs every layer at INFO level
    quantize_dynamic(str(full), str(small), weight_type=QuantType.QInt8)
    shutil.copy2(embedder.FINETUNED_DIR / "tokenizer.json", folder / "tokenizer.json")
    shutil.copy2(embedder.FINETUNED_DIR / "tokenizer_config.json", folder / "tokenizer_config.json")

    onnx8 = OnnxEmbedder(small, folder / "tokenizer.json")
    onnx32 = OnnxEmbedder(full, folder / "tokenizer.json")
    objects = object_tuple()
    entries = [{"id": i, "text": p} for i, name, aliases in objects for p in (name, *aliases)]
    phrases = json.loads((ROOT / "ml" / "data" / "eval" / "commands.json").read_text(encoding="utf-8"))["phrases"]
    questions = json.loads((ROOT / "ml" / "data" / "eval" / "rag_questions.json").read_text(encoding="utf-8"))
    question_texts = [q["q"] for q in questions["answerable"] + questions["unanswerable"]]
    texts = [e["text"] for e in entries] + [p["text"] for p in phrases] + question_texts
    v_torch = embedder.embed(texts)
    cos32 = (onnx32(texts) * v_torch).sum(1)
    cos8 = (onnx8(texts) * v_torch).sum(1)

    alias_vectors = onnx8([e["text"] for e in entries])
    write_vectors(OUT / "aliases", entries, alias_vectors, {"model": "minilm/model.onnx (8-bit)"})

    def run(embed_fn) -> list[dict]:
        navigator.embed = embed_fn
        navigator.alias_table.cache_clear()
        rows = []
        for p in phrases:
            r = navigator.navigate(p["text"], objects)
            rows.append({"text": p["text"], "expect": p["expect"], "type": p["type"], "intent": r["intent"],
                         "object_id": r["object_id"], "score": r["score"],
                         "candidates": [c["id"] for c in r["candidates"]],
                         "correct": r["intent"] == "fly_to" and r["object_id"] == p["expect"]})
        return rows

    original_embed = navigator.embed
    try:
        server_rows, browser_rows = run(original_embed), run(onnx8)
    finally:
        navigator.embed = original_embed
        navigator.alias_table.cache_clear()
    size_fp32 = full.stat().st_size
    del onnx32
    (RESULTS / "navigate_reference.json").write_text(json.dumps(browser_rows, indent=0), encoding="utf-8")
    changed = [{"text": a["text"], "server": f"{a['intent']} {a['object_id']}", "8-bit": f"{b['intent']} {b['object_id']}"}
               for a, b in zip(server_rows, browser_rows) if (a["intent"], a["object_id"]) != (b["intent"], b["object_id"])]
    return {
        "model_file": "frontend/public/models/minilm/model.onnx",
        "size_mb_fp32": round(size_fp32 / 1e6, 1),
        "size_mb_8bit": round(small.stat().st_size / 1e6, 1),
        "texts_compared": len(texts),
        "cosine_fp32_vs_pytorch_min": round(float(cos32.min()), 6),
        "cosine_8bit_vs_pytorch_min": round(float(cos8.min()), 4),
        "cosine_8bit_vs_pytorch_median": round(float(np.median(cos8)), 4),
        "alias_phrases": len(entries),
        "commands_correct_server": f"{sum(r['correct'] for r in server_rows)} of {len(phrases)}",
        "commands_correct_8bit": f"{sum(r['correct'] for r in browser_rows)} of {len(phrases)}",
        "decisions_changed_by_8bit": changed,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--part", choices=["classifier", "embedder"], required=True)
    args = ap.parse_args()
    RESULTS.mkdir(exist_ok=True)
    out_file = RESULTS / "browser_export_check.json"
    results = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if args.part == "classifier":
        results["classifier"] = export_classifier()
    if args.part == "embedder":
        results["embedder"] = export_embedder()
    out_file.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results[args.part], indent=2))


if __name__ == "__main__":
    main()
