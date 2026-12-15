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
