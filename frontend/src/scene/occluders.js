import * as THREE from 'three'

/** Sphere meshes of the planets, moons and Sun, by id; each Body registers its own. */
export const occluders = new Map()

const centre = new THREE.Vector3()
const toPoint = new THREE.Vector3()
const toCentre = new THREE.Vector3()

/**
 * True when a drawn body (other than ownId's) sits between the camera and a point, so a name tag
 * there would be painted over that body, e.g. Jupiter's tag on top of Io when Io is in front.
 */
export function behindABody(point, camera, ownId) {
  toPoint.subVectors(point, camera.position)
  const length = toPoint.length()
  toPoint.divideScalar(length)
  for (const [id, mesh] of occluders) {
    if (id === ownId || !mesh.parent?.visible) continue
    mesh.getWorldPosition(centre)
    const radius = mesh.geometry.parameters.radius * mesh.matrixWorld.getMaxScaleOnAxis()
    toCentre.subVectors(centre, camera.position)
    const along = toCentre.dot(toPoint) // how far along the line of sight the body's centre is
    if (along <= 0 || along >= length) continue // behind the camera, or beyond the tag
    if (toCentre.lengthSq() - along * along < radius * radius) return true
  }
  return false
}
