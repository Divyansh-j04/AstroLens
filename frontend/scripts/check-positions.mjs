/**
 * Real-positions check: the page's own maths (src/scene/ephemeris.js) against NASA JPL Horizons.
 *
 * For one moment (now, or the date given), asks Horizons for every planet's position round the Sun and
 * every moon's position round its planet (ecliptic J2000 vectors), works out the same from objects.json
 * with ephemeris.js, and reports how far apart the two directions are in degrees, as seen from the Sun
 * (planets) or from the planet (moons), and the error in distance.
 *
 * Writes ml/results/positions_check.json
 * Usage (from frontend/):  node scripts/check-positions.mjs [ISO date]
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { eclipticToScene, heliocentric, julianDate, moonOffsetKm } from '../src/scene/ephemeris.js'

const FRONTEND = fileURLToPath(new URL('..', import.meta.url))
const OBJECTS = JSON.parse(await fs.readFile(path.resolve(FRONTEND, '..', 'backend', 'app', 'data', 'objects.json'), 'utf8'))
const BY_ID = Object.fromEntries(OBJECTS.map((o) => [o.id, o]))
const OUT = path.resolve(FRONTEND, '..', 'ml', 'results', 'positions_check.json')
const AU_KM = 149597870.7

// Horizons body codes. Earth's planet elements are for the Earth-Moon barycentre (code 3).
const PLANET_CODE = { mercury: 199, venus: 299, earth: 3, mars: 499, jupiter: 599, saturn: 699, uranus: 799, neptune: 899 }
const MOON_CODE = {
  moon: 301, phobos: 401, deimos: 402, io: 501, europa: 502, ganymede: 503, callisto: 504, mimas: 601, enceladus: 602,
  rhea: 605, titan: 606, iapetus: 608, ariel: 701, titania: 703, oberon: 704, miranda: 705, triton: 801,
}
const CENTRE_CODE = { earth: 399, mars: 499, jupiter: 599, saturn: 699, uranus: 799, neptune: 899 }

/** Horizons position vector (km, ecliptic J2000) of a body from a centre, at a Julian date (UT). */
async function horizons(code, centre, jd) {
  const params = new URLSearchParams({
    format: 'json', COMMAND: `'${code}'`, OBJ_DATA: "'NO'", EPHEM_TYPE: "'VECTORS'", CENTER: `'500@${centre}'`,
    REF_PLANE: "'ECLIPTIC'", TLIST: `'${jd}'`, TIME_TYPE: "'UT'", VEC_TABLE: "'1'", OUT_UNITS: "'KM-S'",
  })
  const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${params}`)
  const text = (await res.json()).result
  const block = text.slice(text.indexOf('$$SOE'), text.indexOf('$$EOE'))
  const v = ['X', 'Y', 'Z'].map((k) => Number(block.match(new RegExp(`${k} =\\s*(\\S+)`))[1]))
  if (v.some(Number.isNaN)) throw new Error(`Horizons gave no vector for ${code}:\n${text.slice(0, 500)}`)
  return v
}

const angleDeg = (a, b) => {
  const dot = a.reduce((s, x, k) => s + x * b[k], 0) / (Math.hypot(...a) * Math.hypot(...b))
  return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI
}
const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d

const date = process.argv[2] ? new Date(process.argv[2]) : new Date()
const jd = julianDate(date)
const rows = []
for (const [id, code] of Object.entries(PLANET_CODE)) {
  const ours = eclipticToScene(heliocentric(BY_ID[id], date).map((v) => v * AU_KM))
  const jpl = eclipticToScene(await horizons(code, 10, jd))
  rows.push({ id, kind: 'planet', seen_from: 'sun', angle_deg: round(angleDeg(ours, jpl)), distance_error_pct: round((100 * (Math.hypot(...ours) - Math.hypot(...jpl))) / Math.hypot(...jpl), 2) })
}
for (const [id, code] of Object.entries(MOON_CODE)) {
  const moon = BY_ID[id]
  const ours = moonOffsetKm(moon, BY_ID[moon.parent], date)
  const jpl = eclipticToScene(await horizons(code, CENTRE_CODE[moon.parent], jd))
  rows.push({ id, kind: 'moon', seen_from: moon.parent, angle_deg: round(angleDeg(ours, jpl), 2), distance_error_pct: round((100 * (Math.hypot(...ours) - Math.hypot(...jpl))) / Math.hypot(...jpl), 2) })
}

const worst = (kind) => Math.max(...rows.filter((r) => r.kind === kind).map((r) => r.angle_deg))
const result = {
  description: 'Positions from src/scene/ephemeris.js (JPL approximate planet elements, JPL satellite mean elements) compared with JPL Horizons at the same moment',
  date_utc: date.toISOString(),
  worst_planet_angle_deg: worst('planet'),
  worst_moon_angle_deg: worst('moon'),
  rows,
}
await fs.writeFile(OUT, JSON.stringify(result, null, 2) + '\n')
for (const r of rows) console.log(`${r.id.padEnd(10)} ${r.kind.padEnd(7)} off by ${String(r.angle_deg).padStart(7)} deg   distance ${r.distance_error_pct > 0 ? '+' : ''}${r.distance_error_pct}%`)
console.log(`worst planet ${result.worst_planet_angle_deg} deg, worst moon ${result.worst_moon_angle_deg} deg  ->  ${path.relative(FRONTEND, OUT)}`)
