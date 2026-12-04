// Face check in the browser: a photo with a clear human face is not a space object.
// Same steps as the server (backend/app/cv/faces.py): YuNet (OpenCV Zoo, MIT licence) on a 640 x 640
// square, the photo's longer side scaled to 640 with Pillow's bilinear resize (resize.js), placed
// top-left on black, as BGR values 0-255. The highest sqrt(cls * obj) over all candidate boxes is the
// photo's face score; the cut-off is classifier.json's face_threshold (ml/scripts/eval_faces.py).

import { sessionLoader } from './engine'
import { resizeBilinear } from './resize'

const MODEL_URL = '/models/faces.onnx'
const SIZE = 640
const STRIDES = [8, 16, 32]

export const loadFaces = sessionLoader(MODEL_URL)

/** Python's round(): halves go to the even neighbour, so the scaled size matches the server's. */
const roundHalfEven = (x) => (x % 1 === 0.5 ? 2 * Math.round(x / 2) : Math.round(x))

/** RGBA pixels of the whole photo -> the detector's input (1 x 3 x 640 x 640, BGR, 0-255). */
function toInput(pixels, w, h) {
  const scale = SIZE / Math.max(w, h)
  const sw = Math.max(1, roundHalfEven(w * scale))
  const sh = Math.max(1, roundHalfEven(h * scale))
  const small = resizeBilinear(pixels, w, h, sw, sh)
  const n = SIZE * SIZE
  const data = new Float32Array(3 * n) // zeros: the black padding
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const from = (y * sw + x) * 4
      const to = y * SIZE + x
      data[to] = small[from + 2] // B
      data[n + to] = small[from + 1] // G
      data[2 * n + to] = small[from] // R
    }
  }
  return data
}

/** The highest face score in a photo (0 to 1), from its decoded RGBA pixels. */
export async function faceScore({ pixels, width, height }) {
  const { ort, session } = await loadFaces()
  const out = await session.run({ input: new ort.Tensor('float32', toInput(pixels, width, height), [1, 3, SIZE, SIZE]) })
  let best = 0
  for (const s of STRIDES) {
    const cls = out[`cls_${s}`].data
    const obj = out[`obj_${s}`].data
    for (let i = 0; i < cls.length; i++) {
      const v = Math.sqrt(Math.min(Math.max(cls[i], 0), 1) * Math.min(Math.max(obj[i], 0), 1))
      if (v > best) best = v
    }
  }
  return best
}
