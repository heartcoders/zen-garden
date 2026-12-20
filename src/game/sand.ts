import * as THREE from "three";
import { MASK_SAND, MASK_OUTSIDE, MASK_ROCK, MASK_POND, WATER_Y, insideShape, pondSdf, type BasinSpec, type Obstacle } from "./basin";
import { WINDOW_LIGHT_GLSL, makeWindowLightUniforms, type WindowLightUniforms } from "./post";
import { mulberry32, Simplex2 } from "./noise";

/** Ab dieser Restabweichung gilt Sand als glatt */
export const FLAT_TOLERANCE = 0.03;
/** So ordentlich müssen die Rillen sein (0..1), damit eine Stelle als fertig zählt */
export const NEAT_REQUIRED = 0.4;
/** Texel pro Welteinheit für die feine Struktur (Rillen, Körnung) */
const DETAIL_RES = 64;
/** Wertebereich der feinen Struktur in Welteinheiten (±) */
const DSCALE = 0.06;
/** Böschungswinkel ~32° */
const REPOSE = Math.tan(THREE.MathUtils.degToRad(32));

export interface RakeParams {
  width: number;
  tineSpacing: number;
  grooveDepth: number;
}

export const DEFAULT_RAKE: RakeParams = {
  width: 1.45,
  tineSpacing: 0.18,
  grooveDepth: 0.036,
};

/** Wird für jeden hochgeschleuderten Sandklumpen aufgerufen */
export type SprayFn = (x: number, y: number, z: number, vx: number, vy: number, vz: number, vol: number) => void;

