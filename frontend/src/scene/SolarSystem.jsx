import { useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { useCursor, useTexture } from '@react-three/drei'
import * as THREE from 'three'
import { OBJECTS } from '../objects'
import { useStore } from '../store'
import { MOON_DIRECTION, MOON_ORBIT_NORMAL, POSITIONS, displayRadius, orbitRadius, ringEdges, spinAxis } from './scale'
import { fade } from './fade'
import { glowTexture } from './glow'
import ObjectLabel from './ObjectLabel'
import { occluders } from './occluders'
import { RADIUS_AU, TRUE_AU, orbitSeparation, toRender, trueOrbitAU, unitsPerAU, view } from './universe'

// "True distances" view: bodies keep at least this many pixels of radius so they stay visible,
// and a planet or moon closer than HIDE_PX to what it orbits is hidden (it would sit on top of it).
const MIN_PX = { sun: 6, planet: 3, moon: 2 }
const HIDE_PX = 8
const LABEL_PX = 48 // names need more room than bodies: closer than this to what they orbit, the name hides
const ORIGIN = [0, 0, 0]
const tmp = new THREE.Vector3()

/** Drawn units per screen pixel at a given distance from the camera. */
const unitsPerPixel = (camera, size, distance) => (2 * Math.tan((camera.fov * Math.PI) / 360) * distance) / size.height

const BODIES = OBJECTS.filter((o) => o.scene_mode === 'solar_system')
// Display extras keyed by id. These are pictures, not facts, so they live with the scene code.
const RING_TEXTURES = { saturn: '/textures/saturn_ring.png' }
// Bodies spin at their real rates relative to each other, sped up so Earth turns once every two minutes
// (a display choice): Jupiter turns in under a minute, while Venus, Mercury and the Sun look almost still.
const SPIN_TIME_SCALE = 720
const UP = new THREE.Vector3(0, 1, 0)

// Rings drawn from their real sizes (Uranus). They are very narrow (most a few km) and as dark as
// coal, so at true width and brightness they would not show: each is drawn RING_WIDTH_BOOST times
// wider, at least RING_MIN_KM wide, and mid-grey (display choices). Wide dusty rings stay faint.
const RING_WIDTH_BOOST = 4
const RING_MIN_KM = 120
const RING_STRIP = 2048 // pixels from the inner to the outer edge
const DUSTY_KM = 1000 // rings wider than this are faint dust bands

/** A radial strip picture of a planet's rings, drawn from objects.json, with its edges (multiples of the radius). */
function drawnRings(obj) {
  const bands = obj.rings.map((r) => {
    const w = Math.max(r.width_km * RING_WIDTH_BOOST, RING_MIN_KM)
    return [r.radius_km - w / 2, r.radius_km + w / 2, r.width_km > DUSTY_KM ? 0.05 : 0.85]
  })
  const inner = Math.min(...bands.map((b) => b[0]))
  const outer = Math.max(...bands.map((b) => b[1]))
  const canvas = document.createElement('canvas')
  canvas.width = RING_STRIP
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  for (const [from, to, alpha] of bands) {
    ctx.fillStyle = `rgba(160, 160, 160, ${alpha})`
    const x = ((from - inner) / (outer - inner)) * RING_STRIP
    ctx.fillRect(x, 0, Math.max(1, ((to - from) / (outer - inner)) * RING_STRIP), 4)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return { texture, edges: [inner / obj.radius_km, outer / obj.radius_km] }
}

/** A flat ring textured from the inside edge to the outside edge (edges as multiples of the planet's radius). */
function PlanetRing({ radius, edges, texture, materialRef }) {
  const geometry = useMemo(() => {
    const inner = radius * edges[0]
    const outer = radius * edges[1]
    const g = new THREE.RingGeometry(inner, outer, 96, 1)
    const pos = g.attributes.position
    const v = new THREE.Vector3()
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i)
      g.attributes.uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5) // the texture is a radial strip
    }
    return g
  }, [radius, edges])
  return (
    <mesh geometry={geometry} rotation-x={-Math.PI / 2}>
      {/* unlit: sunlight hits the flat ring edge-on, which would make a lit ring almost black */}
      <meshBasicMaterial ref={materialRef} map={texture} transparent side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

function Body({ obj, texture, ringPicture }) {
  const group = useRef()
  const spin = useRef()
  const materials = useRef({}) // sphere, glow and ring materials, by name
  const [hovered, setHovered] = useState(false)
  const selectObject = useStore((s) => s.selectObject)
  useCursor(hovered)

  const r = displayRadius(obj)
  const isSun = obj.orbit_au === 0
  // rings: Saturn's from its picture, Uranus's drawn from objects.json
  const ring = useMemo(
    () => (obj.rings ? drawnRings(obj) : ringPicture ? { texture: ringPicture, edges: ringEdges(obj) } : null),
    [obj, ringPicture],
  )
  // Tilt: the body's own up (its spin axis) turned to its real pole. Moons keep one face to their
  // planet: their up is their orbit's axis, and the map's 0 degree longitude (the middle of the map,
  // which a sphere puts on its +x side) points at the planet.
  const tilt = useMemo(() => {
    if (!obj.tidally_locked) return new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...spinAxis(obj)))
    const towardsPlanet = new THREE.Vector3(...MOON_DIRECTION[obj.id]).negate()
    const up = new THREE.Vector3(...MOON_ORBIT_NORMAL[obj.id])
    const side = new THREE.Vector3().crossVectors(towardsPlanet, up)
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(towardsPlanet, up, side))
  }, [obj])
  const spinRate = obj.tidally_locked ? 0 : ((2 * Math.PI) / (Math.abs(obj.rotation_hours) * 3600)) * SPIN_TIME_SCALE
  const keep = (name) => (m) => {
    if (m) materials.current[name] = m
  }

  useFrame(({ camera, size }, dt) => {
    spin.current.rotation.y += dt * spinRate
    if (view.active) {
      // real distance from the Sun; real size, but never smaller than a few pixels
      toRender(TRUE_AU[obj.id], group.current.position)
      const d = camera.position.distanceTo(group.current.position)
      const perPx = unitsPerPixel(camera, size, d)
      const kind = isSun ? 'sun' : obj.parent ? 'moon' : 'planet'
      const radius = Math.max(RADIUS_AU[obj.id] * unitsPerAU(), MIN_PX[kind] * perPx)
      group.current.scale.setScalar(radius / r)
      const hidden = !isSun && orbitSeparation(obj) < HIDE_PX * perPx
      // far out, the Sun's own label gives way to "Solar System (you are here)"
      view.hidden[obj.id] = hidden || (isSun && useStore.getState().mode === 'deep_space')
      view.labelHidden[obj.id] = !isSun && orbitSeparation(obj) < LABEL_PX * perPx
      group.current.visible = !hidden
    } else {
      group.current.position.set(...POSITIONS[obj.id])
      group.current.scale.setScalar(1)
      view.hidden[obj.id] = false
      group.current.visible = fade.solar > 0.01
    }
    for (const m of Object.values(materials.current)) m.opacity = fade.solar
  })

  const active = () => fade.solar > 0.5 // ignore clicks while the planets are faded out
  return (
    <group ref={group} position={POSITIONS[obj.id]}>
      <group quaternion={tilt}>
      <mesh
        ref={(m) => {
          spin.current = m
          if (m) occluders.set(obj.id, m)
          else occluders.delete(obj.id)
        }}
        onClick={(e) => {
          if (!active()) return
          e.stopPropagation()
          selectObject(obj.id)
        }}
        onPointerOver={() => {
          if (!active()) return
          setHovered(true)
          useStore.getState().setHoverId(obj.id) // the custom cursor shows "Fly to ..."
        }}
        onPointerOut={() => {
          setHovered(false)
          if (useStore.getState().hoverId === obj.id) useStore.getState().setHoverId(null)
        }}
      >
        <sphereGeometry args={[r, 64, 32]} />
        {isSun ? (
          <meshBasicMaterial ref={keep('sphere')} map={texture} transparent />
        ) : (
          <meshStandardMaterial ref={keep('sphere')} map={texture} transparent roughness={1} metalness={0} />
        )}
      </mesh>
      {isSun && (
        <sprite scale={[r * 5, r * 5, 1]}>
          <spriteMaterial
            ref={keep('glow')}
            map={glowTexture()}
            color="#ffaa44"
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </sprite>
      )}
      {ring && <PlanetRing radius={r} edges={ring.edges} texture={ring.texture} materialRef={keep('ring')} />}
      </group>
      <ObjectLabel obj={obj} offsetY={-(r * (ring ? 1.6 : 1) + 0.6)} />
    </group>
  )
}

