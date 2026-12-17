import { gasPeriod, type Gas } from './combustion'
import * as T from 'three'
import { windField } from './noise'
import { light } from './wood'

const vertexShader = `
  varying vec2 uv0;
  void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }
`
const fireShader = `
  precision highp sampler3D;
  uniform sampler3D field;
  uniform sampler2D depthTex;
  uniform vec2 span;
  uniform float clock,steps,flicker,blend;
  uniform sampler3D previousGas,currentGas;
  uniform mat4 cam;
  varying vec2 uv0;
  void main(){
    vec3 eye=(cam*vec4((uv0-.5)*span,0.,1.)).xyz;
    vec3 ray=-cam[2].xyz;
    float start=(1.61-eye.z)/ray.z;
    float finish=min((-1.42-eye.z)/ray.z,.1+texture2D(depthTex,uv0).r*23.9);
    vec3 p=eye+start*ray;
    if(abs(p.x)>2.4 || p.y<.13 || p.y>5.76 || start>=finish){gl_FragColor=vec4(0.);return;}
    float stride=3.03/(-ray.z*steps);
    float intensity=0., mist=0.;
    for(int i=0;i<80;i++){
      float weight=clamp((finish-start)/stride-float(i),0.,1.);
      if(weight<=0. || p.y<.15)break;
      vec3 coord=p*vec3(.43,.164,.26)-clock*vec3(.054,1.13,.061);
      vec4 f=texture(field,coord)-.5;
      vec4 detail=texture(field,coord*2.15+vec3(f.xy*.149,clock*.093))-.5;
      vec3 q=p;
      float y=max(.0,p.y-.25);
      q.x+=f.x*(.207+.078*y)+.085*f.z+.067*detail.y+.018*detail.w;
      q.z+=.159*f.y+.037*detail.z;
      q.y+=.236*f.z+.109*detail.x;
      vec3 uvw=q.xzy*vec3(.2,.2857143,.2)+vec3(.5,.5,0.);
      // Follow the rising flame between gas updates. Keep the roots
      // anchored while narrow detached wisps move through the air.
      float rise=smoothstep(.22,1.36,y)*(4.75+1.23*y)*${gasPeriod}*.2;
      vec3 lift=vec3(0.,0.,rise);
      float gas=mix(texture(previousGas,uvw-blend*lift).r,
                    texture(currentGas,uvw+(1.-blend)*lift).r,blend);
      float heat=gas*(1.+.49*f.y+.28*detail.x+.17*detail.z);
      float sheet=smoothstep(.19,.45,heat)*(1.-smoothstep(.465,.665,heat));
      float fuel=smoothstep(.28,.67,heat);
      float tip=clamp(1.15-y*.205+.44*f.y,.12,1.)*smoothstep(.27,.53,p.y);
      float rim=exp(-abs(heat-.44)*21.)*smoothstep(.12,.43,f.z+.31);
      intensity+=(1.54*sheet+.78*fuel+1.03*rim)*tip*weight*stride*4.01;
      mist+=smoothstep(.055,.32,gas)*.06*stride;
      p+=ray*stride;
    }
    intensity*=.84+.16*flicker;
    vec3 color=1.-exp(-vec3(2.68,1.08,.208)*vec3(intensity,pow(intensity,1.16),intensity*intensity));
    color+=mist*vec3(.91,.15,.046);
    gl_FragColor=vec4(color,1.);
  }`

const compositeShader = `
  uniform sampler2D solid, fire;
  varying vec2 uv0;
  void main(){
    vec3 flames=texture2D(fire,uv0).rgb;
    vec3 base=texture2D(solid,uv0).rgb;
    vec3 c=base+flames*(1.-base);
    vec3 bloom=.15*textureLod(fire,uv0,3.).rgb+.18*textureLod(fire,uv0,5.).rgb+
               .17*textureLod(fire,uv0,6.).rgb+.14*textureLod(fire,uv0,7.).rgb;
    c+=bloom*vec3(1.,.51,.21)*(1.-c);
    c+=vec3(.011,.008,.008)*(1.-c);
    gl_FragColor=vec4(c,1.);
  }`

export class Flames {
  private solids = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1) })
  private volume = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  private uniforms = {
    field: { value: windField() },
    depthTex: { value: this.solids.depthTexture },
    span: { value: new T.Vector2() },
    cam: { value: new T.Matrix4() },
    steps: { value: 52 },
    clock: light.clock,
    previousGas: { value: new T.Data3DTexture() },
    currentGas: { value: new T.Data3DTexture() },
    blend: { value: 0 },
    flicker: light.flicker,
  }
  private pass = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader: fireShader,
      depthTest: false,
      depthWrite: false,
    }),
  )
  private final = new T.Mesh(
    this.pass.geometry,
    new T.ShaderMaterial({
      uniforms: { solid: { value: this.solids.texture }, fire: { value: this.volume.texture } },
      vertexShader,
      fragmentShader: compositeShader,
      depthTest: false,
      depthWrite: false,
    }),
  )
  constructor(
    private renderer: T.WebGLRenderer,
    private camera: T.OrthographicCamera,
    gas: Gas,
  ) {
    this.uniforms.previousGas = gas.previous
    this.uniforms.currentGas = gas.current
    this.uniforms.blend = gas.blend
    this.pass.frustumCulled = this.final.frustumCulled = false
    renderer.autoClear = false
  }
  resize(quality: number) {
    const { width: w, height: h } = this.renderer.domElement
    this.solids.setSize(w, h)
    const scale = Math.min(1, [520, 800, 1120, 1500][quality] / Math.max(w, h))
    this.volume.setSize(Math.round(w * scale), Math.round(h * scale))
    this.uniforms.steps.value = [28, 38, 52, 68][quality]
    this.uniforms.span.value.set(this.camera.right * 2, this.camera.top * 2)
  }
  draw(scene: T.Scene, overlay: T.Scene) {
    const r = this.renderer,
      c = this.camera

    r.setRenderTarget(this.solids)
    r.clear()
    r.render(scene, c)
    this.uniforms.cam.value.copy(c.matrixWorld)
    r.setRenderTarget(this.volume)
    r.render(this.pass, c)
    r.setRenderTarget(null)
    r.render(this.final, c)
    r.clearDepth()
    r.render(overlay, c)
  }
}
