import * as THREE from "three";

/**
 * Analytisches Fensterlicht: Ein Punkt im Raum ist beleuchtet, wenn der Strahl von dort zur Sonne
 * durch eine Scheibe des Shoji-Gitters geht. Wird für die volumetrischen Lichtstrahlen und den
 * Staub benutzt – kostet keinen Zugriff auf die Schattenkarte und ist auf dem Handy sehr billig.
 */
export const WINDOW_LIGHT_GLSL = /* glsl */ `
uniform mat4 uRoomInv;
uniform vec3 uSunL;
uniform vec4 uWin;   // x0, x1, Unterkante, Oberkante Gitter
uniform vec4 uWin2;  // wallZ, Oberkante Papier, Scheibenbreite, Scheibenhöhe
uniform float uBar;
float windowLight(vec3 pw) {
  vec3 p = (uRoomInv * vec4(pw, 1.0)).xyz;
  if (p.z < uWin2.x) return 0.0;
  float t = (uWin2.x - p.z) / uSunL.z;
  vec3 q = p + uSunL * t;
  float inX = step(uWin.x, q.x) * step(q.x, uWin.y);
  if (q.y > uWin.w) return inX * step(q.y, uWin2.y) * 0.1;
  vec2 g = vec2((q.x - uWin.x) / uWin2.z, (q.y - uWin.z) / uWin2.w);
  vec2 f = abs(fract(g) - 0.5);
  vec2 open = smoothstep(vec2(0.0), vec2(0.07), vec2(0.5) - f - uBar / uWin2.zw);
  return inX * step(uWin.z, q.y) * open.x * open.y;
}
`;

export interface WindowLightUniforms {
  uRoomInv: { value: THREE.Matrix4 };
  uSunL: { value: THREE.Vector3 };
  uWin: { value: THREE.Vector4 };
  uWin2: { value: THREE.Vector4 };
  uBar: { value: number };
}

