import * as THREE from "three";
import { mulberry32, Simplex2 } from "./noise";
import { WATER_Y, pondBed, pondRadius, pondSdf, type PondSpec } from "./basin";
import { WINDOW_LIGHT_GLSL, type WindowLightUniforms } from "./post";
import { pebbleGeometry, rockMaterial } from "./stones";
import { leafTexture } from "./ambience";

/** Auflösung der Wellen-Simulation */
const SIM = 96;
/** Simulationsschritte pro Sekunde (bestimmt die Wellengeschwindigkeit) */
const SIM_HZ = 45;

const WATER_VERT = /* glsl */ `
uniform mat4 uTexMatrix;
varying vec4 vRefl;
varying vec3 vW;
void main() {
  vRefl = uTexMatrix * vec4(position, 1.0);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const WATER_FRAG = /* glsl */ `
uniform sampler2D tReflect;
uniform sampler2D tRipple;
uniform sampler2D tBed;
uniform vec4 uSim;        // minX, minZ, size, texel
uniform float uTime;
uniform vec3 uSunW;
uniform vec3 uSunCol;
uniform vec3 uAmbient;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform float uReflBoost;
varying vec4 vRefl;
varying vec3 vW;
${WINDOW_LIGHT_GLSL}

float rip(vec2 uv) { return texture2D(tRipple, uv).r - 0.50196; }

float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Wertrauschen mit analytischem Gradient (xy) und Wert (z)
vec3 vnoiseD(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = h21(i), b = h21(i + vec2(1.0, 0.0)), c = h21(i + vec2(0.0, 1.0)), d = h21(i + vec2(1.0, 1.0));
  float v = a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
  vec2 g = du * vec2(b - a + (a - b - c + d) * u.y, c - a + (a - b - c + d) * u.x);
  return vec3(g, v);
}
// ruhige Kräuselwellen ohne Gittermuster: drei driftende Rauschlagen
vec2 smallWaves(vec2 p, float t) {
  vec2 g = vec2(0.0);
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  float amp = 0.022;
  float f = 7.0;
  for (int i = 0; i < 3; i++) {
    vec2 q = p * f + vec2(t * 0.35, -t * 0.27) * (1.0 + float(i) * 0.6);
    g += vnoiseD(q).xy * amp * f;
    p = r * p;
    f *= 2.1;
    amp *= 0.45;
  }
  return g;
}

