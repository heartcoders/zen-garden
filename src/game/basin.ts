import { mulberry32, Simplex2 } from "./noise";

export type BasinShape = "rect" | "rounded" | "ellipse";

/** Ein Stein in einem Steinturm (oberhalb des Grundsteins) */
export interface StackStone {
  /** horizontaler Radius */
  r: number;
  /** halbe Höhe */
  hy: number;
  /** Versatz zum Turmmittelpunkt */
  ox: number;
  oz: number;
  seed: number;
}

export interface Rock {
  x: number;
  z: number;
  /** Radius des (Grund-)Steins auf der Sandfläche */
  r: number;
  /** halbe Höhe des Grundsteins */
  hy: number;
  seed: number;
  /** Steine, die darauf gestapelt sind (Steinturm) */
  stack: StackStone[];
}

export type PotShape = "round" | "oval" | "low";

export interface BonsaiSpec {
  x: number;
  z: number;
  potR: number;
  potShape: PotShape;
  /** Baumhöhe über dem Topf */
  height: number;
  seed: number;
}

/** Hindernis auf der Sandfläche (für Maske, Ringe, Kollision) */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

/** Masken-Werte pro Gitterpunkt */
export const MASK_OUTSIDE = 0;
export const MASK_SAND = 1;
export const MASK_ROCK = 2;
/** Schmaler Rand unter dem Rahmen: sichtbar, aber nicht spielrelevant */
export const MASK_SKIRT = 3;

export interface BasinSpec {
  level: number;
  seed: number;
  shape: BasinShape;
  /** Innenmaße in Welteinheiten */
  width: number;
  depth: number;
  cornerRadius: number;
  cols: number;
  rows: number;
  /** Grobe Form (Hügel/Kuhlen) – Ziel ist überall 0 */
  base: Float32Array;
  mask: Uint8Array;
  rocks: Rock[];
  bonsai: BonsaiSpec | null;
  /** Grundflächen aller festen Hindernisse */
  obstacles: Obstacle[];
}

/** Gitterauflösung: Punkte pro Welteinheit */
const RES = 20;

/** Schwierigkeit 0..1 aus der Rundennummer – steigt endlos, nähert sich 1 nur an */
export function difficulty(round: number): number {
  return 1 - Math.exp(-(round - 1) / 9);
}

export function insideShape(
  shape: BasinShape,
  x: number,
  z: number,
  hw: number,
  hd: number,
  cr: number,
  margin = 0,
): boolean {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const w = hw - margin;
  const d = hd - margin;
  if (shape === "ellipse") {
    return (x * x) / (w * w) + (z * z) / (d * d) <= 1;
  }
  if (ax > w || az > d) return false;
  if (shape === "rect") return true;
  const r = Math.max(0, cr - margin);
  const cx = w - r;
  const cz = d - r;
  if (ax <= cx || az <= cz) return true;
  const dx = ax - cx;
  const dz = az - cz;
  return dx * dx + dz * dz <= r * r;
}

