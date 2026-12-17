import { test, expect } from '@playwright/test'

test('sleeping stack responds to uneven support loss without a new drop', async ({ page }) => {
  await page.goto('/?check')
  await page.waitForFunction(() => window.camp)
  const { start, idle, falling, settled } = await page.evaluate(() => {
    // Step physics alone to separate support loss from ignition and impacts.
    const { logs, input } = window.camp
    const { hearth } = input
    const left = logs[2],
      right = logs[7],
      top = logs[8]
    const read = () => ({
      y: top.mesh.position.y,
      tilt: top.mesh.quaternion.z,
      mass: hearth.pile.get(left).body.mass(),
      touching: hearth.touching(top),
    })
    hearth.advance(8)
    const start = read()
    hearth.advance(6)
    const idle = read()
    for (const log of [left, right]) {
      for (const cell of log.surface.cells) {
        cell.remaining = log === left ? 0.47 : 0.74
        cell.converted = 1
        cell.loss = 1
      }
    }
    hearth.advance(0.25)
    const falling = read()
    hearth.advance(6)
    return { start, idle, falling, settled: read() }
  })
  expect(Math.abs(idle.y - start.y)).toBeLessThan(0.015)
  expect(settled.mass).toBeLessThan(start.mass * 0.5)
  expect(falling.y).toBeLessThan(idle.y)
  expect(settled.y).toBeLessThan(idle.y - 0.05)
  expect(Math.abs(settled.tilt - idle.tilt)).toBeGreaterThan(0.01)
  expect(settled.touching).toBe(true)
})

test('a local burn-through frees only the failing section and leaves two burning supports', async ({
  page,
}) => {
  await page.goto('/?check')
  await page.waitForFunction(() => window.camp)
  const result = await page.evaluate(() => {
    const { logs, input, advance, embers, draw } = window.camp
    const { hearth } = input
    const beam = logs[8]
    const timber = hearth.pile.get(beam)
    const failed = Math.floor(timber.sections.length / 2)
    const cut = timber.sections[failed]
    // Isolate a cross-section at failure while the two ends are still burning.
    for (const c of beam.surface.cells) {
      c.temperature = 0.8
      c.contact = 0.9
      c.converted = 0.45
      c.loss = 0.1
    }
    for (const c of cut.cells) {
      c.converted = 1
      c.loss = 0.88
    }
    const { x, y, z } = timber.body.translation()
    timber.body.setTranslation({ x, y: y + 0.68, z }, true)
    hearth.advance(0.025)
    // Measure after thermal erosion, immediately before the fracture itself.
    beam.surface.advance(0.125, { sample: () => 0 })
    hearth.refit()
    const mass = timber.body.mass()
    const oldUV = beam.mesh.geometry.getAttribute('uv')
    const uvs = new Map(beam.surface.cells.map((c) => [c.phase, oldUV.getX(c.index * 17)]))
    advance(0)
    const parts = logs.filter((l) => l.source === beam.source)
    const coal = embers.pieces[0]
    const bodies = parts.map((l) => hearth.pile.get(l).body)
    const expected = beam.mesh.position
      .clone()
      .set(cut.x, cut.y, cut.z)
      .applyQuaternion(beam.mesh.quaternion)
      .add(beam.mesh.position)
    const initial = {
      sections: parts.map((l) => l.surface.sections.length),
      expected: [failed, timber.sections.length - failed - 1],
      coals: embers.pieces.length,
      atBreak: expected.distanceTo(coal.body.translation()),
      oldGone: !hearth.pile.has(beam) && !beam.mesh.parent,
      count: parts.reduce((sum, l) => sum + l.surface.cells.length, 0) + cut.cells.length,
      original: beam.surface.cells.length,
      unique: new Set(bodies.map((b) => b.handle)).size,
      massRatio: (bodies.reduce((sum, b) => sum + b.mass(), 0) + coal.body.mass()) / mass,
      preserved: parts.every((l) =>
        l.surface.cells.every(
          (c) =>
            c.temperature > 0.65 &&
            c.converted >= 0.45 &&
            c.loss >= 0.1 &&
            c.loss < 0.11 &&
            l.mesh.geometry.getAttribute('uv').getX(17 * c.index) === uvs.get(c.phase),
        ),
      ),
      active: parts.every((l) => l.surface.emitters.length > 0),
    }
    const heights = parts.map((l) => l.mesh.position.y)
    const before = parts.map((l) => ({ loss: l.surface.loss, conversion: l.surface.conversion }))
    for (let i = 0; i < 24; i++) advance(0.125)
    const falls = parts.map((l, i) => heights[i] - l.mesh.position.y)
    const burning = parts.every(
      (l, i) =>
        l.surface.loss > before[i].loss &&
        l.surface.conversion > before[i].conversion &&
        hearth.pile.has(l),
    )
    // Now consume just the outside tip of one remnant.
    const tip = hearth.pile.get(parts[0]).sections[0]
    for (const c of tip.cells) {
      const sheltered = c.center.y > Math.abs(c.center.z)
      c.converted = sheltered ? 0 : 1
      c.loss = sheltered ? 0 : 0.94
      c.contact = sheltered ? 0 : 1
    }
    draw(0.125)
    return {
      initial,
      falls,
      burning,
      coals: embers.pieces.length,
      tipFaces: embers.pieces[1]?.faces,
      untouched: logs.includes(parts[1]) && hearth.pile.get(parts[1]).body === bodies[1],
      shortened: logs.some(
        (l) =>
          l.source === beam.source &&
          l !== parts[1] &&
          Math.abs(l.length + tip.length - parts[0].length) < 1e-6,
      ),
    }
  })
  expect(result.initial.sections).toEqual(result.initial.expected)
  expect(result.initial.coals).toBe(1)
  expect(result.initial.atBreak).toBeLessThan(0.001)
  expect(result.initial.oldGone).toBe(true)
  expect(result.initial.count).toBe(result.initial.original)
  expect(result.initial.unique).toBe(2)
  expect(result.initial.massRatio).toBeCloseTo(1, 4)
  expect(result.initial.preserved && result.initial.active).toBe(true)
  expect(Math.min(...result.falls)).toBeGreaterThan(0.1)
  expect(result.burning).toBe(true)
  expect(result.coals).toBe(2)
  expect(result.tipFaces[0]).toBeLessThan(0.01)
  expect(result.tipFaces[1]).toBeGreaterThan(0.99)
  expect(result.untouched && result.shortened).toBe(true)
})
