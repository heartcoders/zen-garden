import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, Simplex2 } from "./noise";
import type { BonsaiSpec } from "./basin";

/** Glasuren (sRGB): Kobalt, Seladon, Tenmoku, Creme, Nama-Braun, Ochsenblut */
const GLAZES = ["#22385c", "#6f8c7c", "#4a2c1f", "#d2c7ae", "#5b4a3a", "#7a2f24"];

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

let sprayTex: THREE.CanvasTexture | null = null;
/** Wacholder-Zweig mit Schuppenblättern (Alpha), einmal erzeugt und geteilt */
function sprayTexture(): THREE.CanvasTexture {
  if (sprayTex) return sprayTex;
  const { c, g } = canvas(256, 256);
  const rand = mulberry32(4711);
  // Büschel von oben: kurze Triebe strahlen aus der Mitte, außen heller (junge Spitzen)
  const leaf = (x: number, y: number, s: number, a: number, tip: number) => {
    const hue = 84 + rand() * 22 - tip * 10;
    const light = 17 + rand() * 9 + tip * 20;
    g.fillStyle = `hsl(${hue} 42% ${light * 0.6}%)`;
    g.beginPath();
    g.ellipse(x + 1, y + 1.5, s * 0.6, s * 0.36, a, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = `hsl(${hue} ${44 + rand() * 12}% ${light}%)`;
    g.beginPath();
    g.ellipse(x, y, s * 0.52, s * 0.3, a, 0, Math.PI * 2);
    g.fill();
  };
  const shoots = 15;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < shoots; k++) {
      let ang = (k / shoots) * Math.PI * 2 + rand() * 0.4;
      const len = (pass === 0 ? 108 : 70) * (0.75 + rand() * 0.3);
      let px = 128;
      let py = 128;
      for (let d = 0; d < len; d += 5) {
        ang += (rand() - 0.5) * 0.22;
        px += Math.cos(ang) * 5;
        py += Math.sin(ang) * 5;
        const t = d / len;
        const sz = 13 * (1 - t * 0.35);
        for (let j = 0; j < 3; j++) {
          leaf(px + (rand() - 0.5) * sz, py + (rand() - 0.5) * sz, sz, ang + (rand() - 0.5) * 1.2, t * (pass === 0 ? 1 : 0.5));
        }
      }
    }
  }
  sprayTex = new THREE.CanvasTexture(c);
  sprayTex.colorSpace = THREE.SRGBColorSpace;
  sprayTex.anisotropy = 4;
  return sprayTex;
}

/** Rinde mit Längsfurchen und Flechten (Farbe + Relief) */
function barkMaps(seed: number) {
  const W = 128;
  const H = 256;
  const col = canvas(W, H);
  const bmp = canvas(W, H);
  const sim = new Simplex2(mulberry32(seed));
  const ci = col.g.createImageData(W, H);
  const bi = bmp.g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      // nahtlos um den Stamm: Kreis im Rauschraum
      const cx = Math.cos(u * Math.PI * 2) * 1.3;
      const cz = Math.sin(u * Math.PI * 2) * 1.3;
      const fiss = Math.abs(sim.noise(cx * 2.5 + v * 0.8, cz * 2.5 + v * 3));
      const crack = 1 - Math.min(1, fiss / 0.16);
      const plate = sim.noise(cx * 6 + v * 9, cz * 6) * 0.5 + 0.5;
      const lichen = Math.max(0, sim.noise(cx * 3 - 4, cz * 3 + v * 4) - 0.45) * 2.2;
      let r = 92 + plate * 30;
      let g = 76 + plate * 22;
      let b = 64 + plate * 16;
      r = r * (1 - crack * 0.75);
      g = g * (1 - crack * 0.75);
      b = b * (1 - crack * 0.75);
      r += (140 - r) * lichen * 0.5;
      g += (150 - g) * lichen * 0.5;
      b += (120 - b) * lichen * 0.5;
      const o = (y * W + x) * 4;
      ci.data.set([r, g, b, 255], o);
      const h = 200 * (1 - crack) * (0.7 + plate * 0.3);
      bi.data.set([h, h, h, 255], o);
    }
  }
  col.g.putImageData(ci, 0, 0);
  bmp.g.putImageData(bi, 0, 0);
  const map = new THREE.CanvasTexture(col.c);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(bmp.c);
  for (const t of [map, bump]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return { map, bump };
}

