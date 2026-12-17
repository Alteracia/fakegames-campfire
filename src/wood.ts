import * as T from 'three'
import { Surface } from './charcoal'
import { woodField } from './noise'
import endGrainUrl from './assets/endgrain.png?inline'

const endGrain = new T.TextureLoader().load(endGrainUrl)
endGrain.flipY = false
endGrain.anisotropy = 4

export const V = T.Vector3
export type Point = [number, number, number]
// A broken log can leave several disconnected runs casting contact shadows.
export const MAX_LOGS = 72
export const light = {
  clock: { value: 0 },
  power: { value: 1 },
  flicker: { value: 1 },
  source: { value: new V(-0.54, 0.9, 0.16) },
  gasMap: { value: new T.Data3DTexture() },
  coalMap: { value: woodField() },
  endMap: { value: endGrain },
  endsA: { value: Array.from({ length: MAX_LOGS }, () => new T.Vector4()) },
  endsB: { value: Array.from({ length: MAX_LOGS }, () => new T.Vector4()) },
  count: { value: 0 },
  impact: { value: new T.Vector4() },
}
export function illuminate(time: number) {
  light.clock.value = time
  light.flicker.value =
    1 + 0.09 * Math.sin(time * 8.6) + 0.07 * Math.sin(time * 16.71) + 0.13 * Math.sin(time * 3.21)
  light.source.value.set(
    -0.56 + 0.12 * Math.sin(time * 4),
    0.97 + 0.16 * Math.sin(time * 5.7),
    0.12 + 0.11 * Math.cos(time * 7),
  )
}

