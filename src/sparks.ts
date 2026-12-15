import * as T from 'three'
import { V, type Log } from './wood'

const limit = 128
export class Sparks {
  private positions = new T.BufferAttribute(new Float32Array(limit * 3), 3)
  private heat = new T.BufferAttribute(new Float32Array(limit), 1)
  private pool = Array.from({ length: limit }, () => ({ p: new V(), v: new V(), age: 0, life: 0 }))
  private next = 0
  private delay = 0
  private size = { value: 1 }
  constructor(scene: T.Scene) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', this.positions)
    geo.setAttribute('heat', this.heat)
    const obj = new T.Points(
      geo,
      new T.ShaderMaterial({
        uniforms: { size: this.size },
        vertexShader: `
        uniform float size; attribute float heat; varying float h;
        void main(){
          h=heat;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          gl_PointSize=size*(.35+.65*h);
        }`,
        fragmentShader: `
        varying float h;
        void main(){
          vec2 uv=gl_PointCoord-.5;
          float d=length(vec2(uv.x+.24*uv.y,.52*uv.y));
          float v=h*(.61*exp(-9.*d)+1.-smoothstep(.018,.143,d));
          gl_FragColor=vec4(vec3(1.,.22+h*.38,.1*h),v);
        }`,
        blending: T.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    )
    obj.frustumCulled = false
    scene.add(obj)
  }
  emit(origin: T.Vector3, amount: number) {
    for (let i = 0; i < amount; i++) {
      const s = this.pool[this.next++ % limit]
      s.p.copy(origin)
      s.v.set(
        (Math.random() - 0.45) * (amount > 3 ? 2.45 : 0.83),
        0.77 + Math.random() * 1.97,
        Math.random() - 0.5,
      )
      s.age = 0
      s.life = 0.42 + Math.random() * 1.75
    }
  }
  update(dt: number, time: number, scale: number, logs: Log[] = [], intensity = 1) {
    this.size.value = Math.max(6, scale * 0.092)
    this.delay -= dt * intensity
    if (intensity > 0.09 && this.delay < 0) {
      const spot = logs[Math.floor(Math.random() * logs.length)]?.surface.emitters[0]
      const origin =
        spot && Math.random() < 0.61
          ? spot.world
          : new V(Math.random() * 1.5 - 1.17, 0.73 + Math.random() * 0.77, Math.random() * 0.82)
      this.emit(origin, Math.random() < 0.12 ? 5 : 1)
      this.delay = 0.038 + Math.random() * 0.15
    }
    for (let i = 0; i < limit; i++) {
      const s = this.pool[i]
      if (s.age >= s.life) {
        this.heat.setX(i, 0)
        continue
      }
      s.age += dt
      s.v.y *= Math.exp(-dt * 0.63)
      s.p.addScaledVector(s.v, dt)
      s.p.x += dt * (0.24 * Math.sin(time * 5 + s.p.y * 3) + 0.125 * Math.sin(i + time * 8))
      this.positions.setXYZ(i, s.p.x, s.p.y, s.p.z)
      this.heat.setX(
        i,
        Math.sqrt(Math.max(0, 1 - s.age / s.life)) * (0.96 + 0.16 * Math.sin(time * 22 + i)),
      )
    }
    this.heat.needsUpdate = this.positions.needsUpdate = true
  }
}
