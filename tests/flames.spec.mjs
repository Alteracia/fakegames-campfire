import { test, expect } from '@playwright/test'

test('rising flames vary in width, stretch and leave detached tips', async ({ page }) => {
  await page.goto('/?check')
  await page.waitForFunction(() => window.camp)
  const stats = await page.evaluate(() => {
    const { advance, gas } = window.camp
    let detached = 0,
      thin = 0,
      broad = 0,
      low = Infinity,
      high = 0
    for (let i = 0; i < 144; i++) {
      advance(1 / 24)
      const { width, height, depth, data } = gas.current.value.image
      // Measure the visible silhouette above the upper log. The texture's
      // last axis is world height. Ignore faint haze and one-voxel gaps.
      let empty = 0,
        tip = 0,
        top = 0
      for (let y = Math.floor(depth * 0.34); y < depth; y++) {
        let run = 0,
          widest = 0
        for (let x = 0; x < width; x++) {
          let hot = false
          for (let z = 0; z < height; z++) {
            if (data[(y * height + z) * width + x] > 95) {
              hot = true
              break
            }
          }
          run = hot ? run + 1 : 0
          widest = Math.max(widest, run)
        }
        if (!widest) {
          empty++
          continue
        }
        if (top && empty >= 2) tip = 1
        empty = 0
        top = y
        if (y < depth * 0.55 && widest <= 3) thin++
        if (widest >= 7) broad++
      }
      detached += tip
      low = Math.min(low, top / depth)
      high = Math.max(high, top / depth)
    }
    return { thin, broad, detached, low, high }
  })
  expect(stats.thin).toBeGreaterThan(10)
  expect(stats.broad).toBeGreaterThan(10)
  expect(stats.detached).toBeGreaterThan(5)
  expect(stats.high - stats.low).toBeGreaterThan(0.28)
})
