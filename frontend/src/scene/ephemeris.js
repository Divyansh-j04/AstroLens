/**
 * Where the planets really are, worked out in the browser when the page loads, and the turn from
 * sky coordinates (RA/Dec, on Earth's equator) to the scene, whose flat plane is the ecliptic.
 *
 * Planets: NASA JPL, "Approximate Positions of the Planets" (E. M. Standish), Table 1, good to a few
 * arcminutes between 1800 and 2050. The numbers themselves are in objects.json (orbit_elements); this
 * file only does the maths:
 *   1. move each element on from J2000 to now (value + rate x centuries),
 *   2. solve Kepler's equation for where the planet is along its oval orbit,
 *   3. turn that into x, y, z round the Sun, against the ecliptic and equinox of J2000.
 * Positions are fixed at the moment the page loads (there is no time slider).
 */
const DEG = Math.PI / 180
const J2000 = 2451545.0 // Julian date of 2000 January 1, 12:00
const OBLIQUITY = 23.4392911 * DEG // tilt of Earth's equator to the ecliptic (J2000, IAU)

/** Julian date of a JavaScript Date. */
export const julianDate = (date) => date.getTime() / 86400000 + 2440587.5

/** The moment every position on the page is for. */
export const LOAD_DATE = new Date()

// ---- Frames ---------------------------------------------------------------------------------

/**
 * Equatorial x, y, z (x to RA 0h, y to RA 6h, z to the celestial north pole) to scene x, y, z (y up):
 * turned about the x axis (the March equinox direction) by the obliquity, from the equator to the ecliptic.
 */
export function equatorialToScene(x, y, z) {
  const ye = y * Math.cos(OBLIQUITY) + z * Math.sin(OBLIQUITY)
  const ze = -y * Math.sin(OBLIQUITY) + z * Math.cos(OBLIQUITY)
  return [x, ze, -ye]
}

/** Ecliptic x, y, z (x to the March equinox, z to ecliptic north) to scene x, y, z. */
export const eclipticToScene = ([x, y, z]) => [x, z, -y]

// ---- Orbits ---------------------------------------------------------------------------------

/** Wrap an angle in degrees to -180..180 and return it in radians. */
const wrapped = (deg) => ((((deg % 360) + 540) % 360) - 180) * DEG

/** Eccentric anomaly E (radians) from the mean anomaly M (radians): solves E - e sin E = M. */
function solveKepler(M, e) {
  let E = M + e * Math.sin(M)
  for (let k = 0; k < 20; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
    E -= dE
    if (Math.abs(dE) < 1e-12) break
  }
  return E
}

/** A point on an orbit (eccentric anomaly E), x towards the reference direction (the March equinox). */
function orbitPoint({ a, e, i, node, w }, E) {
  // in the orbit's own plane, x towards periapsis
  const xp = a * (Math.cos(E) - e)
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E)
  const [cw, sw, cn, sn, ci, si] = [Math.cos(w), Math.sin(w), Math.cos(node), Math.sin(node), Math.cos(i), Math.sin(i)]
  return [
    (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
    (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
    sw * si * xp + cw * si * yp,
  ]
}

// ---- Planets --------------------------------------------------------------------------------

/** A planet's orbit on a date: a (AU), e, and angles in radians. */
function planetElementsAt(el, date) {
  const T = (julianDate(date) - J2000) / 36525 // Julian centuries since J2000
  const at = ([value, rate]) => value + rate * T
  const peri = at(el.peri_deg) * DEG
  const node = at(el.node_deg) * DEG
  return {
    a: at(el.a),
    e: at(el.e),
    i: at(el.i_deg) * DEG,
    node,
    w: peri - node, // argument of perihelion
    M: wrapped(at(el.L_deg) - at(el.peri_deg)), // mean anomaly
  }
}

/** Position round the Sun on a date, ecliptic x (to the March equinox), y, z (to ecliptic north), in AU. */
export function heliocentric(obj, date = LOAD_DATE) {
  const el = planetElementsAt(obj.orbit_elements, date)
  return orbitPoint(el, solveKepler(el.M, el.e))
}