export function makeWindowLightUniforms(): WindowLightUniforms {
  return {
    uRoomInv: { value: new THREE.Matrix4() },
    uSunL: { value: new THREE.Vector3(0, 1, -1) },
    uWin: { value: new THREE.Vector4() },
    uWin2: { value: new THREE.Vector4(0, 0, 1, 1) },
    uBar: { value: 0.03 },
  };
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const VIEWPOS = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uProjInv;
vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
`;

/** Halbe Auflösung: Ambient Occlusion (r) und volumetrisches Licht (g) */
const FX_FRAG = /* glsl */ `
varying vec2 vUv;
${VIEWPOS}
uniform mat4 uProj;
uniform mat4 uCamWorld;
uniform vec3 uSunW;
uniform vec2 uYRange;
uniform float uTime;
uniform float uDensity;
uniform vec4 uPond;   // x, z, Radius, Wasserspiegel (Radius 0 = kein Teich)
${WINDOW_LIGHT_GLSL}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec3 P = viewPos(vUv);
  float rawDepth = texture2D(tDepth, vUv).r;

  // ---- Ambient Occlusion (Normalen aus der Tiefe, 8 Proben)
  float ao = 1.0;
  if (rawDepth < 0.9999) {
    vec3 N = normalize(cross(dFdx(P), dFdy(P)));
    float rUv = 0.55 * uProj[1][1] / max(1.0, -P.z) * 0.5;
    float ang = ign(gl_FragCoord.xy) * 6.2831853;
    float occ = 0.0;
    for (int i = 0; i < 8; i++) {
      float fi = (float(i) + 0.5) / 8.0;
      float a = ang + fi * 6.2831853 * 2.4;
      vec2 o = vec2(cos(a) * uProj[0][0] / uProj[1][1], sin(a)) * rUv * sqrt(fi);
      vec3 v = viewPos(vUv + o) - P;
      float d2 = dot(v, v);
      occ += max(0.0, dot(N, v) / sqrt(d2 + 1e-4) - 0.12) / (1.0 + d2 * 3.0);
    }
    ao = clamp(1.0 - occ / 8.0 * 2.6, 0.0, 1.0);
  }

  // ---- Volumetrisches Licht: Strahl von der Kamera bis zur Oberfläche abtasten
  vec3 ro = uCamWorld[3].xyz;
  vec3 wp = (uCamWorld * vec4(P, 1.0)).xyz;
  vec3 rd = wp - ro;
  float L = min(length(rd), 90.0);
  rd = normalize(rd);
  float t0 = 0.0;
  if (ro.y > uYRange.y && rd.y < -1e-4) t0 = (uYRange.y - ro.y) / rd.y;
  float seg = max(0.0, L - t0);
  float jit = ign(gl_FragCoord.xy + 17.0);
  float acc = 0.0;
  const int N_STEPS = 14;
  for (int i = 0; i < N_STEPS; i++) {
    vec3 p = ro + rd * (t0 + seg * (float(i) + jit) / float(N_STEPS));
    float haze = 0.7 + 0.3 * sin(p.x * 0.9 + uTime * 0.13) * sin(p.z * 0.7 - uTime * 0.09 + p.y);
    float wl = windowLight(p);
    // Dunst über dem Teich: dichter im Fensterlicht, ganz leicht auch im Schatten
    float mist = 0.0;
    if (uPond.z > 0.0) {
      float r = length(p.xz - uPond.xy);
      mist = (1.0 - smoothstep(uPond.z * 0.55, uPond.z * 1.15, r)) * (1.0 - smoothstep(0.0, 0.55, p.y - uPond.w)) * step(uPond.w - 0.02, p.y);
      mist *= 0.75 + 0.25 * sin(p.x * 3.1 + uTime * 0.31) * sin(p.z * 2.7 - uTime * 0.23);
    }
    acc += wl * haze * (1.0 + mist * 5.0) + mist * 0.12;
  }
  float phase = 0.55 + 1.1 * pow(max(dot(rd, uSunW), 0.0), 2.0);
  float vol = acc / float(N_STEPS) * seg * uDensity * phase;
  vol = 1.0 - exp(-vol);
  gl_FragColor = vec4(ao, vol, 0.0, 1.0);
}
`;

const COPY_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uTexel;
uniform float uThreshold;
void main() {
  vec3 c = texture2D(tMap, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tMap, vUv + uTexel * vec2(0.5, -0.5)).rgb
         + texture2D(tMap, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tMap, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c *= 0.25;
  c = min(c, vec3(24.0));
  if (uThreshold > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    c *= max(0.0, l - uThreshold) / max(l, 1e-4);
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uDir;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 0.227027;
  c += (texture2D(tMap, vUv + uDir * 1.3846).rgb + texture2D(tMap, vUv - uDir * 1.3846).rgb) * 0.316216;
  c += (texture2D(tMap, vUv + uDir * 3.2308).rgb + texture2D(tMap, vUv - uDir * 3.2308).rgb) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
varying vec2 vUv;
${VIEWPOS}
uniform sampler2D tColor;
uniform sampler2D tFx;
uniform sampler2D tBlur;
uniform sampler2D tBloom;
uniform vec2 uFxTexel;
uniform vec3 uBeamColor;
uniform float uFocus;
uniform float uDof;
uniform float uBloom;
uniform float uAo;
uniform float uTime;
void main() {
  vec3 col = texture2D(tColor, vUv).rgb;
  // leichte Tiefenunschärfe: scharf auf dem Becken, weich in der Ferne und ganz nah
  float dist = -viewPos(vUv).z;
  float coc = clamp((abs(dist - uFocus) / uFocus - 0.1) * uDof, 0.0, 1.0);
  col = mix(col, texture2D(tBlur, vUv).rgb, coc);
  // AO (weich über 4 Proben) und Lichtstrahlen
  vec2 fx = (texture2D(tFx, vUv + uFxTexel * vec2(-1.0, -1.0)).rg + texture2D(tFx, vUv + uFxTexel * vec2(1.0, -1.0)).rg
           + texture2D(tFx, vUv + uFxTexel * vec2(-1.0, 1.0)).rg + texture2D(tFx, vUv + uFxTexel * vec2(1.0, 1.0)).rg) * 0.25;
  col *= mix(1.0, fx.r, uAo);
  col += uBeamColor * fx.g;
  col += texture2D(tBloom, vUv).rgb * uBloom;
  // Vignette
  vec2 q = vUv - 0.5;
  col *= 1.0 - dot(q, q) * 0.55;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // feines Korn gegen Farbstufen
  float n = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor.rgb += (n - 0.5) / 255.0 * 1.5;
}
`;

export interface PostSettings {
  beamColor: THREE.Color;
  density: number;
  focus: number;
  dof: number;
  bloom: number;
  time: number;
  sunW: THREE.Vector3;
  yRange: THREE.Vector2;
  /** Teich für den Dunst: x, z, Radius, Wasserspiegel (Radius 0 = keiner) */
  pond?: THREE.Vector4;
}

/**
 * Render-Pipeline: Szene (HDR, MSAA) → AO + Lichtstrahlen (½) → Unschärfe (¼) → Bloom (⅛) →
 * Zusammensetzen mit Tiefenunschärfe, ACES-Tonemapping und Vignette.
 */
export class PostFX {
  readonly light = makeWindowLightUniforms();
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.WebGLRenderTarget;
  private fx: THREE.WebGLRenderTarget;
  private q1: THREE.WebGLRenderTarget;
  private q2: THREE.WebGLRenderTarget;
  private e1: THREE.WebGLRenderTarget;
  private e2: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private fxMat: THREE.ShaderMaterial;
  private copyMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compMat: THREE.ShaderMaterial;
  private w = 2;
  private h = 2;

