import R from '@dimforge/rapier3d-compat'
import * as T from 'three'
import { Log, V } from './wood'
import { axisY, halfDepth, halfWidth, yaw } from './scene'

const step = 1 / 60
const woodGroup = 0x00010001
const centerGroup = 0x00020004
const boundaryGroup = 0x00040002

type Section = {
  collider: R.Collider
  cells: Log['surface']['cells']
  x: number
  length: number
  hy: number
  hz: number
  y: number
  z: number
  density: number
}
type Timber = { body: R.RigidBody; sections: Section[] }
export type Release = { position: T.Vector3; rotation: T.Quaternion }

export class Hearth {
  private pile = new Map<Log, Timber>()
  readonly world = new R.World({ x: 0, y: -11, z: 0 })
  private accumulator = 0
  private refitClock = 0
  constructor(logs: Log[]) {
    this.world.timestep = step
    this.world.numSolverIterations = 7
    const tray = this.world.createRigidBody(
      R.RigidBodyDesc.fixed().setRotation(new T.Quaternion().setFromAxisAngle(axisY, yaw)),
    )
    this.world.createCollider(
      R.ColliderDesc.cuboid(halfWidth, 0.12, halfDepth)
        .setTranslation(0, 0.15, 0)
        .setFriction(1.15)
        .setCollisionGroups(woodGroup),
      tray,
    )
    for (const dir of [-1, 1]) {
      this.world.createCollider(
        R.ColliderDesc.cuboid(0.04, 0.21, halfDepth)
          .setTranslation(dir * halfWidth, 0.18, 0)
          .setCollisionGroups(woodGroup),
        tray,
      )
      this.world.createCollider(
        R.ColliderDesc.cuboid(halfWidth, 0.21, 0.04)
          .setTranslation(0, 0.18, dir * halfDepth)
          .setCollisionGroups(woodGroup),
        tray,
      )
      // Confine only centers to the tray footprint. Ends can overhang the rim
      // and frictionless sides cannot hold burning wood up against gravity.
      for (const [x, z] of [
        [halfWidth, 0],
        [0, halfDepth],
      ]) {
        this.world.createCollider(
          R.ColliderDesc.cuboid(x ? 0.04 : halfWidth, 3, z ? 0.04 : halfDepth)
            .setTranslation(dir * x, 2.7, dir * z)
            .setCollisionGroups(boundaryGroup)
            .setFriction(0)
            .setFrictionCombineRule(R.CoefficientCombineRule.Min),
          tray,
        )
      }
    }
    for (const log of logs) this.add(log)
    // Resolve the small intersections in the hand-arranged starting pile offscreen.
    for (let i = 0; i < 150; i++) this.world.step()
    this.sync()
  }
  private box(log: Log, length: number, hy: number, hz: number) {
    const bevel = Math.min(length * 0.21, hy * 0.56, hz * 0.56, log.split ? 0.007 : log.radius * 0.42)
    return new R.RoundCuboid(length * 0.5 - bevel, hy - bevel, hz - bevel, bevel)
  }
  // Rounded collision edges shouldn't remove mass from otherwise intact wood.
  private mass(log: Log, length: number, hy: number, hz: number, density: number) {
    return (log.split ? 4 : Math.PI) * length * hy * hz * density
  }
  add(log: Log, previous?: Section[]) {
    const { position: p, quaternion: q } = log.mesh
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y, p.z)
        .setRotation(q)
        .setLinearDamping(2.4)
        .setAngularDamping(6.7)
        .setCcdEnabled(true),
    )
    this.world.createCollider(
      R.ColliderDesc.ball(0.045).setMass(0).setCollisionGroups(centerGroup),
      body,
    )
    const sections: Section[] = []
    for (let i = 0; i < log.surface.sections.length; i++) {
      const { offset: x, cells, length } = log.surface.span(i, i + 1)
      // Preserve the actual receded faces across the cut, including any
      // asymmetry. Fresh full-radius colliders would kick the pile apart.
      const { hy, hz, y, z, density } = previous?.[i] ?? {
        hy: log.radius * (log.split ? 0.825 : 0.97),
        hz: log.radius * 0.97,
        y: 0,
        z: 0,
        density: 1,
      }
      const collider = this.world.createCollider(
        new R.ColliderDesc(this.box(log, length, hy, hz))
          .setCollisionGroups(woodGroup)
          .setTranslation(x, y, z)
          .setMass(this.mass(log, length, hy, hz, density))
          .setFriction(1.17)
          .setRestitution(0),
        body,
      )
      sections.push({ collider, cells, x, length, hy, hz, y, z, density })
    }
    this.pile.set(log, { body, sections })
    return body
  }
  // Estimate the four faces separately. Lost material on the underside lowers
  // a support, while a burned end shifts the body's center of mass inward.
  private refit() {
    let changed = false
    for (const [log, { body, sections }] of this.pile) {
      let dirty = false
      for (const s of sections) {
        let top = 0,
          bottom = 0,
          front = 0,
          back = 0,
          nt = 0,
          nb = 0,
          nf = 0,
          nr = 0,
          density = 0
        for (const c of s.cells) {
          const { y, z } = c.center
          const wy = y * y,
            wz = z * z
          if (y > 0) {
            top += wy * c.remaining
            nt += wy
          } else {
            bottom += wy * c.remaining
            nb += wy
          }
          if (z > 0) {
            front += wz * c.remaining
            nf += wz
          } else {
            back += wz * c.remaining
            nr += wz
          }
          density += 1 - 0.42 * c.converted - 0.13 * c.loss
        }
        if (!nt || !nb || !nf || !nr) continue
        density /= s.cells.length
        const ry = log.radius * (log.split ? 0.825 : 0.97),
          rz = log.radius * 0.97
        const hy = (top / nt + bottom / nb) * ry * 0.5,
          hz = (front / nf + back / nr) * rz * 0.5
        const y = (top / nt - bottom / nb) * ry * 0.5,
          z = (front / nf - back / nr) * rz * 0.5
        if (
          Math.max(Math.abs(s.hy - hy), Math.abs(s.hz - hz), Math.abs(s.y - y), Math.abs(s.z - z)) <
            0.0012 &&
          Math.abs(s.density - density) < 0.016
        )
          continue
        s.collider.setShape(this.box(log, s.length, hy, hz))
        s.collider.setTranslationWrtParent({ x: s.x, y, z })
        s.collider.setMass(this.mass(log, s.length, hy, hz, density))
        Object.assign(s, { hy, hz, y, z, density })
        dirty = true
      }
      if (dirty) {
        body.recomputeMassPropertiesFromColliders()
        changed = true
      }
    }
    // A sleeping log may have just lost its last contact with a neighbor.
    if (changed) for (const { body } of this.pile.values()) body.wakeUp()
  }
  private sync() {
    for (const [log, { body, sections }] of this.pile) {
      const mesh = log.mesh
      mesh.position.copy(body.translation())
      mesh.quaternion.copy(body.rotation()).normalize()
      const radius = sections.reduce((sum, s) => sum + s.hz, 0) / sections.length
      log.sync(radius)
    }
  }
  advance(dt: number) {
    this.refitClock += dt
    if (this.refitClock >= 0.25) {
      this.refitClock %= 0.25
      this.refit()
    }
    this.accumulator += dt
    if (this.accumulator < step) return
    while (this.accumulator >= step) {
      this.world.step()
      this.accumulator -= step
    }
    this.sync()
  }
  // Sweep down to find clearance only on release. The fall and all subsequent
  // movement take place in the live world, including the impact on the pile.
  drop(log: Log, target: T.Vector3, angle: number): Release | null {
    const shape = this.box(log, log.length, log.radius, log.radius)
    let best: Release | null = null
    let bestScore = Infinity
    // Repeated releases at the same spot should fill nearby gaps before
    // building a narrow, unstable tower.
    const down = new V(0, -1, 0)
    const candidates = [
      [0, 0, angle],
      [-0.26, -0.38, angle + 0.26],
      [0.22, 0.43, angle - 0.32],
      [0.36, -0.49, angle - 0.48],
      [-0.37, 0.46, angle + 0.54],
    ]
    for (const [dx, dz, heading] of candidates) {
      const position = new V(target.x + dx, 6, target.z + dz)
      const local = position.clone().applyAxisAngle(axisY, -yaw)
      if (Math.abs(local.x) > 1.52 || Math.abs(local.z) > 0.79) continue
      const rotation = new T.Quaternion().setFromEuler(
        new T.Euler(0.24 * Math.sin(log.seed * 3.47), heading, -0.08, 'YXZ'),
      )
      const hit = this.world.castShape(position, rotation, down, shape, 0, 6, true, undefined, woodGroup)
      if (!hit) continue
      position.y = 6 - hit.time_of_impact + 0.23
      const score = position.y + 0.34 * Math.hypot(dx, dz)
      if (score < bestScore) {
        best = { position, rotation }
        bestScore = score
      }
      if (dx === 0 && dz === 0) {
        if (position.y < 1.96) break
        const obstacle = hit.collider.parent()
        if (obstacle?.isDynamic()) {
          const axis = new V(1, 0, 0).applyQuaternion(obstacle.rotation())
          const yaw = Math.atan2(-axis.z, axis.x)
          // Try either side of the upper log, roughly parallel to its grain.
          for (const d of [-0.49, 0.49])
            candidates.push([d * Math.sin(yaw), d * Math.cos(yaw), yaw + 0.08])
        }
      }
    }
    return best
  }
  touching(log: Log) {
    const timber = this.pile.get(log)
    if (!timber) return false
    for (const s of timber.sections) {
      let touching = false
      this.world.contactPairsWith(s.collider, (other) => {
        this.world.contactPair(s.collider, other, (manifold) => {
          if (manifold.numSolverContacts() > 0) touching = true
        })
      })
      if (touching) return true
    }
    return false
  }
  fracture(log: Log) {
    const timber = this.pile.get(log)
    if (!timber) throw new Error('Cannot fracture wood outside the hearth')
    const { body, sections } = timber
    const rotation = new T.Quaternion().copy(body.rotation())
    const i = log.surface.breakIndex
    const s = sections[i]
    if (!s) throw new Error('No burned section to detach')
    const survivors: Log[] = []
    for (const [first, end] of [
      [0, i],
      [i + 1, sections.length],
    ]) {
      if (first === end) continue
      const part = log.section(first, end)
      const center = part.mesh.position
      center.applyAxisAngle(axisY, -yaw)
      center.x = T.MathUtils.clamp(center.x, 0.09 - halfWidth, halfWidth - 0.09)
      center.z = T.MathUtils.clamp(center.z, 0.09 - halfDepth, halfDepth - 0.09)
      center.applyAxisAngle(axisY, yaw)
      const child = this.add(part, sections.slice(first, end))
      child.setLinvel(body.velocityAtPoint(child.worldCom()), true)
      child.setAngvel(body.angvel(), true)
      survivors.push(part)
    }
    const p = new V(s.x, s.y, s.z).applyQuaternion(rotation).add(log.mesh.position)
    // Overhanging ends crumble back over the lip. Starting outside the
    // center boundary would leave the fragment on the wrong side of it.
    p.applyAxisAngle(axisY, -yaw)
    p.x = T.MathUtils.clamp(p.x, 0.17 - halfWidth, halfWidth - 0.17)
    p.z = T.MathUtils.clamp(p.z, 0.17 - halfDepth, halfDepth - 0.17)
    p.applyAxisAngle(axisY, yaw)
    const velocity = body.velocityAtPoint(p)
    const spin = body.angvel()
    const phase = s.cells[0].phase + log.seed * 1.71
    const heat = s.cells.reduce((sum, c) => sum + c.temperature, 0) / s.cells.length
    // Keep the four outer faces of the detached chunk in its local frame.
    // The broken ends expose the hot core, but the bark keeps its burn history.
    const faces = [0, 0, 0, 0]
    const weights = [0, 0, 0, 0]
    for (const c of s.cells) {
      const { y, z } = c.center
      const face = Math.abs(y) > Math.abs(z) ? (y > 0 ? 0 : 1) : z > 0 ? 2 : 3
      faces[face] += c.converted
      weights[face]++
    }
    for (let i = 0; i < 4; i++) faces[i] /= Math.max(1, weights[i])
    const size = new V(
      s.length * (0.39 + 0.074 * Math.sin(phase * 3)),
      s.hy * (0.89 + 0.084 * Math.sin(phase)),
      s.hz * (0.88 + 0.09 * Math.cos(phase)),
    )
    const orientation = rotation
      .clone()
      .multiply(
        new T.Quaternion().setFromEuler(
          new T.Euler(0.21 * Math.cos(phase), 0.34 * Math.sin(phase * 1.7), 0.135 * Math.cos(phase * 2)),
        ),
      )
    const fragment = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y, p.z)
        .setRotation(orientation)
        .setLinvel(
          velocity.x + 0.106 * Math.cos(phase),
          velocity.y,
          velocity.z + 0.101 * Math.sin(phase),
        )
        .setAngvel(
          new V(
            spin.x + Math.sin(phase) * 1.61,
            spin.y + 0.94 * Math.cos(phase),
            spin.z + 1.12 * Math.sin(phase * 2),
          ),
        )
        .setLinearDamping(0.86)
        .setAngularDamping(1.87)
        .setCcdEnabled(true),
    )
    const collider = this.world.createCollider(
      R.ColliderDesc.cuboid(size.x, size.y, size.z)
        .setDensity(s.collider.mass() / (8 * size.x * size.y * size.z))
        .setFriction(0.68)
        .setRestitution(0.035)
        .setCollisionGroups(woodGroup),
      fragment,
    )
    this.world.createCollider(
      R.ColliderDesc.ball(0.032).setMass(0).setCollisionGroups(centerGroup),
      fragment,
    )
    const piece = {
      body: fragment,
      collider,
      size,
      phase,
      heat,
      faces,
      age: 0,
      lifetime: 27 + 93 * (size.y + size.z) + 9 * Math.sin(phase),
      stage: 0,
    }
    this.remove(log)
    for (const entry of this.pile.values()) entry.body.wakeUp()
    return { piece, survivors }
  }
  remove(log: Log) {
    const timber = this.pile.get(log)
    if (!timber) return
    this.world.removeRigidBody(timber.body)
    this.pile.delete(log)
  }
}
