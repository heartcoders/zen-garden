import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32 } from "./noise";
import type { DayTime } from "./daytime";

const FLOOR = -1.3;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

function softDot(): THREE.CanvasTexture {
  const { c, g } = canvas(32, 32);
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.5, "rgba(255,255,255,0.35)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

export function leafTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(64, 64);
  g.fillStyle = "#fff";
  // Ahornblatt, vereinfacht: fünf spitze Lappen
  g.translate(32, 36);
  for (let k = -2; k <= 2; k++) {
    g.save();
    g.rotate(k * 0.62);
    g.beginPath();
    g.moveTo(0, 4);
    g.quadraticCurveTo(7, -10, 0, -(26 - Math.abs(k) * 4));
    g.quadraticCurveTo(-7, -10, 0, 4);
    g.fill();
    g.restore();
  }
  return new THREE.CanvasTexture(c);
}

/** Rollbild (Kakejiku) mit Tusche-Enso und Bergen */
function scrollTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(256, 768);
  g.fillStyle = "#6f7461";
  g.fillRect(0, 0, 256, 768);
  g.fillStyle = "#b9a878";
  g.fillRect(18, 60, 220, 648);
  g.fillStyle = "#efe6d0";
  g.fillRect(34, 110, 188, 520);
  // Berge in verdünnter Tusche
  const rand = mulberry32(9);
  for (let layer = 0; layer < 3; layer++) {
    g.fillStyle = `rgba(40,40,45,${0.12 + layer * 0.1})`;
    g.beginPath();
    g.moveTo(34, 630);
    let y = 520 + layer * 30;
    for (let x = 34; x <= 222; x += 12) {
      y += (rand() - 0.5) * 34;
      y = Math.max(470 + layer * 30, Math.min(600, y));
      g.lineTo(x, y);
    }
    g.lineTo(222, 630);
    g.fill();
  }
  // Enso
  g.strokeStyle = "rgba(25,25,28,0.92)";
  g.lineCap = "round";
  for (let i = 0; i < 26; i++) {
    const a0 = -0.9 + (i / 26) * 5.5;
    g.lineWidth = 15 - i * 0.42;
    g.beginPath();
    g.arc(128, 290, 62, a0, a0 + 0.26);
    g.stroke();
  }
  // roter Stempel
  g.fillStyle = "#a8442c";
  g.fillRect(186, 420, 20, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SMOKE = 70;
const FLIES = 28;

/** Stimmung im Raum: Teeservice, Sitzkissen, Räucherstäbchen, Rollbild, Ahornzweig vor dem Fenster, Glühwürmchen */
export class Ambience {
  readonly group = new THREE.Group();
  private tea = new THREE.Group();
  private seat = new THREE.Group();
  private incense = new THREE.Group();
  private scroll = new THREE.Group();
  private ikebana = new THREE.Group();
  private branch = new THREE.Group();
  private branchBase = 0;
  private leafMat: THREE.MeshBasicMaterial;
  private smoke: THREE.Points;
  private smokeAge = new Float32Array(SMOKE);
  private smokeTip = new THREE.Vector3();
  private flies: THREE.Points;
  private flyBase = new Float32Array(FLIES * 3);
  private night = false;
  private dayGlow = 1;

  constructor() {
    const std = (color: number, roughness: number, metalness = 0) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const add = (g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      return m;
    };

    // --- Teeservice auf Lacktablett
    const lacquer = std(0x3a2c1e, 0.35);
    const iron = std(0x17171a, 0.5, 0.35);
    const celadon = new THREE.MeshStandardMaterial({ color: 0xa7bfae, roughness: 0.3, side: THREE.DoubleSide });
    add(this.tea, new THREE.BoxGeometry(1.35, 0.05, 0.85), lacquer, 0, FLOOR + 0.03, 0);
    const pot = add(this.tea, new THREE.SphereGeometry(0.21, 28, 18), iron, -0.3, FLOOR + 0.2, 0);
    pot.scale.y = 0.74;
    add(this.tea, new THREE.CylinderGeometry(0.1, 0.12, 0.03, 24), iron, -0.3, FLOOR + 0.36, 0);
    add(this.tea, new THREE.SphereGeometry(0.03, 12, 8), iron, -0.3, FLOOR + 0.39, 0);
    const spout = add(this.tea, new THREE.CylinderGeometry(0.018, 0.034, 0.2, 10), iron, -0.07, FLOOR + 0.25, 0);
    spout.rotation.z = -0.95;
    const handle = add(this.tea, new THREE.TorusGeometry(0.16, 0.012, 8, 28, Math.PI), iron, -0.3, FLOOR + 0.33, 0);
    handle.rotation.y = Math.PI / 2;
    const cupProfile = [[0.001, 0], [0.055, 0], [0.075, 0.09], [0.068, 0.09], [0.05, 0.012], [0.001, 0.012]].map(
      ([x, y]) => new THREE.Vector2(x, y),
    );
    const cupGeo = new THREE.LatheGeometry(cupProfile, 24);
    add(this.tea, cupGeo, celadon, 0.25, FLOOR + 0.055, 0.15);
    add(this.tea, cupGeo, celadon, 0.42, FLOOR + 0.055, -0.14);
    const teaMat = std(0x5a6b2a, 0.15);
    for (const [x, z] of [[0.25, 0.15], [0.42, -0.14]] as const) {
      const t = add(this.tea, new THREE.CircleGeometry(0.064, 20), teaMat, x, FLOOR + 0.125, z);
      t.rotation.x = -Math.PI / 2;
      t.castShadow = false;
    }

    // --- Sitzkissen (Zabuton + Zafu)
    add(this.seat, new THREE.BoxGeometry(1.5, 0.07, 1.5), std(0x8c8468, 0.95), 0, FLOOR + 0.035, 0);
    const zafu = add(this.seat, new THREE.SphereGeometry(1, 28, 14), std(0x4d5a4a, 0.9), 0, FLOOR + 0.22, 0);
    zafu.scale.set(0.52, 0.17, 0.52);

    // --- Räucherstäbchen
    add(this.incense, new THREE.CylinderGeometry(0.11, 0.08, 0.07, 20), std(0x3a3d3a, 0.5), 0, FLOOR + 0.035, 0);
    const stick = add(this.incense, new THREE.CylinderGeometry(0.005, 0.005, 0.55, 5), std(0x5c4630, 0.9), 0.03, FLOOR + 0.33, 0);
    stick.rotation.z = -0.1;
    stick.castShadow = false;
    const tip = add(
      this.incense,
      new THREE.SphereGeometry(0.012, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff7a2a }),
      0.058,
      FLOOR + 0.605,
      0,
    );
    tip.castShadow = false;

    // --- Rollbild
    const sc = add(
      this.scroll,
      new THREE.PlaneGeometry(1.1, 3.3),
      new THREE.MeshStandardMaterial({ map: scrollTexture(), roughness: 0.9 }),
    );
    sc.castShadow = false;
    const rod = add(this.scroll, new THREE.CylinderGeometry(0.035, 0.035, 1.26, 10), std(0x24160e, 0.5), 0, -1.66, 0.02);
    rod.rotation.z = Math.PI / 2;

    // --- Ahornzweig draußen: wirft tanzende Blattschatten in den Raum
    const rand = mulberry32(2024);
    this.leafMat = new THREE.MeshBasicMaterial({ map: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, color: 0x2c3a1a });
    const twigs: THREE.BufferGeometry[] = [];
    const leafPos: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let b = 0; b < 4; b++) {
      const len = 2.6 + rand() * 1.6;
      const rise = (b - 1.5) * 0.28 + (rand() - 0.5) * 0.2;
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-len * 0.5, rise * len * 0.7 + 0.3, (rand() - 0.5) * 0.4),
        new THREE.Vector3(-len, rise * len - 0.25, (rand() - 0.5) * 0.6),
      );
      twigs.push(new THREE.TubeGeometry(curve, 10, 0.03, 5));
      const n = 70 + Math.floor(rand() * 40);
      for (let i = 0; i < n; i++) {
        curve.getPoint(0.2 + rand() * 0.8, p);
        p.x += (rand() - 0.5) * 0.7;
        p.y += (rand() - 0.5) * 0.55;
        p.z += (rand() - 0.5) * 0.5;
        e.set((rand() - 0.5) * 1.2, (rand() - 0.5) * 1.2, rand() * Math.PI * 2);
        q.setFromEuler(e);
        const sz = 0.26 + rand() * 0.2;
        s.set(sz, sz, sz);
        leafPos.push(m.compose(p, q, s).clone());
      }
    }
    const twigMesh = new THREE.Mesh(mergeGeometries(twigs)!, new THREE.MeshBasicMaterial({ color: 0x1a1410 }));
    twigs.forEach((g) => g.dispose());
    twigMesh.castShadow = true;
    this.branch.add(twigMesh);
    const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.leafMat, leafPos.length);
    leafPos.forEach((mm, i) => leaves.setMatrixAt(i, mm));
    leaves.castShadow = true;
    leaves.frustumCulled = false;
    this.branch.add(leaves);

    // --- Rauch und Glühwürmchen
    const dot = softDot();
    const mk = (n: number, size: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const pts = new THREE.Points(
        g,
        new THREE.PointsMaterial({ size, map: dot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      pts.frustumCulled = false;
      pts.renderOrder = 12;
      return pts;
    };
    this.smoke = mk(SMOKE, 0.13);
    for (let i = 0; i < SMOKE; i++) this.smokeAge[i] = i / SMOKE;
    this.flies = mk(FLIES, 0.11);

    // --- Ikebana: Vase mit geschwungenen Zweigen und weißen Pflaumenblüten
    {
      const vp = [[0.001, 0], [0.16, 0], [0.2, 0.12], [0.13, 0.42], [0.07, 0.62], [0.1, 0.7], [0.085, 0.7], [0.06, 0.62], [0.001, 0.6]].map(
        ([x, y]) => new THREE.Vector2(x, y),
      );
      add(this.ikebana, new THREE.LatheGeometry(vp, 28), new THREE.MeshStandardMaterial({ color: 0x3f4a44, roughness: 0.32 }));
      const twigGeo: THREE.BufferGeometry[] = [];
      const blossoms: THREE.Vector3[] = [];
      const r2 = mulberry32(55);
      const pt = new THREE.Vector3();
      for (const [dx, h, dz] of [[-0.9, 2.5, 0.1], [0.5, 1.9, 0.25], [-0.15, 1.3, 0.45]] as const) {
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(0, 0.6, 0),
          new THREE.Vector3(dx * 0.1, 0.6 + h * 0.7, dz * 0.5),
          new THREE.Vector3(dx, 0.6 + h, dz),
        );
        twigGeo.push(new THREE.TubeGeometry(curve, 12, 0.018, 5));
        for (let i = 0; i < 9; i++) {
          curve.getPoint(0.3 + r2() * 0.7, pt);
          blossoms.push(pt.clone().add(new THREE.Vector3((r2() - 0.5) * 0.14, (r2() - 0.5) * 0.1, (r2() - 0.5) * 0.14)));
        }
      }
      const tw = add(this.ikebana, mergeGeometries(twigGeo)!, std(0x2e231a, 0.9));
      twigGeo.forEach((g) => g.dispose());
      tw.castShadow = false;
      const bl = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 6), std(0xf6efe6, 0.7), blossoms.length);
      const mm = new THREE.Matrix4();
      blossoms.forEach((p, i) => bl.setMatrixAt(i, mm.makeTranslation(p.x, p.y, p.z)));
      this.ikebana.add(bl);
    }

    this.group.add(this.tea, this.seat, this.incense, this.scroll, this.ikebana, this.branch, this.smoke, this.flies);
  }

  /** Alles relativ zum Becken und Fenster anordnen (lokale Raumkoordinaten) */
  layout(o: {
    across: number;
    along: number;
    wallZ: number;
    s: number;
    glassTop: number;
    sunDir: THREE.Vector3;
    day: DayTime;
    scroll: THREE.Vector3;
    ikebana: THREE.Vector3;
    winCenter: number;
  }) {
    const { across, along, wallZ, sunDir, day, s } = o;
    this.night = day.lantern;
    this.dayGlow = day.lantern ? 0.5 : 1;
    // Teekessel und Schalen im Licht zwischen Becken und Fenster, Kissen vorn an der Seite
    this.tea.position.set(o.winCenter - s * Math.min(1.2, across * 0.3), 0, wallZ + 1.6);
    this.tea.rotation.y = s * 0.25;
    this.seat.position.set(-s * (across + 1.7), 0, along * 0.55);
    this.seat.rotation.y = s * 0.2;
    this.incense.position.set(o.ikebana.x - 2.3, 0, wallZ + 0.8);
    this.smokeTip.set(o.ikebana.x - 2.3 + 0.058, FLOOR + 0.61, wallZ + 0.8);
    this.scroll.position.copy(o.scroll);
    this.ikebana.position.copy(o.ikebana);

    // Zweig auf die Linie Sonne → Beckenmitte legen, damit sein Schatten in den Sand fällt
    const zB = wallZ - 1.3;
    const t = zB / sunDir.z;
    const cy = THREE.MathUtils.clamp(sunDir.y * t, 2.2, o.glassTop - 0.6);
    this.branch.position.set(sunDir.x * t + s * 1.8, cy + 0.4, zB);
    this.branch.scale.set(s, 1, 1);
    this.branchBase = s * 0.05;
    this.leafMat.color.setHex(day.lantern ? 0x05070c : 0x3d5220);

    const fb = this.flyBase;
    for (let i = 0; i < FLIES; i++) {
      fb[i * 3] = (Math.random() * 2 - 1) * (across + 3.5);
      fb[i * 3 + 1] = 0.2 + Math.random() * 2.6;
      fb[i * 3 + 2] = wallZ + 0.6 + Math.random() * (along * 2 + 3);
    }
    this.flies.visible = this.night;
  }

  update(time: number, dt: number) {
    // Zweig wiegt sich im Wind
    this.branch.rotation.z = this.branchBase + Math.sin(time * 0.7) * 0.03 + Math.sin(time * 1.9 + 1) * 0.012;
    this.branch.rotation.y = Math.sin(time * 0.45) * 0.05;

    // Rauchfaden
    const sp = this.smoke.geometry.attributes.position as THREE.BufferAttribute;
    const sc = this.smoke.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < SMOKE; i++) {
      let a = this.smokeAge[i]! + dt / 6;
      if (a > 1) a -= 1;
      this.smokeAge[i] = a;
      const w = a * a * 0.45;
      sp.setXYZ(
        i,
        this.smokeTip.x + Math.sin(a * 7 + time * 0.6) * w + Math.sin(a * 17 - time) * w * 0.3,
        this.smokeTip.y + a * 2.4,
        this.smokeTip.z + Math.cos(a * 5 + time * 0.4) * w,
      );
      const b = Math.sin(Math.PI * Math.min(1, a * 1.15)) * (1 - a) * 0.2 * this.dayGlow;
      sc.setXYZ(i, b, b, b * 1.05);
    }
    sp.needsUpdate = true;
    sc.needsUpdate = true;

    if (!this.night) return;
    const fp = this.flies.geometry.attributes.position as THREE.BufferAttribute;
    const fc = this.flies.geometry.attributes.color as THREE.BufferAttribute;
    const fb = this.flyBase;
    for (let i = 0; i < FLIES; i++) {
      const ph = i * 1.7;
      fp.setXYZ(
        i,
        fb[i * 3]! + Math.sin(time * 0.31 + ph) * 0.7,
        fb[i * 3 + 1]! + Math.sin(time * 0.47 + ph * 2) * 0.35,
        fb[i * 3 + 2]! + Math.cos(time * 0.27 + ph) * 0.7,
      );
      const blink = Math.pow(Math.max(0, Math.sin(time * 1.3 + ph * 3)), 3);
      fc.setXYZ(i, blink * 0.75, blink * 1.0, blink * 0.25);
    }
    fp.needsUpdate = true;
    fc.needsUpdate = true;
  }
}
