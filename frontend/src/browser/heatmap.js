// The heatmap shown next to an uploaded photo, drawn in the browser.
// Same steps and colours as backend/app/cv/gradcam.py: keep the positive part of the top class's
// 7 x 7 map, divide by its maximum, stretch it to 224 x 224 (bilinear), colour it from black through
// purple, red and orange to pale yellow, and blend it half-and-half over the photo the model saw.

const STOPS = [[0, 0, 4], [87, 16, 110], [188, 55, 84], [249, 142, 9], [252, 255, 164]]
const HEAT_SHARE = 0.5

/** One class's map from the model's `cams` output (C x size x size), made positive and scaled to 0-1. */
export function normalisedCam(cams, classIndex, size) {
  const n = size * size
  const cam = Float32Array.from(cams.subarray(classIndex * n, (classIndex + 1) * n), (v) => Math.max(v, 0))
  const max = cam.reduce((m, v) => Math.max(m, v), 0)
  if (max > 0) for (let i = 0; i < n; i++) cam[i] /= max
  return cam
}

/** Bilinear stretch of a square map to `out` x `out`, like PyTorch's interpolate(align_corners=False). */
export function upsample(cam, size, out) {
  const result = new Float32Array(out * out)
  const scale = size / out
  const axis = (i) => {
    const src = Math.max((i + 0.5) * scale - 0.5, 0)
    const lo = Math.min(Math.floor(src), size - 1)
    return [lo, Math.min(lo + 1, size - 1), src - lo]
  }
  const cols = Array.from({ length: out }, (_, x) => axis(x))
  for (let y = 0; y < out; y++) {
    const [y0, y1, ty] = axis(y)
    for (let x = 0; x < out; x++) {
      const [x0, x1, tx] = cols[x]
      const top = cam[y0 * size + x0] * (1 - tx) + cam[y0 * size + x1] * tx
      const bottom = cam[y1 * size + x0] * (1 - tx) + cam[y1 * size + x1] * tx
      result[y * out + x] = top * (1 - ty) + bottom * ty
    }
  }
  return result
}

function colour(v) {
  const pos = Math.min(Math.max(v, 0), 1) * (STOPS.length - 1)
  const lo = Math.min(Math.floor(pos), STOPS.length - 2)
  const t = pos - lo
  return STOPS[lo].map((c, i) => c * (1 - t) + STOPS[lo + 1][i] * t)
}

/** Blend the heatmap over the cropped photo (RGBA ImageData of out x out) and return PNG base64. */
export function overlayPng(photo, cam, size) {
  const out = photo.width
  const big = upsample(cam, size, out)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = out
  const ctx = canvas.getContext('2d')
  const mixed = ctx.createImageData(out, out)
  for (let i = 0; i < out * out; i++) {
    const heat = colour(big[i]).map(Math.trunc) // the server rounds the colours down to whole numbers first
    for (let c = 0; c < 3; c++) {
      mixed.data[i * 4 + c] = Math.trunc(photo.data[i * 4 + c] * (1 - HEAT_SHARE) + heat[c] * HEAT_SHARE)
    }
    mixed.data[i * 4 + 3] = 255
  }
  ctx.putImageData(mixed, 0, 0)
  return canvas.toDataURL('image/png').split(',')[1]
}
