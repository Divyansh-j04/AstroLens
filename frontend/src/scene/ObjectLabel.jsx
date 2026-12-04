import { Html } from '@react-three/drei'
import { useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { OBJECTS } from '../objects'
import { useStore } from '../store'
import { POSITIONS } from './scale'
import { view } from './universe'
import { behindABody } from './occluders'

// In crowded moon systems (Mars, Jupiter, Saturn, Uranus) moon names show only near the planet.
const MOON_COUNT = OBJECTS.reduce((n, o) => (o.parent ? { ...n, [o.parent]: (n[o.parent] ?? 0) + 1 } : n), {})
const NEAR_PLANET = 30 // scene units
const anchorAt = new THREE.Vector3()

/**
 * Clickable name tag floating next to an object; hidden when its scene mode is not active.
 * With "True distances" on, every object can be labelled; a tag hides when its object is too small
 * to draw or too far away (view.hidden, set by the scene each frame). A tag also hides while another
 * body is in front of it, so it is never painted over that body.
 */
export default function ObjectLabel({ obj, offsetY = 0 }) {
  const mode = useStore((s) => s.mode)
  const currentObjectId = useStore((s) => s.currentObjectId)
  const selectObject = useStore((s) => s.selectObject)
  const entered = useStore((s) => s.entered) // no name tags over the landing page
  const journeying = useStore((s) => s.journey.active) // nor during the Journey (it names each chapter)
  const crowded = obj.parent && MOON_COUNT[obj.parent] > 1
  // 'mode': follow the scene mode (normal view); 'on' / 'off': decided per frame
  const [rule, setRule] = useState('mode')
  const ruleRef = useRef(rule)
  const anchor = useRef()
  useFrame(({ camera }) => {
    let next
    if (view.active) next = view.hidden[obj.id] || view.labelHidden[obj.id] ? 'off' : 'on'
    else if (crowded) {
      const p = POSITIONS[obj.parent]
      next = camera.position.distanceTo({ x: p[0], y: p[1], z: p[2] }) < NEAR_PLANET ? 'mode' : 'off'
    } else next = 'mode'
    if (next !== 'off' && behindABody(anchor.current.getWorldPosition(anchorAt), camera, obj.id)) next = 'off'
    if (next !== ruleRef.current) {
      ruleRef.current = next
      setRule(next)
    }
  })
  const visible = rule === 'on' || (rule === 'mode' && mode === obj.scene_mode)
  const shown = entered && !journeying && visible && currentObjectId !== obj.id

  return (
    // The Html wrapper ignores the mouse; only the visible button takes clicks, so hidden tags never block the scene.
    <group ref={anchor} position={[0, offsetY, 0]}>
    <Html center zIndexRange={[10, 0]} className="pointer-events-none">
      <button
        type="button"
        tabIndex={shown ? 0 : -1}
        onClick={() => selectObject(obj.id)}
        className={`whitespace-nowrap rounded-full bg-black/40 px-2 py-0.5 text-[11px] tracking-wide text-slate-200 transition-opacity duration-700 hover:bg-black/70 hover:text-white ${
          shown ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {obj.name}
      </button>
    </Html>
    </group>
  )
}
