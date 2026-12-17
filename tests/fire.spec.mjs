import { test, expect } from '@playwright/test'

async function open(page) {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.goto('/?check')
  await page.waitForFunction(() => window.camp?.renderer.info.render.frame > 4)
  expect(errors).toEqual([])
  return errors
}

async function home(page) {
  return page.evaluate(() => {
    const { input, camera } = window.camp
    const p = input.spare.mesh.position.clone().project(camera)
    return [((p.x + 1) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2]
  })
}
async function firePoint(page, x = 0, y = 1.18) {
  return page.evaluate(
    ([x, y]) => {
      const { camera } = window.camp
      const p = camera.position.clone().set(x, y, 0).project(camera)
      return [((p.x + 1) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2]
    },
    [x, y],
  )
}
async function status(page) {
  return page.evaluate(() => window.camp.input.state)
}

test('static camera keeps the hearth low and the flame volume in view', async ({ page }, info) => {
  await open(page)
  for (const viewport of [
    { width: 720, height: 450 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.waitForFunction(
      () => Math.abs(camp.camera.right / camp.camera.top - innerWidth / innerHeight) < 0.001,
    )
    const framing = await page.evaluate(() => {
      const { camera, draw } = window.camp
      const project = (x, y, z) => camera.position.clone().set(x, y, z).project(camera)
      const surface = (1 - project(0, 0.273, 0).y) / 2
      const highestTip = project(0, 5.76, -1.42).y
      const before = camera.matrixWorld.toArray()
      for (let i = 0; i < 12; i++) draw(1 / 24)
      return { surface, highestTip, before, after: camera.matrixWorld.toArray() }
    })
    expect(framing.surface).toBeGreaterThan(0.85)
    expect(framing.surface).toBeLessThan(0.94)
    expect(framing.highestTip).toBeLessThan(0.98)
    expect(framing.after).toEqual(framing.before)
    await page.screenshot({ path: info.outputPath(`framing-${viewport.width}.png`) })
  }
})

test('mouse pickup, missed drop, foreground isolation, gravity-driven settling and locked input', async ({
  page,
}, info) => {
  const errors = await open(page)
  expect(await status(page)).toBe('idle')
  await page.mouse.move(...(await firePoint(page, -0.12)))
  expect(await status(page)).toBe('available')
  const spare = await home(page)
  await page.mouse.move(...spare)
  await page.mouse.down()
  await page.mouse.move(...(await firePoint(page, -0.23, 1.48)))
  expect(await status(page)).toBe('dragging')
  const held = await page.evaluate(() => {
    const { input, logs } = window.camp
    return [
      Math.max(...input.spare.surface.cells.map((c) => c.temperature)),
      input.spare.mesh.parent === input.foreground,
      input.added,
      logs.length,
      input.hearth.pile.has(input.spare),
    ]
  })
  expect(held).toEqual([0, true, 0, 11, false])
  await page.mouse.move(4, 4)
  await page.mouse.up()
  expect(await status(page)).toBe('available')
  expect(await home(page)).toEqual(spare)
  await page.mouse.move(...spare)
  await page.mouse.down()
  await page.mouse.move(...(await firePoint(page, 0, 1.08)))
  await page.mouse.up()
  await page.waitForFunction(() => window.camp.input.added === 1)
  // Target the newly placed log even after it moves relative to its drop point.
  const [x, y] = await page.evaluate(() => {
    const { logs, camera } = window.camp
    const p = logs[11].mesh.position.clone().project(camera)
    return [((1 + p.x) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2]
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(30, 40)
  expect(await status(page)).not.toBe('dragging')
  await page.mouse.up()
  const burned = await page.evaluate(() => {
    const { logs, gas, advance, input } = window.camp
    const body = input.hearth.pile.get(logs[11]).body
    const central = input.hearth.pile.get(logs[8]).body
    const mass = central.mass()
    const heights = []
    let patchDelta = 0
    for (let i = 0; i < 352; i++) {
      advance(0.125)
      if (i === 63) {
        const patch = logs[8].surface.cells.map((c) => c.converted)
        patchDelta = Math.max(...patch) - Math.min(...patch)
      }
      if (i === 39 || i === 175 || i === 351)
        heights.push([central.translation().y, body.translation().y])
    }
    return {
      heights,
      dynamic: body.isDynamic() && central.isDynamic(),
      massRatio: central.mass() / mass,
      added: input.added,
      aligned: logs.every(
        (l) => l.mesh.position.distanceTo(input.hearth.pile.get(l).body.translation()) < 1e-5,
      ),
      newTemp: Math.max(...logs[11].surface.cells.map((c) => c.temperature)),
      unburned: logs
        .flatMap((l) => l.surface.cells)
        .filter((c) => c.converted === 0 && c.remaining === 1).length,
      sources: gas.count,
      hot: logs[8].surface.cells.some((c) => c.converted > 0.38),
      patchDelta,
    }
  })
  expect(burned.sources).toBeGreaterThan(0)
  expect(burned.hot).toBe(true)
  expect(burned.unburned).toBeGreaterThan(100)
  expect(burned.patchDelta).toBeGreaterThan(0.04)
  expect(burned.newTemp).toBeGreaterThan(0.1)
  expect(burned.dynamic && burned.aligned).toBe(true)
  expect(burned.massRatio).toBeLessThan(0.7)
  expect(burned.added).toBe(1)
  const [early, , late] = burned.heights
  expect(late[0]).toBeLessThan(early[0] - 0.02)
  expect(late[1]).toBeLessThan(early[1] - 0.02)
  expect(late[1]).toBeGreaterThan(0.25)
  expect(errors).toEqual([])
  await page.screenshot({ path: info.outputPath('placed.png') })
})

test('portrait reveal, landscape rotation and touch cancellation where supported', async ({
  browser,
  browserName,
}, info) => {
  const hasTouch = browserName !== 'firefox'
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch })
  const errors = await open(page)
  const [fireX, fireY] = await firePoint(page, -0.1, 1.48)
  if (hasTouch) await page.touchscreen.tap(fireX, fireY)
  else await page.mouse.move(fireX, fireY)
  expect(await status(page)).toBe('available')
  await page.screenshot({ path: info.outputPath('portrait.png') })
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    const [x, y] = await home(page)
    await touch('touchStart', { x, y, id: 1 })
    await touch('touchMove', { x: fireX, y: fireY, id: 1 })
    expect(await status(page)).toBe('dragging')
    await touch('touchStart', { x: fireX, y: fireY, id: 1 }, { x: 20, y: 25, id: 2 })
    await touch('touchMove', { x: fireX, y: fireY, id: 1 }, { x: 52, y: 78, id: 2 })
    expect((await home(page))[0]).toBeCloseTo(fireX, 0)
    await touch('touchCancel')
    expect(await status(page)).toBe('available')
    expect(await home(page)).toEqual([x, y])
    await touch('touchStart', { x, y, id: 1 })
    const [dropX, dropY] = await firePoint(page, -0.06, 1.1)
    await touch('touchMove', { x: dropX, y: dropY, id: 1 })
    await touch('touchEnd')
    await page.waitForFunction(() => window.camp.input.added === 1)
  }
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForFunction(() => window.camp.camera.right > 5)
  const landscapeFire = await firePoint(page, -0.14)
  if (hasTouch) await page.touchscreen.tap(...landscapeFire)
  else await page.mouse.move(...landscapeFire)
  const [x, y] = await home(page)
  expect(x).toBeGreaterThan(422)
  expect(y).toBeLessThan(390)
  expect(errors).toEqual([])
  await page.close()
})

test('five additions restrict airflow, ignite, fracture, replenish stock, cool and restart', async ({
  page,
}, info) => {
  const errors = await open(page)
  for (let i = 0; i < 5; i++) {
    await page.mouse.move(...(await firePoint(page, 0.02)))
    await page.mouse.move(...(await home(page)))
    await page.mouse.down()
    await page.mouse.move(...(await firePoint(page, 0, 1.06)))
    await page.mouse.up()
    const result = await page.evaluate(() => {
      const { input } = window.camp
      input.update(6)
      return [input.state, input.added, input.remaining]
    })
    expect(result).toEqual([i === 4 ? 'empty' : 'idle', i + 1, 4 - i])
  }
  await page.mouse.move(...(await firePoint(page, -0.07, 0.99)))
  expect(await status(page)).toBe('empty')
  await page.waitForTimeout(800)
  await page.screenshot({ path: info.outputPath('full.png') })
  const result = await page.evaluate(() => {
    const { renderer, input, logs, draw, gas, embers, light, advance } = window.camp
    // Adaptive resizing can release a render target at the end of a frame.
    // Sample both memory counts immediately after drawing at the same size.
    draw(0)
    const before = { ...renderer.info.memory }
    const heights = new Map()
    let weak = Infinity,
      peak = 0,
      glow = 0,
      fall = 0,
      resting = 0,
      independent = false,
      credits = true,
      firstCredit = 0,
      fade = 0
    // Keep the six-minute wood deadline. A final fracture may still
    // leave a live coal, which has its own cooling clock.
    const woodDeadline = 8 * 360
    const coolingAllowance = 8 * 75
    for (let i = 0; i < woodDeadline + coolingAllowance; i++) {
      if (i === woodDeadline && logs.length) break
      advance(0.125)
      if (i < 40) weak = Math.min(weak, gas.intensity)
      if (i > 40) peak = Math.max(peak, gas.intensity)
      if (input.remaining && !firstCredit) firstCredit = input.remaining
      const originals = new Set(logs.map((l) => l.source))
      credits &&= input.remaining === Math.min(5, 16 - originals.size)
      if (embers.pieces.length) {
        if (!independent) {
          const handles = embers.pieces.map((c) => c.body.handle)
          independent =
            handles.length > 1 &&
            new Set(handles).size === handles.length &&
            embers.pieces.every((c) => c.body.isDynamic())
        }
        glow = Math.max(glow, embers.glow)
        for (const c of embers.pieces) {
          const y = c.body.translation().y
          if (!heights.has(c)) heights.set(c, y)
          fall = Math.max(fall, heights.get(c) - y)
          if (c.age > 2 && y > 0.23 && y < 0.49 && Math.abs(c.body.linvel().y) < 0.02) resting++
        }
        if (!logs.length) fade = Math.max(fade, gas.intensity)
      }
      if (!logs.length && !embers.pieces.length && !light.power.value) break
    }
    draw(0.05)
    return {
      before,
      after: renderer.info.memory,
      weak,
      peak,
      credits,
      firstCredit,
      independent,
      glow,
      fall,
      resting,
      fade,
      cold: [
        logs.length,
        embers.pieces.length,
        embers.glow,
        light.count.value,
        gas.intensity,
        light.power.value,
      ],
      deposits: embers.ash.length,
      bodies: input.hearth.world.bodies.len(),
      pool: input.sparks.pool.length,
      active: input.sparks.pool.filter((p) => p.life > p.age).length,
    }
  })
  expect(result.weak).toBeLessThan(0.55)
  expect(result.peak).toBeGreaterThan(1.3)
  expect(result.firstCredit).toBe(1)
  expect(result.credits && result.independent).toBe(true)
  expect(result.glow).toBeGreaterThan(0.3)
  expect(result.fall).toBeGreaterThan(0.25)
  expect(result.resting).toBeGreaterThan(0)
  expect(result.fade).toBeGreaterThan(0)
  expect(result.cold).toEqual([0, 0, 0, 0, 0, 0])
  expect(result.deposits).toBeGreaterThan(0)
  expect(result.deposits).toBeLessThanOrEqual(120)
  expect(result.bodies).toBe(1)
  expect(result.pool).toBe(128)
  expect(result.active).toBe(0)
  expect(result.after.geometries).toBeLessThan(result.before.geometries)
  expect(result.after.textures).toBeLessThanOrEqual(result.before.textures)
  await page.screenshot({ path: info.outputPath('ash.png') })
  await page.mouse.move(...(await firePoint(page, -0.12, 1.06)))
  await page.mouse.move(...(await home(page)))
  await page.mouse.down()
  await page.mouse.move(...(await firePoint(page, 0.06, 1.09)))
  await page.mouse.up()
  await page.waitForFunction(() => window.camp.input.added === 6)
  const relit = await page.evaluate(() => {
    const { input, gas, logs, advance } = window.camp
    for (let i = 0; i < 240; i++) advance(0.125)
    const burning = [input.remaining, logs.length, gas.intensity, logs[0].surface.ignition]
    for (let i = 0; i < 8 * 240 && logs.length; i++) advance(0.125)
    return { burning, remaining: input.remaining }
  })
  expect(relit.burning.slice(0, 2)).toEqual([4, 1])
  expect(relit.burning[2]).toBeGreaterThan(0.15)
  expect(relit.burning[3]).toBeGreaterThan(0.7)
  expect(relit.remaining).toBe(5)
  expect(errors).toEqual([])
})

test('only exposed wood chars, splits along the grain first and sheds angular chips', async ({
  page,
}, info) => {
  const errors = await open(page)
  const result = await page.evaluate(() => {
    const { input } = window.camp
    // Isolate a fresh surface from the rendered scene and heat one face only.
    const { surface } = input.spare
    surface.place(input.spare.mesh)
    const cell = surface.cells[Math.floor(surface.cells.length / 2)]
    const p = cell.world.clone().addScaledVector(cell.normal, 0.047)
    // Include the full radiant bed. Without it this wouldn't catch global charring.
    const flux = {
      bedHeat: 1,
      sample: (x, y, z) => (Math.hypot(x - p.x, y - p.y, z - p.z) < 0.098 ? 1 : 0),
    }
    const pos = surface.geometry.getAttribute('position')
    const k = cell.index * 17
    const width = () => Math.hypot(pos.getY(k + 3) - pos.getY(k + 7), pos.getZ(k + 3) - pos.getZ(k + 7))
    const length = () => pos.getX(k + 5) - pos.getX(k + 1)
    const r = () => Math.hypot(pos.getY(k + 8), pos.getZ(k + 8))
    const initial = [width(), length(), r()]
    const run = (n) => {
      for (let i = 0; i < n; i++) surface.advance(0.125, flux)
    }
    run(60)
    for (let i = 0; i < 200 && cell.converted < 0.41; i++) run(1)
    const early = [width(), length(), surface.emitters.length]
    run(400)
    const late = [length(), r()]
    run(1700)
    const cold = surface.cells[0]
    const sheltered = surface.cells.filter((c) => c.normal.dot(cell.normal) < -0.5)
    const thermal = surface.geometry.getAttribute('thermal')
    // At a burn boundary, the duplicated vertices on the two sides of the
    // crack must agree, with a shade between the two fiber centers.
    const blended = surface.cells.some((c) => {
      const next = surface.cells[c.index + surface.sides]
      if (!next || Math.abs(c.converted - next.converted) < 0.4) return false
      const a = c.index * 17,
        b = next.index * 17
      const left = thermal.getY(a + 8),
        right = thermal.getY(b + 8)
      const seam = thermal.getY(a + 5)
      return (
        seam > Math.min(left, right) &&
        seam < Math.max(left, right) &&
        Math.abs(seam - thermal.getY(b + 1)) < 1e-6
      )
    })
    // Remove direct contact while the coals underneath are still hot.
    const warmOnly = { bedHeat: 1, sample: () => 0 }
    for (let i = 0; i < 80; i++) surface.advance(0.125, warmOnly)
    const afterCooling = surface.cells.map((c) => [c.converted, c.loss])
    for (let i = 0; i < 400; i++) surface.advance(0.125, warmOnly)
    return {
      initial,
      early,
      late,
      blended,
      chip: cell.shed,
      cooled: surface.cells.every(
        (c, i) =>
          c.converted === afterCooling[i][0] &&
          c.loss === afterCooling[i][1] &&
          thermal.getX(c.index * 17) === 0,
      ),
      cold: [cold.remaining, cold.converted],
      protected: sheltered.every(
        (c) =>
          c.remaining === 1 &&
          c.loss === 0 &&
          c.converted === 0 &&
          c.flame === 0 &&
          thermal.getX(c.index * 17) === 0 &&
          thermal.getY(c.index * 17) === 0,
      ),
      stable: pos.array.every(Number.isFinite),
    }
  })
  expect(result.early[0]).toBeLessThan(result.initial[0])
  expect(result.early[1]).toBeCloseTo(result.initial[1], 5)
  expect(result.early[2]).toBeGreaterThan(0)
  expect(result.late[0]).toBeLessThan(result.early[1])
  expect(result.late[1]).toBeLessThan(result.initial[2])
  expect(result.chip && result.stable).toBe(true)
  expect(result.blended).toBe(true)
  expect(result.cold).toEqual([1, 0])
  expect(result.protected).toBe(true)
  expect(result.cooled).toBe(true)
  expect(errors).toEqual([])
})
