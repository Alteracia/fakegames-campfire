import * as T from 'three'
import { random } from './noise'
import type { Gas } from './combustion'

const V = T.Vector3
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const ramp = (x: number, a: number, b: number) => clamp((x - a) / (b - a))

// Each stave is broken into angular wedges with a shared unburnt boundary.
// The outer 8-point ring, crown and recessed ring have independent positions
// so longitudinal splits open before cross cuts and expose real side walls.
class Cell {
  world = new V()
  normal = new V()
  center = new V()
  // Filtered surface appearance only. Physical damage remains local.
  shade = new V()
  incident = 0
  contact = 0
  temperature = 0
  converted = 0
  loss = 0
  flame = 0
  remaining = 1
  next = 0
  shed = false
  readonly fracture: number
  constructor(
    public index: number,
    public phase: number,
    public density: number,
    public corners: T.Vector3[],
  ) {
    this.fracture = 0.53 + 0.36 * (0.5 + 0.5 * Math.sin(phase * 13))
    for (const p of corners) this.center.addScaledVector(p, 1 / 8)
  }
}

const perimeter = [
  [0, 0],
  [0, 1],
  [0, 2],
  [1, 2],
  [2, 2],
  [2, 1],
  [2, 0],
  [1, 0],
]

const radialSteps = 5
// Cut faces share the moving outline of the bark but have their own exposure.
class CutPoint {
  contact = 0
  temperature = 0
  scorch = 0
  loss = 0
  constructor(
    public rim: number,
    public fraction: number,
    public direction: number,
  ) {}
}

