import { test, expect } from '@playwright/test'

test('one-sided end scorching survives fracture and stops glowing when cool', async ({ page }) => {
  await page.goto('/?check')
  await page.waitForFunction(
    () => window.camp?.input.spare.mesh.material.uniforms.endMap.value.image?.naturalWidth > 0,
  )
  const result = await page.evaluate(() => {
    const log = new window.camp.input.spare.constructor(1.8, 0.18, 22)
    log.surface.place(log.mesh)
    const flame = { sample: (x, y) => (x > 0.91 && y < -0.035 ? 1 : 0) }
    for (let i = 0; i < 240; i++) log.surface.advance(0.125, flame)
    function read(part) {
      const { position, thermal, rim } = part.surface.geometry.attributes
      const hot = [], cold = []
      for (let i = 0; i < position.count; i++) {
        if (rim.getZ(i) < 2) continue
        const group = rim.getZ(i) === 3 && position.getY(i) < -0.035 ? hot : cold
        group.push([thermal.getX(i), thermal.getY(i)])
      }
      return { hot, cold }
    }
    const before = read(log)
    const piece = log.section(1, log.surface.sections.length)
    const after = read(piece)
    for (let i = 0; i < 80; i++) piece.surface.advance(0.125, { sample: () => 0 })
    const cooled = read(piece)
    return {
      local: before.hot.length > 0 && before.hot.every(([heat, char]) => heat > 0.8 && char > 0.7),
      untouched: before.cold.length > 0 && before.cold.every(([heat, char]) => !heat && !char),
      retained: JSON.stringify(before.hot) === JSON.stringify(after.hot),
      cooled: cooled.hot.every(([heat, char]) => !heat && char > 0.7),
    }
  })
  expect(result).toEqual({ local: true, untouched: true, retained: true, cooled: true })
})
