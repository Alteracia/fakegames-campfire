import { Gas } from './combustion'
import { Embers } from './embers'
import * as T from 'three'
import R from '@dimforge/rapier3d-compat'
import { Flames } from './fire'
import { frame, makeScene } from './scene'
import { Sparks } from './sparks'
import { illuminate, light } from './wood'
import { Hearth } from './physics'
import { Interaction } from './input'

async function start() {
  const canvas = document.querySelector('canvas')!
  const renderer = new T.WebGLRenderer({
    canvas,
    powerPreference: 'high-performance',
    alpha: false,
    antialias: true,
  })
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 24)
  const scene = new T.Scene(),
    foreground = new T.Scene()
  const logs = makeScene(scene)
  const gas = new Gas()
  const fire = new Flames(renderer, camera, gas)
  const sparks = new Sparks(scene)
  await R.init()
  const hearth = new Hearth(logs)
  const embers = new Embers(scene, hearth)
  gas.advance(0.09, logs, light.impact.value)
  const input = new Interaction(canvas, camera, scene, foreground, logs, hearth, sparks)
  let quality = matchMedia('(pointer:coarse)').matches ? 1 : 2
  function resize(layout = true) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, 1.65, [1160, 1550, 2048, 2560][quality] / Math.max(w, h)),
    )
    renderer.setSize(w, h, false)
    frame(camera, w, h)
    fire.resize(quality)
    if (layout) input.layout()
  }
  resize()
  window.addEventListener('resize', () => resize())
  let last = 0,
    time = 0,
    sample = 0,
    frames = 0
  function advance(delta: number) {
    time += delta
    light.impact.value.w = Math.max(0, light.impact.value.w - delta * 0.32)
    illuminate(time)
    input.update(delta)
    gas.advance(delta, logs, light.impact.value)
    for (let i = logs.length - 1; i >= 0; i--) {
      const log = logs[i]
      if (log.surface.breakIndex < 0) continue
      const survivors = embers.fracture(log)
      for (const part of survivors) scene.add(part.mesh)
      log.mesh.removeFromParent()
      log.mesh.geometry.dispose()
      log.mesh.material.dispose()
      logs.splice(i, 1, ...survivors)
      light.count.value = logs.length
      for (let j = i; j < logs.length; j++) {
        logs[j].mesh.material.uniforms.indexId.value = j
        logs[j].sync()
      }
      // Only the last surviving section of an original log earns a refill.
      if (!logs.some((other) => other.source === log.source)) input.replenish()
    }
    embers.update(delta)
    light.gasMap.value = gas.current.value
    light.power.value = Math.min(1.35, 0.76 * gas.intensity + 0.23 * gas.bedHeat + 0.34 * embers.glow)
    sparks.update(delta, time, canvas.height / (camera.top * 2), logs, gas.intensity)
  }
  function draw(delta: number) {
    advance(delta)
    fire.draw(scene, foreground)
  }
  function animate(now: number) {
    const elapsed = last ? (now - last) * 0.001 : 0
    last = now
    draw(Math.min(0.1, elapsed))
    sample += elapsed
    frames++
    if (sample > 2.5 && frames >= 10) {
      const fps = frames / sample
      const next = quality + (fps < 30 ? -1 : fps > 56 ? 1 : 0)
      if (next !== quality && next >= 0 && next <= 3) {
        quality = next
        resize(false)
      }
      frames = sample = 0
    }
    requestAnimationFrame(animate)
  }
  if (import.meta.env.DEV && location.search.includes('check')) {
    Object.assign(window, {
      camp: {
        gas,
        embers,
        advance,
        light,
        input,
        logs,
        renderer,
        camera,
        fire,
        draw,
        quality: () => quality,
      },
    })
  }
  requestAnimationFrame(animate)
}
start().catch((error) => {
  console.error(error)
  const message = document.createElement('p')
  message.textContent = 'Campfire needs WebGL 2. Please enable graphics acceleration and reload.'
  document.body.append(message)
})