/** Glasur mit Tonfuß, Sprenkeln und dünner Glasur an den Kanten (für LatheGeometry-UVs) */
function glazeMaps(seed: number, glaze: string) {
  const W = 256;
  const H = 256;
  const col = canvas(W, H);
  const rough = canvas(W, H);
  const rand = mulberry32(seed);
  const sim = new Simplex2(rand);
  const base = new THREE.Color(glaze);
  const ci = col.g.createImageData(W, H);
  const ri = rough.g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = y / H; // 0 = Bodenmitte, 1 = Innenseite oben
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const cx = Math.cos(u * Math.PI * 2);
      const cz = Math.sin(u * Math.PI * 2);
      let r: number, g: number, b: number, ro: number;
      const drip = sim.noise(cx * 3, cz * 3 + v * 2) * 0.03;
      if (v < 0.24 + drip) {
        // unglasierter Ton (Fuß, Boden)
        const n = sim.noise(cx * 20, cz * 20 + v * 30) * 0.08;
        r = 0.42 + n;
        g = 0.3 + n;
        b = 0.22 + n;
        ro = 0.9;
      } else {
        const pool = sim.noise(cx * 4 + 7, cz * 4 + v * 6) * 0.12;
        // Glasur bricht an der Lippe (v≈0.62) heller/bräunlicher
        const edge = Math.exp(-(((v - 0.62) / 0.035) ** 2));
        const k = 1 + pool - edge * 0.25;
        r = base.r * k + edge * 0.12;
        g = base.g * k + edge * 0.08;
        b = base.b * k + edge * 0.04;
        if (rand() > 0.996) {
          r *= 0.4;
          g *= 0.4;
          b *= 0.4;
        }
        ro = 0.12 + Math.abs(pool) * 0.6;
      }
      const o = (y * W + x) * 4;
      ci.data.set([r * 255, g * 255, b * 255, 255].map((n) => Math.max(0, Math.min(255, n))), o);
      ri.data.set([ro * 255, ro * 255, ro * 255, 255], o);
    }
  }
  col.g.putImageData(ci, 0, 0);
  rough.g.putImageData(ri, 0, 0);
  const map = new THREE.CanvasTexture(col.c);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughness = new THREE.CanvasTexture(rough.c);
  return { map, roughness };
}