export class Surface {
  ignition = 0
  warmed = 0
  conversion = 0
  loss = 0
  breakIndex = -1
  private settleTime = 0
  readonly sourceLength: number
  private originX = 0
  readonly sections: { start: number; end: number; strength: number }[]
  starter = false
  geometry = new T.BufferGeometry()
  cells: Cell[] = []
  emitters: Cell[] = []
  underside: Cell[] = []
  private sides: number
  private bands: number
  private positions: T.BufferAttribute
  private thermal: T.BufferAttribute
  private origin = new V()
  private rotation = new T.Quaternion()
  private previous: Cell[] = []
  private cuts: CutPoint[] = []
  private probe = new V()
  constructor(
    private length: number,
    private radius: number,
    seed: number,
    split: boolean,
    from?: { parent: Surface; first: number; end: number; offset: number },
  ) {
    if (from) {
      // Transfer complete rings, preserving their heat, cracks and original
      // texture coordinates. Corners are shared across adjacent rings.
      const { parent, first, end, offset } = from
      const begin = parent.sections[first].start
      const finish = parent.sections[end - 1].end
      this.bands = finish - begin
      this.sides = parent.sides
      this.sourceLength = parent.sourceLength
      this.originX = parent.originX + offset
      this.sections = parent.sections
        .slice(first, end)
        .map((s) => ({ ...s, start: s.start - begin, end: s.end - begin }))
      this.starter = parent.starter
      this.ignition = parent.ignition
      this.warmed = parent.warmed
      this.cells = parent.cells.slice(begin * this.sides, finish * this.sides)
      for (const [index, c] of this.cells.entries()) {
        c.index = index
        c.center.x -= offset
        c.corners = c.corners.map((p) => new V(p.x - offset, p.y, p.z))
      }
      this.previous = parent.emitters.filter((c) => this.cells.includes(c))
      this.selectEmitters()
      this.settleTime = 1.2
      this.measure(0)
    } else {
      const cellSize = split ? Math.max(0.085, radius * 0.81) : Math.max(0.093, radius * 0.58)
      this.bands = Math.max(6, Math.round(length / cellSize))
      this.sides = split ? 8 : Math.max(10, Math.round((6.28 * radius) / cellSize))
      this.sourceLength = length
      this.grow(length, radius, seed, split, cellSize)
      const count = Math.ceil(length / 0.32)
      this.sections = Array.from({ length: count }, (_, i) => ({
        start: Math.round((i * this.bands) / count),
        end: Math.round(((i + 1) * this.bands) / count),
        strength: 0.605 + 0.061 * Math.sin(seed * 5.27 + i * 2.35),
      }))
    }
    const indices: number[] = [],
      uv: number[] = [],
      edge: number[] = []
    for (const cell of this.cells) {
      const { corners } = cell
      const k = cell.index * 17
      const j = cell.index % this.sides
      for (let m = 0; m < 8; m++) {
        const next = (m + 1) % 8
        indices.push(k + 8, k + m, k + next)
        // A continuous cross section replaces the individual wedge walls.
        if (
          (cell.index < this.sides && m < 2) ||
          (cell.index >= this.cells.length - this.sides && (m === 4 || m === 5))
        )
          continue
        indices.push(k + m, k + 9 + m, k + next, k + next, k + 9 + m, k + 9 + next)
      }
      // The deep core closes the gaps between blocks, including the end grain.
      for (let m = 1; m < 7; m++) indices.push(k + 9, k + 9 + m, k + 10 + m)
      for (let m = 0; m < 17; m++) {
        const [a, b] = m === 8 ? [1, 1] : perimeter[m % 9]
        const coord = m === 8 ? cell.center : corners[m % 9]
        uv.push((coord.x + this.originX) / this.sourceLength + 0.5, (j + b * 0.5) / this.sides)
        edge.push(Math.abs(b - 1), Math.abs(a - 1), m >= 9 ? 1 : 0)
      }
    }
    const circumference = 2 * this.sides
    for (const direction of [-1, 1]) {
      const left = direction < 0
      const inherited = from && (left ? from.first === 0 : from.end === from.parent.sections.length)
      const center = uv.length / 2
      const start = left ? 0 : this.cells.length - this.sides
      for (let ring = 0; ring <= radialSteps; ring++) {
        const f = ring / radialSteps
        for (let i = 0; i < (ring ? circumference : 1); i++) {
          const c = this.cells[start + Math.floor(i / 2)]
          const j = left ? i % 2 : 6 - (i % 2)
          const corner = c.corners[j]
          const scale = ((split ? 0.28 : 0.423) * f) / radius
          uv.push(0.5 + corner.z * scale, 0.5 - corner.y * scale)
          edge.push(0, 0, left ? 2 : 3)
          const point = new CutPoint(17 * c.index + j, f, direction)
          if (from && inherited) {
            const old = from.parent.cuts[this.cuts.length]
            point.temperature = old.temperature
            point.contact = old.contact
            point.scorch = old.scorch
            point.loss = old.loss
          } else if (from) {
            // Fresh breaks retain damage near the burned perimeter.
            point.scorch = c.converted * f * f
            point.loss = c.loss * f * f
          }
          this.cuts.push(point)
          if (!ring) continue
          const a = center + 1 + (ring - 1) * circumference + i
          const b = i === circumference - 1 ? a + 1 - circumference : a + 1
          if (ring === 1) indices.push(center, a, b)
          else indices.push(a - circumference, a, b, b, b - circumference, a - circumference)
        }
      }
    }
    const count = uv.length / 2
    this.positions = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage)
    this.thermal = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage)
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('thermal', this.thermal)
    this.geometry.setAttribute('rim', new T.Float32BufferAttribute(edge, 3))
    this.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    this.geometry.setIndex(indices)
    this.geometry.boundingSphere = new T.Sphere(new V(), length * 0.5 + radius)
    this.rebuild()
  }
  private grow(length: number, radius: number, seed: number, split: boolean, cellSize: number) {
    const rng = random(seed * 7436)
    const bands = this.bands
    const sides = this.sides
    const ridge = Array.from({ length: sides * 2 }, () => rng() * 0.075)
    const points: T.Vector3[][] = []
    for (let i = 0; i <= bands * 2; i++) {
      const row: T.Vector3[] = []
      for (let j = 0; j < sides * 2; j++) {
        const s = j / (sides * 2),
          u = i / (bands * 2),
          a = 2 * Math.PI * s
        const edge = i === 0 || i === bands * 2
        const stagger = 0.166 * Math.sin(7 * a + 0.54 * i + seed) + 0.135 * Math.sin(2 * a + 0.94 * i)
        const x =
          length * (u - 0.5) + cellSize * (edge ? 0.04 * (rng() - 0.5) : stagger + 0.3 * (rng() - 0.5))
        let y: number, z: number
        if (split) {
          // Equal subdivisions of the four flat faces of the kindling.
          const side = Math.floor(s * 4),
            v = (s * 4 - side) * 2 - 1
          y = [1, -v, -1, v][side] * 0.825
          z = [v, 1, -v, -1][side]
          if (j % 4 !== 0) {
            const warp = 0.048 * Math.sin(u * 6 + a) + 0.051 * (rng() - 0.5)
            if (side % 2) y += warp
            else z += warp
          }
          y += 0.037 * Math.sin(5 * u + seed)
        } else {
          const theta =
            a +
            0.058 * Math.sin(u * 6 + seed + 2 * a) +
            0.051 * Math.sin(u * 15 + 4 * a) +
            0.083 * (rng() - 0.5)
          const r =
            0.906 +
            0.043 * Math.cos(a * 3 + u * 4) +
            0.036 * Math.sin(a * 7 - u * 2) +
            ridge[j] +
            rng() * 0.038 +
            0.04 * u
          y = Math.cos(theta) * r + 0.06 * Math.sin(5 * u)
          z = Math.sin(theta) * r
        }
        row.push(new V(x, y * radius, z * radius))
      }
      points.push(row)
    }
    for (let i = 0; i < bands; i++)
      for (let j = 0; j < sides; j++) {
        const corners = perimeter.map(([a, b]) => points[2 * i + a][(2 * j + b) % (2 * sides)])
        this.cells.push(new Cell(this.cells.length, rng() * 23, 0.76 + rng() * 0.51, corners))
      }
  }

  span(first: number, end: number) {
    const pitch = this.length / this.bands
    const a = this.sections[first].start,
      b = this.sections[end - 1].end
    return {
      offset: (a + b) * 0.5 * pitch - this.length * 0.5,
      length: (b - a) * pitch,
      cells: this.cells.slice(a * this.sides, b * this.sides),
    }
  }
  slice(first: number, end: number, seed: number, split: boolean) {
    const { length, offset } = this.span(first, end)
    return new Surface(length, this.radius, seed, split, { parent: this, first, end, offset })
  }
  place(mesh: T.Object3D) {
    this.origin.copy(mesh.position)
    this.rotation.copy(mesh.quaternion)
    for (const c of this.cells) {
      c.normal.set(0, c.center.y, c.center.z).normalize().applyQuaternion(this.rotation)
      this.locate(c)
    }
  }
  private locate(c: Cell) {
    c.world.copy(c.center)
    c.world.y *= c.remaining
    c.world.z *= c.remaining
    c.world.applyQuaternion(this.rotation).add(this.origin)
  }
  advance(dt: number, gas: Gas) {
    this.warmed = clamp(this.warmed + (dt * (gas.bedHeat ?? 0)) / 18)
    const cells = this.cells,
      sides = this.sides
    for (const c of cells) {
      const p = c.world,
        n = c.normal,
        k = c.index
      // Integrate exposure just outside the receding face, with faster
      // conduction along fibers than around the circumference.
      const flux = gas.sample(p.x + n.x * 0.047, p.y + n.y * 0.047, p.z + n.z * 0.047)
      // Only flame at the outside of this face can scorch it. Average over
      // the flicker, then let the contact fade as the wood rolls away.
      c.contact += (ramp(flux, 0.14, 0.51) - c.contact) * (1 - Math.exp(-dt / 0.8))
      const j = k % sides
      const t = c.temperature
      const along = (cells[k - sides]?.temperature ?? t) + (cells[k + sides]?.temperature ?? t) - 2 * t
      const across =
        cells[k + (j === 0 ? sides - 1 : -1)].temperature +
        cells[k + (j === sides - 1 ? 1 - sides : 1)].temperature -
        2 * t
      // Indirect heat can warm a shaded face without igniting it.
      const distance = (p.x + 0.31) ** 2 + (p.y - 0.38) ** 2 + p.z ** 2
      const bed = (gas.bedHeat ?? 0) * (0.021 + 0.052 / (1 + distance * 3.3))
      const reaction =
        ramp(t, 0.28, 0.63) *
        ramp(c.converted, 0.012, 0.12) *
        (1 - 0.66 * c.loss) *
        ramp(c.contact, 0.025, 0.27)
      const influx = 1.48 * flux + 0.11 * c.incident + bed + 0.23 * reaction
      const cooling = 0.099 + 0.068 * c.loss
      c.next = clamp(
        t + dt * (((1 - t) * influx) / c.density + 0.21 * along + 0.078 * across - cooling * t),
      )
    }
    this.previous = this.emitters
    this.emitters = []
    for (const c of cells) {
      const t = (c.temperature = c.next)
      const exposure = ramp(c.contact, 0.095, 0.46)
      const rate =
        (exposure * (ramp(t, 0.315, 0.79) + 0.12 * ramp(c.converted, 0.2, 0.9) * ramp(t, 0.29, 0.45))) /
        c.density
      c.converted = clamp(c.converted + dt * rate * 0.027)
      c.loss = clamp(
        c.loss + dt * rate * ramp(c.converted, 0.27, 0.87) * 0.0105 * Math.min(1.4, 0.175 / this.radius),
      )
      const erosion = 1 - 0.092 * c.converted - c.loss * (0.295 + 0.074 * Math.sin(c.phase))
      const flake = ramp(c.loss, c.fracture - 0.015, c.fracture + 0.035)
      c.remaining = erosion * (1 - flake * (0.257 + 0.088 * Math.sin(c.phase)))
      // Volatiles peak after ignition. Depleted charcoal still glows, but
      // can no longer feed a tall flame.
      c.flame =
        exposure * ramp(t, 0.49, 0.82) * ramp(c.converted, 0.07, 0.29) * (1 - ramp(c.loss, 0.08, 0.68))
      this.locate(c)
      c.shed = c.loss > c.fracture
    }
    this.measure(dt)
    this.selectEmitters()
    this.rebuild(dt, gas)
  }
  private selectEmitters() {
    // Merge nearby gas outlets. Keep at most two separated sources per log.
    for (let pass = 0; pass < 2; pass++) {
      let strongest: Cell | undefined
      for (const c of this.cells) {
        if (c.flame < 0.08 || (pass === 1 && c.world.distanceToSquared(this.emitters[0].world) < 0.37))
          continue
        if (!strongest || this.score(c) > this.score(strongest)) strongest = c
      }
      if (!strongest) break
      this.emitters.push(strongest)
    }
  }
  // A local failure needs a weakened ring and some loss in the wood
  // immediately around it. Intact ends elsewhere do not delay the break.
  private measure(dt: number) {
    this.settleTime = Math.max(0, this.settleTime - dt)
    this.breakIndex = -1
    this.underside.length = 0
    let converted = 0,
      loss = 0,
      lit = 0,
      worst = 0
    for (const [index, s] of this.sections.entries()) {
      let lowest: Cell | undefined
      let low = Infinity
      let peak = 0,
        total = 0
      for (let ring = s.start; ring < s.end; ring++) {
        let damage = 0,
          deepest = 0
        for (let j = 0; j < this.sides; j++) {
          const c = this.cells[ring * this.sides + j]
          // A flame follows a notch into the receding underside. Rank by
          // the original face so erosion alone doesn't move the flame to
          // the next patch. Rolling the wood still exposes a different side.
          const height =
            c.world.y + c.normal.y * (0.047 + this.radius * (1 - c.remaining)) - 0.026 * c.contact
          if (height < low && Math.abs(c.world.x) < 2.44 && Math.abs(c.world.z) < 1.68) {
            low = height
            lowest = c
          }
          if (c.temperature > 0.5 && c.converted > 0.072) lit++
          converted += c.converted
          loss += c.loss
          damage += c.loss * c.loss
          deepest = Math.max(deepest, c.loss)
        }
        // A deep notch can sever the load-bearing fibers from one side
        // while the bark opposite it is still intact.
        const notch = Math.max(
          0.57 * Math.sqrt(damage / this.sides) + 0.43 * deepest,
          0.93 * deepest ** 4,
        )
        total += notch
        peak = Math.max(peak, notch)
      }
      const failure = 0.65 * peak + (0.35 * total) / (s.end - s.start) - s.strength
      if (lowest) this.underside.push(lowest)
      if (!this.settleTime && failure > worst) {
        worst = failure
        this.breakIndex = index
      }
    }
    this.conversion = converted / this.cells.length
    this.loss = loss / this.cells.length
    const burning = clamp(lit / (this.cells.length * 0.14))
    this.ignition += (burning - this.ignition) * (1 - Math.exp(-dt / 3.2))
  }
  private score(c: Cell) {
    return (
      c.flame *
      ((this.previous.includes(c) ? 1.21 : 1) +
        0.14 * c.normal.y +
        0.16 * c.normal.z +
        0.13 * Math.cos(c.phase))
    )
  }
  private rebuild(dt = 0, gas?: Gas) {
    const size = this.length / this.bands
    // Soften the burn front along the fibers first. Keep the actual heat
    // localized, and clamp to the new ends after each fracture.
    const { cells, sides } = this
    for (const c of cells) {
      const left = cells[c.index - sides] ?? c
      const right = cells[c.index + sides] ?? c
      c.shade.set(
        c.temperature * ramp(c.contact, 0.008, 0.18),
        0.64 * c.converted + 0.18 * (left.converted + right.converted),
        c.loss,
      )
    }
    for (const c of this.cells) {
      const k = c.index * 17
      const split =
        ramp(c.converted, 0.12, 0.66) * (0.055 + 0.076 * c.loss) * (0.94 + 0.44 * Math.sin(c.phase * 7))
      const cross =
        ramp(c.converted, 0.49, 1) * (0.041 + 0.077 * c.loss) * (0.89 + 0.41 * Math.cos(c.phase * 3))
      const a = c.center
      const end1 = c.index < this.sides,
        end2 = c.index >= this.cells.length - this.sides
      const r = c.remaining
      const bend = c.loss * 0.133 * Math.cos(c.phase * 5)
      const side = c.index % sides
      for (let j = 0; j < 8; j++) {
        const b = c.corners[j]
        // The rim vertices are duplicated for the opening cracks. Give
        // both sides of each seam the same interpolated burn values.
        const [u, v] = perimeter[j]
        const along = (u - 1) * sides
        const around = ((side + v - 1 + sides) % sides) - side
        const l = cells[c.index + along] ?? c
        const w = cells[c.index + around]
        const d = cells[c.index + along + around] ?? w
        const heat = (c.shade.x + l.shade.x + w.shade.x + d.shade.x) * 0.25
        const scorch = (c.shade.y + l.shade.y + w.shade.y + d.shade.y) * 0.25
        const loss = (c.loss + l.loss + w.loss + d.loss) * 0.25
        this.thermal.setXYZ(k + j, heat, scorch, loss)
        this.thermal.setXYZ(k + 9 + j, heat, scorch, loss)
        const cap = (end1 && j <= 2) || (end2 && j >= 4 && j <= 6)
        const rim = (r + l.remaining + w.remaining + d.remaining) * 0.25
        const lift =
          (r + (rim - r) * 0.84 * (1 - ramp(loss, 0.14, 0.56))) * (1 + (bend * (b.x - a.x)) / size)
        const x = b.x + (a.x - b.x) * cross
        const y = b.y + (a.y - b.y) * split
        const z = b.z + (a.z - b.z) * split
        this.positions.setXYZ(k + j, x, y * lift, z * lift)
        const inside = cap ? 0 : 0.288
        this.positions.setXYZ(k + 9 + j, b.x, b.y * inside, b.z * inside)
      }
      const crown = r * (1 + 0.045 * Math.sin(c.phase) * c.converted)
      this.positions.setXYZ(k + 8, a.x, a.y * crown, a.z * crown)
      this.thermal.setXYZ(k + 8, c.shade.x, c.shade.y, c.shade.z)
    }
    let index = cells.length * 17
    for (const cut of this.cuts) {
      const { rim, fraction: f, direction } = cut
      const x = T.MathUtils.lerp(direction * this.length * 0.5, this.positions.getX(rim), f)
      const y = this.positions.getY(rim) * f,
        z = this.positions.getZ(rim) * f
      if (gas) {
        const p = this.probe
          .set(x + 0.047 * direction, y, z)
          .applyQuaternion(this.rotation)
          .add(this.origin)
        const flux = gas.sample(p.x, p.y, p.z)
        cut.contact += (ramp(flux, 0.14, 0.51) - cut.contact) * (1 - Math.exp(-dt / 0.8))
        cut.temperature = clamp(
          cut.temperature + dt * ((1 - cut.temperature) * 1.48 * flux - 0.12 * cut.temperature),
        )
        const burn = dt * ramp(cut.contact, 0.095, 0.46) * ramp(cut.temperature, 0.315, 0.79)
        cut.scorch = clamp(cut.scorch + 0.031 * burn)
        cut.loss = clamp(cut.loss + 0.012 * burn * ramp(cut.scorch, 0.3, 0.85))
      }
      const lip = f ** 6
      const loss = Math.max(cut.loss, lip * this.thermal.getZ(rim))
      this.positions.setXYZ(index, x - direction * this.radius * 0.19 * loss * (1 - f), y, z)
      this.thermal.setXYZ(
        index++,
        Math.max(cut.temperature * ramp(cut.contact, 0.008, 0.18), lip * this.thermal.getX(rim)),
        Math.max(cut.scorch, lip * this.thermal.getY(rim)),
        loss,
      )
    }
    this.positions.needsUpdate = this.thermal.needsUpdate = true
  }
}