export const enum Kind {
  Bark,
  Split,
  Metal,
  Ash,
  Coal,
}
export function material(kind: Kind, seed = 0) {
  return new T.ShaderMaterial({
    uniforms: {
      ...light,
      kind: { value: kind },
      seed: { value: seed },
      radius: { value: 1 },
      held: { value: 0 },
      indexId: { value: -1 },
    },
    side: kind < 2 ? T.DoubleSide : T.FrontSide,
    vertexShader: `
      attribute vec3 thermal,rim;
      varying vec3 state,border;
      varying vec3 p,localPos;
      varying vec2 st;
      void main(){
        localPos=position;
        state=thermal; border=rim;
        p=(modelMatrix*vec4(position,1.)).xyz;
        st=uv;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform sampler3D gasMap;
      uniform sampler2D coalMap,endMap;
      uniform float clock, flicker,seed,radius,held,power;
      varying vec3 state,border;
      uniform vec3 source;
      uniform vec4 impact,endsA[${MAX_LOGS}],endsB[${MAX_LOGS}];
      uniform int count,kind,indexId;
      varying vec3 p,localPos;
      varying vec2 st;
      float occlusion(vec3 N){
        float occ=1.;
        for(int i=0;i<${MAX_LOGS};i++){
          if(i>=count) break;
          if(i==indexId) continue;
          vec3 a=endsA[i].xyz, ab=endsB[i].xyz-a;
          vec3 d=a+ab*clamp(dot(p-a,ab)/dot(ab,ab),0.,1.)-p;
          float dist=length(d);
          occ*=1.-.83*smoothstep(-.4,.4,dot(N,d)/max(.001,dist))*(1.-smoothstep(.0,.27,dist-endsA[i].w));
        }
        return max(.085,occ);
      }
      float direct(vec3 normal,vec3 offset){
        return (.075+.925*max(dot(normal,normalize(offset))*.8+.2,0.))/(.46+dot(offset,offset));
      }
      void main(){
        vec2 uv=st*.93+seed*vec2(.34,.19);
        if(kind>1) uv=(p.xz+p.y*vec2(.28,.99))*.6;
        vec4 tex=texture2D(coalMap,uv);
        float grit=tex.a;
        float crack=1.-tex.b;
        float grain=kind==1?tex.g:tex.r;
        vec3 dx=dFdx(p),dy=dFdy(p);
        vec3 N=normalize(cross(dx,dy));
        float heat=1./(1.+.55*dot(p-vec3(-.4,.94,.18),p-vec3(-.4,.94,.18)));
        float temp=state.x,loss=state.z;
        // Vary the advancing edge in the original grain coordinates. The
        // pattern stays attached when a section rolls or splits in two.
        float progress=state.y;
        float streak=0., groove=0.;
        bool cut=kind<2 && border.z>1.5;
        vec3 wood=vec3(0.);
        float checkMask=0., pores=0.;
        if(cut){
          float id=floor(seed*13.73)+border.z;
          vec2 tile=vec2(mod(id,2.),mod(floor(id*.5),2.));
          vec2 coord=st-.5;
          if(mod(floor(id*.25),2.)>.5) coord=coord.yx;
          if(mod(floor(id*.5),2.)>.5) coord.x=-coord.x;
          vec2 tc=(tile+clamp(.5+coord,.035,.965))*.5;
          // Measure dark checks and porous growth bands relative to the
          // surrounding wood, so every mask stays registered to its cut.
          float lod=clamp(log2(max(length(dFdx(tc)),length(dFdy(tc)))*float(textureSize(endMap,0).x)),0.,4.);
          wood=textureLod(endMap,tc,lod).rgb;
          float band=textureLod(endMap,tc,2.4).g;
          float base=textureLod(endMap,tc,4.8).g;
          checkMask=smoothstep(.075,.31,base-wood.g+.55*(base-band));
          pores=clamp((base-band)*3.2+(base-wood.g)*1.3,-.4,.5);
          grain=wood.g;
          streak=pores*.49+checkMask*.31+(.48-base)*.68+(grit-.5)*.24;
          progress=clamp(progress+streak*4.*progress*(1.-progress),0.,1.);
        }else if(kind<2){
          vec4 bands=texture2D(coalMap,uv*vec2(.34,.42));
          vec4 broad=texture2D(coalMap,uv*vec2(.13,.21));
          groove=1.-bands.b;
          streak=(.5-bands.g)*.96+(.5-tex.g)*.56+(.5-broad.a)*.64+(grit-.5)*.24;
          progress=clamp(progress+streak*4.*progress*(1.-progress),0.,1.);
        }
        float brown=smoothstep(.05,.52,progress);
        float charred=smoothstep(.32,.85,progress);
        float fiber=smoothstep(.24,.67,progress);
        float crossSplit=smoothstep(.56,.98,progress);
        float edge=clamp(max(border.x*fiber,border.y*crossSplit)+.2*(grit-.5),0.,1.);
        float split=max(smoothstep(.845,1.,edge),border.z);
        float thread=smoothstep(.58,.8,1.-tex.g+.52*streak)*fiber;
        float veinsFine=crack*crack*crossSplit*smoothstep(.32,.65,grit);
        float fissure=groove*groove*fiber*smoothstep(.27,.64,grit+streak);
        split=max(split,.72*thread+.48*veinsFine+.53*fissure);
        if(cut) split=checkMask;
        float relief=grain-.115*split*charred;
        vec3 t=cross(dy,N),b=cross(N,dx);
        float scale=kind==1?.008:.022;
        if(cut) scale=.002;
        if(kind==2) scale=.002;
        N=normalize(N-scale*(t*dFdx(relief)+b*dFdy(relief))/max(abs(dot(dx,t)),.0000001));
        vec3 sp=source-p;
        float ao=held>.5?1.:occlusion(N);
        float lit=(direct(N,sp)*1.28+direct(N,sp+vec3(.99,-.29,-.25))*.58+
                    direct(N,sp+vec3(-.33,.81,-.31))*.59)*flicker;
        lit+=impact.w*direct(N,impact.xyz-p+vec3(0.,.32,0.));
        vec3 surface=(p+.09*N).xzy*vec3(.2,.2857143,.2)+vec3(.5,.5,0.);
        float localFire=texture(gasMap,surface).r;
        lit+=localFire*1.36;
        float ember=direct(N,vec3(-.5,.57,1.26)-p);
        lit+=direct(N,sp+vec3(-.06,.22,1.25))*.9*flicker;
        vec3 lightColor=vec3(1.,.43,.125)*(lit+.075)+vec3(1.,.19,.025)*ember*.57;
        lightColor.g+=.09*lit*lit;
        lightColor.b+=.032*lit*lit;
        lightColor*=power;
        if(held>.5) lightColor=(vec3(1.,.61,.32)/(1.+.21*(held-1.)))*(.42+.74*max(0.,dot(N,normalize(vec3(-.4,1.,.58)))));
        vec3 color;
        if(kind==2) {
          float shine=pow(max(0.,dot(reflect(-normalize(sp),N),normalize(cameraPosition-p))),12.);
          color=vec3(1.,.48,.19)*(.006+.19*lit+.8*shine)*(.44+grit)*ao*smoothstep(-1.14,-.27,p.y);
        } else if(kind>=3) {
          float fire=sin(seed*17.+clock*2.7+6.*p.x)*.18+.82;
          color=lightColor*(.025+grit*grit*.22)*ao;
          float glow=heat*fire*(kind==4?1.69:.81)+localFire;
          color+=vec3(1.,.28,.031)*glow*(crack*grit*.33+.69*smoothstep(.51,1.,grit));
          color+=vec3(1.,.34,.075)*glow*exp(-4.*length((p-vec3(-.69,.2,.86)).xz))*(grit+crack*.21);
        } else if(cut) {
          vec3 fresh=wood*vec3(.83,.93,1.08);
          vec3 toast=fresh*mix(vec3(1.),vec3(.53,.32,.17),brown);
          float ash=smoothstep(.32,.93,loss)*smoothstep(.31,.72,grain+.24*grit);
          float carbon=(.026+.12*grain*grain+.21*ash)*(1.-.84*checkMask);
          color=lightColor*ao*mix(toast,vec3(carbon),charred);
          float hot=smoothstep(.32,.84,temp)*smoothstep(.37,.86,progress);
          float pulse=.82+.11*sin(clock*4.1+p.y*24.)+.07*sin(clock*7.3+p.x*13.);
          float glow=hot*pulse*(.057+checkMask*1.17+.28*max(pores,0.))*(1.-.75*loss);
          color+=vec3(1.,.112+.17*glow,.016)*glow;
        } else {
          float bark=kind==0?.74:1.04;
          float albedo=bark*pow(max(.01,grain),1.6)*1.32;
          float ash=smoothstep(.61,.97,grit+.18*loss)*smoothstep(.15,.83,loss);
          float coal=.033+.139*grain*grain+.25*ash;
          vec3 toasted=albedo*mix(vec3(1.),vec3(.62,.39,.2),brown);
          color=lightColor*ao*mix(toasted,vec3(coal),charred)*.75*(1.-.52*split*charred);
          float hot=smoothstep(.28,.79,temp+.121*(grit-.5))*smoothstep(.36,.79,progress);
          float pulse=.68+.16*sin(clock*3.4+5.*p.x+8.*p.z)+.16*sin(clock*6.7+p.y*16.);
          float veins=split*(.05+.99*smoothstep(.37,.75,grit+.65*streak))
                    +.42*fissure+.23*veinsFine+.12*smoothstep(.49,.84,grit);
          float glow=hot*veins*pulse*(1.-.43*loss);
          color+=vec3(1.,.165+.14*glow,.021)*glow;
          color+=vec3(.31,.081,.017)*localFire*charred*grit;
        }
        if(kind>1)color=color*min(1.,power)+vec3(.039,.038,.042)*(.52+grit)*max(.0,.76-power)*(.54+.46*N.y);
        gl_FragColor=vec4(clamp(color,0.,1.),1.);
      }`,
  })
}