function hash2(i: number, j: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Glatte Wertrauschfunktion 0..1 */
function vnoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let fx = x - i;
  let fy = y - j;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(i, j);
  const b = hash2(i + 1, j);
  const c = hash2(i, j + 1);
  const d = hash2(i + 1, j + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

type Rect = { i0: number; j0: number; i1: number; j1: number };
const emptyRect = (): Rect => ({ i0: Infinity, j0: Infinity, i1: -Infinity, j1: -Infinity });
const grow = (r: Rect, i0: number, j0: number, i1: number, j1: number) => {
  r.i0 = Math.min(r.i0, i0);
  r.j0 = Math.min(r.j0, j0);
  r.i1 = Math.max(r.i1, i1);
  r.j1 = Math.max(r.j1, j1);
};

/**
 * Das Sandfeld.
 * - Grobes Höhenfeld `base` (Geometrie, Ziel 0) mit Materialtransport und Abrutschen.
 * - Feine Struktur `detail` (Rillen, Körnung, Spritzer) als hochauflösende Textur,
 *   die im Shader als Normalen-/Schattierungsdetail ausgewertet wird.
 */
export class SandField {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  playable: number;
  /** feste Hindernisse inkl. umgefallener Steine (für Ringe) */
  readonly obstacles: Obstacle[];
  doneCount = 0;
  /** Sand, den der Rechen gerade vor sich herschiebt (Höhe × Zellen) */
  load = 0;
  onSpray: SprayFn | null = null;

  private spec: BasinSpec;
  private cols: number;
  private rows: number;
  private width: number;
  private depth: number;
  private dx: number;
  private dz: number;
  private base: Float32Array;
  private mask: Uint8Array;
  private state: Uint8Array; // 0 unberührt, 1 berührt, 2 fertig
  private neat: Float32Array;
  private positions: Float32Array;
  private normals: Float32Array;
  private doneAttr: Float32Array;
  private geometry: THREE.BufferGeometry;
  private dirty = emptyRect();
  private relaxRect = emptyRect();
  private relaxFrames = 0;

  // feine Struktur
  private dCols: number;
  private dRows: number;
  private ddx: number;
  private ddz: number;
  private detail: Float32Array;
  private detailBytes: Uint8Array;
  private detailTex: THREE.DataTexture;
  private detailDirty = emptyRect();

  private rand: () => number;
  private phaseSeed: number;
  private frontBuf = new Int32Array(4096);
  private sideBuf = new Int32Array(4096);

  private uniforms: Record<string, THREE.IUniform>;

  constructor(spec: BasinSpec, light: WindowLightUniforms = makeWindowLightUniforms()) {
    this.spec = spec;
    this.rand = mulberry32(spec.seed ^ 0x5bd1e995);
    this.phaseSeed = this.rand() * 100;
    const { cols, rows, width, depth } = spec;
    this.cols = cols;
    this.rows = rows;
    this.width = width;
    this.depth = depth;
    this.dx = width / (cols - 1);
    this.dz = depth / (rows - 1);
    this.base = spec.base.slice();
    this.mask = spec.mask;
    const n = cols * rows;
    this.state = new Uint8Array(n);
    this.neat = new Float32Array(n);

    // ---------------- Geometrie
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.doneAttr = new Float32Array(n);
    const ao = new Float32Array(n);
    const pondD = new Float32Array(n).fill(9);
    const hw = width / 2;
    const hd = depth / 2;
    let playable = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const x = -hw + i * this.dx;
        const z = -hd + j * this.dz;
        this.positions[k * 3] = x;
        this.positions[k * 3 + 1] = this.base[k]!;
        this.positions[k * 3 + 2] = z;
        if (this.mask[k] === MASK_SAND) playable++;
        else if (this.mask[k] !== MASK_OUTSIDE) this.doneAttr[k] = 1;

        // Umgebungsverdeckung: am Rahmen und an Steinen dunkler
        let wd = 0;
        while (wd < 0.6 && insideShape(spec.shape, x, z, hw, hd, spec.cornerRadius, wd + 0.05)) wd += 0.05;
        let a = 0.55 + 0.45 * THREE.MathUtils.smoothstep(wd, 0, 0.6);
        for (const r of spec.obstacles) {
          const d = Math.hypot(x - r.x, z - r.z) - r.r * 0.85;
          a *= 0.6 + 0.4 * THREE.MathUtils.smoothstep(d, 0, 0.55);
        }
        ao[k] = a;
        if (spec.pond) pondD[k] = Math.max(-3, Math.min(9, pondSdf(spec.pond, x, z)));
      }
    }
    this.playable = playable;
    this.obstacles = spec.obstacles.map((o) => ({ ...o }));

    const idx: number[] = [];
    const m = this.mask;
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (m[a] && m[b] && m[c] && m[d]) idx.push(a, c, b, b, c, d);
        else {
          if (m[a] && m[c] && m[b]) idx.push(a, c, b);
          if (m[b] && m[c] && m[d]) idx.push(b, c, d);
          if (m[a] && m[c] && m[d] && !m[b]) idx.push(a, c, d);
          if (m[a] && m[b] && m[d] && !m[c]) idx.push(a, d, b);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("normal", new THREE.BufferAttribute(this.normals, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aDone", new THREE.BufferAttribute(this.doneAttr, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
    geo.setAttribute("aPondD", new THREE.BufferAttribute(pondD, 1));
    geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    this.geometry = geo;
    this.recomputeNormals(0, 0, cols - 1, rows - 1);
    geo.computeBoundingSphere();

    // ---------------- Feine Struktur
    this.dCols = Math.round(width * DETAIL_RES) + 1;
    this.dRows = Math.round(depth * DETAIL_RES) + 1;
    this.ddx = width / (this.dCols - 1);
    this.ddz = depth / (this.dRows - 1);
    this.detail = new Float32Array(this.dCols * this.dRows);
    this.detailBytes = new Uint8Array(this.dCols * this.dRows);
    this.initDetail();
    this.detailTex = new THREE.DataTexture(this.detailBytes, this.dCols, this.dRows, THREE.RedFormat, THREE.UnsignedByteType);
    this.detailTex.unpackAlignment = 1;
    this.detailTex.magFilter = THREE.LinearFilter;
    this.detailTex.minFilter = THREE.LinearFilter;
    this.detailTex.generateMipmaps = false;
    this.detailTex.needsUpdate = true;

    // ---------------- Material
    this.uniforms = {
      uDetail: { value: this.detailTex },
      uDCount: { value: new THREE.Vector2(this.dCols, this.dRows) },
      uWorldTexel: { value: new THREE.Vector2(this.ddx, this.ddz) },
      uSize: { value: new THREE.Vector2(width, depth) },
      uHint: { value: 0 },
      uTime: { value: 0 },
      uSunView: { value: new THREE.Vector3(0, 1, 0) },
      uSunW: { value: new THREE.Vector3(0.5, 0.5, -0.5) },
      uCaustCol: { value: new THREE.Color(1, 0.9, 0.7) },
      ...light,
    };
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 });
    const uniforms = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          attribute float aDone;
          attribute float aAO;
          attribute float aPondD;
          varying float vDone;
          varying float vAO;
          varying float vPondD;
          varying float vH;
          varying vec2 vXZ;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vDone = aDone;
          vAO = aAO;
          vPondD = aPondD;
          vH = position.y;
          vXZ = position.xz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform sampler2D uDetail;
          uniform vec2 uDCount;
          uniform vec2 uWorldTexel;
          uniform vec2 uSize;
          uniform float uHint;
          uniform float uTime;
          uniform vec3 uSunView;
          uniform vec3 uSunW;
          uniform vec3 uCaustCol;
          varying float vDone;
          varying float vAO;
          varying float vPondD;
          varying float vH;
          varying vec2 vXZ;
          ${WINDOW_LIGHT_GLSL}
          // Wasser-Kaustiken (klassisches Iterationsmuster), 0..1
          float caustic(vec2 p, float t) {
            vec2 i = p;
            float c = 1.0;
            for (int n = 0; n < 4; n++) {
              float tt = t * (1.0 - (3.5 / float(n + 1)));
              i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
              c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
            }
            c /= 4.0;
            c = 1.17 - pow(c, 1.4);
            return clamp(pow(abs(c), 8.0), 0.0, 1.5);
          }
          float zhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vnoise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(zhash(i), zhash(i + vec2(1.0, 0.0)), f.x),
                       mix(zhash(i + vec2(0.0, 1.0)), zhash(i + vec2(1.0, 1.0)), f.x), f.y);
          }
          float dH(vec2 uv) { return (texture2D(uDetail, uv).r - 0.50196) * ${(2 * DSCALE).toFixed(4)}; }`,
        )
        .replace(
          "vec4 diffuseColor = vec4( diffuse, opacity );",
          `vec2 dUv = ((vXZ + uSize * 0.5) / uWorldTexel + 0.5) / uDCount;
          vec2 dTex = 1.0 / uDCount;
          float hC = dH(dUv);
          vec3 rawSand = vec3(0.70, 0.62, 0.49);
          vec3 touchedSand = vec3(0.76, 0.69, 0.56);
          vec3 rakedSand = vec3(0.85, 0.79, 0.67);
          vec3 sandCol = vDone < 0.5
            ? mix(rawSand, touchedSand, vDone * 2.0)
            : mix(touchedSand, rakedSand, (vDone - 0.5) * 2.0);
          float tone = vnoise(vXZ * 1.1) * 0.6 + vnoise(vXZ * 3.7 + 9.0) * 0.4;
          sandCol *= 0.92 + tone * 0.14;
          sandCol = mix(sandCol, sandCol * vec3(1.04, 0.98, 0.92), vnoise(vXZ * 0.6 - 4.0));
          float grain = zhash(floor(vXZ * 180.0)) - 0.5;
          sandCol *= 1.0 + grain * 0.07;
          float cavity = clamp(1.0 + hC * ${(1 / DSCALE).toFixed(3)} * 0.22, 0.85, 1.06);
          // Mikroschatten: Rillen und Körner werfen bei flacher Sonne echte Schatten
          {
            vec2 sd = normalize(uSunW.xz);
            float tanEl = uSunW.y / max(0.05, length(uSunW.xz));
            float sh = 1.0;
            for (int i = 1; i <= 5; i++) {
              float dist = 0.014 * float(i) * (1.0 + float(i) * 0.25);
              float h = dH(dUv + sd * dist / uWorldTexel / uDCount);
              sh = min(sh, 1.0 - smoothstep(0.0, 0.008, h - hC - dist * tanEl));
            }
            sandCol *= mix(0.5, 1.0, sh);
          }
          sandCol *= cavity * vAO;
          // Teich: nasser Uferstreifen, darunter Schlamm, Kies und Moos
          float wet = 1.0 - smoothstep(0.0, 0.42, vPondD);
          float under = 1.0 - smoothstep(-0.12, 0.06, vPondD);
          if (wet > 0.0) {
            sandCol = mix(sandCol, sandCol * vec3(0.66, 0.6, 0.52), wet * 0.85);
            // unregelmäßiger Kies: zwei Größen, verschobene Zellen, wenig Kontrast
            vec2 q = vXZ * 17.0 + vec2(vnoise(vXZ * 3.0), vnoise(vXZ * 3.0 + 5.0)) * 1.7;
            vec2 cell = floor(q);
            vec2 f = fract(q) - 0.5 + (vec2(zhash(cell), zhash(cell + 3.1)) - 0.5) * 0.5;
            float pr = 0.18 + 0.2 * zhash(cell + 4.4);
            float pebble = smoothstep(pr, pr - 0.1, length(f)) * step(0.55, zhash(cell + 9.2));
            vec3 mud = vec3(0.30, 0.26, 0.19) * (0.75 + 0.45 * vnoise(vXZ * 5.0));
            vec3 peb = mix(vec3(0.36, 0.34, 0.31), vec3(0.46, 0.40, 0.31), zhash(cell + 7.7)) * (0.7 + 0.3 * zhash(cell + 1.3));
            vec3 bed = mix(mud, peb, pebble * 0.7);
            float moss = smoothstep(0.55, 0.8, vnoise(vXZ * 1.7 + 30.0)) * smoothstep(-0.05, -0.5, vPondD);
            bed = mix(bed, vec3(0.20, 0.27, 0.12), moss * 0.8);
            sandCol = mix(sandCol, bed, under);
          }
          sandCol = pow(sandCol, vec3(2.2)); // sRGB -> linear
          vec4 diffuseColor = vec4( sandCol, opacity );`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          {
            float hL = dH(dUv - vec2(dTex.x, 0.0));
            float hR = dH(dUv + vec2(dTex.x, 0.0));
            float hD = dH(dUv - vec2(0.0, dTex.y));
            float hU = dH(dUv + vec2(0.0, dTex.y));
            vec2 g = vec2((hR - hL) / (2.0 * uWorldTexel.x), (hU - hD) / (2.0 * uWorldTexel.y));
            vec3 wn = inverseTransformDirection(normal, viewMatrix);
            g *= 1.0 - (1.0 - smoothstep(-0.12, 0.06, vPondD));
            wn = normalize(wn + vec3(-g.x, 0.0, -g.y) * 1.5);
            normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          }`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          {
            vec3 hv = normalize(uSunView + normalize(vViewPosition));
            float spark = step(0.9955, zhash(floor(vXZ * 260.0)));
            float glint = spark * pow(max(dot(normal, hv), 0.0), 48.0);
            totalEmissiveRadiance += vec3(1.0, 0.96, 0.86) * glint * 1.3 * vAO;
            float pulse = 0.55 + 0.45 * sin(uTime * 7.0);
            totalEmissiveRadiance += vec3(0.05, 0.42, 0.50) * uHint * pulse * step(vDone, 0.99);
            float uw = 1.0 - smoothstep(-0.1, 0.02, vPondD);
            if (uw > 0.0) {
              vec3 wp = vec3(vXZ.x, ${WATER_Y.toFixed(3)}, vXZ.y);
              float lit = windowLight(wp);
              float cz = caustic(vXZ * 3.2 + 40.0, uTime * 0.55) + caustic(vXZ * 5.3 - 17.0, uTime * 0.4 + 3.0) * 0.6;
              totalEmissiveRadiance += uCaustCol * cz * (lit * 0.55 + 0.05) * uw * diffuseColor.rgb * 3.0;
            }
          }`,
        );
    };

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
  }

  // ------------------------------------------------------------------ Zugriff

  get progress(): number {
    return this.playable === 0 ? 1 : this.doneCount / this.playable;
  }

  setHint(v: number) {
    this.uniforms.uHint!.value = v;
  }

  setTime(t: number) {
    this.uniforms.uTime!.value = t;
  }

  setSunWorld(v: THREE.Vector3) {
    (this.uniforms.uSunW!.value as THREE.Vector3).copy(v);
  }

  setSunView(v: THREE.Vector3) {
    (this.uniforms.uSunView!.value as THREE.Vector3).copy(v);
  }

  heightAt(x: number, z: number): number {
    const { cols, rows } = this;
    const fx = THREE.MathUtils.clamp((x + this.width / 2) / this.dx, 0, cols - 1.001);
    const fz = THREE.MathUtils.clamp((z + this.depth / 2) / this.dz, 0, rows - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const b = this.base;
    const k = j * cols + i;
    return (b[k]! * (1 - tx) + b[k + 1]! * tx) * (1 - tz) + (b[k + cols]! * (1 - tx) + b[k + cols + 1]! * tx) * tz;
  }

  /** Liegt der Punkt über spielbarem Sand? */
  isSand(x: number, z: number): boolean {
    const i = Math.round((x + this.width / 2) / this.dx);
    const j = Math.round((z + this.depth / 2) / this.dz);
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return false;
    return this.mask[j * this.cols + i] === MASK_SAND;
  }

  /** Liegt der Punkt über dem Teich? */
  isPond(x: number, z: number): boolean {
    const i = Math.round((x + this.width / 2) / this.dx);
    const j = Math.round((z + this.depth / 2) / this.dz);
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return false;
    return this.mask[j * this.cols + i] === MASK_POND;
  }

  setCausticColor(c: THREE.Color) {
    (this.uniforms.uCaustCol!.value as THREE.Color).copy(c);
  }

  // ------------------------------------------------------------------ Rechen

  /**
   * Ein Rechen-Schritt von (ax,az) nach (cx,cz).
   * q: Ruhe 0..1 (1 = langsam und sauber, 0 = viel zu schnell), speed in Welteinheiten/s.
   */
  rakeStep(
    ax: number, az: number, cx: number, cz: number,
    dirX: number, dirZ: number, q: number, speed: number, rake: RakeParams,
  ) {
    const { cols, rows } = this;
    const hw = this.width / 2;
    const hd = this.depth / 2;
    const nx = -dirZ;
    const nz = dirX;
    const halfW = rake.width / 2;
    const BACK = 0.2;
    const FRONT = 0.06;
    const BAND = 0.14; // Wall vor dem Rechen
    const SIDE = 0.16; // Wülste an den Enden
    const mess = 1 - q;

    // Hüllrechteck des gedrehten Arbeitsbereichs
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const al of [-BACK, FRONT + BAND]) {
      for (const o of [-(halfW + SIDE), halfW + SIDE]) {
        const x = cx + dirX * al + nx * o;
        const z = cz + dirZ * al + nz * o;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    }
    const i0 = Math.max(0, Math.floor((minX + hw) / this.dx));
    const i1 = Math.min(cols - 1, Math.ceil((maxX + hw) / this.dx));
    const j0 = Math.max(0, Math.floor((minZ + hd) / this.dz));
    const j1 = Math.min(rows - 1, Math.ceil((maxZ + hd) / this.dz));
    if (i0 > i1 || j0 > j1) return;

    let picked = 0;
    let nFront = 0;
    let nSide = 0;
    const base = this.base;
    const rand = this.rand;

    for (let j = j0; j <= j1; j++) {
      const pz = -hd + j * this.dz - cz;
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        if (this.mask[k] !== MASK_SAND) continue;
        const px = -hw + i * this.dx - cx;
        const along = px * dirX + pz * dirZ;
        const off = px * nx + pz * nz;
        const aoff = Math.abs(off);

        if (along > FRONT && along <= FRONT + BAND && aoff <= halfW) {
          if (nFront < this.frontBuf.length) this.frontBuf[nFront++] = k;
          continue;
        }
        if (along >= -BACK && along <= FRONT && aoff > halfW && aoff <= halfW + SIDE) {
          if (nSide < this.sideBuf.length) this.sideBuf[nSide++] = k;
          continue;
        }
        if (along < -BACK || along > FRONT || aoff > halfW + 0.04) continue;

        const w = aoff < halfW - 0.08 ? 1 : Math.max(0, (halfW + 0.04 - aoff) / 0.12);
        let b = base[k]!;
        if (b > 0) {
          // Sand aufnehmen – große Hügel brauchen mehrere Züge
          const take = Math.min(b, Math.max(0.006, b * 0.22) * w);
          b -= take;
          picked += take;
        } else if (b < 0) {
          // Kuhlen zuerst mit mitgeführtem Sand füllen, dann rieselt etwas nach
          const fromLoad = Math.min(-b * 0.5 * w, this.load * 0.08);
          this.load -= fromLoad;
          b += fromLoad;
          b += Math.min(-b, Math.max(0.004, -b * 0.11) * w);
        }
        // Zu schnell: der Sand bleibt uneben zurück
        if (mess > 0.25) b += (rand() - 0.5) * 0.09 * (mess - 0.25) * (mess - 0.25) * 1.8 * w;
        base[k] = b;

        this.neat[k] = this.neat[k]! + (q - this.neat[k]!) * Math.min(1, w * 0.35);
        if (this.state[k] === 0) {
          this.state[k] = 1;
          this.doneAttr[k] = 0.5;
        }
        this.positions[k * 3 + 1] = b;
        this.evalCell(k);
      }
    }

    this.load += picked;

    // Ein Teil des Sands bildet den Wall direkt vor dem Rechen
    if (nFront > 0 && this.load > 0) {
      const amt = this.load * 0.04;
      this.load -= amt;
      const per = amt / nFront;
      for (let f = 0; f < nFront; f++) this.addBase(this.frontBuf[f]!, per);
    }
    // Zu viel Sand quillt seitlich heraus (Wülste)
    const cap = 4 + 22 * q * q;
    if (nSide > 0 && this.load > cap) {
      const amt = (this.load - cap) * (0.08 + 0.4 * mess);
      this.load -= amt;
      const per = amt / nSide;
      for (let f = 0; f < nSide; f++) this.addBase(this.sideBuf[f]!, per * (0.6 + rand() * 0.8));
    }
    // Sand verdichtet sich und rieselt durch die Zinken
    this.load *= 0.982;

    // Zu schnell: Sand spritzt nach vorn und zur Seite
    if (mess > 0.45 && this.onSpray) {
      const m2 = (mess - 0.45) / 0.55;
      const expected = m2 * m2 * Math.min(speed, 25) * 0.2;
      let count = Math.floor(expected + rand());
      while (count-- > 0) {
        const vol = Math.min(0.05, 0.012 + this.load * 0.004);
        this.load = Math.max(0, this.load - vol);
        const o = (rand() * 2 - 1) * halfW * 1.1;
        const sx = cx + dirX * (FRONT + 0.05) + nx * o;
        const sz = cz + dirZ * (FRONT + 0.05) + nz * o;
        const sp = Math.min(speed, 12);
        const fwd = sp * (0.12 + rand() * 0.2);
        const lat = (rand() - 0.5) * sp * 0.16 + Math.sign(o) * rand() * sp * 0.08;
        this.onSpray(
          sx, this.heightAt(sx, sz) + 0.04, sz,
          dirX * fwd + nx * lat, 1.0 + rand() * 1.8 * (0.4 + mess), dirZ * fwd + nz * lat,
          vol,
        );
      }
    }

    this.sweepDetail(ax, az, cx, cz, dirX, dirZ, q, rake);
    this.touch(i0, j0, i1, j1);
  }

  /** Beim Loslassen fällt der mitgeführte Sand als Häufchen vor den Rechen */
  dropLoad(cx: number, cz: number, dirX: number, dirZ: number, rake: RakeParams) {
    if (this.load <= 0.01) {
      this.load = 0;
      return;
    }
    const nx = -dirZ;
    const nz = dirX;
    const halfW = rake.width / 2;
    const cells: number[] = [];
    const weights: number[] = [];
    const reach = halfW + 0.3;
    const i0 = Math.max(0, Math.floor((cx - reach + this.width / 2) / this.dx));
    const i1 = Math.min(this.cols - 1, Math.ceil((cx + reach + this.width / 2) / this.dx));
    const j0 = Math.max(0, Math.floor((cz - reach + this.depth / 2) / this.dz));
    const j1 = Math.min(this.rows - 1, Math.ceil((cz + reach + this.depth / 2) / this.dz));
    let wsum = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * this.cols + i;
        if (this.mask[k] !== MASK_SAND) continue;
        const px = -this.width / 2 + i * this.dx - cx;
        const pz = -this.depth / 2 + j * this.dz - cz;
        const along = px * dirX + pz * dirZ - 0.1;
        const off = Math.abs(px * nx + pz * nz);
        if (off > halfW + 0.1) continue;
        const w = Math.exp(-(along * along) / 0.05) * Math.min(1, (halfW + 0.1 - off) / 0.25);
        if (w < 0.02) continue;
        cells.push(k);
        weights.push(w);
        wsum += w;
      }
    }
    if (wsum > 0) {
      const amt = this.load * 0.5;
      for (let c = 0; c < cells.length; c++) this.addBase(cells[c]!, (amt * weights[c]!) / wsum);
      this.touch(i0, j0, i1, j1);
    }
    this.load = 0;
  }

  /** Landender Sandklumpen */
  deposit(x: number, z: number, vol: number) {
    const fi = (x + this.width / 2) / this.dx;
    const fj = (z + this.depth / 2) / this.dz;
    const ci = Math.round(fi);
    const cj = Math.round(fj);
    const W = [0.05, 0.1, 0.05, 0.1, 0.4, 0.1, 0.05, 0.1, 0.05];
    let w = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++, w++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) continue;
        const k = j * this.cols + i;
        if (this.mask[k] !== MASK_SAND) continue;
        this.addBase(k, vol * W[w]!);
        // Einschlag stört die Rillen
        this.neat[k] = Math.max(0, this.neat[k]! - 0.12 * W[w]! * 4);
        this.evalCell(k);
      }
    }
    this.touch(ci - 1, cj - 1, ci + 1, cj + 1);

    // kleiner Krater / Klümpchen in der feinen Struktur
    const ti = Math.round((x + this.width / 2) / this.ddx);
    const tj = Math.round((z + this.depth / 2) / this.ddz);
    const R = 3;
    for (let dj = -R; dj <= R; dj++) {
      for (let di = -R; di <= R; di++) {
        const i = ti + di;
        const j = tj + dj;
        if (i < 0 || j < 0 || i >= this.dCols || j >= this.dRows) continue;
        const r2 = (di * di + dj * dj) / (R * R);
        if (r2 > 1) continue;
        const k = j * this.dCols + i;
        const bump = 0.012 * (1 - r2) * (1 - r2) * (0.6 + this.rand() * 0.6);
        this.detail[k] = this.detail[k]! * (0.75 + 0.25 * r2) + bump;
      }
    }
    grow(this.detailDirty, ti - R, tj - R, ti + R, tj + R);
  }

  /** Liegengebliebener Stein wird zum Hindernis */
  addObstacle(x: number, z: number, r: number) {
    this.obstacles.push({ x, z, r });
    const rr = r * 0.75;
    const i0 = Math.max(0, Math.floor((x - rr + this.width / 2) / this.dx));
    const i1 = Math.min(this.cols - 1, Math.ceil((x + rr + this.width / 2) / this.dx));
    const j0 = Math.max(0, Math.floor((z - rr + this.depth / 2) / this.dz));
    const j1 = Math.min(this.rows - 1, Math.ceil((z + rr + this.depth / 2) / this.dz));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * this.cols + i;
        if (this.mask[k] !== MASK_SAND) continue;
        const px = -this.width / 2 + i * this.dx - x;
        const pz = -this.depth / 2 + j * this.dz - z;
        if (px * px + pz * pz > rr * rr) continue;
        if (this.state[k] === 2) this.doneCount--;
        this.state[k] = 0;
        this.mask[k] = MASK_ROCK;
        this.doneAttr[k] = 1;
        this.playable--;
      }
    }
    grow(this.dirty, i0, j0, i1, j1);
  }

  /** Aufprall eines Steins: Krater mit Rand, Rillen zerstört */
  impact(x: number, z: number, r: number, strength: number) {
    const s = Math.min(1, strength);
    const R = r * 1.7;
    const i0 = Math.max(0, Math.floor((x - R + this.width / 2) / this.dx));
    const i1 = Math.min(this.cols - 1, Math.ceil((x + R + this.width / 2) / this.dx));
    const j0 = Math.max(0, Math.floor((z - R + this.depth / 2) / this.dz));
    const j1 = Math.min(this.rows - 1, Math.ceil((z + R + this.depth / 2) / this.dz));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * this.cols + i;
        if (this.mask[k] !== MASK_SAND) continue;
        const d = Math.hypot(-this.width / 2 + i * this.dx - x, -this.depth / 2 + j * this.dz - z) / r;
        if (d > 1.7) continue;
        const dh = d < 1 ? -0.07 * s * (1 - d * d) : 0.05 * s * Math.sin(((d - 1) / 0.7) * Math.PI);
        this.base[k] = this.base[k]! + dh;
        this.positions[k * 3 + 1] = this.base[k]!;
        this.neat[k] = this.neat[k]! * (0.2 + 0.5 * Math.min(1, d / 1.7));
        if (this.state[k] === 0) {
          this.state[k] = 1;
          this.doneAttr[k] = 0.5;
        }
        this.evalCell(k);
      }
    }
    this.touch(i0, j0, i1, j1);
    // aufgewühlte Körnung
    const ti0 = Math.max(0, Math.floor((x - R + this.width / 2) / this.ddx));
    const ti1 = Math.min(this.dCols - 1, Math.ceil((x + R + this.width / 2) / this.ddx));
    const tj0 = Math.max(0, Math.floor((z - R + this.depth / 2) / this.ddz));
    const tj1 = Math.min(this.dRows - 1, Math.ceil((z + R + this.depth / 2) / this.ddz));
    for (let j = tj0; j <= tj1; j++) {
      for (let i = ti0; i <= ti1; i++) {
        const tx = -this.width / 2 + i * this.ddx;
        const tz = -this.depth / 2 + j * this.ddz;
        const d = Math.hypot(tx - x, tz - z) / R;
        if (d > 1) continue;
        const k = j * this.dCols + i;
        const lump = (vnoise(tx * 12, tz * 12) - 0.5) * 0.03 + (this.rand() - 0.5) * 0.006;
        this.detail[k] = this.detail[k]! + (lump - this.detail[k]!) * (1 - d) * s;
      }
    }
    grow(this.detailDirty, ti0, tj0, ti1, tj1);
  }

  // ------------------------------------------------------------------ Feine Struktur

  private initDetail() {
    const sim = new Simplex2(mulberry32(this.spec.seed ^ 0x27d4eb2d));
    const rand = mulberry32(this.spec.seed ^ 0x165667b1);
    const ang = rand() * Math.PI;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const k2 = (Math.PI * 2) / DEFAULT_RAKE.tineSpacing;
    const hw = this.width / 2;
    const hd = this.depth / 2;
    for (let j = 0; j < this.dRows; j++) {
      const z = -hd + j * this.ddz;
      for (let i = 0; i < this.dCols; i++) {
        const x = -hw + i * this.ddx;
        // Scharrspuren und Krümel
        let v = sim.noise(x * 2.6, z * 2.6) * 0.010 + sim.noise(x * 8.5 + 3, z * 8.5 - 7) * 0.006;
        if (rand() > 0.985) v += (rand() - 0.3) * 0.02;
        v += (rand() - 0.5) * 0.004;
        // verwitterte alte Rillen
        const old = Math.max(0, sim.noise(x * 0.35 + 20, z * 0.35) + 0.1);
        const ga = x * ca + z * sa + sim.noise(x * 0.4, z * 0.4 + 40) * 0.6;
        v += Math.cos(ga * k2) * 0.007 * old;
        this.detail[j * this.dCols + i] = v;
      }
    }
    this.writeDetailBytes(0, 0, this.dCols - 1, this.dRows - 1);
  }

  /** Rillen in den Streifen zwischen zwei Rechenpositionen ziehen */
  private sweepDetail(
    ax: number, az: number, cx: number, cz: number,
    dirX: number, dirZ: number, q: number, rake: RakeParams,
  ) {
    const hw = this.width / 2;
    const hd = this.depth / 2;
    const nx = -dirZ;
    const nz = dirX;
    const halfW = rake.width / 2;
    const len = Math.max(0, (cx - ax) * dirX + (cz - az) * dirZ);
    const mess = 1 - q;
    const k2 = (Math.PI * 2) / rake.tineSpacing;
    const ph = this.phaseSeed;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const al of [-0.03, len + 0.03]) {
      for (const o of [-halfW - 0.05, halfW + 0.05]) {
        const x = ax + dirX * al + nx * o;
        const z = az + dirZ * al + nz * o;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    }
    const i0 = Math.max(0, Math.floor((minX + hw) / this.ddx));
    const i1 = Math.min(this.dCols - 1, Math.ceil((maxX + hw) / this.ddx));
    const j0 = Math.max(0, Math.floor((minZ + hd) / this.ddz));
    const j1 = Math.min(this.dRows - 1, Math.ceil((maxZ + hd) / this.ddz));
    if (i0 > i1 || j0 > j1) return;

    const rand = this.rand;
    for (let j = j0; j <= j1; j++) {
      const z = -hd + j * this.ddz;
      const pz = z - az;
      for (let i = i0; i <= i1; i++) {
        const x = -hw + i * this.ddx;
        const px = x - ax;
        const along = px * dirX + pz * dirZ;
        if (along < -0.03 || along > len + 0.03) continue;
        const off = px * nx + pz * nz;
        const aoff = Math.abs(off);
        if (aoff > halfW + 0.05) continue;
        // Nur auf Sand (grobe Maske)
        if (!this.isSand(x, z)) continue;
        const w = aoff < halfW - 0.05 ? 1 : Math.max(0, (halfW + 0.05 - aoff) / 0.1);

        let target: number;
        if (mess < 0.12) {
          target = -rake.grooveDepth * (0.5 + 0.5 * Math.cos(off * k2));
        } else {
          const mm = (mess - 0.12) / 0.88;
          // Hektik (gestaffelt): Zinken springen, Rillen verlaufen und reißen ab
          const ga = x * dirX + z * dirZ;
          const tine = Math.round(off / rake.tineSpacing);
          const jit = mm * 1.8 * Math.sin(ga * 6.1 + tine * 2.3 + ph) * Math.sin(ga * 1.9 - tine * 0.7 + ph * 0.5);
          const skip = 1 - mm * 0.75 * (0.5 + 0.5 * Math.sin(ga * 11.3 + tine * 4.1 + ph));
          target =
            -rake.grooveDepth * skip * (0.5 + 0.5 * Math.cos(off * k2 + jit)) +
            (rand() - 0.5) * 0.005 * mm +
            (vnoise(x * 13 + ph, z * 13) - 0.5) * 0.03 * mm +
            (vnoise(x * 4.5 - ph, z * 4.5) - 0.5) * 0.02 * mm;
        }
        // kleine Wülste an den Enden des Rechens: der verdrängte Sand
        const e = Math.max(0, 1 - Math.abs(aoff - halfW - 0.005) / 0.04);
        let blend = Math.min(1, w * 0.85);
        if (e > 0) {
          target = target * (1 - e) + (0.008 + mess * 0.008) * e;
          blend = Math.max(blend, e * 0.45);
        }
        const k = j * this.dCols + i;
        this.detail[k] = this.detail[k]! + (target - this.detail[k]!) * blend;
      }
    }
    grow(this.detailDirty, i0, j0, i1, j1);
  }

  /** Klassische Ringe um die Steine (beim Abschluss) */
  rippleAroundRocks(amount: number, rake: RakeParams) {
    const k2 = (Math.PI * 2) / rake.tineSpacing;
    const hw = this.width / 2;
    const hd = this.depth / 2;
    for (const r of this.obstacles) {
      const inner = r.r * 0.8;
      const outer = r.r + 0.95;
      const i0 = Math.max(0, Math.floor((r.x - outer + hw) / this.ddx));
      const i1 = Math.min(this.dCols - 1, Math.ceil((r.x + outer + hw) / this.ddx));
      const j0 = Math.max(0, Math.floor((r.z - outer + hd) / this.ddz));
      const j1 = Math.min(this.dRows - 1, Math.ceil((r.z + outer + hd) / this.ddz));
      for (let j = j0; j <= j1; j++) {
        const z = -hd + j * this.ddz;
        for (let i = i0; i <= i1; i++) {
          const x = -hw + i * this.ddx;
          const d = Math.hypot(x - r.x, z - r.z);
          if (d < inner || d > outer) continue;
          const fade = Math.min(1, (outer - d) / 0.3);
          const target = -rake.grooveDepth * (0.5 + 0.5 * Math.cos((d - inner) * k2));
          const k = j * this.dCols + i;
          this.detail[k] = this.detail[k]! + (target - this.detail[k]!) * amount * fade;
        }
      }
      grow(this.detailDirty, i0, j0, i1, j1);
    }
  }

  private writeDetailBytes(i0: number, j0: number, i1: number, j1: number) {
    const s = 127 / DSCALE;
    for (let j = j0; j <= j1; j++) {
      let k = j * this.dCols + i0;
      for (let i = i0; i <= i1; i++, k++) {
        const v = 128 + this.detail[k]! * s;
        this.detailBytes[k] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }

  // ------------------------------------------------------------------ Physik

  private addBase(k: number, v: number) {
    const b = this.base[k]! + v;
    this.base[k] = b;
    this.positions[k * 3 + 1] = b;
    this.evalCell(k);
  }

  private evalCell(k: number) {
    const st = this.state[k]!;
    if (st === 0) return;
    const ok = Math.abs(this.base[k]!) < FLAT_TOLERANCE && this.neat[k]! >= NEAT_REQUIRED;
    if (ok && st !== 2) {
      this.state[k] = 2;
      this.doneAttr[k] = 1;
      this.doneCount++;
    } else if (!ok && st === 2) {
      this.state[k] = 1;
      this.doneAttr[k] = 0.5;
      this.doneCount--;
    }
  }

  private touch(i0: number, j0: number, i1: number, j1: number) {
    grow(this.dirty, i0, j0, i1, j1);
    grow(this.relaxRect, i0 - 3, j0 - 3, i1 + 3, j1 + 3);
    this.relaxFrames = 10;
  }

  /** Böschungswinkel: zu steile Hänge rutschen ab */
  private relax() {
    if (this.relaxFrames <= 0) return;
    this.relaxFrames--;
    const r = this.relaxRect;
    const { cols, rows } = this;
    const i0 = Math.max(0, r.i0);
    const j0 = Math.max(0, r.j0);
    const i1 = Math.min(cols - 2, r.i1);
    const j1 = Math.min(rows - 2, r.j1);
    const limX = REPOSE * this.dx;
    const limZ = REPOSE * this.dz;
    const b = this.base;
    const m = this.mask;
    let moved = false;
    for (let it = 0; it < 2; it++) {
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * cols + i;
          if (m[k] !== MASK_SAND) continue;
          for (let nb = 0; nb < 2; nb++) {
            const kn = nb === 0 ? k + 1 : k + cols;
            if (m[kn] !== MASK_SAND) continue;
            const lim = nb === 0 ? limX : limZ;
            const diff = b[k]! - b[kn]!;
            const ad = Math.abs(diff);
            if (ad <= lim) continue;
            const mv = (ad - lim) * 0.35 * Math.sign(diff);
            b[k] = b[k]! - mv;
            b[kn] = b[kn]! + mv;
            this.positions[k * 3 + 1] = b[k]!;
            this.positions[kn * 3 + 1] = b[kn]!;
            this.evalCell(k);
            this.evalCell(kn);
            moved = true;
          }
        }
      }
    }
    if (moved) grow(this.dirty, i0, j0, i1 + 1, j1 + 1);
    else this.relaxFrames = 0;
    if (this.relaxFrames <= 0) Object.assign(this.relaxRect, emptyRect());
  }

  /** Rest automatisch glätten (wie in PowerWash Simulator bei ~100 %). true = fertig */
  autoFinishStep(dt: number): boolean {
    const n = this.base.length;
    const f = Math.pow(0.02, dt);
    let remaining = 0;
    for (let k = 0; k < n; k++) {
      if (this.mask[k] !== MASK_SAND || this.state[k] === 2) continue;
      const nb = this.base[k]! * f;
      this.base[k] = nb;
      this.positions[k * 3 + 1] = nb;
      this.neat[k] = 1;
      if (this.state[k] === 0) this.state[k] = 1;
      if (Math.abs(nb) < FLAT_TOLERANCE * 0.3) this.evalCell(k);
      if (this.state[k] !== 2) {
        this.doneAttr[k] = Math.max(this.doneAttr[k]!, 0.5);
        remaining++;
      }
    }
    grow(this.dirty, 0, 0, this.cols - 1, this.rows - 1);
    return remaining === 0;
  }

  /** Einmal pro Frame: Abrutschen, Normalen, GPU-Puffer */
  flush() {
    this.relax();
    const d = this.dirty;
    if (d.i0 !== Infinity) {
      const j0 = Math.max(0, d.j0 - 1);
      const j1 = Math.min(this.rows - 1, d.j1 + 1);
      this.recomputeNormals(d.i0 - 1, j0, d.i1 + 1, j1);
      const g = this.geometry;
      const start = j0 * this.cols;
      const count = (j1 - j0 + 1) * this.cols;
      for (const [name, size] of [["position", 3], ["normal", 3], ["aDone", 1]] as const) {
        const attr = g.attributes[name] as THREE.BufferAttribute;
        attr.clearUpdateRanges();
        attr.addUpdateRange(start * size, count * size);
        attr.needsUpdate = true;
      }
      Object.assign(d, emptyRect());
    }
    const dd = this.detailDirty;
    if (dd.i0 !== Infinity) {
      this.writeDetailBytes(
        Math.max(0, dd.i0), Math.max(0, dd.j0),
        Math.min(this.dCols - 1, dd.i1), Math.min(this.dRows - 1, dd.j1),
      );
      this.detailTex.needsUpdate = true;
      Object.assign(dd, emptyRect());
    }
  }

  private recomputeNormals(i0: number, j0: number, i1: number, j1: number) {
    const { cols, rows } = this;
    i0 = Math.max(0, i0);
    j0 = Math.max(0, j0);
    i1 = Math.min(cols - 1, i1);
    j1 = Math.min(rows - 1, j1);
    const p = this.positions;
    const nrm = this.normals;
    for (let j = j0; j <= j1; j++) {
      const ju = Math.max(0, j - 1);
      const jd = Math.min(rows - 1, j + 1);
      for (let i = i0; i <= i1; i++) {
        const il = Math.max(0, i - 1);
        const ir = Math.min(cols - 1, i + 1);
        const nx = -(p[(j * cols + ir) * 3 + 1]! - p[(j * cols + il) * 3 + 1]!) / ((ir - il) * this.dx);
        const nz = -(p[(jd * cols + i) * 3 + 1]! - p[(ju * cols + i) * 3 + 1]!) / ((jd - ju) * this.dz);
        const inv = 1 / Math.hypot(nx, 1, nz);
        const k = (j * cols + i) * 3;
        nrm[k] = nx * inv;
        nrm[k + 1] = inv;
        nrm[k + 2] = nz * inv;
      }
    }
  }

  dispose() {
    this.geometry.dispose();
    this.mesh.material.dispose();
    this.detailTex.dispose();
  }
}
