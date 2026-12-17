import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Log, Kind, V, material, type Point } from './wood'
import { random } from './noise'

export const yaw = 0.32,
  halfWidth = 2.24,
  halfDepth = 1.27
export const axisY = new V(0, 1, 0)
export function makeScene(scene: T.Scene) {
  const tray = new T.Group()
  tray.rotation.y = yaw
  scene.add(tray)
  const metal = material(Kind.Metal)
  function box(w: number, h: number, d: number, x: number, y: number, z: number) {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), metal)
    mesh.position.set(x, y, z)
    tray.add(mesh)
    return mesh
  }
  box(4.12, 0.06, 2.14, 0, -0.17, 0)
  for (const s of [-1, 1]) {
    box(4.49, 0.48, 0.034, 0, 0.043, 1.18 * s).rotation.x = 0.39 * s
    box(0.034, 0.48, 2.53, 2.15 * s, 0.043, 0).rotation.z = -0.39 * s
    box(4.53, 0.022, 0.04, 0, 0.273, 1.275 * s)
    box(0.04, 0.023, 2.57, 2.248 * s, 0.273, 0)
    box(0.052, 1.59, 0.05, 1.56 * s, -0.79, 0.85).rotation.z = -0.72 * s
  }
  const rng = random(890)
  const rocks: T.BufferGeometry[] = []
  for (let i = 0; i < 650; i++) {
    const x = (rng() - 0.5) * 4.1,
      z = (rng() - 0.5) * 2.22
    const scale = 0.042 + rng() ** 2 * 0.18
    const geo = new T.IcosahedronGeometry(scale, 0)
    geo.rotateX(rng() * 6)
    geo.scale(1.3, 0.77, 1)
    geo.translate(x, 0.088 + 0.099 * rng() + 0.13 * Math.exp(-((x + 0.48) ** 2 + z * z)), z)
    rocks.push(geo)
  }
  tray.add(new T.Mesh(mergeGeometries(rocks), material(Kind.Coal)))
  tray.add(new T.Mesh(new T.BoxGeometry(4.19, 0.25, 2.26), material(Kind.Ash)))
  const logs: Log[] = []
  function wood(start: Point, end: Point, r: number, split = true) {
    const a = new V(...start),
      b = new V(...end)
    const log = new Log(a.distanceTo(b), r, logs.length + 1, split).setEnds(a, b)
    scene.add(log.mesh)
    log.surface.starter = true
    log.register()
    logs.push(log)
  }
  // Arrange two rails and two crossing supports before settling the stack.
  wood([-1.85, 0.54, -0.58], [1.84, 0.54, -0.62], 0.19, false)
  wood([-1.6, 0.41, 0.32], [1.76, 0.41, 0.19], 0.13)
  wood([-0.77, 0.74, 0.72], [-0.47, 0.92, -0.97], 0.17, false)
  wood([-2.14, 0.55, 0.71], [2.06, 0.55, 0.65], 0.117)
  wood([-2.21, 0.53, 0.99], [1.69, 0.55, 0.92], 0.058)
  wood([-1.21, 0.49, 1.55], [-0.55, 1.51, 0.38], 0.073)
  wood([0.46, 0.49, 1.12], [-0.45, 1.48, 0.46], 0.088)
  wood([0.47, 0.75, 0.73], [0.22, 0.91, -0.89], 0.12)
  wood([-1.01, 1.36, 0.19], [0.67, 1.22, -0.13], 0.241, false)
  wood([-0.81, 1.96, 0.14], [1.26, 0.74, 0.32], 0.064)
  wood([0.86, 0.74, -0.42], [2.3, 0.52, 0.47], 0.062)
  return logs
}

export function frame(camera: T.OrthographicCamera, width: number, height: number) {
  const aspect = width / height
  const h = Math.max(6.6, 5.75 / aspect)
  const pitch = 0.19
  camera.top = h / 2
  camera.bottom = -h / 2
  camera.right = (h * aspect) / 2
  camera.left = -camera.right
  // Keep the hearth surface at 89% of the viewport height and leave room for rising flame tips.
  const center = new V(0, 0.273 + (0.39 * h) / Math.cos(pitch), 0)
  camera.position.copy(center).add(new V(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(12))
  camera.lookAt(center)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}
