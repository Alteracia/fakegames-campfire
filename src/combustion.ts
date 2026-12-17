import * as T from 'three'
import type { Log } from './wood'

// A shared coarse gas volume. X is contiguous, then Z, then height.
// The fragment shader interpolates two successive fields and resolves
// turbulent detail at display rate. Wood samples the same moving envelopes.
const width = 80,
  depth = 56,
  height = 80,
  layer = width * depth,
  scale = 16
export const gasPeriod = 1 / 24
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const base = [
  [-1.16, 0.22, 0.07, 3.29, 0.239],
  [-0.65, 0.26, 0.23, 1.7, 0.201],
  [-0.18, 0.29, 0.042, 1.94, 0.215],
  [0.32, 0.29, 0.145, 1.57, 0.129],
  [-0.91, 0.37, 0.52, 1.21, 0.167],
  [-0.29, 0.29, 0.53, 1.14, 0.167],
  [0.08, 0.49, 0.61, 1.64, 0.102],
]
function volume() {
  const map = new T.Data3DTexture(new Uint8Array(layer * height), width, depth, height)
  map.format = T.RedFormat
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
export class Gas {
  previous = { value: volume() }
  current = { value: volume() }
  blend = { value: 0 }
  count = 0
  intensity = 0.96
  bedHeat = 1
  airflow = 1
  private drift = new T.Vector2()
  private energy(logs: Log[], dt: number) {
    let active = 0,
      fresh = 0,
      unspent = 0,
      x = 0,
      z = 0,
      equivalentLogs = 0
    for (const log of logs) {
      const s = log.surface
      // Apportion the original fuel weight by surviving length so a break
      // can't manufacture more fuel or obstruct extra airflow.
      const share = log.length / s.sourceLength
      equivalentLogs += share
      const weight = share * Math.pow((s.sourceLength * log.radius ** 2) / 0.05, 0.57)
      const fuel = (1 - 0.31 * s.conversion) * (1 - 0.92 * clamp(s.loss / 0.69))
      active += weight * s.ignition * fuel
      unspent += weight * fuel
      x += log.mesh.position.x * weight * fuel
      z += log.mesh.position.z * weight * fuel
      // Heating and drying ease the initial load even if only the underside
      // is burning. This does not change the surface damage mask.
      if (!s.starter) fresh += weight * (1 - s.ignition) * (1 - s.conversion) * (1 - 0.89 * s.warmed)
    }
    // Once the pile thins, keep the flame roots near the remaining fuel.
    if (unspent > 0) {
      const follow = clamp(1.33 - equivalentLogs / 4)
      const rate = this.bedHeat < 0.01 ? 1 : 1 - Math.exp(-dt / 1.6)
      this.drift.x += ((x / unspent + 0.42) * follow - this.drift.x) * rate
      this.drift.y += ((z / unspent - 0.21) * follow - this.drift.y) * rate
    }
    // Fresh wood restricts the air path. Burning wood produces volatile gas
    // until most of the available fuel has been converted to charcoal.
    this.airflow = 1 / (1 + 0.22 * fresh * fresh)
    const startup = clamp(1 - this.time / 27)
    const target = logs.length
      ? Math.min(2.15, 0.31 * Math.min(1, unspent) + 0.65 * startup + 0.135 * active) * this.airflow
      : 0
    const tau = !logs.length ? 2.45 : target < this.intensity ? 0.84 : 2
    this.intensity += (target - this.intensity) * (1 - Math.exp(-dt / tau))
    this.bedHeat +=
      ((logs.length ? 1 : 0) - this.bedHeat) * (1 - Math.exp(-dt / (logs.length ? 2.6 : 10)))
    if (this.intensity < 0.004 && !logs.length) this.intensity = 0
    if (this.bedHeat < 0.003 && !logs.length) this.bedHeat = 0
  }
  private time = 0
  private remainder = 0
  private thermalTime = 0
  private stamp(x: number, y: number, z: number, r: number, strength: number, depthRadius = r) {
    const data = this.current.value.image.data as Uint8Array
    const a = width * 0.5 + x * scale - 0.5,
      b = depth * 0.5 + z * scale - 0.5
    const radius = r * scale,
      inv = 1 / (radius * radius),
      rz = depthRadius * scale,
      invZ = 1 / (rz * rz)
    const lo = Math.max(0, Math.ceil(a - radius)),
      hi = Math.min(width - 1, Math.floor(a + radius))
    const end = Math.min(depth - 1, Math.floor(b + rz))
    for (let k = Math.max(0, Math.ceil(b - rz)); k <= end; k++) {
      const row = y * layer + k * width
      const center = 1 - (k - b) * (k - b) * invZ
      for (let j = lo; j <= hi; j++) {
        const d = center - (j - a) * (j - a) * inv
        if (d <= 0) continue
        const v = 255 * strength * d
        if (v > data[row + j]) data[row + j] = Math.min(255, v)
      }
    }
  }
  private tongue(x: number, y: number, z: number, h: number, r: number, phase: number, power = 1) {
    const speed = 5.4 + 0.67 * Math.sin(phase * 3.1)
    const t = this.time + 0.047 * Math.sin(this.time * 2.83 + phase)
    const ceiling = Math.min(height, Math.ceil((y + h * 1.68) * scale))
    for (let k = Math.max(0, Math.floor(y * scale)); k < ceiling; k++) {
      const dy = Math.max(0, (k + 0.5) / scale - y),
        u = dy / h
      // Sample the flow at the time it left the wood. Tight necks travel up
      // with the gas, leaving the hot parcel above them to stretch and cool.
      const adv = t - dy / (speed + 0.63 * dy)
      const roll = Math.sin(adv * 15.13 + phase + 1.24 * Math.sin(adv * 6.28 + phase * 2.7))
      const rush = 0.61 * roll + 0.39 * Math.sin(adv * 26.7 + phase * 1.76)
      const stretch = clamp((rush - 0.44) * 2.1)
      const reach = 1.02 + 0.18 * Math.sin(adv * 9.17 + phase * 2.41) + 0.19 * rush + 0.27 * stretch
      const taper = clamp((reach - u + 0.12) * 2.7)
      if (!taper) continue
      const free = clamp((u - 0.17) * 2.25)
      const fold =
        0.64 * Math.sin(adv * 22.71 + phase * 1.54) + 0.36 * Math.sin(adv * 33.03 + phase + 0.82)
      const neck = free * clamp((-fold - 0.52) * 2.73)
      const fade = taper * (1 - neck)
      if (fade < 0.018) continue
      const wind = 0.061 * Math.sin(adv * 8.46) + 0.052 * Math.sin(adv * 4.52 + 1.1)
      const bend = 0.088 * Math.sin(adv * 12.7 + phase) + 0.039 * Math.sin(adv * 19.4 + phase * 3.83)
      const center =
        x +
        dy * (wind + bend - 0.146 * (x - this.drift.x + 0.21) * free) +
        Math.min(0.29 * dy, 0.163) * roll
      const drift = z + Math.min(dy * 0.22, r * 0.76) * Math.sin(adv * 16.27 + phase)
      // A turning sheet is bright and thin viewed edge-on. Its depth
      // stays substantial even when its projected width contracts.
      const widthFactor = clamp(
        0.52 + 0.39 * fold + 0.32 * Math.sin(adv * 11.31 + phase * 3.2) - 0.38 * stretch,
      )
      const size = Math.max(
        0.078,
        r * (1 - free * 0.32) * (1 + free * (1.18 * widthFactor - 0.64)) * (0.33 + 0.67 * fade),
      )
      const thickness = Math.max(0.122, r * (1.03 - 0.28 * free + 0.34 * free * (1 - widthFactor)))
      const heat =
        power * fade * (1 - 0.32 * u) * clamp(0.48 + dy * 6) * (1 + 0.29 * free * (1 - widthFactor))
      this.stamp(center, k, drift, size, heat, thickness)
      // A fold can peel off to either side as a fine secondary ribbon.
      if (h > 1.1 && dy > 0.22) {
        const fork = Math.sin(adv * 13.39 + phase * 2.35 + 0.9 * roll)
        const peel = clamp((Math.abs(fork) - 0.5) * 2) * clamp((dy - 0.22) * 2.2) * clamp((0.92 - u) * 3)
        if (peel > 0.05)
          this.stamp(
            center + (size + 0.32 * free * free) * fork,
            k,
            drift + 0.085,
            Math.max(0.079, r * 0.46 * (1 - 0.49 * u)),
            heat * peel * 0.92,
            Math.max(0.11, thickness * 0.69),
          )
      }
    }
  }
  sample(x: number, y: number, z: number) {
    const a = Math.floor(x * scale + width * 0.5),
      b = Math.floor(z * scale + depth * 0.5),
      c = Math.floor(y * scale)
    if (a < 0 || b < 0 || c < 0 || a >= width || b >= depth || c >= height) return 0
    return (this.current.value.image.data as Uint8Array)[c * layer + b * width + a] / 255
  }
  // Release some of the flow intercepted by solid wood around its perimeter.
  // Read only the incoming field here so the pass cannot recursively ignite a log.
  private wrap(logs: Log[]) {
    for (const log of logs) {
      for (const cell of log.surface.cells) {
        const p = cell.world,
          n = cell.normal
        if (n.y > 0.72) {
          cell.incident = 0
          continue
        }
        // Sample incoming flow near the face. Sampling through the axis
        // mirrored a single tongue onto the far side of the log.
        const d = log.radius * cell.remaining * 0.24
        cell.incident = this.sample(p.x - n.x * d, p.y - n.y * d - 0.065, p.z - n.z * d)
      }
    }
    for (const log of logs) {
      for (const cell of log.surface.cells) {
        if (cell.incident < 0.16) continue
        const p = cell.world,
          n = cell.normal
        const k = Math.floor(p.y * scale)
        if (k < 1 || k >= height - 2) continue
        const heat = cell.incident * 0.61
        const x = p.x + n.x * 0.045,
          z = p.z + n.z * 0.045
        this.stamp(x, k, z, 0.127, heat)
        this.stamp(x, k + 1, z, 0.117, heat * 0.94)
        this.stamp(x, k - 1, z, 0.122, heat * 0.87)
      }
    }
  }
  // Small flames rise from the coals underneath settled wood. They reach
  // the lower bark first and move with the area of fuel above the bed.
  private bedFlames(log: Log) {
    for (const c of log.surface.underside) {
      const { world: p, normal: n, phase } = c
      const x = p.x + n.x * 0.047,
        y = p.y + n.y * 0.047,
        z = p.z + n.z * 0.047
      const heat = this.bedHeat * clamp((0.78 - y) / 0.26)
      if (heat <= 0.1) continue
      const pulse = 0.5 + 0.5 * Math.sin(phase + this.time * 0.68)
      const k = Math.max(1, Math.floor(y * scale))
      const power = heat * (0.69 + 0.25 * pulse)
      this.stamp(x, k, z, 0.113, power)
      this.stamp(x, k + 1, z, 0.094, power * 0.66)
      this.stamp(x, k - 1, z, 0.096, power * 0.71)
    }
  }
  private generate(logs: Log[], impact: T.Vector4) {
    const last = this.previous.value
    this.previous.value = this.current.value
    this.current.value = last
    ;(last.image.data as Uint8Array).fill(0)
    this.energy(logs, gasPeriod)
    const strength = this.intensity
    const heightScale = Math.min(1.36, 0.16 + 0.86 * strength)
    const powerScale = Math.min(1.14, Math.sqrt(strength) * 1.14)
    // Under a heavy load, small flames still escape through gaps at the rim.
    if (this.airflow < 0.87) {
      const leak = clamp((0.9 - this.airflow) * 2) * powerScale
      this.tongue(-0.75, 0.28, 1.08, 0.84, 0.16, 1.6, leak)
      this.tongue(0.15, 0.27, 1.03, 0.68, 0.138, 4.2, leak)
    }
    for (let i = 0; i < base.length && strength > 0; i++) {
      const [x, y, z, h, r] = base[i]
      this.tongue(
        x + this.drift.x,
        y,
        z + this.drift.y,
        Math.min(3.55, h * heightScale),
        r * (0.72 + 0.24 * strength),
        i * 4.77,
        powerScale,
      )
      if (strength > 1.15 && i < 5) {
        this.tongue(
          x + this.drift.x + 0.24,
          y,
          z + this.drift.y + 0.09,
          1.9 * (strength - 0.91),
          r * 0.75,
          i * 3.1 + 2,
          0.84 * clamp((strength - 1.15) * 2.1),
        )
      }
    }
    if (logs.length && impact.w > 0.01)
      this.tongue(
        impact.x,
        impact.y - 0.19,
        impact.z,
        (0.71 * impact.w + 0.21) * this.airflow,
        0.285 * Math.sqrt(impact.w),
        0.78,
        0.78 * this.airflow,
      )
    this.count = 0
    for (const log of logs) {
      for (const cell of log.surface.emitters) {
        const p = cell.world,
          n = cell.normal
        const power = cell.flame * this.airflow * (0.55 + 0.45 * clamp((p.y - 0.27) * 4 + n.y + 0.4))
        this.tongue(
          p.x + 0.065 * n.x,
          p.y - 0.058,
          p.z + 0.065 * n.z,
          0.145 + (0.59 + 0.41 * strength) * power,
          0.087 + 0.059 * power,
          cell.phase,
          (0.32 + 0.51 * power) * Math.sqrt(this.airflow),
        )
        this.count++
      }
    }
    this.wrap(logs)
    for (const log of logs) this.bedFlames(log)
    last.needsUpdate = true
  }
  advance(dt: number, logs: Log[], impact: T.Vector4) {
    this.remainder += dt
    while (this.remainder >= gasPeriod) {
      this.remainder -= gasPeriod
      this.time += gasPeriod
      this.generate(logs, impact)
      this.thermalTime += gasPeriod
      if (this.thermalTime >= 0.12) {
        for (const log of logs) log.surface.advance(this.thermalTime, this)
        this.thermalTime = 0
      }
    }
    this.blend.value = this.remainder / gasPeriod
  }
}
