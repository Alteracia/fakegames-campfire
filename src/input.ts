import * as T from 'three'
import { type Release, Hearth } from './physics'
import { light, Log, V } from './wood'
import { Sparks } from './sparks'
import { axisY, yaw } from './scene'

type State = 'idle' | 'available' | 'dragging' | 'released' | 'empty'
const angles = [-0.47, 0.53, -0.21, 0.86, -0.59]
export class Interaction {
  state: State = 'idle'
  added = 0
  private stock: Log[] = []
  private serial = 0
  get remaining() {
    return this.stock.length
  }
  private get spare() {
    return this.stock[0]
  }
  private captured = -1
  private ray = new T.Raycaster()
  private offset = new V()
  private home = new V()
  private landing: { from: Release; to: Release } | null = null
  private tick = 0
  private falling = false
  private inactivity = 0
  private shape = new T.Plane(new V(0, 0, 1), 0)
  private hovering = false
  constructor(
    private canvas: HTMLCanvasElement,
    private camera: T.OrthographicCamera,
    private scene: T.Scene,
    private foreground: T.Scene,
    private logs: Log[],
    private hearth: Hearth,
    private sparks: Sparks,
  ) {
    for (let i = 0; i < 5; i++) this.replenish()
    canvas.addEventListener('pointermove', this.move)
    canvas.addEventListener('pointerleave', () => {
      this.hovering = false
    })
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointerup', this.up)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    for (const event of ['pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(event, (e) => {
        if (e.pointerId === this.captured) this.cancel()
      })
    }
    window.addEventListener('blur', () => this.cancel())
  }
  replenish() {
    if (this.remaining >= 5) return
    const id = this.serial++
    const log = new Log(1.62 + 0.14 * Math.sin(id * 6.9), 0.164 + 0.02 * Math.cos(id * 3), 22 + id)
    log.mesh.material.uniforms.held.value = 1
    log.mesh.visible = false
    this.stock.push(log)
    this.foreground.add(log.mesh)
    if (this.state === 'empty') this.state = 'idle'
    if (this.state === 'idle' || this.state === 'available') this.layout()
  }
  private show(visible: boolean) {
    for (const log of this.stock) log.mesh.visible = visible
  }
  layout() {
    if (this.state === 'released' || this.state === 'empty') return
    if (this.state === 'dragging') return this.cancel()
    const { right, top } = this.camera
    const narrow = right < 3.82
    const anchor = new V(
      narrow ? 0.93 : Math.min(right - 1.15, 3.54),
      narrow ? -Math.min(top - 1.43, 2.3) : -1.36,
      0,
    )
    this.home.copy(anchor.applyMatrix4(this.camera.matrixWorld))
    const forward = this.camera.getWorldDirection(new V())
    this.home.addScaledVector(forward, 12)
    const down = new V(0, -1, 0).applyQuaternion(this.camera.quaternion)
    for (const [i, log] of this.stock.entries()) {
      log.mesh.position
        .copy(this.home)
        .addScaledVector(down, 0.239 * i)
        .addScaledVector(forward, 0.48 * i)
      log.mesh.position.x += i ? 0.12 * Math.sin(i * 4.31) : 0
      log.mesh.rotation.set(0.16 + i * 0.7, 0.29 + 0.075 * Math.sin(i * 9), 0.135 - 0.025 * i)
      log.mesh.material.uniforms.held.value = 1 + i
    }
    this.show(this.state === 'available')
  }
  private point(e: PointerEvent) {
    const uv = new T.Vector2(
      (2 * e.clientX) / this.canvas.clientWidth - 1,
      1 - (2 * e.clientY) / this.canvas.clientHeight,
    )
    this.ray.setFromCamera(uv, this.camera)
    return this.ray.ray.intersectPlane(this.shape, new V())!
  }
  private overFire(p: T.Vector3) {
    return ((p.x + 0.16) / 2.25) ** 2 + ((p.y - 1.18) / 1.68) ** 2 <= 1
  }
  private overSpare(e: PointerEvent) {
    if (this.state !== 'available') return false
    return this.stock.some((log) => {
      const p = log.mesh.position.clone().project(this.camera)
      const dx = e.clientX - (1 + p.x) * this.canvas.clientWidth * 0.5
      const dy = e.clientY - (1 - p.y) * this.canvas.clientHeight * 0.5
      const unit = this.canvas.clientWidth / (2 * this.camera.right)
      return Math.abs(dx) < unit * 0.87 + 9 && Math.abs(dy + 0.14 * dx) < Math.max(24, 0.21 * unit + 7)
    })
  }
  private reveal() {
    if (this.state === 'idle') {
      this.state = 'available'
      this.show(true)
    }
    this.inactivity = 0
  }
  private move = (e: PointerEvent) => {
    if (!e.isPrimary || this.state === 'released' || this.state === 'empty') return
    const p = this.point(e)
    if (this.state === 'dragging') {
      if (this.captured === e.pointerId) this.spare.mesh.position.copy(p).add(this.offset)
      return
    }
    const hover = this.overFire(p)
    if (hover && e.pointerType === 'mouse') this.reveal()
    const spare = this.overSpare(e)
    this.hovering = e.pointerType === 'mouse' && (spare || hover)
    if (spare) this.inactivity = 0
    this.canvas.style.cursor = spare ? 'grab' : hover ? 'pointer' : 'default'
  }
  private down = (e: PointerEvent) => {
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      this.captured !== -1 ||
      this.state === 'released' ||
      this.state === 'empty'
    )
      return
    const p = this.point(e)
    if (this.overSpare(e)) {
      this.hovering = false
      this.captured = e.pointerId
      this.canvas.setPointerCapture(e.pointerId)
      this.state = 'dragging'
      // A grab anywhere on the stack lifts only its top log.
      this.offset.copy(this.spare.mesh.position).sub(p)
      if (Math.abs(this.offset.y) > 0.26) {
        this.offset.set(0, 0, 0)
        this.spare.mesh.position.copy(p)
      }
      this.canvas.style.cursor = 'grabbing'
    } else if (this.overFire(p)) this.reveal()
  }
  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.captured) return
    const p = this.point(e)
    if (!this.overFire(p)) {
      this.cancel()
      return
    }
    const target = new V(
      T.MathUtils.clamp(p.x, -1.34, 1.34),
      p.y,
      T.MathUtils.clamp((1.06 - p.y) * 0.71, -0.68, 0.7),
    )
    target.applyAxisAngle(axisY, yaw)
    const landing = this.hearth.drop(this.spare, target, angles[this.added % angles.length])
    if (!landing) {
      this.cancel()
      return
    }
    this.captured = -1
    this.canvas.style.cursor = 'default'
    this.state = 'released'
    const { position, quaternion } = this.spare.mesh
    this.landing = { from: { position: position.clone(), rotation: quaternion.clone() }, to: landing }
    this.tick = 0
  }
  private cancel() {
    if (this.state !== 'dragging') return
    const id = this.captured
    this.captured = -1
    if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id)
    this.canvas.style.cursor = 'default'
    this.state = 'available'
    this.inactivity = 0
    this.layout()
  }
  update(dt: number) {
    if (this.state === 'available' && !this.hovering && (this.inactivity += dt) > 9) {
      this.state = 'idle'
      this.show(false)
      this.canvas.style.cursor = 'default'
    }
    if (!this.landing) {
      this.hearth.advance(dt)
      return
    }
    const mesh = this.spare.mesh
    if (!this.falling) {
      const moving = Math.min(0.14 - this.tick, dt)
      this.hearth.advance(moving)
      this.tick += moving
      dt -= moving
      const { from, to } = this.landing
      const t = this.tick / 0.14
      mesh.position.lerpVectors(from.position, to.position, t)
      mesh.quaternion.slerpQuaternions(from.rotation, to.rotation, t)
      if (t < 1) return
      mesh.material.uniforms.held.value = 0
      this.scene.add(mesh)
      this.hearth.add(this.spare)
      this.falling = true
      this.tick = 0
    }
    this.hearth.advance(dt)
    this.tick += dt
    if (!this.hearth.touching(this.spare)) {
      if (this.tick < 2) return
      this.hearth.remove(this.spare)
      this.foreground.add(mesh)
      mesh.material.uniforms.held.value = 1
      this.state = 'available'
      this.layout()
    } else {
      const p = mesh.position
      light.impact.value.set(p.x, p.y, p.z, 1)
      this.sparks.emit(p, 6)
      this.spare.register()
      this.logs.push(this.spare)
      this.added++
      this.stock.shift()
      this.state = this.remaining ? 'idle' : 'empty'
      this.layout()
    }
    this.falling = false
    this.landing = null
  }
}
