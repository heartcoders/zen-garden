import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, Simplex2 } from "./noise";
import { insideShape, type BasinSpec, type Rock } from "./basin";
import type { SandField } from "./sand";

// ---------------------------------------------------------------- Gestein-Shader

/** 3D-Simplex-Noise (Ashima Arts / Ian McEwan, MIT) */
const GLSL_NOISE = /* glsl */ `
vec3 zm289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 zm289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 zperm(vec4 x){return zm289(((x*34.0)+10.0)*x);}
vec4 ztis(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = zm289(i);
  vec4 p = zperm(zperm(zperm(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  vec3 ns = 0.142857142857 * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = ztis(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
`;

export type RockType = 0 | 1 | 2 | 3 | 4; // Basalt, Granit, Sandstein, Quarzader, Serpentin

/** Grundfarben (linear) je Gesteinsart */
const ROCK_TINTS: Record<RockType, [number, number, number][]> = {
  0: [[0.058, 0.054, 0.05], [0.072, 0.066, 0.058]],
  1: [[0.2, 0.18, 0.165], [0.17, 0.158, 0.148], [0.24, 0.19, 0.165]],
  2: [[0.3, 0.21, 0.13], [0.26, 0.2, 0.15], [0.34, 0.27, 0.19]],
  3: [[0.13, 0.12, 0.106], [0.1, 0.094, 0.086]],
  4: [[0.055, 0.062, 0.05], [0.065, 0.068, 0.054]],
};

/**
 * Physikalisch basiertes Gestein: Farbe, Mikrorelief (Bump über Ableitungen),
 * Rauheit, Poren, Sandstaub an der Unterseite – alles prozedural im Shader.
 */