export class Log {
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  surface: Surface
  constructor(
    public length: number,
    public radius: number,
    public seed: number,
    public split = false,
    surface?: Surface,
    readonly source: symbol = Symbol('original log'),
  ) {
    this.surface = surface ?? new Surface(length, radius, seed, split)
    this.mesh = new T.Mesh(this.surface.geometry, material(split ? Kind.Split : Kind.Bark, seed))
    this.mesh.material.uniforms.radius.value = radius
  }
  section(first: number, end: number) {
    const { length, offset } = this.surface.span(first, end)
    const surface = this.surface.slice(first, end, this.seed, this.split)
    const part = new Log(length, this.radius, this.seed, this.split, surface, this.source)
    part.mesh.quaternion.copy(this.mesh.quaternion)
    part.mesh.position.set(offset, 0, 0).applyQuaternion(this.mesh.quaternion).add(this.mesh.position)
    return part
  }
  setEnds(a: T.Vector3, b: T.Vector3) {
    this.mesh.position.lerpVectors(a, b, 0.5)
    this.mesh.quaternion.setFromUnitVectors(new V(1, 0, 0), b.clone().sub(a).normalize())
    return this
  }
  register() {
    this.mesh.material.uniforms.indexId.value = light.count.value++
    this.sync()
  }
  sync(radius = this.radius) {
    this.surface.place(this.mesh)
    const i = this.mesh.material.uniforms.indexId.value
    if (i < 0) return
    const { position: p, quaternion: q } = this.mesh
    const d = new V(this.length * 0.5, 0, 0).applyQuaternion(q)
    light.endsA.value[i].set(p.x - d.x, p.y - d.y, p.z - d.z, radius)
    light.endsB.value[i].set(p.x + d.x, p.y + d.y, p.z + d.z, radius)
  }
}
