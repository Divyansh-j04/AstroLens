// How alike two strings are letter by letter (0-1): Python's difflib.SequenceMatcher(None, a, b).ratio(),
// reproduced exactly so typed commands score the same as on the server ("jupitr" vs "jupiter").
// Ratio = 2 x (letters in matching blocks) / (total letters). The matching blocks come from repeatedly
// taking the longest common run of letters and doing the same on its left and right. (difflib's "junk"
// rules only apply to texts of 200+ letters, longer than any name or command here, so they are left out.)

function longestMatch(a, b, b2j, alo, ahi, blo, bhi) {
  let besti = alo, bestj = blo, bestsize = 0
  let j2len = new Map()
  for (let i = alo; i < ahi; i++) {
    const next = new Map()
    for (const j of b2j.get(a[i]) ?? []) {
      if (j < blo) continue
      if (j >= bhi) break
      const k = (j2len.get(j - 1) ?? 0) + 1
      next.set(j, k)
      if (k > bestsize) {
        besti = i - k + 1
        bestj = j - k + 1
        bestsize = k
      }
    }
    j2len = next
  }
  return [besti, bestj, bestsize]
}

export function ratio(aText, bText) {
  const a = Array.from(aText) // whole characters, as Python strings
  const b = Array.from(bText)
  if (a.length + b.length === 0) return 1
  const b2j = new Map()
  b.forEach((ch, j) => {
    if (!b2j.has(ch)) b2j.set(ch, [])
    b2j.get(ch).push(j)
  })
  let matches = 0
  const queue = [[0, a.length, 0, b.length]]
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()
    const [i, j, k] = longestMatch(a, b, b2j, alo, ahi, blo, bhi)
    if (k) {
      matches += k
      if (alo < i && blo < j) queue.push([alo, i, blo, j])
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi])
    }
  }
  return (2 * matches) / (a.length + b.length)
}