/** Rohr entlang einer Kurve mit abnehmendem Radius, mit Rindenfarbe */
function taperedTube(
  points: THREE.Vector3[],
  r0: number,
  r1: number,
  sim: Simplex2,
  segments = 16,
  radial = 9,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
  const frames = curve.computeFrenetFrames(segments, false);
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const length = curve.getLength();
  const circ = Math.PI * 2 * Math.max(0.02, (r0 + r1) / 2);
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    curve.getPointAt(u, p);
    const N = frames.normals[i]!;
    const B = frames.binormals[i]!;
    const r = r0 + (r1 - r0) * Math.pow(u, 0.75);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const ridge = 1 + sim.noise(u * 8 + j * 0.9, a * 1.3) * 0.12; // knorrige Rinde
      const cx = Math.cos(a) * r * ridge;
      const cy = Math.sin(a) * r * ridge;
      pos.push(p.x + N.x * cx + B.x * cy, p.y + N.y * cx + B.y * cy, p.z + N.z * cx + B.z * cy);
      const t = 0.055 + sim.noise(p.x * 9 + a, p.y * 14) * 0.015 + (j % 3 === 0 ? -0.01 : 0);
      col.push(t * 1.05, t * 0.82, t * 0.66);
      uvs.push(j / radial, (u * length) / circ);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Ein Laubpolster aus mehreren klumpigen Wacholder-Büscheln */
function foliagePad(rand: () => number, sim: Simplex2, radius: number, dome: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 9 + Math.floor(rand() * 5);
  const hue = rand() * 0.012;
  for (let b = 0; b < n; b++) {
    const ico = new THREE.IcosahedronGeometry(1, 3);
    ico.deleteAttribute("normal");
    ico.deleteAttribute("uv");
    const g = mergeVertices(ico);
    ico.dispose();
    const ang = (b / n) * Math.PI * 2 + rand() * 0.6;
    const dist = b === 0 ? 0 : radius * (0.3 + rand() * 0.6);
    const br = radius * (b === 0 ? 0.5 : 0.26 + rand() * 0.16);
    const ox = Math.cos(ang) * dist;
    const oz = Math.sin(ang) * dist;
    const oy = (dome ? (1 - dist / radius) * radius * 0.35 : 0) + (rand() - 0.5) * radius * 0.12;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n1 = sim.noise(v.x * 3.2 + b * 7, v.z * 3.2 + v.y * 2.4);
      const n2 = sim.noise(v.x * 9 + 3, v.y * 9 - v.z * 4 + b);
      const n3 = sim.noise(v.x * 22 - b, v.z * 22 + v.y * 9);
      const d = 1 + n1 * 0.18 + n2 * 0.12 + n3 * 0.07;
      const top = Math.max(0, v.y);
      v.set(v.x * d, v.y * d * 0.45, v.z * d);
      pos.setXYZ(i, ox + v.x * br, oy + v.y * br, oz + v.z * br);
      // dunkel innen/unten, frische Spitzen oben
      // dichte Nadelbüschel: helle, gelbgrüne Spitzen, dunkle Zwischenräume
      const tips = Math.max(0, n3) * 0.9;
      const light = 0.45 + top * 0.6 + n2 * 0.25 + tips;
      col[i * 3] = (0.016 + hue + tips * 0.012) * light;
      col[i * 3 + 1] = (0.046 + tips * 0.01) * light;
      col[i * 3 + 2] = 0.014 * light;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

export interface BonsaiObject {
  group: THREE.Group;
  /** Topf als Kollisionskörper */
  potTop: number;
  update(time: number): void;
}

export function buildBonsai(spec: BonsaiSpec): BonsaiObject {
  const rand = mulberry32(spec.seed);
  const sim = new Simplex2(rand);
  const group = new THREE.Group();
  group.position.set(spec.x, -0.04, spec.z);
  group.rotation.y = rand() * Math.PI * 2;

  // ---------------- Topf
  const R = spec.potR;
  const H = spec.potShape === "low" ? 0.17 : spec.potShape === "oval" ? 0.26 : 0.34;
  const profile = [
    [0.001, 0],
    [R * 0.8, 0],
    [R * 0.87, 0.02],
    [R * 0.95, H * 0.45],
    [R * 1.0, H * 0.9],
    [R * 1.04, H],
    [R * 0.97, H * 1.01],
    [R * 0.93, H * 0.9],
    [0.001, H * 0.86],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const potGeo = new THREE.LatheGeometry(profile, 64);
  if (spec.potShape !== "round") potGeo.scale(1, 1, 0.72);
  const glaze = GLAZES[Math.floor(rand() * GLAZES.length)]!;
  const gm = glazeMaps(spec.seed, glaze);
  const pot = new THREE.Mesh(
    potGeo,
    new THREE.MeshPhysicalMaterial({
      map: gm.map,
      roughnessMap: gm.roughness,
      roughness: 1,
      clearcoat: 0.35,
      clearcoatRoughness: 0.2,
    }),
  );
  pot.castShadow = pot.receiveShadow = true;
  group.add(pot);

  // Erde mit Moos
  const soilY = H * 0.93;
  const soil = new THREE.RingGeometry(0.001, R * 0.94, 48, 14);
  soil.rotateX(-Math.PI / 2);
  if (spec.potShape !== "round") soil.scale(1, 1, 0.72);
  const sp = soil.attributes.position as THREE.BufferAttribute;
  const sc = new Float32Array(sp.count * 3);
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const z = sp.getZ(i);
    const m = sim.noise(x * 9 + 30, z * 9) * 0.7 + sim.noise(x * 30, z * 30) * 0.3;
    sp.setY(i, soilY + Math.max(0, m) * 0.025);
    // fast überall Moos, nur kleine Erdlücken
    const moss = THREE.MathUtils.smoothstep(m, -0.65, -0.3);
    const t = 0.75 + m * 0.25;
    sc.set([(0.03 + moss * 0.012) * t, (0.022 + moss * 0.075) * t, (0.016 + moss * 0.004) * t], i * 3);
  }
  soil.setAttribute("color", new THREE.BufferAttribute(sc, 3));
  soil.computeVertexNormals();
  const soilMesh = new THREE.Mesh(soil, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  soilMesh.receiveShadow = true;
  group.add(soilMesh);

  // ---------------- Stamm (informelle aufrechte Form mit S-Kurve)
  const TH = spec.height;
  const ph1 = rand() * Math.PI * 2;
  const ph2 = rand() * Math.PI * 2;
  const lean = (rand() - 0.5) * 0.35;
  const trunkPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    trunkPts.push(
      new THREE.Vector3(
        Math.sin(t * Math.PI * 1.5 + ph1) * TH * 0.16 * (1 - t * 0.4) + lean * t * TH * 0.55,
        soilY - 0.02 + t * TH * 0.82,
        Math.cos(t * Math.PI * 1.2 + ph2) * TH * 0.09,
      ),
    );
  }
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts, false, "centripetal");
  const rBase = 0.1 + TH * 0.06;
  const rTop = 0.03;
  const radiusAt = (t: number) => rBase + (rTop - rBase) * Math.pow(t, 0.75);
  const up = new THREE.Vector3(0, 0, 1);
  const wood: THREE.BufferGeometry[] = [taperedTube(trunkPts, rBase, rTop, sim, 24, 12)];

  // Wurzelansatz (Nebari)
  const roots = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < roots; i++) {
    const a = (i / roots) * Math.PI * 2 + rand() * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const start = trunkPts[0]!.clone().setY(soilY + 0.05);
    wood.push(
      taperedTube(
        [start, new THREE.Vector3(start.x + c * rBase * 1.5, soilY + 0.015, start.z + s * rBase * 1.5),
          new THREE.Vector3(start.x + c * rBase * 2.8, soilY - 0.01, start.z + s * rBase * 2.8)],
        rBase * 0.5, 0.012, sim, 8, 7,
      ),
    );
  }

  // ---------------- Äste und Laubpolster
  const pads: { mesh: THREE.Object3D; phase: number }[] = [];
  const coreMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  coreMat.color.setScalar(1.5);
  const cardMat = new THREE.MeshStandardMaterial({
    map: sprayTexture(),
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.75,
  });
  const cardGeo = new THREE.PlaneGeometry(1, 1);
  void up;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const scl = new THREE.Vector3();
  const pp = new THREE.Vector3();
  const tint = new THREE.Color();
  const addPad = (at: THREE.Vector3, radius: number, dome: boolean) => {
    const pad = new THREE.Group();
    pad.position.copy(at);
    // dunkler Kern, damit das Polster dicht wirkt
    const core = new THREE.Mesh(foliagePad(rand, sim, radius * 0.8, dome), coreMat);
    core.scale.set(1, 0.6, 1);
    core.position.y = -radius * 0.06;
    core.castShadow = core.receiveShadow = true;
    pad.add(core);
    // Büschelkarten liegen wie Schuppen auf einer flachen Kuppel und neigen sich am Rand nach außen
    const count = Math.round(40 + radius * radius * 520);
    const cards = new THREE.InstancedMesh(cardGeo, cardMat, count);
    const H = (dome ? 0.5 : 0.26) * radius;
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const k = Math.sqrt(rand());
      const rr = k * radius * (0.9 + rand() * 0.2);
      pp.set(Math.cos(a) * rr, H * (1 - k * k) + (rand() - 0.5) * 0.03, Math.sin(a) * rr);
      // Yaw zeigt nach außen, Pitch kippt die Karte über den Rand
      e.set(-Math.PI / 2 + k * k * 0.75 + (rand() - 0.5) * 0.3, -a + Math.PI / 2, (rand() - 0.5) * 0.3, "YXZ");
      q.setFromEuler(e);
      const s = (0.2 + rand() * 0.1) * (0.75 + radius * 0.7);
      scl.set(s, s, s);
      m4.compose(pp, q, scl);
      cards.setMatrixAt(i, m4);
      const l = 0.62 + rand() * 0.32 + (1 - k) * 0.2;
      tint.setRGB(l * (0.98 + rand() * 0.14), l * 0.94, l * (0.72 + rand() * 0.14));
      cards.setColorAt(i, tint);
    }
    cards.castShadow = cards.receiveShadow = true;
    pad.add(cards);
    group.add(pad);
    pads.push({ mesh: pad, phase: rand() * Math.PI * 2 });
  };

  const branchCount = 4 + Math.floor(rand() * 2);
  let ang = rand() * Math.PI * 2;
  for (let i = 0; i < branchCount; i++) {
    const t = 0.4 + (i / (branchCount - 1)) * 0.46 + (rand() - 0.5) * 0.04;
    ang += 2.4 + (rand() - 0.5) * 0.5; // goldener Winkel, leicht variiert
    const start = trunkCurve.getPointAt(Math.min(0.98, t));
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const L = TH * (0.62 - t * 0.38) * (0.85 + rand() * 0.3);
    const bend = (rand() - 0.5) * L * 0.4;
    const pts = [
      start.clone(),
      start.clone().addScaledVector(dir, L * 0.3).add(new THREE.Vector3(0, L * 0.12, 0)),
      start.clone().addScaledVector(dir, L * 0.65).addScaledVector(side, bend).add(new THREE.Vector3(0, L * 0.06, 0)),
      start.clone().addScaledVector(dir, L).addScaledVector(side, bend * 0.6).add(new THREE.Vector3(0, L * (-0.04 + rand() * 0.1), 0)),
    ];
    const rb = radiusAt(t) * 0.55;
    wood.push(taperedTube(pts, rb, 0.012, sim, 12, 7));
    addPad(pts[3]!.clone().add(new THREE.Vector3(0, 0.05, 0)), 0.2 + L * 0.3, false);

    // Seitenzweig
    if (L > 0.55 && rand() < 0.6) {
      const s0 = new THREE.CatmullRomCurve3(pts).getPointAt(0.55);
      const sd = side.clone().multiplyScalar(rand() < 0.5 ? 1 : -1).addScaledVector(dir, 0.6).normalize();
      const sl = L * (0.35 + rand() * 0.2);
      const tw = [s0, s0.clone().addScaledVector(sd, sl * 0.5).add(new THREE.Vector3(0, sl * 0.1, 0)),
        s0.clone().addScaledVector(sd, sl).add(new THREE.Vector3(0, sl * 0.16, 0))];
      wood.push(taperedTube(tw, rb * 0.55, 0.008, sim, 8, 6));
      addPad(tw[2]!.clone().add(new THREE.Vector3(0, 0.03, 0)), 0.14 + sl * 0.3, false);
    }
  }
  // Krone (Apex)
  const apex = trunkPts[6]!.clone().add(new THREE.Vector3(0, 0.05, 0));
  addPad(apex, 0.24 + TH * 0.07, true);

  const woodGeo = mergeGeometries(wood)!;
  wood.forEach((g) => g.dispose());
  const bark = barkMaps(spec.seed);
  const trunk = new THREE.Mesh(
    woodGeo,
    new THREE.MeshStandardMaterial({ map: bark.map, bumpMap: bark.bump, bumpScale: 2.5, roughness: 0.95 }),
  );
  trunk.castShadow = trunk.receiveShadow = true;
  group.add(trunk);

  return {
    group,
    potTop: H - 0.04,
    update(time: number) {
      for (const p of pads) {
        p.mesh.rotation.x = Math.sin(time * 0.7 + p.phase) * 0.02;
        p.mesh.rotation.z = Math.sin(time * 0.9 + p.phase * 1.3) * 0.025;
      }
    },
  };
}