export function generateBasin(level: number, seed: number): BasinSpec {
  const rand = mulberry32(seed);
  const simplex = new Simplex2(rand);
  const diff = difficulty(level);

  // --- Form & Größe -------------------------------------------------------
  const roll = rand();
  const shape: BasinShape =
    level === 1 ? "rect" : roll < 0.45 ? "rect" : roll < 0.75 ? "rounded" : "ellipse";
  const area = (52 + diff * 40) * (shape === "ellipse" ? 1.2 : 1);
  // Längliche Becken passen besser auf Handy-Bildschirme; die Kamera dreht sich passend.
  const elong = level === 1 ? 1.45 : 1.2 + rand() * 0.6;
  const aspect = rand() < 0.5 ? elong : 1 / elong; // Breite / Tiefe
  const width = Math.sqrt(area * aspect);
  const depth = area / width;
  const hw = width / 2;
  const hd = depth / 2;
  const cornerRadius = shape === "rounded" ? Math.min(hw, hd) * (0.3 + rand() * 0.35) : 0;

  const cols = Math.round(width * RES) + 1;
  const rows = Math.round(depth * RES) + 1;
  const n = cols * rows;
  const base = new Float32Array(n);
  const mask = new Uint8Array(n);

  // --- Hindernisse: Bonsai, Kieselsteine, Steintürme -----------------------
  const obstacles: Obstacle[] = [];
  const free = (x: number, z: number, r: number, gap: number) =>
    insideShape(shape, x, z, hw, hd, cornerRadius, r + 0.9) &&
    obstacles.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + r + gap);

  let bonsai: BonsaiSpec | null = null;
  if (level >= 2 && rand() < 0.38) {
    const potR = 0.5 + rand() * 0.22;
    for (let a = 0; a < 40 && !bonsai; a++) {
      const x = (rand() * 2 - 1) * (hw - potR - 1);
      const z = (rand() * 2 - 1) * (hd - potR - 1);
      if (!free(x, z, potR, 1.2)) continue;
      const roll = rand();
      bonsai = {
        x,
        z,
        potR,
        potShape: roll < 0.4 ? "round" : roll < 0.75 ? "oval" : "low",
        height: 1.4 + rand() * 0.9,
        seed: Math.floor(rand() * 1e9),
      };
      obstacles.push({ x, z, r: potR });
    }
  }

  const rocks: Rock[] = [];
  const pebbleCount = level < 2 ? 0 : Math.floor(rand() * (1 + Math.min(3, level / 3)));
  const towerCount = level < 2 ? 0 : rand() < 0.25 + diff * 0.5 ? (rand() < 0.3 + diff * 0.3 ? 2 : 1) : 0;
  for (let t = 0; t < pebbleCount + towerCount; t++) {
    const tower = t >= pebbleCount;
    for (let a = 0; a < 50; a++) {
      const r = tower ? 0.42 + rand() * 0.22 : 0.35 + rand() * 0.45;
      const x = (rand() * 2 - 1) * (hw - r - 1);
      const z = (rand() * 2 - 1) * (hd - r - 1);
      if (!free(x, z, r, tower ? 1.6 : 1.3)) continue;
      const stack: StackStone[] = [];
      if (tower) {
        const n = 2 + Math.floor(rand() * (2 + diff * 1.5));
        let sr = r;
        for (let k = 0; k < n; k++) {
          sr *= 0.72 + rand() * 0.16;
          stack.push({
            r: sr,
            hy: sr * (0.38 + rand() * 0.18),
            ox: (rand() - 0.5) * sr * 0.25,
            oz: (rand() - 0.5) * sr * 0.25,
            seed: Math.floor(rand() * 1e9),
          });
        }
      }
      rocks.push({
        x,
        z,
        r,
        hy: r * (tower ? 0.42 + rand() * 0.12 : 0.4 + rand() * 0.3),
        seed: Math.floor(rand() * 1e9),
        stack,
      });
      obstacles.push({ x, z, r });
      break;
    }
  }

  // --- Merkmale: Hügel, Kuhlen, Fußspuren ---------------------------------
  type Blob = { x: number; z: number; rx: number; rz: number; rot: number; h: number };
  const blobs: Blob[] = [];
  const hillAmp = 0.26 + diff * 0.3;
  const blobCount = 3 + Math.floor(rand() * 3) + Math.floor(diff * 6);
  for (let i = 0; i < blobCount; i++) {
    const rx = 0.6 + rand() * 1.3;
    blobs.push({
      x: (rand() * 2 - 1) * hw * 0.9,
      z: (rand() * 2 - 1) * hd * 0.9,
      rx,
      rz: rx * (0.5 + rand() * 0.9),
      rot: rand() * Math.PI,
      h: (rand() < 0.55 ? 1 : -1) * hillAmp * (0.7 + rand() * 0.9),
    });
  }
  // Fußspuren (ab Runde 3): Spur aus kleinen ovalen Dellen
  if (level >= 3 && rand() < 0.4 + diff * 0.5) {
    let px = (rand() * 2 - 1) * hw * 0.8;
    let pz = -hd * 0.9;
    let ang = Math.PI / 2 + (rand() - 0.5) * 0.8;
    let side = 1;
    for (let s = 0; s < 40; s++) {
      ang += (rand() - 0.5) * 0.35;
      px += Math.cos(ang) * 0.42;
      pz += Math.sin(ang) * 0.42;
      if (!insideShape(shape, px, pz, hw, hd, cornerRadius, 0.3)) break;
      const ox = -Math.sin(ang) * 0.17 * side;
      const oz = Math.cos(ang) * 0.17 * side;
      blobs.push({ x: px + ox, z: pz + oz, rx: 0.2, rz: 0.1, rot: ang, h: -0.16 });
      side = -side;
    }
  }

  const noiseFreq = 0.18 + rand() * 0.12;
  const ox = rand() * 100;
  const oz = rand() * 100;

  for (let j = 0; j < rows; j++) {
    const z = -hd + (j / (rows - 1)) * depth;
    for (let i = 0; i < cols; i++) {
      const x = -hw + (i / (cols - 1)) * width;
      const k = j * cols + i;

      // Maske (knapp außerhalb: Rand unter dem Rahmen, damit keine Lücke sichtbar ist)
      if (!insideShape(shape, x, z, hw, hd, cornerRadius, 0)) {
        mask[k] = insideShape(shape, x, z, hw, hd, cornerRadius, -0.2) ? MASK_SKIRT : MASK_OUTSIDE;
      } else if (obstacles.some((o) => (x - o.x) ** 2 + (z - o.z) ** 2 < (o.r * 0.78) ** 2)) {
        mask[k] = MASK_ROCK;
      } else {
        mask[k] = MASK_SAND;
      }

      // Grobe Unordnung
      let h = simplex.fbm(x * noiseFreq + ox, z * noiseFreq + oz, 3) * hillAmp * 0.9;
      for (const b of blobs) {
        const dx = x - b.x;
        const dz = z - b.z;
        const c = Math.cos(b.rot);
        const s = Math.sin(b.rot);
        const u = (dx * c + dz * s) / b.rx;
        const v = (-dx * s + dz * c) / b.rz;
        const d2 = u * u + v * v;
        if (d2 < 9) h += b.h * Math.exp(-d2 * 1.6);
      }
      // Um die Hindernisse hat sich der Sand gesetzt: flacher, mit kleinem Wall
      for (const r of obstacles) {
        const d = Math.hypot(x - r.x, z - r.z) - r.r;
        if (d < 1.2) {
          const t = Math.max(0, d) / 1.2;
          h *= t * t * (3 - 2 * t);
          if (d > -0.3) h += 0.07 * Math.exp(-Math.max(0, d) * 5) * (1 + diff);
        }
      }
      // zum Rand hin sanft abflachen, damit nichts über die Kante quillt
      let edgeDist = 0;
      while (edgeDist < 1 && insideShape(shape, x, z, hw, hd, cornerRadius, edgeDist + 0.1)) edgeDist += 0.1;
      const e = edgeDist / 1;
      h *= 0.3 + 0.7 * e * e * (3 - 2 * e);
      // unter den Steinen flach, damit keine Kanten herausschauen
      base[k] = mask[k] === MASK_ROCK ? 0 : Math.max(-0.95, Math.min(1.1, h));

    }
  }

  // Mittelwert auf 0 setzen: der Sand reicht genau, um alles glatt zu ziehen
  let sum = 0;
  let cnt = 0;
  for (let k = 0; k < n; k++) {
    if (mask[k] === MASK_SAND) {
      sum += base[k]!;
      cnt++;
    }
  }
  const mean = cnt ? sum / cnt : 0;
  for (let k = 0; k < n; k++) {
    if (mask[k] === MASK_ROCK) base[k] = 0;
    else base[k] = base[k]! - mean;
  }

  return { level, seed, shape, width, depth, cornerRadius, cols, rows, base, mask, rocks, bonsai, obstacles };
}