  constructor(renderer: THREE.WebGLRenderer, touch: boolean) {
    this.renderer = renderer;
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.scene = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      samples: touch ? 2 : 4,
      depthTexture: new THREE.DepthTexture(2, 2),
    });
    this.scene.depthTexture!.type = THREE.UnsignedIntType;
    this.fx = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.q1 = new THREE.WebGLRenderTarget(2, 2, hdr);
    this.q2 = new THREE.WebGLRenderTarget(2, 2, hdr);
    this.e1 = new THREE.WebGLRenderTarget(2, 2, hdr);
    this.e2 = new THREE.WebGLRenderTarget(2, 2, hdr);

    const depth = { value: this.scene.depthTexture };
    const projInv = { value: new THREE.Matrix4() };
    const mk = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
    this.fxMat = mk(FX_FRAG, {
      tDepth: depth,
      uProjInv: projInv,
      uProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uSunW: { value: new THREE.Vector3() },
      uYRange: { value: new THREE.Vector2(-1.3, 9) },
      uTime: { value: 0 },
      uDensity: { value: 0.02 },
      uPond: { value: new THREE.Vector4() },
      ...this.light,
    });
    this.copyMat = mk(COPY_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } });
    this.blurMat = mk(BLUR_FRAG, { tMap: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.compMat = mk(
      COMPOSITE_FRAG,
      {
        tDepth: depth,
        uProjInv: projInv,
        tColor: { value: this.scene.texture },
        tFx: { value: this.fx.texture },
        tBlur: { value: this.q1.texture },
        tBloom: { value: this.e1.texture },
        uFxTexel: { value: new THREE.Vector2() },
        uBeamColor: { value: new THREE.Color() },
        uFocus: { value: 20 },
        uDof: { value: 1 },
        uBloom: { value: 0.6 },
        uAo: { value: 0.85 },
        uTime: { value: 0 },
      },
      { toneMapped: true },
    );
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compMat);
    this.quad.frustumCulled = false;
  }

  setSize(w: number, h: number) {
    this.w = Math.max(2, Math.floor(w));
    this.h = Math.max(2, Math.floor(h));
    this.scene.setSize(this.w, this.h);
    const hw = Math.ceil(this.w / 2);
    const hh = Math.ceil(this.h / 2);
    this.fx.setSize(hw, hh);
    this.q1.setSize(Math.ceil(this.w / 4), Math.ceil(this.h / 4));
    this.q2.setSize(Math.ceil(this.w / 4), Math.ceil(this.h / 4));
    this.e1.setSize(Math.ceil(this.w / 8), Math.ceil(this.h / 8));
    this.e2.setSize(Math.ceil(this.w / 8), Math.ceil(this.h / 8));
    (this.compMat.uniforms.uFxTexel!.value as THREE.Vector2).set(0.5 / hw, 0.5 / hh);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.cam);
  }

  private blur(a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget, spread: number) {
    const u = this.blurMat.uniforms;
    u.tMap!.value = a.texture;
    (u.uDir!.value as THREE.Vector2).set(spread / a.width, 0);
    this.pass(this.blurMat, b);
    u.tMap!.value = b.texture;
    (u.uDir!.value as THREE.Vector2).set(0, spread / a.height);
    this.pass(this.blurMat, a);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, s: PostSettings) {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);

    const f = this.fxMat.uniforms;
    (f.uProjInv!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    (f.uProj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
    (f.uCamWorld!.value as THREE.Matrix4).copy(camera.matrixWorld);
    (f.uSunW!.value as THREE.Vector3).copy(s.sunW);
    (f.uYRange!.value as THREE.Vector2).copy(s.yRange);
    f.uTime!.value = s.time;
    f.uDensity!.value = s.density;
    if (s.pond) (f.uPond!.value as THREE.Vector4).copy(s.pond);
    else (f.uPond!.value as THREE.Vector4).set(0, 0, 0, 0);
    this.pass(this.fxMat, this.fx);

    // ¼: weichgezeichnete Szene für die Tiefenunschärfe
    const c = this.copyMat.uniforms;
    c.tMap!.value = this.scene.texture;
    (c.uTexel!.value as THREE.Vector2).set(1 / this.w, 1 / this.h);
    c.uThreshold!.value = 0;
    this.pass(this.copyMat, this.q1);
    this.blur(this.q1, this.q2, 1.2);
    // ⅛: Bloom aus den hellen Bereichen
    c.tMap!.value = this.q1.texture;
    (c.uTexel!.value as THREE.Vector2).set(1 / this.q1.width, 1 / this.q1.height);
    c.uThreshold!.value = 1.0;
    this.pass(this.copyMat, this.e1);
    this.blur(this.e1, this.e2, 1.6);
    this.blur(this.e1, this.e2, 2.6);

    const u = this.compMat.uniforms;
    (u.uBeamColor!.value as THREE.Color).copy(s.beamColor);
    u.uFocus!.value = s.focus;
    u.uDof!.value = s.dof;
    u.uBloom!.value = s.bloom;
    u.uTime!.value = s.time % 10;
    this.pass(this.compMat, null);
  }

  dispose() {
    for (const t of [this.scene, this.fx, this.q1, this.q2, this.e1, this.e2]) t.dispose();
    for (const m of [this.fxMat, this.copyMat, this.blurMat, this.compMat]) m.dispose();
  }
}
