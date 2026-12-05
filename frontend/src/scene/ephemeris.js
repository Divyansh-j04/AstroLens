/**
 * Where the planets and moons really are, worked out in the browser when the page loads.
 *
 * Planets: NASA JPL, "Approximate Positions of the Planets" (E. M. Standish), Table 1, good to a few
 * arcminutes between 1800 and 2050. Moons: JPL's "Planetary Satellite Mean Elements". The numbers
 * themselves are in objects.json (orbit_elements, moon_elements); this file only does the maths:
 *   1. move each element on from its epoch to now (planets: value + rate x centuries; moons: the
 *      orbit's own motion plus the slow turning of its node and periapsis),
 *   2. solve Kepler's equation for where the body is along its oval orbit,
 *   3. turn that into x, y, z in the scene, whose flat plane is the ecliptic (see scale.js).
 * Positions are fixed at the moment the page loads (there is no time slider).
 *
 * This file imports nothing, so frontend/scripts/check-positions.mjs can run it in Node and compare
 * it with JPL Horizons.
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

/** Unit vector (equatorial axes) towards a right ascension and declination in degrees. */
const skyUnit = (raDeg, decDeg) => [
  Math.cos(decDeg * DEG) * Math.cos(raDeg * DEG),
  Math.cos(decDeg * DEG) * Math.sin(raDeg * DEG),
  Math.sin(decDeg * DEG),
]

/** x * X + y * Y + z * Z for three axis vectors. */
const combine = ([X, Y, Z], [x, y, z]) => [0, 1, 2].map((k) => x * X[k] + y * Y[k] + z * Z[k])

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

/** A point on an orbit (eccentric anomaly E) in the orbit's reference frame, x towards the node's zero. */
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

/** Direction the orbit turns about (right-hand rule), in the orbit's reference frame. */
const orbitNormal = ({ i, node }) => [Math.sin(i) * Math.sin(node), -Math.sin(i) * Math.cos(node), Math.cos(i)]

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

// ---- Moons ----------------------------------------------------------------------------------

/**
 * Scene axes of a moon's reference plane: X along the plane's ascending node on Earth's equator (for
 * the ecliptic, the March equinox), Z along the plane's pole, Y = Z x X.
 */
function referenceAxes(moon, parent) {
  const el = moon.moon_elements
  if (el.frame === 'ecliptic') return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(eclipticToScene)
  // the equatorial frame's pole is the one the planet spins about: for Uranus (spinning backwards by the
  // IAU's convention) that is the opposite end from its IAU "north" pole (checked against JPL Horizons)
  const backwards = parent.rotation_hours < 0
  const [ra, dec] =
    el.frame === 'laplace'
      ? [el.plane_pole_ra_deg, el.plane_pole_dec_deg]
      : backwards
        ? [(parent.pole_ra_deg + 180) % 360, -parent.pole_dec_deg]
        : [parent.pole_ra_deg, parent.pole_dec_deg]
  const Z = skyUnit(ra, dec)
  const X = [-Math.sin(ra * DEG), Math.cos(ra * DEG), 0] // where the plane rises through Earth's equator
  const Y = [Z[1] * X[2] - Z[2] * X[1], Z[2] * X[0] - Z[0] * X[2], Z[0] * X[1] - Z[1] * X[0]]
  return [X, Y, Z].map((v) => equatorialToScene(...v))
}

/**
 * A moon's orbit on a date: a (km), e, and angles in radians. The node drifts backwards round the planet
 * for a moon going forwards (and forwards for one going backwards, like Triton) once every node_years,
 * and the periapsis moves on once every apsis_years; period_days is the time for one trip round.
 */
function moonElementsAt(el, date) {
  const days = julianDate(date) - el.epoch_jd
  const sense = el.i_deg > 90 ? 1 : -1
  const nodeRate = el.node_years ? (sense * 360) / (el.node_years * 365.25) : 0 // degrees a day
  const apsisRate = el.apsis_years ? 360 / (el.apsis_years * 365.25) : 0
  const meanRate = 360 / el.period_days - apsisRate - nodeRate * Math.cos(el.i_deg * DEG)
  return {
    a: el.a_km,
    e: el.e,
    i: el.i_deg * DEG,
    node: (el.node_deg + nodeRate * days) * DEG,
    w: (el.w_deg + apsisRate * days) * DEG,
    M: wrapped(el.M_deg + meanRate * days),
  }
}

/** A moon's position from its planet's centre on a date, scene axes, in km. */
export function moonOffsetKm(moon, parent, date = LOAD_DATE) {
  const el = moonElementsAt(moon.moon_elements, date)
  return combine(referenceAxes(moon, parent), orbitPoint(el, solveKepler(el.M, el.e)))
}

/** Unit vector the moon's orbit turns about (scene axes): it goes round counter-clockwise seen from its tip. */
export function moonOrbitNormal(moon, parent, date = LOAD_DATE) {
  return combine(referenceAxes(moon, parent), orbitNormal(moonElementsAt(moon.moon_elements, date)))
}