export function rockMaterial(seed: number, forcedType?: RockType): THREE.MeshStandardMaterial {
  const rand = mulberry32(seed ^ 0x51ed27);
  const roll = rand();
  const type: RockType =
    forcedType ?? (roll < 0.28 ? 0 : roll < 0.52 ? 1 : roll < 0.68 ? 2 : roll < 0.88 ? 3 : 4);
  const tints = ROCK_TINTS[type];
  const tint = tints[Math.floor(rand() * tints.length)]!;
  const uniforms = {
    uType: { value: type },
    uTint: { value: new THREE.Color(tint[0], tint[1], tint[2]) },
    uSeed: { value: rand() * 50 },
    uBump: { value: 0.0045 },
    uVeinAxis: { value: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize() },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.customProgramCacheKey = () => "zen-rock";
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj;\nvarying float vWorldY;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvObj = position;\nvWorldY = (modelMatrix * vec4(position, 1.0)).y;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uType;
        uniform vec3 uTint;
        uniform float uSeed;
        uniform float uBump;
        uniform vec3 uVeinAxis;
        varying vec3 vObj;
        varying float vWorldY;
        ${GLSL_NOISE}
        float rH; float rRough; float rDust;`,
      )
      .replace(
        "vec4 diffuseColor = vec4( diffuse, opacity );",
        `vec3 P = vObj * 1.0 + uSeed;
        float n1 = snoise(P * 2.2);
        float n2 = snoise(P * 7.0 + 3.1);
        float n3 = snoise(P * 23.0 - 5.7);
        float n4 = snoise(P * 71.0 + 9.3);
        vec3 col;
        if (uType < 0.5) {
          // Basalt / Schiefer: dunkel, feinkörnig, poliert
          col = uTint * (0.86 + n1 * 0.12 + n2 * 0.06);
          float sp = smoothstep(0.62, 0.78, n4);
          col = mix(col, uTint * 2.6, sp * 0.45);
          rH = n2 * 0.25 + n3 * 0.25 + n4 * 0.2;
          rRough = 0.62 + n2 * 0.08;
        } else if (uType < 1.5) {
          // Granit: Biotit (schwarz), Feldspat (weiß/rosa), Quarz (grau)
          col = uTint * (0.92 + n1 * 0.1);
          float pink = smoothstep(0.15, 0.6, snoise(P * 15.0 - 3.0));
          float fel = smoothstep(0.45, 0.62, snoise(P * 36.0 + 7.0));
          float bio = smoothstep(0.42, 0.58, snoise(P * 52.0 + 1.7));
          float qtz = smoothstep(0.5, 0.7, snoise(P * 44.0 - 11.0));
          col = mix(col, col * vec3(1.35, 1.0, 0.88), pink * 0.55);
          col = mix(col, vec3(0.5, 0.48, 0.45), fel * 0.75);
          col = mix(col, vec3(0.09, 0.09, 0.095), qtz * 0.5);
          col = mix(col, vec3(0.012), bio * 0.9);
          rH = n3 * 0.2 + n4 * 0.25 - bio * 0.2 + fel * 0.1;
          rRough = 0.68 + bio * 0.08 - qtz * 0.12;
        } else if (uType < 2.5) {
          // Sandstein: Schichten, grobkörnig, matt
          float strata = sin(dot(P, normalize(vec3(0.25, 1.0, 0.12))) * 24.0 + n1 * 2.8);
          col = uTint * (0.9 + strata * 0.08 + n2 * 0.08);
          col = mix(col, col * vec3(1.15, 0.9, 0.75), smoothstep(0.3, 0.8, n1) * 0.5);
          col *= 0.94 + n4 * 0.08;
          rH = n3 * 0.3 + n4 * 0.4 + strata * 0.12;
          rRough = 0.9;
        } else if (uType < 3.5) {
          // grauer Flusskiesel mit Quarzadern
          col = uTint * (0.9 + n1 * 0.12 + n3 * 0.05);
          float vein = 1.0 - smoothstep(0.0, 0.016, abs(snoise(P * 1.1 + 3.0) + n2 * 0.05));
          float vein2 = 1.0 - smoothstep(0.0, 0.009, abs(dot(vObj, uVeinAxis) + n2 * 0.025 - 0.05));
          float v = max(vein * 0.6 * step(0.5, fract(uSeed * 7.31)), vein2 * 0.85);
          col = mix(col, vec3(0.4, 0.38, 0.35) * (0.85 + n3 * 0.15), v);
          rH = n3 * 0.18 + n4 * 0.12 + v * 0.15;
          rRough = 0.58 + v * 0.1 + n2 * 0.06;
        } else {
          // Serpentin: dunkelgrün, marmoriert
          float marb = smoothstep(-0.2, 0.5, n1 + n2 * 0.5);
          col = mix(uTint, uTint * vec3(0.85, 1.22, 0.95), marb);
          col = mix(col, vec3(0.2, 0.24, 0.2), (1.0 - smoothstep(0.0, 0.03, abs(n2))) * 0.6);
          rH = n2 * 0.2 + n3 * 0.2;
          rRough = 0.52;
        }
        // Poren und kleine Ausbrüche
        float pits = smoothstep(0.78, 0.9, snoise(P * 31.0 + 11.0)) * smoothstep(-0.2, 0.4, n1);
        rH -= pits * 0.4;
        col *= 1.0 - pits * 0.22;
        // Sandstaub: an der Unterseite nahe dem Sand und in den Poren
        float nearSand = smoothstep(0.16, -0.03, vWorldY);
        rDust = clamp(nearSand * (0.55 + n2 * 0.35 + n3 * 0.15) + pits * 0.45 * (0.3 + nearSand), 0.0, 1.0);
        col = mix(col, vec3(0.4, 0.33, 0.24), rDust * 0.75);
        vec4 diffuseColor = vec4(col, opacity);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(rRough, 0.95, rDust);",
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          // Mikrorelief über Bildschirm-Ableitungen der Höhe (wie three.js-Bumpmapping)
          vec3 sp = -vViewPosition;
          vec3 sx = dFdx(sp);
          vec3 sy = dFdy(sp);
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec2 dh = vec2(dFdx(rH), dFdy(rH)) * uBump;
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          normal = normalize(abs(det) * normal - grad);
          // Kontaktverschattung unten am Sand
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          float contact = smoothstep(0.35, 0.0, vWorldY);
          diffuseColor.rgb *= mix(1.0, 0.45 + 0.55 * smoothstep(-0.8, 0.35, wn.y), contact);
        }`,
      );
  };
  return mat;
}

/** Natürlich geformter Flusskiesel (rx, hy, rz): asymmetrisch, glatt gewaschen */
export function pebbleGeometry(seed: number, rx: number, hy: number, rz: number): THREE.BufferGeometry {
  const big = Math.max(rx, rz) > 0.45;
  const ico = new THREE.IcosahedronGeometry(1, big ? 6 : 5);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const geo = mergeVertices(ico);
  ico.dispose();
  const rand = mulberry32(seed);
  const sim = new Simplex2(rand);
  // Asymmetrie: eiförmig, eine Seite flacher, leicht gekippte Oberseite
  const egg = (rand() - 0.5) * 0.35;
  const flatSide = (rand() - 0.5) * 0.3;
  const tilt = (rand() - 0.5) * 0.25;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      sim.noise(v.x * 1.1 + 3, v.z * 1.1 + v.y * 0.8) * 0.06 +
      sim.noise(v.x * 2.7, v.y * 2.7 - v.z) * 0.018 +
      sim.noise(v.x * 6.5 + 1, v.z * 6.5 - v.y * 2) * 0.004;
    v.multiplyScalar(1 + n);
    v.x *= 1 + egg * v.x;
    v.z *= 1 + flatSide * Math.max(0, v.z);
    v.y += tilt * v.x * 0.4;
    if (v.y < -0.55) v.y = -0.55 + (v.y + 0.55) * 0.45; // aufliegende Unterseite
    pos.setXYZ(i, v.x * rx, v.y * hy, v.z * rz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Statischer Kollisionskörper: senkrechter Zylinder */
export interface Collider {
  x: number;
  z: number;
  r: number;
  top: number;
}

interface Body {
  mesh: THREE.Mesh;
  r: number;
  hy: number;
  rz: number;
  state: "stack" | "fall" | "rest";
  home: THREE.Vector3;
  homeQ: THREE.Quaternion;
  v: THREE.Vector3;
  w: THREE.Vector3;
  restT: number;
  life: number;
  trailT: number;
}

export type TowerHit = "none" | "wobble" | "knock";

const Y = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const GRAVITY = 14;
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

/** Steinturm: Grundstein fest im Sand, darauf gestapelte Steine, die umfallen können */
export class StoneTower {
  readonly group = new THREE.Group();
  readonly x: number;
  readonly z: number;
  readonly baseR: number;
  readonly baseTop: number;
  toppled = false;
  private bodies: Body[] = [];
  private wobbleT = 0;
  private wobbleAmp = 0;
  private wobbleAxis = new THREE.Vector3(1, 0, 0);
  private pivot = new THREE.Vector3();
  private cooldown = 0;

  constructor(rock: Rock) {
    this.x = rock.x;
    this.z = rock.z;
    this.baseR = rock.r;
    const baseY = rock.hy * 0.35;
    const towerType = ([0, 1, 3, 2] as RockType[])[rock.seed % 4]!;
    const base = new THREE.Mesh(pebbleGeometry(rock.seed, rock.r, rock.hy, rock.r * 0.92), rockMaterial(rock.seed, towerType));
    base.position.set(rock.x, baseY, rock.z);
    base.rotation.y = (rock.seed % 628) / 100;
    base.castShadow = base.receiveShadow = true;
    this.group.add(base);

    let top = baseY + rock.hy * 0.93;
    this.baseTop = top;
    this.pivot.set(rock.x, top, rock.z);
    for (const s of rock.stack) {
      const y = top + s.hy * 0.9;
      const mesh = new THREE.Mesh(
        pebbleGeometry(s.seed, s.r, s.hy, s.r * 0.9),
        rockMaterial(s.seed, s.seed % 3 === 0 ? undefined : towerType),
      );
      mesh.position.set(rock.x + s.ox, y, rock.z + s.oz);
      mesh.rotation.set((s.seed % 7) * 0.012 - 0.04, (s.seed % 628) / 100, (s.seed % 5) * 0.012 - 0.03);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      this.bodies.push({
        mesh,
        r: s.r,
        hy: s.hy,
        rz: s.r * 0.9,
        state: "stack",
        home: mesh.position.clone(),
        homeQ: mesh.quaternion.clone(),
        v: new THREE.Vector3(),
        w: new THREE.Vector3(),
        restT: 0,
        life: 0,
        trailT: 0,
      });
      top = y + s.hy * 0.9;
    }
  }

  get stackHeight(): number {
    return this.bodies.length;
  }

  /** Rechen berührt den Turm? calm: 1 = ruhig, 0 = viel zu schnell */
  interact(cx: number, cz: number, dirX: number, dirZ: number, halfW: number, calm: number, speed: number): TowerHit {
    if (this.toppled || this.bodies.length === 0 || this.cooldown > 0) return "none";
    const rx = this.x - cx;
    const rz = this.z - cz;
    const along = rx * dirX + rz * dirZ;
    const off = Math.abs(-rx * dirZ + rz * dirX);
    if (off > halfW + this.baseR * 0.9 || along < -0.25 - this.baseR || along > 0.08 + this.baseR) return "none";

    this.wobbleAxis.set(dirZ, 0, -dirX); // Kippachse quer zur Bewegung
    if (calm < 0.42) {
      this.knock(dirX, dirZ, speed);
      return "knock";
    }
    if (calm < 0.8) {
      this.wobbleT = 0;
      this.wobbleAmp = 0.025 + (0.8 - calm) * 0.12;
      this.cooldown = 0.45;
      return "wobble";
    }
    return "none";
  }

  private knock(dirX: number, dirZ: number, speed: number) {
    this.toppled = true;
    const sp = Math.min(speed, 20);
    this.bodies.forEach((b, i) => {
      b.state = "fall";
      const lift = (i + 1) / this.bodies.length;
      b.v.set(
        dirX * (0.8 + sp * 0.12) * (0.6 + 0.5 * lift) + (Math.random() - 0.5) * 0.6,
        0.5 + Math.random() * 0.8,
        dirZ * (0.8 + sp * 0.12) * (0.6 + 0.5 * lift) + (Math.random() - 0.5) * 0.6,
      );
      b.w.copy(this.wobbleAxis).multiplyScalar(-(2.5 + sp * 0.25) * (0.6 + lift) / Math.max(0.15, b.r));
      b.w.x += (Math.random() - 0.5) * 2;
      b.w.z += (Math.random() - 0.5) * 2;
    });
  }

  /** Vertikale Ausdehnung des gedrehten Ellipsoids */
  private extentY(b: Body): number {
    tmpM.makeRotationFromQuaternion(b.mesh.quaternion);
    const e = tmpM.elements;
    // Spalten = gedrehte lokale Achsen; Element [1],[5],[9] = deren y-Anteil
    return Math.sqrt((b.r * e[1]!) ** 2 + (b.hy * e[5]!) ** 2 + (b.rz * e[9]!) ** 2);
  }

  /**
   * Physik. Gibt die Stärke des heftigsten Aufpralls dieses Frames zurück (für Ton).
   */
  update(dt: number, sand: SandField, spec: BasinSpec, colliders: Collider[], others: StoneTower[]): number {
    this.cooldown = Math.max(0, this.cooldown - dt);
    let loudest = 0;

    // Wackeln: der ganze Turm kippt leicht um die Oberkante des Grundsteins
    if (!this.toppled && this.wobbleAmp > 0) {
      this.wobbleT += dt;
      const a = this.wobbleAmp * Math.sin(this.wobbleT * 19) * Math.exp(-this.wobbleT * 4.5);
      tmpQ.setFromAxisAngle(this.wobbleAxis, a);
      for (const b of this.bodies) {
        b.mesh.position.copy(b.home).sub(this.pivot).applyQuaternion(tmpQ).add(this.pivot);
        b.mesh.quaternion.copy(tmpQ).multiply(b.homeQ);
      }
      if (this.wobbleT > 1.5) this.wobbleAmp = 0;
    }

    if (!this.toppled) return 0;
    const hw = spec.width / 2;
    const hd = spec.depth / 2;
    const sub = 3;
    const h = dt / sub;
    for (let s = 0; s < sub; s++) {
      for (const b of this.bodies) {
        if (b.state !== "fall") continue;
        b.life += h;
        const p = b.mesh.position;
        b.v.y -= GRAVITY * h;
        p.addScaledVector(b.v, h);

        // Drehung integrieren
        const wl = b.w.length();
        if (wl > 1e-5) {
          tmpQ.setFromAxisAngle(tmpV.copy(b.w).divideScalar(wl), wl * h);
          b.mesh.quaternion.premultiply(tmpQ).normalize();
        }

        // im Becken halten
        if (!insideShape(spec.shape, p.x, p.z, hw, hd, spec.cornerRadius, b.r * 0.8)) {
          tmpV.set(-p.x, 0, -p.z).normalize();
          p.addScaledVector(tmpV, 0.02);
          const vn = b.v.x * tmpV.x + b.v.z * tmpV.z;
          if (vn < 0) {
            b.v.x -= 1.3 * vn * tmpV.x;
            b.v.z -= 1.3 * vn * tmpV.z;
            loudest = Math.max(loudest, -vn * 0.3);
          }
        }

        // Boden: Sand oder Oberseite eines Hindernisses
        let ground = sand.heightAt(p.x, p.z);
        for (const c of colliders) {
          const d = Math.hypot(p.x - c.x, p.z - c.z);
          if (d < c.r * 0.8) ground = Math.max(ground, c.top);
          else if (d < c.r + b.r * 0.85 && p.y - b.hy < c.top - 0.05) {
            // seitlich abprallen
            const nx = (p.x - c.x) / (d || 1);
            const nz = (p.z - c.z) / (d || 1);
            p.x = c.x + nx * (c.r + b.r * 0.85);
            p.z = c.z + nz * (c.r + b.r * 0.85);
            const vn = b.v.x * nx + b.v.z * nz;
            if (vn < 0) {
              b.v.x -= 1.25 * vn * nx;
              b.v.z -= 1.25 * vn * nz;
              loudest = Math.max(loudest, -vn * 0.6);
            }
          }
        }

        const ext = this.extentY(b);
        const bottom = p.y - ext;
        let contact = false;
        if (bottom < ground) {
          contact = true;
          p.y += ground - bottom;
          if (b.v.y < 0) {
            const vi = -b.v.y;
            if (vi > 1.0) {
              sand.impact(p.x, p.z, b.r, vi / 5);
              loudest = Math.max(loudest, vi / 5);
            }
            b.v.y = vi * 0.12;
          }
          // Reibung im Sand, Rollen, Kippen auf die flache Seite
          const fr = Math.exp(-h * 5);
          b.v.x *= fr;
          b.v.z *= fr;
          tmpV.set(b.v.z, 0, -b.v.x).divideScalar(Math.max(0.1, b.hy));
          b.w.lerp(tmpV, Math.min(1, h * 4));
          tmpM.makeRotationFromQuaternion(b.mesh.quaternion);
          tmpV2.setFromMatrixColumn(tmpM, 1); // lokale Hochachse
          const target = tmpV2.y >= 0 ? Y : DOWN;
          tmpV.copy(tmpV2).cross(target);
          b.w.addScaledVector(tmpV, 14 * h);
          b.w.multiplyScalar(Math.exp(-h * 2.5));

          // Schleifspur
          b.trailT -= h;
          const hs = Math.hypot(b.v.x, b.v.z);
          if (hs > 0.35 && b.trailT <= 0) {
            sand.impact(p.x, p.z, b.r * 0.7, Math.min(0.35, hs * 0.12));
            b.trailT = 0.08;
          }
        }

        // Steine untereinander (Kugeln)
        for (const t of [this, ...others]) {
          for (const o of t.bodies) {
            if (o === b || (o.state === "stack" && !t.toppled)) continue;
            const ra = (b.r + b.hy) * 0.55;
            const rb = (o.r + o.hy) * 0.55;
            tmpV.copy(p).sub(o.mesh.position);
            const d = tmpV.length();
            if (d >= ra + rb || d < 1e-5) continue;
            tmpV.divideScalar(d);
            const push = ra + rb - d;
            if (o.state === "fall") {
              p.addScaledVector(tmpV, push * 0.5);
              o.mesh.position.addScaledVector(tmpV, -push * 0.5);
              const rel = tmpV2.copy(b.v).sub(o.v).dot(tmpV);
              if (rel < 0) {
                b.v.addScaledVector(tmpV, -rel * 0.6);
                o.v.addScaledVector(tmpV, rel * 0.6);
                loudest = Math.max(loudest, -rel * 0.5);
              }
            } else {
              p.addScaledVector(tmpV, push);
              const rel = b.v.dot(tmpV);
              if (rel < 0) {
                b.v.addScaledVector(tmpV, -rel * 1.2);
                loudest = Math.max(loudest, -rel * 0.5);
              }
            }
          }
        }

        // Ruhe?
        if (contact && b.v.length() < 0.1 && b.w.length() < 0.5) b.restT += h;
        else b.restT = 0;
        if (b.restT > 0.5 || b.life > 7) {
          b.state = "rest";
          b.v.set(0, 0, 0);
          b.w.set(0, 0, 0);
          if (Math.abs(p.y - ext - sand.heightAt(p.x, p.z)) < 0.08 && sand.isSand(p.x, p.z)) {
            sand.addObstacle(p.x, p.z, b.r);
          }
          colliders.push({ x: p.x, z: p.z, r: b.r * 0.9, top: p.y + ext * 0.8 });
        }
      }
    }
    return loudest;
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
  }
}

/** Einzelner fester Kiesel */
export function pebbleMesh(rock: Rock): THREE.Mesh {
  const mesh = new THREE.Mesh(
    pebbleGeometry(rock.seed, rock.r, rock.hy, rock.r * (0.8 + (rock.seed % 30) / 100)),
    rockMaterial(rock.seed),
  );
  mesh.position.set(rock.x, rock.hy * 0.3, rock.z);
  mesh.rotation.y = (rock.seed % 628) / 100;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
