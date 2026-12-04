// Photo recognition in the browser: the trained EfficientNet-B0, exported to ONNX
// (ml/scripts/export_browser_models.py), run by onnxruntime-web on the visitor's own computer.
// The photo never leaves the device. Returns the same answer shape as the server's POST /classify.

import classifier from '@data/classifier.json'
import { OBJECTS_BY_ID } from '../objects'
import { faceScore, loadFaces } from './faces'
import { normalisedCam, overlayPng } from './heatmap'
import { sessionLoader } from './engine'
import { resizeBilinear } from './resize'

const MODEL_URL = '/models/classifier.onnx'
const RESIZE = classifier.resize // shorter side, before the centre crop (256)
const SIZE = classifier.image_size // what the model sees (224)
const CAM_SIZE = 7

/** Load onnxruntime-web and the model once, on the first photo; later photos reuse them. */
export const loadClassifier = sessionLoader(MODEL_URL)

/** The face check is on when classifier.json has a cut-off for it (ml/scripts/eval_faces.py). */
const FACE_THRESHOLD = classifier.face_threshold ?? null

/** Python's round(): halves go to the even neighbour (58.5 -> 58), as in torchvision's CenterCrop. */
const roundHalfEven = (x) => (x % 1 === 0.5 ? 2 * Math.round(x / 2) : Math.round(x))

/** The whole photo as RGBA pixels. Phone photos store "which way is up" separately; colour profiles
 *  are ignored, as Pillow does. */
async function decodePhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image', colorSpaceConversion: 'none' })
  const { width, height } = bitmap
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { pixels: ctx.getImageData(0, 0, width, height).data, width, height }
}

/** The part of the photo the model sees, as the server does it: shorter side to 256 px (Pillow's
 *  bilinear resize, reproduced exactly in resize.js), then the centre 224 x 224. */
function cropPhoto({ pixels, width: w, height: h }) {
  // torchvision's Resize: the shorter side becomes exactly 256, the longer side is rounded down.
  const [rw, rh] = w <= h ? [RESIZE, Math.floor((RESIZE * h) / w)] : [Math.floor((RESIZE * w) / h), RESIZE]
  const resized = resizeBilinear(pixels, w, h, rw, rh)
  const left = roundHalfEven((rw - SIZE) / 2)
  const top = roundHalfEven((rh - SIZE) / 2)
  const crop = new ImageData(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++) {
    const from = ((y + top) * rw + left) * 4
    crop.data.set(resized.subarray(from, from + SIZE * 4), y * SIZE * 4)
  }
  return crop
}

/** RGBA pixels -> the model's input: 3 x 224 x 224 numbers, normalised with ImageNet's averages. */
function toTensorData(photo) {
  const n = SIZE * SIZE
  const data = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) data[c * n + i] = (photo.data[i * 4 + c] / 255 - classifier.mean[c]) / classifier.std[c]
  }
  return data
}

function softmax(logits) {
  const max = Math.max(...logits)
  const exps = logits.map((v) => Math.exp(v - max))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((v) => v / sum)
}

/** Top 3 guesses, "unknown" below the threshold or when the photo shows a face, and the heatmap for the top guess. */
export async function classifyInBrowser(file) {
  const [{ ort, session }, decoded] = await Promise.all([
    loadClassifier(),
    decodePhoto(file),
    FACE_THRESHOLD === null ? null : loadFaces(),
  ])
  const start = performance.now()
  const photo = cropPhoto(decoded)
  const input = new ort.Tensor('float32', toTensorData(photo), [1, 3, SIZE, SIZE])
  const { logits, cams } = await session.run({ image: input })
  const probs = softmax(Array.from(logits.data))
  const order = probs.map((p, i) => [p, i]).sort((a, b) => b[0] - a[0])
  const top3 = order.slice(0, 3).map(([p, i]) => {
    const id = classifier.classes[i]
    return { id, name: OBJECTS_BY_ID[id]?.name ?? id, prob: Math.round(p * 1e4) / 1e4 }
  })
  const heatmap = overlayPng(photo, normalisedCam(cams.data, order[0][1], CAM_SIZE), CAM_SIZE)
  const face = FACE_THRESHOLD === null ? 0 : await faceScore(decoded)
  const faceDetected = face >= (FACE_THRESHOLD ?? Infinity)
  return {
    top3,
    is_unknown: order[0][0] < classifier.threshold || faceDetected,
    face_detected: faceDetected,
    face_score: Math.round(face * 1e4) / 1e4,
    threshold: classifier.threshold,
    known_classes: classifier.classes.length,
    gradcam_png_base64: heatmap,
    latency_ms: Math.round((performance.now() - start) * 10) / 10,
  }
}