function OrbitRing({ obj }) {
  const material = useRef()
  const line = useRef()
  const radius = orbitRadius(obj)
  const center = obj.parent ? POSITIONS[obj.parent] : [0, 0, 0]
  // a moon's orbit lies across its real axis (Uranus's moons round its tipped equator, Triton's backwards
  // and steep); the planets' orbits are drawn flat on the ecliptic
  const plane = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...(MOON_ORBIT_NORMAL[obj.id] ?? [0, 1, 0]))),
    [obj],
  )
  const geometry = useMemo(() => {
    const points = Array.from({ length: 160 }, (_, i) => {
      const a = (i / 160) * Math.PI * 2
      return new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius)
    })
    return new THREE.BufferGeometry().setFromPoints(points)
  }, [radius])
  useFrame(({ camera, size }) => {
    material.current.opacity = 0.28 * fade.solar
    if (view.active) {
      // the real orbit, drawn round the real position of the Sun or the planet
      toRender(obj.parent ? TRUE_AU[obj.parent] : ORIGIN, line.current.position)
      line.current.scale.setScalar((trueOrbitAU(obj) * unitsPerAU()) / radius)
      const perPx = unitsPerPixel(camera, size, camera.position.distanceTo(tmp.copy(line.current.position)))
      line.current.visible = orbitSeparation(obj) >= HIDE_PX * perPx && !(obj.parent && view.hidden[obj.parent])
    } else {
      line.current.position.set(...center)
      line.current.scale.setScalar(1)
      line.current.visible = true
    }
  })
  return (
    <lineLoop ref={line} geometry={geometry} position={center} quaternion={plane}>
      <lineBasicMaterial ref={material} color="#8fa3c7" transparent depthWrite={false} />
    </lineLoop>
  )
}

/** The Sun, 8 planets and their significant moons, with thin orbit rings. Sizes and distances are compressed. */
export default function SolarSystem() {
  const textures = useTexture(Object.fromEntries(BODIES.map((o) => [o.id, `/textures/${o.id}.jpg`])))
  const rings = useTexture(RING_TEXTURES)
  return (
    <group>
      {BODIES.map((o) => (
        <Body key={o.id} obj={o} texture={textures[o.id]} ringPicture={rings[o.id]} />
      ))}
      {BODIES.filter((o) => o.orbit_au !== 0).map((o) => (
        <OrbitRing key={o.id} obj={o} />
      ))}
    </group>
  )
}
