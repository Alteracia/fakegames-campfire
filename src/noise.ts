import * as T from 'three'

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

const smooth = (x: number) => x * x * (3 - 2 * x)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (x: number) => Math.min(1, Math.max(0, x))

// Periodic, independent channels for displacement, turbulence and fine detail.
export function windField() {
  const size = 64,
    rng = random(126)
  const data = new Uint8Array(size ** 3 * 4)
  for (let channel = 0; channel < 4; channel++) {
    const n = [8, 8, 16, 32][channel],
      m = n - 1
    const lattice = Float32Array.from({ length: n ** 3 }, rng)
    const get = (x: number, y: number, z: number) => lattice[(x & m) + n * ((y & m) + n * (z & m))]
    for (let i = 0; i < size ** 3; i++) {
      const fx = ((i % 64) * n) / 64,
        fy = (((i >> 6) % 64) * n) / 64,
        fz = ((i >> 12) * n) / 64
      const x = fx | 0,
        y = fy | 0,
        z = fz | 0
      const a = smooth(fx - x),
        b = smooth(fy - y),
        c = smooth(fz - z)
      const plane = (k: number) =>
        mix(mix(get(x, y, k), get(x + 1, y, k), a), mix(get(x, y + 1, k), get(x + 1, y + 1, k), a), b)
      data[i * 4 + channel] = 255 * mix(plane(z), plane(z + 1), c)
    }
  }
  const map = new T.Data3DTexture(data, size, size, size)
  map.format = T.RGBAFormat
  map.wrapS = map.wrapT = map.wrapR = T.RepeatWrapping
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Bark relief, split grain, charcoal fissures and fine grit packed into one atlas.
export function woodField() {
  const size = 1024,
    rng = random(914)
  const values = Float32Array.from({ length: 65536 }, rng)
  const hash = (x: number, y: number) => values[(x * 397 + y * 1723) & 65535]
  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y),
      a = smooth(x - i)
    return mix(
      mix(hash(i, j), hash(i + 1, j), a),
      mix(hash(i, j + 1), hash(i + 1, j + 1), a),
      smooth(y - j),
    )
  }
  function cells(x: number, y: number) {
    const ix = Math.floor(x),
      iy = Math.floor(y)
    let d = 10,
      next = 10
    for (let i = ix - 1; i <= ix + 1; i++)
      for (let j = iy - 1; j <= iy + 1; j++) {
        const dx = x - i - hash(i, j),
          dy = y - j - hash(j + 87, i)
        const r = dx * dx + dy * dy
        if (r < d) {
          next = d
          d = r
        } else if (r < next) next = r
      }
    return Math.sqrt(next) - Math.sqrt(d)
  }
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const u = (i % size) / size,
      v = (i >> 10) / size
    const coarse = noise(6 * u, 10 * v),
      fine = noise(74 * u, 130 * v),
      grit = rng()
    const y = v + 0.034 * coarse + 0.007 * noise(22 * u, 41 * v) + 0.002 * fine
    const a = noise(u * 10, y * 65),
      b = noise(u * 49, y * 263),
      c = noise(u * 160, y * 500)
    const groove = cells(u * 13 + fine * 0.21, y * 30)
    const fissure = cells(u * 25 + fine * 0.4, y * 37 + grit * 0.08)
    data[i * 4] =
      255 * clamp(0.24 * a + 0.22 * b + 0.13 * c + 0.29 * Math.pow(groove, 0.28) + 0.12 * grit)
    data[i * 4 + 1] =
      255 * clamp(0.4 * noise(3 * u, (v + coarse * 0.009) * 165) + 0.27 * b + 0.19 * c + 0.14 * grit)
    data[i * 4 + 2] = 255 * clamp(fissure * 4)
    data[i * 4 + 3] = 255 * (0.45 * fine + 0.35 * grit + 0.2 * coarse)
  }
  const map = new T.DataTexture(data, size, size)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.wrapS = map.wrapT = T.MirroredRepeatWrapping
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}
