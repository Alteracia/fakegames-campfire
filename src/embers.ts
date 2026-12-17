import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { light, type Log } from './wood'
import type { Hearth } from './physics'

type Fragment = ReturnType<Hearth['fracture']>['piece']
const ashLimit = 120
const capacity = 512

// Every hot chunk has a physical body. Cold powder is a shallow deposit in
// the tray so it doesn't create an ever-growing stack of collision shapes.
export class Embers {
  pieces: Fragment[] = []
  private ash: { matrix: T.Matrix4; phase: number }[] = []
  private mesh: T.InstancedMesh
  private state = new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  private faces = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  private transform = new T.Object3D()
  glow = 0
  constructor(
    scene: T.Scene,
    private hearth: Hearth,
  ) {
    const geometry = new RoundedBoxGeometry(2, 2, 2, 2, 0.19)
    geometry.setAttribute('emberState', this.state)
    geometry.setAttribute('faceChar', this.faces)
    const material = new T.ShaderMaterial({
      uniforms: { clock: light.clock, coalMap: light.coalMap, power: light.power },
      vertexShader: `
        attribute vec3 emberState;
        attribute vec4 faceChar;
        varying float burn;
        varying vec3 localPos,world,ember;
        void main(){
          ember=emberState;
          vec3 weights=normal*normal;
          burn=weights.x+weights.y*(normal.y>0.?faceChar.x:faceChar.y)
                        +weights.z*(normal.z>0.?faceChar.z:faceChar.w);
          vec3 q=position;
          float seed=ember.z;
          q.x+=.19*q.y*q.z*sin(seed)+.082*q.z;
          q.y+=.2*q.x*q.z*cos(1.7*seed);
          q.z+=.178*q.y*q.x*sin(1.2*seed);
          // Powder spreads into a low irregular mound as the coal cools.
          float dust=smoothstep(.74,1.,ember.y);
          q.xz*=1.+dust*(.18*sin(seed+q.z*3.)-.13*q.y);
          localPos=q;
          vec4 p=modelMatrix*instanceMatrix*vec4(q,1.);
          world=p.xyz;
          gl_Position=projectionMatrix*viewMatrix*p;
        }`,
      fragmentShader: `
        uniform sampler2D coalMap;
        uniform float clock,power;
        varying float burn;
        varying vec3 localPos,world,ember;
        void main(){
          vec3 n=normalize(cross(dFdx(world),dFdy(world)));
          vec4 grain=texture2D(coalMap,(localPos.xy+vec2(.51,.28)*localPos.z)*.136+ember.z);
          float footprint=length(localPos.xz)+.46*(grain.a-.5);
          if(ember.y>.8 && footprint>mix(2.,.96,smoothstep(.8,1.,ember.y)))discard;
          float ash=smoothstep(.22,.96,ember.y+.31*(grain.a-.5));
          float edge=smoothstep(.74,1.,max(max(abs(localPos.x*localPos.y),abs(localPos.z*localPos.y)),abs(localPos.z*localPos.x)));
          float crack=pow(1.-grain.b,2.)*.77+.37*edge;
          float pulse=.86+.11*sin(clock*3.3+ember.z)+.06*sin(12.*world.x+clock*5.);
          float progress=clamp(burn+4.*burn*(1.-burn)*(.73*(.5-grain.g)+.31*(grain.a-.5)),0.,1.);
          float charred=smoothstep(.32,.85,progress);
          float thermal=ember.x*pulse*(.072+crack+.23*grain.r)*smoothstep(.15,.67,grain.a+.23*crack)*(1.-ash)*charred;
          float diffuse=(.58+.42*dot(n,normalize(vec3(-.4,.93,.35))))*(.53+.85*grain.a);
          vec3 bark=vec3(.25,.113,.048)*(.36+grain.r);
          bark*=mix(vec3(1.),vec3(.62,.39,.2),smoothstep(.05,.52,progress));
          vec3 surface=mix(mix(bark,vec3(.042,.023,.016),charred),vec3(.23,.222,.21),ash);
          vec3 color=surface*diffuse*(.56+vec3(1.,.51,.19)*power);
          color+=vec3(1.27,.13+.14*thermal,.014)*thermal;
          gl_FragColor=vec4(color,1.);
        }`,
    })
    this.mesh = new T.InstancedMesh(geometry, material, capacity)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    scene.add(this.mesh)
  }
  fracture(log: Log) {
    const { piece, survivors } = this.hearth.fracture(log)
    this.pieces.push(piece)
    return survivors
  }
  update(dt: number) {
    let idx = 0,
      total = 0
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const c = this.pieces[i]
      c.age += dt
      const progress = Math.min(1, c.age / c.lifetime)
      const p = c.body.translation()
      const o = this.transform
      o.position.copy(p)
      o.quaternion.copy(c.body.rotation())
      if (progress >= 1) {
        // Powder sifts down between the remaining logs.
        o.position.y = 0.289 + 0.039 * Math.cos(c.phase)
        o.rotation.set(0, c.phase, 0)
        o.scale.set(c.size.x * 1.19, 0.018, Math.max(0.074, c.size.z * 1.21))
        o.updateMatrix()
        this.ash.push({ matrix: o.matrix.clone(), phase: c.phase })
        if (this.ash.length > ashLimit) this.ash.shift()
        this.hearth.world.removeRigidBody(c.body)
        this.pieces.splice(i, 1)
        continue
      }
      const erosion = T.MathUtils.smoothstep(progress, 0.25, 1)
      o.scale.copy(c.size).multiplyScalar(1 - 0.39 * erosion)
      o.scale.y *= 1 - 0.56 * erosion
      // Reduce the physical support along with the visible charcoal.
      const stage = Math.floor(erosion * 10)
      if (stage !== c.stage) {
        c.stage = stage
        c.collider.setHalfExtents(o.scale)
        c.body.recomputeMassPropertiesFromColliders()
        c.body.wakeUp()
      }
      o.updateMatrix()
      this.mesh.setMatrixAt(idx, o.matrix)
      const heat =
        (0.29 + 0.89 * c.heat + 0.11 * Math.cos(c.phase)) *
        (1 - T.MathUtils.smoothstep(progress, 0.08, 0.94))
      this.faces.set(c.faces, idx * 4)
      this.state.setXYZ(idx++, heat, progress, c.phase)
      total += heat
    }
    this.glow = 1 - Math.exp(-total * 0.085)
    for (const { matrix, phase } of this.ash) {
      if (idx >= capacity) break
      this.mesh.setMatrixAt(idx, matrix)
      this.faces.setXYZW(idx, 1, 1, 1, 1)
      this.state.setXYZ(idx++, 0, 1, phase)
    }
    this.mesh.count = idx
    if (idx) {
      this.mesh.instanceMatrix.needsUpdate = this.state.needsUpdate = this.faces.needsUpdate = true
    }
  }
}
