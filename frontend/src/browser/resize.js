// Resize an image exactly as Pillow does (Image.resize with BILINEAR), which is what the server's
// preprocessing (torchvision Resize on a PIL image) uses. The browser's own canvas scaling gives
// slightly different pixels, enough to change the model's answer on a few photos.
//
// Pillow's method: when shrinking, every output pixel is a weighted average of all input pixels under
// a "tent" (triangle) as wide as the shrink factor, so no detail is skipped. It runs in two passes,
// across the rows and down the columns (in the order Pillow picks), rounding to whole 0-255 values between them. Weights are fixed-point integers
// with 22 fractional bits, as in Pillow's C code (src/libImaging/Resample.c), so results match to the pixel.

const PRECISION_BITS = 32 - 8 - 2
const ONE = 2 ** PRECISION_BITS
const HALF = 2 ** (PRECISION_BITS - 1)

const tent = (x) => (Math.abs(x) < 1 ? 1 - Math.abs(x) : 0)

/** For each output position: the first input index and the integer weights of the inputs it averages. */
function coefficients(inSize, outSize) {
  const scale = inSize / outSize
  const filterscale = Math.max(scale, 1)
  const support = filterscale // the tent's half-width is 1, stretched by the shrink factor
  const result = []
  for (let x = 0; x < outSize; x++) {
    const center = (x + 0.5) * scale
    const xmin = Math.max(Math.trunc(center - support + 0.5), 0)
    const xmax = Math.min(Math.trunc(center + support + 0.5), inSize) - xmin
    const w = []
    let total = 0
    for (let i = 0; i < xmax; i++) {
      const v = tent((i + xmin - center + 0.5) / filterscale)
      w.push(v)
      total += v
    }
    // normalise, then to fixed point (Pillow rounds half away from zero)
    const ints = w.map((v) => {
      const k = total === 0 ? 0 : (v / total) * ONE
      return k < 0 ? Math.trunc(-0.5 + k) : Math.trunc(0.5 + k)
    })
    result.push([xmin, ints])
  }
  return result
}

const clip8 = (ss) => {
  const v = Math.floor(ss / ONE) // Pillow shifts right by PRECISION_BITS (floor for the sums seen here)
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/** Across the rows: (width x rows) -> (outW x rows), using rows first..first+count of the source. */
function horizontalPass(src, width, outW, first, count, cols) {
  const out = new Uint8ClampedArray(outW * count * 4)
  for (let y = 0; y < count; y++) {
    const rowStart = (y + first) * width * 4
    for (let x = 0; x < outW; x++) {
      const [xmin, k] = cols[x]
      let r = HALF, g = HALF, b = HALF
      for (let i = 0; i < k.length; i++) {
        const p = rowStart + (xmin + i) * 4
        r += src[p] * k[i]
        g += src[p + 1] * k[i]
        b += src[p + 2] * k[i]
      }
      const o = (y * outW + x) * 4
      out[o] = clip8(r)
      out[o + 1] = clip8(g)
      out[o + 2] = clip8(b)
      out[o + 3] = 255
    }
  }
  return out
}

/** Down the columns: (width x any) -> (width x outH); `offset` is the source row that index 0 refers to. */
function verticalPass(src, width, outH, rows, offset) {
  const out = new Uint8ClampedArray(width * outH * 4)
  for (let y = 0; y < outH; y++) {
    const [ymin, k] = rows[y]
    for (let x = 0; x < width; x++) {
      let r = HALF, g = HALF, b = HALF
      for (let i = 0; i < k.length; i++) {
        const p = ((ymin - offset + i) * width + x) * 4
        r += src[p] * k[i]
        g += src[p + 1] * k[i]
        b += src[p + 2] * k[i]
      }
      const o = (y * width + x) * 4
      out[o] = clip8(r)
      out[o + 1] = clip8(g)
      out[o + 2] = clip8(b)
      out[o + 3] = 255
    }
  }
  return out
}

/** Resize RGBA pixels (width x height) to outW x outH, exactly like Pillow's BILINEAR resize. */
export function resizeBilinear(src, width, height, outW, outH) {
  const needH = outW !== width
  const needV = outH !== height
  if (!needH && !needV) return src
  const cols = needH ? coefficients(width, outW) : null
  const rows = needV ? coefficients(height, outH) : null
  // Pillow's rule: if the height shrinks by more than twice as many pixels as the width, go down the
  // columns first (it is faster); otherwise across the rows first. The order changes the rounding.
  const horizontalFirst = !(height - outH > 0 && height - outH > (width - outW) * 2)
  if (horizontalFirst) {
    if (!needV) return horizontalPass(src, width, outW, 0, height, cols)
    // only the source rows the vertical pass will use
    const first = rows[0][0]
    const last = rows[outH - 1][0] + rows[outH - 1][1].length
    const mid = needH ? horizontalPass(src, width, outW, first, last - first, cols) : src
    return verticalPass(mid, outW, outH, rows, needH ? first : 0)
  }
  const mid = verticalPass(src, width, outH, rows, 0)
  return needH ? horizontalPass(mid, width, outW, 0, outH, cols) : mid
}
