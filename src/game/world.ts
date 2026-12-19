import * as THREE from "three";
import { mulberry32, Simplex2 } from "./noise";
import type { BasinSpec } from "./basin";
import { StoneTower, pebbleMesh, type Collider } from "./stones";
import { buildBonsai, type BonsaiObject } from "./bonsai";

export const RIM_TOP = 0.32;
const RIM_BOTTOM = -1.3;
const RIM_THICKNESS = 0.42;

function roundedRectPath(path: THREE.Path, hw: number, hd: number, r: number, reverse = false) {
  r = Math.min(r, hw, hd);
  const pts: [number, number][] = [];
  const seg = 10;
  const corner = (cx: number, cy: number, a0: number) => {
    for (let s = 0; s <= seg; s++) {
      const a = a0 + (s / seg) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  if (r <= 0) {
    pts.push([-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]);
  } else {
    corner(hw - r, -hd + r, -Math.PI / 2);
    corner(hw - r, hd - r, 0);
    corner(-hw + r, hd - r, Math.PI / 2);
    corner(-hw + r, -hd + r, Math.PI);
  }
  if (reverse) pts.reverse();
  pts.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
  path.closePath();
}

function ellipsePath(path: THREE.Path, hw: number, hd: number, reverse = false) {
  const seg = 96;
  for (let s = 0; s <= seg; s++) {
    const a = (reverse ? -1 : 1) * (s / seg) * Math.PI * 2;
    const x = Math.cos(a) * hw;
    const y = Math.sin(a) * hd;
    if (s === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.closePath();
}

interface SurfaceMaps {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

/** Pixelweise erzeugte Farb- und Relieftextur */
function proceduralMaps(
  size: number,
  seed: number,
  fn: (x: number, y: number, sim: Simplex2, rand: () => number) => { r: number; g: number; b: number; h: number },
  repeat: number,
): SurfaceMaps {
  const sim = new Simplex2(mulberry32(seed));
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    return c;
  };
  const cc = mk();
  const bc = mk();
  const cg = cc.getContext("2d")!;
  const bg = bc.getContext("2d")!;
  const ci = cg.createImageData(size, size);
  const bi = bg.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const v = fn(x / size, y / size, sim, rand);
      ci.data[o] = v.r * 255;
      ci.data[o + 1] = v.g * 255;
      ci.data[o + 2] = v.b * 255;
      ci.data[o + 3] = 255;
      const h = Math.max(0, Math.min(255, v.h * 255));
      bi.data[o] = bi.data[o + 1] = bi.data[o + 2] = h;
      bi.data[o + 3] = 255;
    }
  }
  cg.putImageData(ci, 0, 0);
  bg.putImageData(bi, 0, 0);
  const map = new THREE.CanvasTexture(cc);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(bc);
  for (const t of [map, bump]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = 4;
  }
  return { map, bump };
}

/** Geöltes Hartholz mit Maserung und Fugen */
function woodMaps(seed: number): SurfaceMaps {
  return proceduralMaps(
    512,
    seed,
    (u, v, sim) => {
      // Maserung läuft entlang u (x), Bretter entlang v
      const plank = Math.floor(v * 4);
      const pv = v * 4 - plank;
      const warp = sim.noise(u * 3 + plank * 7, v * 2) * 0.6 + sim.noise(u * 9, v * 9) * 0.15;
      const ring = 0.5 + 0.5 * Math.sin((pv * 18 + warp * 3) * Math.PI);
      const fine = sim.noise(u * 60, v * 400 + plank * 13) * 0.5 + 0.5;
      const knot = Math.max(0, 1 - Math.hypot((u * 4 - Math.floor(u * 4) - 0.5) * 2.5, (pv - 0.5) * 6)) * (sim.noise(plank, Math.floor(u * 4)) > 0.55 ? 1 : 0);
      const seam = pv < 0.015 || pv > 0.985 ? 1 : 0;
      const tone = 0.4 + ring * 0.09 + fine * 0.05 - knot * 0.11 + sim.noise(plank * 3.1, 0.5) * 0.035;
      const t = seam ? tone * 0.45 : tone;
      return { r: t * 1.22, g: t * 0.98, b: t * 0.66, h: seam ? 0 : 0.5 + fine * 0.25 + ring * 0.1 - knot * 0.2 };
    },
    0.5,
  );
}

/** Heller Granit mit Sprenkeln */
function stoneMaps(seed: number): SurfaceMaps {
  return proceduralMaps(
    512,
    seed,
    (u, v, sim, rand) => {
      const n = sim.noise(u * 6, v * 6) * 0.5 + sim.noise(u * 22, v * 22) * 0.3 + sim.noise(u * 70, v * 70) * 0.2;
      const speck = rand();
      let t = 0.5 + n * 0.08;
      if (speck > 0.93) t -= 0.18 * rand();
      else if (speck < 0.05) t += 0.12;
      return { r: t * 1.02, g: t, b: t * 0.95, h: 0.5 + n * 0.4 + (speck > 0.93 ? -0.15 : 0) };
    },
    0.45,
  );
}

export interface BasinDecor {
  group: THREE.Group;
  towers: StoneTower[];
  colliders: Collider[];
  bonsai: BonsaiObject | null;
}

/** Rahmen, Steine, Steintürme, Bonsai – alles außer dem Sand und dem Raum */
export function buildBasinDecor(spec: BasinSpec): BasinDecor {
  const group = new THREE.Group();
  const hw = spec.width / 2;
  const hd = spec.depth / 2;
  const inset = 0.08; // Rahmen überdeckt die gezackte Sandkante

  const shape = new THREE.Shape();
  const hole = new THREE.Path();
  if (spec.shape === "ellipse") {
    ellipsePath(shape, hw + RIM_THICKNESS, hd + RIM_THICKNESS);
    ellipsePath(hole, hw - inset, hd - inset, true);
  } else {
    const r = spec.shape === "rounded" ? spec.cornerRadius : 0;
    roundedRectPath(shape, hw + RIM_THICKNESS, hd + RIM_THICKNESS, r > 0 ? r + RIM_THICKNESS : 0.12);
    roundedRectPath(hole, hw - inset, hd - inset, Math.max(0, r - inset), true);
  }
  shape.holes.push(hole);

  const height = RIM_TOP - RIM_BOTTOM;
  const rimGeo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 4,
    curveSegments: 24,
  });
  rimGeo.rotateX(-Math.PI / 2);
  rimGeo.translate(0, RIM_BOTTOM, 0);

  const isStone = spec.shape === "ellipse";
  const maps = isStone ? stoneMaps(spec.seed) : woodMaps(spec.seed);
  const rimMat = new THREE.MeshStandardMaterial({
    map: maps.map,
    bumpMap: maps.bump,
    bumpScale: isStone ? 1.2 : 0.8,
    roughness: isStone ? 0.88 : 0.55,
  });
  // Gruppe 0 = Ober-/Unterseite, Gruppe 1 = Seitenwände
  const sideMat = rimMat.clone();
  sideMat.color.setScalar(0.78);
  const rim = new THREE.Mesh(rimGeo, [rimMat, sideMat]);
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(rim);

  // Boden kommt vom Raum (Tatami); weicher Kontaktschatten unter dem Becken
  {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const grd = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    grd.addColorStop(0, "rgba(0,0,0,0.85)");
    grd.addColorStop(0.72, "rgba(0,0,0,0.7)");
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.width + RIM_THICKNESS * 2 + 2.2, spec.depth + RIM_THICKNESS * 2 + 2.2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.y = RIM_BOTTOM + 0.01;
    decal.renderOrder = 1;
    group.add(decal);
  }

  const towers: StoneTower[] = [];
  const colliders: Collider[] = [];
  for (const rock of spec.rocks) {
    if (rock.stack.length > 0) {
      const t = new StoneTower(rock);
      towers.push(t);
      group.add(t.group);
      colliders.push({ x: rock.x, z: rock.z, r: rock.r, top: t.baseTop });
    } else {
      group.add(pebbleMesh(rock));
      colliders.push({ x: rock.x, z: rock.z, r: rock.r, top: rock.hy * 1.2 });
    }
  }
  let bonsai: BonsaiObject | null = null;
  if (spec.bonsai) {
    bonsai = buildBonsai(spec.bonsai);
    group.add(bonsai.group);
    colliders.push({ x: spec.bonsai.x, z: spec.bonsai.z, r: spec.bonsai.potR, top: bonsai.potTop });
  }
  return { group, towers, colliders, bonsai };
}

export function disposeGroup(group: THREE.Object3D) {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = ([] as THREE.Material[]).concat((m.material as THREE.Material | THREE.Material[]) ?? []);
    for (const mat of mats) {
      (mat as THREE.MeshStandardMaterial).map?.dispose();
      (mat as THREE.MeshStandardMaterial).bumpMap?.dispose();
      mat.dispose();
    }
  });
}