void main() {
  vec2 uv = (vW.xz - uSim.xy) / uSim.z;
  float e = uSim.w;
  vec2 rg = vec2(rip(uv + vec2(e, 0.0)) - rip(uv - vec2(e, 0.0)), rip(uv + vec2(0.0, e)) - rip(uv - vec2(0.0, e)));
  vec2 g = rg * 5.5 + smallWaves(vW.xz, uTime) * 0.05;
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));

  vec3 V = normalize(cameraPosition - vW);
  float cosT = max(dot(n, V), 0.0);
  // physikalisch ~2 %, für die Stimmung kräftiger: dunkles Teichwasser spiegelt den Raum
  float F = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
  F = clamp(mix(F, 1.0, 0.07) * uReflBoost, 0.0, 0.9);

  // Spiegelung (planar), durch die Wellen verzerrt
  vec4 ru = vRefl;
  ru.xy += n.xz * 0.12 * ru.w;
  vec3 refl = texture2DProj(tReflect, ru).rgb;
  refl /= 1.0 + dot(refl, vec3(0.3, 0.5, 0.2)) * 0.9; // Fenster nicht ausbrennen lassen

  // Tiefe unter der Oberfläche -> Absorption
  float depth = texture2D(tBed, uv).r * 0.7;
  float absorb = 1.0 - exp(-depth * 10.0);
  float lit = windowLight(vW);
  vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 0.3, depth)) * (uAmbient * 1.8 + uSunCol * lit * 0.12);
  // Streulicht im Wasser: leicht grünlicher Schimmer auch in der Tiefe
  body += uShallow * uAmbient * 0.25 * (0.6 + 0.4 * vnoiseD(vW.xz * 1.3 + uTime * 0.05).z);

  // Sonnenglitzern nur dort, wo das Fensterlicht auf das Wasser fällt
  vec3 H = normalize(uSunW + V);
  float nh = max(dot(n, H), 0.0);
  vec3 spec = uSunCol * lit * (pow(nh, 2500.0) * 14.0 + pow(nh, 220.0) * 0.12);
  spec = min(spec, vec3(3.0));

  // Saum am Ufer: dünne helle Linie, wo das Wasser flach ausläuft
  float rim = smoothstep(0.0, 0.01, depth) * (1.0 - smoothstep(0.012, 0.04, depth));
  float a = 1.0 - (1.0 - absorb * 0.96) * (1.0 - F);
  vec3 col = body * absorb * 0.96 * (1.0 - F) + refl * F + spec;
  col += (uAmbient + uSunCol * lit * 0.25) * rim * 0.06;
  a = max(a, rim * 0.3);
  // flach auslaufendes Ufer: Wasser blendet weich in den nassen Sand
  float shore = smoothstep(0.0, 0.03, depth);
  a *= shore;
  gl_FragColor = vec4(col / max(a, 1e-3), clamp(a + length(spec) * 0.2, 0.0, 1.0));
}
`;

/** Farben des Wassers je Tageszeit (linear) */
const WATER_COLORS: Record<string, { shallow: [number, number, number]; deep: [number, number, number] }> = {
  morgen: { shallow: [0.12, 0.19, 0.14], deep: [0.02, 0.05, 0.04] },
  mittag: { shallow: [0.13, 0.21, 0.15], deep: [0.025, 0.06, 0.045] },
  abend: { shallow: [0.15, 0.16, 0.09], deep: [0.025, 0.04, 0.025] },
  nacht: { shallow: [0.04, 0.06, 0.1], deep: [0.006, 0.012, 0.025] },
};

interface Koi {
  group: THREE.Group;
  uniforms: { uPhase: { value: number }; uAmp: { value: number }; uTurn: { value: number }; uTint: { value: number } };
  x: number;
  z: number;
  y: number;
  heading: number;
  speed: number;
  tx: number;
  tz: number;
  retarget: number;
  rise: number;
  riseCooldown: number;
  depthPhase: number;
}

interface Floater {
  obj: THREE.Object3D;
  x: number;
  z: number;
  vx: number;
  vz: number;
  rot: number;
  spin: number;
  r: number;
}

export class Pond {
  readonly group = new THREE.Group();
  readonly spec: PondSpec;
  private water: THREE.Mesh;
  private waterMat: THREE.ShaderMaterial;
  private reflectRT: THREE.WebGLRenderTarget;
  private reflectCam = new THREE.PerspectiveCamera();
  private texMatrix = new THREE.Matrix4();
  private reflScale: number;

  // Wellen
  private cur = new Float32Array(SIM * SIM);
  private prev = new Float32Array(SIM * SIM);
  private inside = new Uint8Array(SIM * SIM);
  private rippleBytes = new Uint8Array(SIM * SIM);
  private rippleTex: THREE.DataTexture;
  private bedTex: THREE.DataTexture;
  private simMinX: number;
  private simMinZ: number;
  private simSize: number;
  private simAcc = 0;

  private koi: Koi[] = [];
  /** Farbe, in die Koi mit der Tiefe übergehen */
  private koiWater = new THREE.Color(0.02, 0.05, 0.04);
  private floaters: Floater[] = [];
  private rand: () => number;
  private noise: Simplex2;
  private lastRake: { x: number; z: number } | null = null;
  private dripT = 2;

  /** Wird bei Spritzern aufgerufen (für Ton) */
  onSplash: ((strength: number) => void) | null = null;

  constructor(spec: PondSpec, light: WindowLightUniforms, touch: boolean) {
    this.spec = spec;
    this.rand = mulberry32(spec.seed);
    this.noise = new Simplex2(mulberry32(spec.seed ^ 0x2545f491));
    this.reflScale = touch ? 0.36 : 0.5;

    // ---------------- Simulationsgebiet
    this.simSize = spec.rMax * 2 + 0.5;
    this.simMinX = spec.x - this.simSize / 2;
    this.simMinZ = spec.z - this.simSize / 2;
    const bedBytes = new Uint8Array(SIM * SIM);
    for (let j = 0; j < SIM; j++) {
      for (let i = 0; i < SIM; i++) {
        const x = this.simMinX + ((i + 0.5) / SIM) * this.simSize;
        const z = this.simMinZ + ((j + 0.5) / SIM) * this.simSize;
        const d = pondSdf(spec, x, z);
        const k = j * SIM + i;
        this.inside[k] = d < 0.01 ? 1 : 0;
        const depth = Math.max(0, WATER_Y - pondBed(spec, d));
        bedBytes[k] = Math.min(255, Math.round((depth / 0.7) * 255));
      }
    }
    this.rippleBytes.fill(128);
    this.rippleTex = new THREE.DataTexture(this.rippleBytes, SIM, SIM, THREE.RedFormat, THREE.UnsignedByteType);
    this.rippleTex.magFilter = this.rippleTex.minFilter = THREE.LinearFilter;
    this.rippleTex.unpackAlignment = 1;
    this.rippleTex.needsUpdate = true;
    this.bedTex = new THREE.DataTexture(bedBytes, SIM, SIM, THREE.RedFormat, THREE.UnsignedByteType);
    this.bedTex.magFilter = this.bedTex.minFilter = THREE.LinearFilter;
    this.bedTex.unpackAlignment = 1;
    this.bedTex.needsUpdate = true;

    // ---------------- Wasserfläche
    const shape = new THREE.Shape();
    const seg = 128;
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const r = pondRadius(spec, Math.cos(a), Math.sin(a)) + 0.09;
      const x = Math.cos(a) * r;
      const y = -Math.sin(a) * r; // nach dem Kippen: -y -> +z
      if (s === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    const geo = new THREE.ShapeGeometry(shape, 1);
    this.reflectRT = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        tReflect: { value: this.reflectRT.texture },
        tRipple: { value: this.rippleTex },
        tBed: { value: this.bedTex },
        uTexMatrix: { value: this.texMatrix },
        uSim: { value: new THREE.Vector4(this.simMinX, this.simMinZ, this.simSize, 1 / SIM) },
        uTime: { value: 0 },
        uSunW: { value: new THREE.Vector3(0, 1, 0) },
        uSunCol: { value: new THREE.Color(1, 1, 1) },
        uAmbient: { value: new THREE.Color(0.3, 0.3, 0.3) },
        uShallow: { value: new THREE.Color() },
        uDeep: { value: new THREE.Color() },
        uReflBoost: { value: 1.0 },
        ...light,
      },
    });
    this.water = new THREE.Mesh(geo, this.waterMat);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.set(spec.x, WATER_Y, spec.z);
    this.water.renderOrder = 2;
    this.group.add(this.water);

    this.buildShore();
    this.buildKoi();
    this.buildLilies();
    this.buildLeaves();
  }

  // ------------------------------------------------------------------ Aufbau

  private randomInside(margin: number): [number, number] {
    const s = this.spec;
    for (let a = 0; a < 60; a++) {
      const x = s.x + (this.rand() * 2 - 1) * s.rMax;
      const z = s.z + (this.rand() * 2 - 1) * s.rMax;
      if (pondSdf(s, x, z) < -margin) return [x, z];
    }
    return [s.x, s.z];
  }

  /** Kiesel am Ufer verdecken die Naht zwischen Sand und Wasser */
  private buildShore() {
    const s = this.spec;
    let circumference = 0;
    for (let k = 0; k < 64; k++) {
      const a0 = (k / 64) * Math.PI * 2;
      const a1 = ((k + 1) / 64) * Math.PI * 2;
      const r0 = pondRadius(s, Math.cos(a0), Math.sin(a0));
      const r1 = pondRadius(s, Math.cos(a1), Math.sin(a1));
      circumference += Math.hypot(Math.cos(a1) * r1 - Math.cos(a0) * r0, Math.sin(a1) * r1 - Math.sin(a0) * r0);
    }
    // Ein paar Gruppen aus Kieseln statt eines geschlossenen Rings (natürlicher, günstiger)
    const groups = 3 + Math.floor(this.rand() * 3);
    let count = 0;
    for (let gi = 0; gi < groups && count < 14; gi++) {
      const a0 = this.rand() * Math.PI * 2;
      const n = 2 + Math.floor(this.rand() * 3);
      for (let k = 0; k < n && count < 14; k++) {
        const a = a0 + (k - n / 2) * (0.32 / Math.max(1, circumference / 8));
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const r = pondRadius(s, dx, dz) + 0.02 + this.rand() * 0.08;
        const rx = 0.08 + this.rand() * 0.1;
        const hy = rx * (0.45 + this.rand() * 0.2);
        const seed = Math.floor(this.rand() * 1e9);
        const mesh = new THREE.Mesh(pebbleGeometry(seed, rx, hy, rx * (0.75 + this.rand() * 0.4)), rockMaterial(seed));
        mesh.position.set(s.x + dx * r, WATER_Y + hy * 0.35, s.z + dz * r);
        mesh.rotation.y = this.rand() * Math.PI * 2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        count++;
      }
    }
  }

  private buildKoi() {
    const patterns = ["kohaku", "showa", "ogon", "kohaku", "tancho"] as const;
    for (let i = 0; i < this.spec.koi; i++) {
      const pattern = patterns[Math.floor(this.rand() * patterns.length)]!;
      const len = 0.36 + this.rand() * 0.14;
      const uniforms = {
        uPhase: { value: this.rand() * 6 },
        uAmp: { value: 0.02 },
        uTurn: { value: 0 },
        uTint: { value: 0.3 },
        uWaterCol: { value: this.koiWater },
      };
      const group = new THREE.Group();
      const bend = (mat: THREE.Material) => {
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, uniforms);
          sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>\nuniform float uTint;\nuniform vec3 uWaterCol;")
            .replace(
              "#include <opaque_fragment>",
              "#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uWaterCol, uTint);",
            );
          sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>\nuniform float uPhase;\nuniform float uAmp;\nuniform float uTurn;")
            .replace(
              "#include <begin_vertex>",
              `#include <begin_vertex>
              {
                float zt = clamp((${(len * 0.35).toFixed(3)} - transformed.z) / ${(len * 1.3).toFixed(3)}, 0.0, 1.0);
                transformed.x += sin(transformed.z * ${(7 / len).toFixed(3)} - uPhase) * uAmp * zt * zt * 1.6;
                transformed.x += uTurn * zt * zt * ${(len * 0.5).toFixed(3)};
              }`,
            );
        };
        return mat;
      };

      // Körper: gestreckte Kugel, zum Schwanz hin schmal
      const body = new THREE.SphereGeometry(1, 36, 18);
      body.rotateX(Math.PI / 2);
      const pos = body.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);
      const prand = mulberry32(Math.floor(this.rand() * 1e9));
      const blobs = Array.from({ length: 3 + Math.floor(prand() * 3) }, () => ({
        z: prand() * 1.6 - 0.8,
        x: (prand() - 0.5) * 0.8,
        r: 0.25 + prand() * 0.3,
      }));
      const white = [0.92, 0.9, 0.86];
      const red = [0.85, 0.22, 0.08];
      const black = [0.05, 0.05, 0.06];
      const gold = [0.95, 0.66, 0.22];
      for (let v = 0; v < pos.count; v++) {
        const x = pos.getX(v);
        const y = pos.getY(v);
        const z = pos.getZ(v);
        // Muster in normierten Koordinaten
        let c = pattern === "ogon" ? gold : white;
        const top = y > -0.25;
        if (pattern === "tancho") {
          if (top && Math.hypot(x * 1.2, z - 0.62) < 0.26) c = red;
        } else if (pattern !== "ogon") {
          for (const b of blobs) if (top && Math.hypot(x - b.x, z - b.z) < b.r) c = red;
          if (pattern === "showa") {
            const n = Math.sin(z * 9 + x * 6) + Math.sin(z * 4.3 - x * 11);
            if (n > 0.9 || y < -0.6) c = black;
          }
        }
        const shade = 0.8 + 0.2 * (y * 0.5 + 0.5);
        colors[v * 3] = c[0]! * shade;
        colors[v * 3 + 1] = c[1]! * shade;
        colors[v * 3 + 2] = c[2]! * shade;
        const taper = z < 0 ? 1 + z * 0.62 : 1 - z * z * 0.25;
        pos.setXYZ(v, x * 0.17 * len * taper, (y < 0 ? y * 0.7 : y) * 0.12 * len * taper, z * 0.5 * len);
      }
      body.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      body.computeVertexNormals();
      const bodyMat = bend(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: pattern === "ogon" ? 0.35 : 0.05, transparent: true }));
      const bodyMesh = new THREE.Mesh(body, bodyMat);
      bodyMesh.renderOrder = 3; // nach dem Wasser: Trübung macht der Koi selbst
      bodyMesh.castShadow = true;
      group.add(bodyMesh);

      // Flossen: Schwanz (senkrecht) und Brustflossen (waagerecht), durchscheinend
      const finCol = pattern === "ogon" ? 0xf2b860 : pattern === "showa" ? 0x2a2626 : 0xf0e8dc;
      const finMat = bend(new THREE.MeshStandardMaterial({ color: finCol, transparent: true, opacity: 0.72, side: THREE.DoubleSide, roughness: 0.5 }));
      const tail = new THREE.Shape();
      tail.moveTo(0, 0);
      tail.quadraticCurveTo(0.16, 0.3, 0.07, 0.44);
      tail.quadraticCurveTo(0, 0.34, -0.07, 0.44);
      tail.quadraticCurveTo(-0.16, 0.3, 0, 0);
      const tailGeo = new THREE.ShapeGeometry(tail, 6);
      tailGeo.scale(len * 0.9, len * 0.8, 1);
      // Form zeigt nach +y -> flach legen, nach hinten (-z) zeigend
      tailGeo.rotateX(-Math.PI / 2);
      tailGeo.translate(0, len * 0.02, -len * 0.4);
      const tailMesh = new THREE.Mesh(tailGeo, finMat);
      tailMesh.renderOrder = 3;
      group.add(tailMesh);
      for (const side of [-1, 1]) {
        const fin = new THREE.CircleGeometry(len * 0.11, 10);
        fin.scale(1, 0.55, 1);
        fin.rotateX(-Math.PI / 2);
        fin.rotateY(side * 0.5);
        fin.translate(side * len * 0.11, -len * 0.03, len * 0.16);
        const fm = new THREE.Mesh(fin, finMat);
        fm.renderOrder = 3;
        group.add(fm);
      }

      const [x, z] = this.randomInside(0.35);
      const k: Koi = {
        group, uniforms, x, z, y: WATER_Y - 0.15,
        heading: this.rand() * Math.PI * 2,
        speed: 0.12,
        tx: x, tz: z,
        retarget: 0,
        rise: 0,
        riseCooldown: 8 + this.rand() * 20,
        depthPhase: this.rand() * 6,
      };
      this.koi.push(k);
      this.group.add(group);
    }
  }

  private buildLilies() {
    for (let i = 0; i < this.spec.lilies; i++) {
      const r = 0.14 + this.rand() * 0.08;
      const [x, z] = this.randomInside(r + 0.12);
      const group = new THREE.Group();
      const notch = 0.42;
      const pad = new THREE.CircleGeometry(r, 36, notch / 2, Math.PI * 2 - notch);
      pad.rotateX(-Math.PI / 2);
      const p = pad.attributes.position as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3);
      for (let v = 0; v < p.count; v++) {
        const d = Math.hypot(p.getX(v), p.getZ(v)) / r;
        p.setY(v, Math.pow(d, 6) * 0.012);
        const a = Math.atan2(p.getZ(v), p.getX(v));
        const vein = Math.pow(Math.abs(Math.cos(a * 9)), 40) * 0.15 * d;
        const g = 0.2 + 0.07 * (1 - d) + vein;
        col[v * 3] = g * 0.45;
        col[v * 3 + 1] = g;
        col[v * 3 + 2] = g * 0.22;
      }
      pad.setAttribute("color", new THREE.BufferAttribute(col, 3));
      pad.computeVertexNormals();
      const padMesh = new THREE.Mesh(pad, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, side: THREE.DoubleSide }));
      padMesh.castShadow = true;
      padMesh.receiveShadow = true;
      group.add(padMesh);

      if (this.rand() < 0.6) {
        // Blüte: zwei Kränze aus Blütenblättern, gelbe Mitte
        const petalMat = new THREE.MeshStandardMaterial({ color: this.rand() < 0.5 ? 0xf6d6df : 0xfbf3f0, roughness: 0.55, emissive: 0x442a30, emissiveIntensity: 0.15 });
        const petal = new THREE.SphereGeometry(1, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        petal.scale(0.022, 0.012, 0.055);
        petal.translate(0, 0, 0.05);
        const flower = new THREE.Group();
        for (const [ring, n, tilt] of [[0, 9, 0.5], [1, 7, 0.95]] as const) {
          for (let k = 0; k < n; k++) {
            const m = new THREE.Mesh(petal, petalMat);
            const holder = new THREE.Group();
            holder.rotation.y = (k / n) * Math.PI * 2 + ring * 0.3;
            m.rotation.x = -tilt;
            m.scale.setScalar(ring ? 0.8 : 1);
            holder.add(m);
            flower.add(holder);
          }
        }
        const center = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), new THREE.MeshStandardMaterial({ color: 0xf2c94c, emissive: 0x6b4a00, emissiveIntensity: 0.3 }));
        center.position.y = 0.012;
        flower.add(center);
        flower.position.set((this.rand() - 0.5) * r * 0.5, 0.012, (this.rand() - 0.5) * r * 0.5);
        flower.traverse((o) => (o.castShadow = true));
        group.add(flower);
      }
      this.group.add(group);
      this.floaters.push({ obj: group, x, z, vx: 0, vz: 0, rot: this.rand() * 6, spin: (this.rand() - 0.5) * 0.04, r });
    }
  }

  private buildLeaves() {
    const tex = leafTexture();
    const colors = [0xb8321c, 0xd2561e, 0xe08a24, 0x9c2a1a, 0xc9a032];
    for (let i = 0; i < this.spec.leaves; i++) {
      const size = 0.17 + this.rand() * 0.08;
      const geo = new THREE.PlaneGeometry(size, size);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        color: colors[Math.floor(this.rand() * colors.length)]!,
        roughness: 0.6,
      });
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      const [x, z] = this.randomInside(0.12);
      this.group.add(m);
      this.floaters.push({ obj: m, x, z, vx: 0, vz: 0, rot: this.rand() * 6, spin: (this.rand() - 0.5) * 0.5, r: size * 0.4 });
    }
  }

  // ------------------------------------------------------------------ Wellen

  /** Wellen anstoßen (strength ~0.1 kleine Störung, 1 kräftiger Plumps) */
  splash(x: number, z: number, strength: number, radius = 0.08) {
    const cell = this.simSize / SIM;
    const ci = (x - this.simMinX) / cell;
    const cj = (z - this.simMinZ) / cell;
    const rr = Math.max(1, radius / cell);
    const i0 = Math.max(1, Math.floor(ci - rr));
    const i1 = Math.min(SIM - 2, Math.ceil(ci + rr));
    const j0 = Math.max(1, Math.floor(cj - rr));
    const j1 = Math.min(SIM - 2, Math.ceil(cj + rr));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - ci, j - cj) / rr;
        if (d >= 1) continue;
        const k = j * SIM + i;
        if (!this.inside[k]) continue;
        this.cur[k] = this.cur[k]! - strength * (0.5 + 0.5 * Math.cos(d * Math.PI));
      }
    }
  }

  private stepSim() {
    const c = this.cur;
    const p = this.prev;
    const m = this.inside;
    for (let j = 1; j < SIM - 1; j++) {
      for (let i = 1; i < SIM - 1; i++) {
        const k = j * SIM + i;
        if (!m[k]) {
          p[k] = 0;
          continue;
        }
        // Ufer reflektiert: Nachbarn außerhalb zählen wie die Zelle selbst
        const ck = c[k]!;
        const l = m[k - 1] ? c[k - 1]! : ck;
        const r = m[k + 1] ? c[k + 1]! : ck;
        const u = m[k - SIM] ? c[k - SIM]! : ck;
        const d = m[k + SIM] ? c[k + SIM]! : ck;
        p[k] = ((l + r + u + d) * 0.5 - p[k]!) * 0.982;
      }
    }
    this.prev = c;
    this.cur = p;
  }

  /** Höhe der Wellen an einem Punkt (Welteinheiten) */
  waveAt(x: number, z: number): number {
    const cell = this.simSize / SIM;
    const i = Math.round((x - this.simMinX) / cell);
    const j = Math.round((z - this.simMinZ) / cell);
    if (i < 1 || j < 1 || i >= SIM - 1 || j >= SIM - 1) return 0;
    return this.cur[j * SIM + i]! * 0.012;
  }

  private waveGrad(x: number, z: number): [number, number] {
    const e = this.simSize / SIM;
    return [(this.waveAt(x + e, z) - this.waveAt(x - e, z)) / (2 * e), (this.waveAt(x, z + e) - this.waveAt(x, z - e)) / (2 * e)];
  }

  /** Der Rechen zieht durchs Wasser */
  rake(x: number, z: number, dirX: number, dirZ: number, width: number, active: boolean) {
    if (!active || pondSdf(this.spec, x, z) > 0.05) {
      if (this.lastRake && active) this.lastRake = null;
      if (!active) this.lastRake = null;
      return;
    }
    const first = !this.lastRake;
    const moved = first ? 0 : Math.hypot(x - this.lastRake!.x, z - this.lastRake!.z);
    if (first) {
      this.onSplash?.(0.6);
      this.splash(x, z, 1.4, width * 0.4);
    }
    if (first || moved > 0.035) {
      const px = -dirZ;
      const pz = dirX;
      const n = 7;
      const amt = Math.min(1.2, 0.25 + moved * 6);
      for (let t = 0; t < n; t++) {
        const o = (t / (n - 1) - 0.5) * width;
        this.splash(x + px * o, z + pz * o, amt, 0.05);
      }
      this.lastRake = { x, z };
    }
  }

  // ------------------------------------------------------------------ Frame

  update(dt: number, time: number, rakeX: number, rakeZ: number, raking: boolean) {
    // Simulation mit festem Takt
    this.simAcc = Math.min(0.2, this.simAcc + dt);
    let steps = 0;
    while (this.simAcc >= 1 / SIM_HZ && steps < 6) {
      this.stepSim();
      this.simAcc -= 1 / SIM_HZ;
      steps++;
    }
    // gelegentlich fällt ein Tropfen
    this.dripT -= dt;
    if (this.dripT <= 0) {
      const [x, z] = this.randomInside(0.2);
      this.splash(x, z, 0.5, 0.04);
      this.dripT = 4 + this.rand() * 8;
    }
    if (steps) {
      const c = this.cur;
      const b = this.rippleBytes;
      for (let k = 0; k < c.length; k++) {
        const v = 128 + c[k]! * 60;
        b[k] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      this.rippleTex.needsUpdate = true;
    }
    this.waterMat.uniforms.uTime!.value = time;

    this.updateKoi(dt, time, rakeX, rakeZ, raking);
    this.updateFloaters(dt, time);
  }

  private updateKoi(dt: number, time: number, rx: number, rz: number, raking: boolean) {
    const s = this.spec;
    for (const k of this.koi) {
      k.retarget -= dt;
      if (k.retarget <= 0 || Math.hypot(k.tx - k.x, k.tz - k.z) < 0.2) {
        [k.tx, k.tz] = this.randomInside(0.3);
        k.retarget = 4 + this.rand() * 6;
      }
      let want = Math.atan2(k.tz - k.z, k.tx - k.x);
      let speed = 0.1 + 0.04 * Math.sin(time * 0.3 + k.depthPhase);
      // Flucht vor dem Rechen
      const rd = Math.hypot(k.x - rx, k.z - rz);
      if (raking && rd < 1.0) {
        want = Math.atan2(k.z - rz, k.x - rx);
        speed = 0.45 + (1 - rd) * 0.5;
      }
      // Ufer meiden: Blick nach vorn
      const ax = k.x + Math.cos(k.heading) * 0.3;
      const az = k.z + Math.sin(k.heading) * 0.3;
      if (pondSdf(s, ax, az) > -0.22) want = Math.atan2(s.z - k.z, s.x - k.x);
      // Abstand zu anderen Koi
      for (const o of this.koi) {
        if (o === k) continue;
        const d = Math.hypot(o.x - k.x, o.z - k.z);
        if (d < 0.25) want = Math.atan2(k.z - o.z, k.x - o.x) * 0.5 + want * 0.5;
      }
      let diff = Math.atan2(Math.sin(want - k.heading), Math.cos(want - k.heading));
      const maxTurn = (speed > 0.3 ? 3.2 : 1.1) * dt;
      diff = Math.max(-maxTurn, Math.min(maxTurn, diff));
      k.heading += diff;
      k.speed += (speed - k.speed) * Math.min(1, dt * 2);
      const nx = k.x + Math.cos(k.heading) * k.speed * dt;
      const nz = k.z + Math.sin(k.heading) * k.speed * dt;
      if (pondSdf(s, nx, nz) < -0.12) {
        k.x = nx;
        k.z = nz;
      } else {
        k.heading += Math.PI * 0.5 * dt * 4;
      }

      // Tiefe: ruhig schwebend, ab und zu an die Oberfläche
      k.riseCooldown -= dt;
      if (k.riseCooldown <= 0 && k.rise <= 0) {
        k.rise = 2.6;
        k.riseCooldown = 14 + this.rand() * 22;
      }
      let targetY = WATER_Y - 0.13 - 0.06 * Math.sin(time * 0.4 + k.depthPhase);
      if (k.rise > 0) {
        k.rise -= dt;
        targetY = WATER_Y - 0.035;
        if (k.rise < 1.4 && k.rise + dt >= 1.4) {
          this.splash(k.x + Math.cos(k.heading) * 0.12, k.z + Math.sin(k.heading) * 0.12, 0.7, 0.05);
          this.onSplash?.(0.15);
        }
      }
      const bed = pondBed(s, pondSdf(s, k.x, k.z));
      targetY = Math.max(targetY, bed + 0.07);
      k.y += (targetY - k.y) * Math.min(1, dt * 1.5);

      k.uniforms.uPhase.value += dt * (3 + k.speed * 22);
      k.uniforms.uAmp.value = 0.025 + k.speed * 0.08;
      k.uniforms.uTurn.value += (-diff / Math.max(dt, 1e-3) * 0.08 - k.uniforms.uTurn.value) * Math.min(1, dt * 4);
      k.group.position.set(k.x, k.y, k.z);
      k.uniforms.uTint.value = Math.min(0.8, Math.max(0.2, (WATER_Y - k.y) * 5));
      k.group.rotation.y = Math.atan2(Math.cos(k.heading), Math.sin(k.heading));
      // Wellen hinter schnellen Koi nahe der Oberfläche
      if (k.y > WATER_Y - 0.09 && k.speed > 0.2) this.splash(k.x, k.z, k.speed * 0.15, 0.05);
    }
  }

  private updateFloaters(dt: number, time: number) {
    const s = this.spec;
    for (const f of this.floaters) {
      // langsame Strömung + Wellen schieben
      const n1 = this.noise.noise(f.x * 0.6 + time * 0.03, f.z * 0.6) * 0.012;
      const n2 = this.noise.noise(f.x * 0.6 + 40, f.z * 0.6 - time * 0.03) * 0.012;
      const [gx, gz] = this.waveGrad(f.x, f.z);
      f.vx += (n1 - gx * 0.9) * dt * 3 - f.vx * dt * 0.6;
      f.vz += (n2 - gz * 0.9) * dt * 3 - f.vz * dt * 0.6;
      // Koi stupsen
      for (const k of this.koi) {
        const d = Math.hypot(f.x - k.x, f.z - k.z);
        if (d < f.r + 0.12 && k.y > WATER_Y - 0.12) {
          f.vx += ((f.x - k.x) / (d + 1e-3)) * dt * 0.3;
          f.vz += ((f.z - k.z) / (d + 1e-3)) * dt * 0.3;
        }
      }
      const sp = Math.hypot(f.vx, f.vz);
      if (sp > 0.12) {
        f.vx *= 0.12 / sp;
        f.vz *= 0.12 / sp;
      }
      let nx = f.x + f.vx * dt;
      let nz = f.z + f.vz * dt;
      if (pondSdf(s, nx, nz) > -f.r - 0.03) {
        // sanft vom Ufer abprallen
        const cx = s.x - f.x;
        const cz = s.z - f.z;
        const cl = Math.hypot(cx, cz) || 1;
        f.vx = (cx / cl) * 0.02;
        f.vz = (cz / cl) * 0.02;
        nx = f.x;
        nz = f.z;
      }
      f.x = nx;
      f.z = nz;
      f.rot += f.spin * dt;
      const h = this.waveAt(f.x, f.z);
      f.obj.position.set(f.x, WATER_Y + 0.003 + h, f.z);
      f.obj.rotation.set(-gz * 0.6, f.rot, gx * 0.6, "YXZ");
    }
  }

  /** Tageszeit: Wasserfarben und Licht */
  setLighting(dayId: string, sunDir: THREE.Vector3, sunColor: THREE.Color, ambient: THREE.Color) {
    const u = this.waterMat.uniforms;
    const c = WATER_COLORS[dayId] ?? WATER_COLORS.abend!;
    (u.uShallow!.value as THREE.Color).setRGB(...c.shallow);
    (u.uDeep!.value as THREE.Color).setRGB(...c.deep);
    (u.uSunW!.value as THREE.Vector3).copy(sunDir).normalize();
    (u.uSunCol!.value as THREE.Color).copy(sunColor);
    (u.uAmbient!.value as THREE.Color).copy(ambient);
    this.koiWater.setRGB(...c.deep).multiply(ambient).multiplyScalar(2.2);
  }

  // ------------------------------------------------------------------ Spiegelung

  private tmp = {
    reflPos: new THREE.Vector3(),
    camPos: new THREE.Vector3(),
    rot: new THREE.Matrix4(),
    normal: new THREE.Vector3(),
    view: new THREE.Vector3(),
    lookAt: new THREE.Vector3(),
    target: new THREE.Vector3(),
    plane: new THREE.Plane(),
    clip: new THREE.Vector4(),
    q: new THREE.Vector4(),
    size: new THREE.Vector2(),
  };

  /** Spiegelbild der Szene in eine Textur rendern (vor dem Hauptbild aufrufen) */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const t = this.tmp;
    renderer.getDrawingBufferSize(t.size);
    const w = Math.max(2, Math.round(t.size.x * this.reflScale));
    const h = Math.max(2, Math.round(t.size.y * this.reflScale));
    if (this.reflectRT.width !== w || this.reflectRT.height !== h) this.reflectRT.setSize(w, h);

    const water = this.water;
    water.updateMatrixWorld();
    t.reflPos.setFromMatrixPosition(water.matrixWorld);
    t.camPos.setFromMatrixPosition(camera.matrixWorld);
    t.rot.extractRotation(water.matrixWorld);
    t.normal.set(0, 0, 1).applyMatrix4(t.rot);
    t.view.subVectors(t.reflPos, t.camPos);
    if (t.view.dot(t.normal) > 0) return;
    t.view.reflect(t.normal).negate().add(t.reflPos);
    t.rot.extractRotation(camera.matrixWorld);
    t.lookAt.set(0, 0, -1).applyMatrix4(t.rot).add(t.camPos);
    t.target.subVectors(t.reflPos, t.lookAt).reflect(t.normal).negate().add(t.reflPos);

    const rc = this.reflectCam;
    rc.position.copy(t.view);
    rc.up.set(0, 1, 0).applyMatrix4(t.rot).reflect(t.normal);
    rc.lookAt(t.target);
    rc.far = camera.far;
    rc.updateMatrixWorld();
    rc.projectionMatrix.copy(camera.projectionMatrix);
    rc.projectionMatrix.elements[8] *= -1;
    rc.projectionMatrix.elements[12] *= -1;

    this.texMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.texMatrix.multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse).multiply(water.matrixWorld);

    // Schräge Clip-Ebene: nur was über dem Wasser liegt, wird gespiegelt
    t.plane.setFromNormalAndCoplanarPoint(t.normal, t.reflPos).applyMatrix4(rc.matrixWorldInverse);
    t.clip.set(t.plane.normal.x, t.plane.normal.y, t.plane.normal.z, t.plane.constant);
    const pm = rc.projectionMatrix.elements;
    t.q.set((Math.sign(t.clip.x) + pm[8]!) / pm[0]!, (Math.sign(t.clip.y) + pm[9]!) / pm[5]!, -1, (1 + pm[10]!) / pm[14]!);
    t.clip.multiplyScalar(2 / t.clip.dot(t.q));
    pm[2] = t.clip.x;
    pm[6] = t.clip.y;
    pm[10] = t.clip.z + 1 - 0.003;
    pm[14] = t.clip.w;
    rc.projectionMatrixInverse.copy(rc.projectionMatrix).invert();

    water.visible = false;
    const prevRT = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.reflectRT);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear();
    renderer.render(scene, rc);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    water.visible = true;
  }

  dispose() {
    this.reflectRT.dispose();
    this.rippleTex.dispose();
    this.bedTex.dispose();
    this.waterMat.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = ([] as THREE.Material[]).concat((m.material as THREE.Material | THREE.Material[]) ?? []);
      for (const mat of mats) mat.dispose();
    });
  }
}
