import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, Simplex2 } from "./noise";
import type { DayTime } from "./daytime";
import { Ambience } from "./ambience";
import { WINDOW_LIGHT_GLSL, type WindowLightUniforms } from "./post";

/** Fußboden-Höhe (Unterkante des Beckens) */
export const FLOOR_Y = -1.3;
const WALL_TOP = 12.5;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

function tex(c: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Tatami-Matte (1 : 2): Binsengeflecht in gedämpftem Grün-Gold, schmale moosgrüne Stoffkante */
function tatamiTexture() {
  const { c, g } = canvas(256, 512);
  const img = g.createImageData(256, 512);
  const sim = new Simplex2(mulberry32(31));
  const rand = mulberry32(77);
  for (let y = 0; y < 512; y++) {
    const weft = y % 6 === 0 ? 0.9 : 1;
    for (let x = 0; x < 256; x++) {
      const o = (y * 256 + x) * 4;
      if (x < 6 || x > 249) {
        const t = 0.9 + (Math.sin(y * 0.9) * 0.5 + 0.5) * 0.15 + rand() * 0.08;
        img.data.set([62 * t, 70 * t, 48 * t, 255], o);
        continue;
      }
      const reed = 0.9 + Math.sin(x * 1.9 + sim.noise(x * 0.05, y * 0.01) * 3) * 0.05 + (rand() - 0.5) * 0.05;
      const age = sim.noise(x * 0.01, y * 0.006) * 0.05;
      const k = reed * weft * (1 + age);
      img.data.set([190 * k, 184 * k, 128 * k, 255], o);
    }
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Cremefarbener Lehm-/Kalkputz */
function plasterTexture(r: number, gg: number, b: number) {
  const { c, g } = canvas(256, 256);
  const img = g.createImageData(256, 256);
  const sim = new Simplex2(mulberry32(12));
  const rand = mulberry32(5);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = sim.noise(x * 0.02, y * 0.02) * 0.035 + sim.noise(x * 0.13, y * 0.13) * 0.02 + (rand() - 0.5) * 0.035;
      const k = 1 + n + (rand() > 0.998 ? 0.08 : 0);
      img.data.set([r * k, gg * k, b * k, 255], (y * 256 + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Helles Hinoki-Holz mit sichtbarer Maserung (Maserung entlang v) */
function woodTexture(seed: number, r: number, gg: number, b: number) {
  const { c, g } = canvas(128, 512);
  const img = g.createImageData(128, 512);
  const sim = new Simplex2(mulberry32(seed));
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 128; x++) {
      const warp = sim.noise(x * 0.012, y * 0.004) * 9 + sim.noise(x * 0.05, y * 0.01) * 1.5;
      const ring = Math.sin((x * 0.22 + warp) * 2.1) * 0.5 + 0.5;
      const fine = sim.noise(x * 0.9, y * 0.03);
      const k = 0.9 + ring * 0.12 + fine * 0.04;
      img.data.set([r * k, gg * k, b * k * (0.96 + ring * 0.04), 255], (y * 128 + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Garten im Gegenlicht: Dunst, Bambus, Ahorn, Moos, Steinlaterne – weich gemalt */
function gardenTexture() {
  const W = 1024;
  const H = 512;
  const { c, g } = canvas(W, H);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#fbf4e2");
  sky.addColorStop(0.45, "#eef0d2");
  sky.addColorStop(0.8, "#b9c98e");
  sky.addColorStop(1, "#7c9455");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const rand = mulberry32(8);
  const blob = (x: number, y: number, r: number, col: string) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, col);
    gr.addColorStop(1, col.replace(/[\d.]+\)$/, "0)"));
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // ferne Bäume
  for (let i = 0; i < 60; i++) blob(rand() * W, 150 + rand() * 170, 40 + rand() * 70, `hsla(${85 + rand() * 30},32%,${48 + rand() * 16}%,0.45)`);
  // Bambus
  for (let i = 0; i < 46; i++) {
    const x = rand() * W;
    const w = 3 + rand() * 6;
    g.strokeStyle = `hsla(${78 + rand() * 24},38%,${34 + rand() * 20}%,${0.35 + rand() * 0.35})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, H);
    g.quadraticCurveTo(x + (rand() - 0.5) * 30, H * 0.5, x + (rand() - 0.5) * 60, -10);
    g.stroke();
    for (let k = 0; k < 6; k++) blob(x + (rand() - 0.5) * 70, rand() * 200, 14 + rand() * 20, `hsla(${80 + rand() * 25},42%,${40 + rand() * 18}%,0.4)`);
  }
  // Ahorn: Grün mit goldenen Spitzen
  for (let i = 0; i < 90; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.pow(rand(), 0.6) * 170;
    blob(250 + Math.cos(a) * d * 1.3, 150 + Math.sin(a) * d * 0.6, 16 + rand() * 26, `hsla(${52 + rand() * 50},55%,${44 + rand() * 20}%,0.5)`);
  }
  // Moospolster und Steinlaterne
  for (let i = 0; i < 70; i++) blob(rand() * W, H - 20 - rand() * 90, 30 + rand() * 70, `hsla(${88 + rand() * 22},40%,${26 + rand() * 16}%,0.55)`);
  g.fillStyle = "rgba(120,118,108,0.8)";
  g.fillRect(742, 330, 16, 110);
  g.fillRect(722, 300, 56, 34);
  g.beginPath();
  g.moveTo(706, 302);
  g.lineTo(750, 262);
  g.lineTo(794, 302);
  g.fill();
  g.fillRect(730, 438, 40, 12);
  const t = tex(c, false);
  return t;
}

/** Verwitterte Verandadielen, längs zur Wand */
function plankTexture() {
  const { c, g } = canvas(512, 128);
  const img = g.createImageData(512, 128);
  const sim = new Simplex2(mulberry32(21));
  for (let y = 0; y < 128; y++) {
    const plank = Math.floor(y / 32);
    const seam = y % 32 < 2 ? 0.45 : 1;
    for (let x = 0; x < 512; x++) {
      const grain = sim.noise(x * 0.01 + plank * 9, y * 0.35) * 0.08 + sim.noise(x * 0.004, plank * 3.3) * 0.08;
      const k = (0.95 + grain) * seam;
      img.data.set([150 * k, 124 * k, 90 * k, 255], (y * 512 + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Gartenboden von oben: Moospolster, Kies, Trittsteine */
function groundTexture() {
  const { c, g } = canvas(512, 512);
  g.fillStyle = "#4f5f36";
  g.fillRect(0, 0, 512, 512);
  const rand = mulberry32(14);
  for (let i = 0; i < 500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 10 + rand() * 40;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const col = `hsla(${70 + rand() * 34},${18 + rand() * 18}%,${20 + rand() * 20}%,`;
    gr.addColorStop(0, col + "0.6)");
    gr.addColorStop(1, col + "0)");
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `hsl(60,6%,${34 + rand() * 8}%)`;
    g.beginPath();
    g.ellipse(40 + i * 70 + rand() * 20, 150 + Math.sin(i) * 40, 24 + rand() * 8, 17 + rand() * 6, rand(), 0, Math.PI * 2);
    g.fill();
  }
  return tex(c);
}

function dotTexture(): THREE.Texture {
  const { c, g } = canvas(32, 32);
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.4, "rgba(255,255,255,0.5)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

const DUST = 700;

/**
 * Japanisches Teezimmer: Tatami, cremefarbene Wände mit hellem Holz, raumhohes Shoji-Fenster mit
 * echtem Sprossengitter, Tokonoma-Nische, Veranda und Garten draußen.
 */
export class Room {
  readonly group = new THREE.Group();
  /** Richtung zur Sonne (Welt) */
  readonly sunDir = new THREE.Vector3();
  /** Höhe, bis zu der Licht im Raum hängt (für die Lichtstrahlen) */
  volTop = 9;
  private dynamic = new THREE.Group();
  private cullable: { mesh: THREE.Object3D; visibleFrom: (camLocal: THREE.Vector3) => boolean }[] = [];
  private camLocal = new THREE.Vector3();
  private ambience = new Ambience();
  private light: WindowLightUniforms;
  private dust: THREE.Points;
  private dustMat: THREE.ShaderMaterial;
  private lantern = new THREE.Group();
  private lanternLight = new THREE.PointLight(0xffa860, 30, 0, 2);
  private mats: {
    wall: THREE.MeshStandardMaterial;
    niche: THREE.MeshStandardMaterial;
    wood: THREE.MeshStandardMaterial;
    darkWood: THREE.MeshStandardMaterial;
    paper: THREE.MeshStandardMaterial;
    outside: THREE.MeshBasicMaterial;
    moss: THREE.MeshBasicMaterial;
    planks: THREE.MeshStandardMaterial;
  };

  constructor(light: WindowLightUniforms) {
    this.light = light;
    const tat = tatamiTexture();
    tat.repeat.set(80 / 4, 80 / 8);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ map: tat, roughness: 0.82 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    this.group.add(floor);

    const wood = woodTexture(3, 214, 180, 128);
    this.mats = {
      wall: new THREE.MeshStandardMaterial({ map: plasterTexture(232, 221, 196), roughness: 0.95, shadowSide: THREE.DoubleSide }),
      niche: new THREE.MeshStandardMaterial({ map: plasterTexture(196, 190, 160), roughness: 0.95, shadowSide: THREE.DoubleSide }),
      wood: new THREE.MeshStandardMaterial({ map: wood, roughness: 0.5 }),
      darkWood: new THREE.MeshStandardMaterial({ map: woodTexture(9, 96, 72, 48), roughness: 0.28 }),
      paper: new THREE.MeshStandardMaterial({
        color: 0xf6efe0,
        emissive: new THREE.Color(1.0, 0.9, 0.74),
        emissiveIntensity: 0.85,
        roughness: 0.9,
        shadowSide: THREE.DoubleSide,
      }),
      outside: new THREE.MeshBasicMaterial({ map: gardenTexture() }),
      moss: new THREE.MeshBasicMaterial({ map: groundTexture() }),
      planks: new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: 0.7 }),
    };

    // Staub: schwebt überall, leuchtet aber nur dort, wo Fensterlicht hinfällt
    const rand = mulberry32(99);
    const seeds = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST * 3; i++) seeds[i] = rand();
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    dg.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        ...light,
        uTime: { value: 0 },
        uBoxMin: { value: new THREE.Vector3() },
        uBoxSize: { value: new THREE.Vector3(1, 1, 1) },
        uColor: { value: new THREE.Color(1, 0.9, 0.7) },
        uScale: { value: 600 },
        uMap: { value: dotTexture() },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        uniform float uTime; uniform vec3 uBoxMin; uniform vec3 uBoxSize; uniform float uScale;
        varying float vLit;
        ${WINDOW_LIGHT_GLSL}
        void main() {
          // langsam sinken und treiben, am Rand wieder oben einsetzen
          vec3 s = aSeed;
          s.y = fract(s.y - uTime * (0.004 + s.x * 0.004));
          s.x = fract(s.x + sin(uTime * 0.05 + aSeed.z * 40.0) * 0.012);
          s.z = fract(s.z + cos(uTime * 0.04 + aSeed.x * 40.0) * 0.012);
          vec4 wp = modelMatrix * vec4(uBoxMin + s * uBoxSize, 1.0);
          float tw = 0.45 + 0.55 * sin(uTime * (0.8 + aSeed.z * 1.4) + aSeed.x * 60.0);
          vLit = windowLight(wp.xyz) * tw;
          vec4 mv = viewMatrix * wp;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (0.035 + aSeed.y * 0.04) * uScale / -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uColor; varying float vLit;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vLit;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * a * 2.2, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 11;

    this.group.add(this.dynamic, this.ambience.group, this.dust);
    this.buildLantern();
  }

  private buildLantern() {
    const wood = new THREE.MeshStandardMaterial({ color: 0x2a1d14, roughness: 0.6 });
    const paper = new THREE.MeshStandardMaterial({
      color: 0xf3e6cc,
      emissive: new THREE.Color(1.0, 0.68, 0.36),
      emissiveIntensity: 2.4,
      roughness: 0.9,
    });
    const W = 0.55;
    const H = 1.15;
    const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, W), paper);
    body.position.y = FLOOR_Y + 0.25 + H / 2;
    this.lantern.add(body);
    const parts: THREE.BufferGeometry[] = [];
    for (const x of [-W / 2, W / 2]) {
      for (const z of [-W / 2, W / 2]) {
        const g = new THREE.BoxGeometry(0.05, H + 0.3, 0.05);
        g.translate(x, FLOOR_Y + (H + 0.3) / 2, z);
        parts.push(g);
      }
    }
    for (const y of [FLOOR_Y + 0.25, FLOOR_Y + 0.25 + H]) {
      for (const [w, d, x, z] of [[W + 0.05, 0.05, 0, -W / 2], [W + 0.05, 0.05, 0, W / 2], [0.05, W + 0.05, -W / 2, 0], [0.05, W + 0.05, W / 2, 0]] as const) {
        const g = new THREE.BoxGeometry(w, 0.05, d);
        g.translate(x, y, z);
        parts.push(g);
      }
    }
    const frame = new THREE.Mesh(mergeGeometries(parts)!, wood);
    parts.forEach((g) => g.dispose());
    frame.castShadow = true;
    this.lantern.add(frame);
    this.lanternLight.position.y = FLOOR_Y + 0.25 + H * 0.55;
    this.lantern.add(this.lanternLight);
    this.lantern.visible = false;
    this.group.add(this.lantern);
  }

  /**
   * Raum für ein Becken einrichten.
   * az: Blickrichtung der Kamera beim Start; das Fenster liegt dahinter.
   * along/across: halbe Beckenausdehnung in Blick- bzw. Querrichtung.
   */
  layout(az: number, along: number, across: number, day: DayTime) {
    for (const c of [...this.dynamic.children]) {
      this.dynamic.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    this.cullable = [];
    this.group.rotation.y = az;
    this.group.updateMatrixWorld(true);

    // Sonne (oder Mond) kommt von draußen, schräg von der Seite
    const el = THREE.MathUtils.degToRad(day.sunEl);
    const dirLocal = new THREE.Vector3(Math.sin(day.sunSide) * Math.cos(el), Math.sin(el), -Math.cos(day.sunSide) * Math.cos(el));
    const s = dirLocal.x >= 0 ? 1 : -1; // Sonnenseite

    const wallZ = -(along + 3.4);
    const sideX = across + 13;
    const frontZ = along + 13;
    const roomD = frontZ - wallZ;
    const H = WALL_TOP - FLOOR_Y;

    // Fenster: fast raumhoch, zur Sonnenseite versetzt; Tokonoma auf der anderen Seite
    const cols = 4 * Math.max(2, Math.round(Math.min(16, across * 2 + 3) / 4));
    const pw = 1.0;
    const winW = cols * pw;
    const wc = s * 1.6;
    const x0 = wc - winW / 2;
    const x1 = wc + winW / 2;
    const sill = FLOOR_Y + 0.45;
    const glassTop = 7.4;
    const paperTop = 9.2;
    const rows = 7;
    const ph = (glassTop - sill) / rows;
    const tW = 4.4;
    const tx0 = s > 0 ? x0 - 1.1 - tW : x1 + 1.1;
    const tx1 = tx0 + tW;
    const tTop = 8.3;
    const tDepth = 1.6;
    this.volTop = paperTop;

    const { wall, wood } = this.mats;
    const plane = (w: number, h: number, mat: THREE.Material, x: number, y: number, z: number, rotY = 0, cast = false, uvScale = 5) => {
      const g = new THREE.PlaneGeometry(w, h);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / uvScale), uv.getY(i) * (h / uvScale));
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      m.rotation.y = rotY;
      m.receiveShadow = true;
      m.castShadow = cast;
      this.dynamic.add(m);
      return m;
    };
    let parts: THREE.BufferGeometry[] = [];
    const b = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      // Maserung längs zur langen Seite
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const tall = h >= Math.max(w, d);
      const len = Math.max(w, h, d);
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i);
        const v = uv.getY(i);
        if (tall) uv.setXY(i, u * 0.3 + x * 0.37, (v * len) / 6);
        else uv.setXY(i, v * 0.3 + y * 0.37, (u * len) / 6);
      }
      g.translate(x, y, z);
      parts.push(g);
    };
    const flush = (mat: THREE.Material, visibleFrom: ((c: THREE.Vector3) => boolean) | null, cast = false) => {
      const mesh = new THREE.Mesh(mergeGeometries(parts)!, mat);
      parts.forEach((g) => g.dispose());
      parts = [];
      mesh.receiveShadow = true;
      mesh.castShadow = cast;
      this.dynamic.add(mesh);
      if (visibleFrom) this.cullable.push({ mesh, visibleFrom });
      return mesh;
    };

    // ---- Fensterwand mit Öffnungen (Fenster, Tokonoma)
    const holes = [
      { a: x0, b: x1, y0: sill, y1: paperTop },
      { a: tx0, b: tx1, y0: FLOOR_Y, y1: tTop },
    ].sort((p, q) => p.a - q.a);
    let cur = -sideX;
    const face = (xa: number, xb: number, ya: number, yb: number) => {
      if (xb - xa < 0.01 || yb - ya < 0.01) return;
      plane(xb - xa, yb - ya, wall, (xa + xb) / 2, (ya + yb) / 2, wallZ, 0, true);
    };
    for (const h of holes) {
      face(cur, h.a, FLOOR_Y, WALL_TOP);
      face(h.a, h.b, FLOOR_Y, h.y0);
      face(h.a, h.b, h.y1, WALL_TOP);
      cur = h.b;
    }
    face(cur, sideX, FLOOR_Y, WALL_TOP);

    // ---- Übrige Wände, nach innen gerichtet
    plane(roomD, H, wall, -sideX, (WALL_TOP + FLOOR_Y) / 2, (frontZ + wallZ) / 2, Math.PI / 2);
    plane(roomD, H, wall, sideX, (WALL_TOP + FLOOR_Y) / 2, (frontZ + wallZ) / 2, -Math.PI / 2);
    plane(sideX * 2, H, wall, 0, (WALL_TOP + FLOOR_Y) / 2, frontZ, Math.PI);
    const railY = 9.75;
    for (const sx of [-1, 1]) {
      for (let z = wallZ; z <= frontZ + 0.01; z += roomD / Math.round(roomD / 5)) b(0.16, H, 0.26, sx * (sideX - 0.08), FLOOR_Y + H / 2, z);
      b(0.12, 0.34, roomD, sx * (sideX - 0.06), railY, (frontZ + wallZ) / 2);
      b(0.07, 0.18, roomD, sx * (sideX - 0.035), FLOOR_Y + 0.09, (frontZ + wallZ) / 2);
      flush(wood, sx < 0 ? (c) => c.x > -sideX + 0.5 : (c) => c.x < sideX - 0.5);
    }
    for (let x = -sideX; x <= sideX + 0.01; x += (sideX * 2) / Math.round((sideX * 2) / 5)) b(0.26, H, 0.16, x, FLOOR_Y + H / 2, frontZ - 0.08);
    b(sideX * 2, 0.34, 0.12, 0, railY, frontZ - 0.06);
    b(sideX * 2, 0.18, 0.07, 0, FLOOR_Y + 0.09, frontZ - 0.035);
    flush(wood, (c) => c.z < frontZ - 0.5);

    // ---- Fenster: tiefer Rahmen, vier Schiebeflügel, echtes Sprossengitter
    const T = 0.5;
    const F = 0.24;
    const mid = (sill + glassTop) / 2;
    b(winW + F * 2, F, T, wc, sill - F / 2, wallZ); // Schwelle
    b(winW + F * 2, F, T, wc, paperTop + F / 2, wallZ); // Sturz
    b(F, paperTop - sill + F * 2, T, x0 - F / 2, (sill + paperTop) / 2, wallZ);
    b(F, paperTop - sill + F * 2, T, x1 + F / 2, (sill + paperTop) / 2, wallZ);
    b(winW, 0.18, T * 0.8, wc, glassTop, wallZ); // Kämpfer
    b(sideX * 2, 0.34, 0.12, 0, railY, wallZ + 0.06); // Nageshi
    b(sideX * 2, 0.18, 0.07, 0, FLOOR_Y + 0.09, wallZ + 0.035);
    for (let i = 0; i <= 4; i++) {
      // Flügelrahmen, abwechselnd auf zwei Laufschienen
      const x = x0 + (i * winW) / 4;
      const zz = wallZ + (i % 2 ? 0.1 : -0.02);
      if (i > 0 && i < 4) b(0.13, glassTop - sill, 0.14, x, mid, zz);
    }
    b(winW, 0.16, 0.2, wc, sill + 0.08, wallZ + 0.04);
    const BW = 0.07;
    for (let i = 1; i < cols; i++) if (i % (cols / 4) !== 0) b(BW, glassTop - sill, 0.11, x0 + i * pw, mid, wallZ + 0.03);
    for (let j = 1; j < rows; j++) b(winW, BW, 0.11, wc, sill + j * ph, wallZ + 0.03);
    // enges Gitter im Papier-Oberlicht
    for (let i = 1; i < cols * 2; i++) b(0.04, paperTop - glassTop, 0.06, x0 + (i * pw) / 2, (glassTop + paperTop) / 2, wallZ + 0.03);
    for (let j = 1; j < 3; j++) b(winW, 0.04, 0.06, wc, glassTop + (j * (paperTop - glassTop)) / 3, wallZ + 0.03);
    flush(wood, null, true);
    const paper = plane(winW, paperTop - glassTop, this.mats.paper, wc, (glassTop + paperTop) / 2, wallZ - 0.02, 0, true);
    paper.receiveShadow = false;

    // ---- Tokonoma: Nische mit poliertem Brett, Schmuckpfosten und Sturz
    const tc = (tx0 + tx1) / 2;
    const { niche, darkWood } = this.mats;
    plane(tW, tTop - FLOOR_Y, niche, tc, (tTop + FLOOR_Y) / 2, wallZ - tDepth, 0, true);
    plane(tDepth, tTop - FLOOR_Y, niche, tx0, (tTop + FLOOR_Y) / 2, wallZ - tDepth / 2, Math.PI / 2, true);
    plane(tDepth, tTop - FLOOR_Y, niche, tx1, (tTop + FLOOR_Y) / 2, wallZ - tDepth / 2, -Math.PI / 2, true);
    b(tW, 0.32, tDepth + 0.25, tc, FLOOR_Y + 0.16, wallZ - tDepth / 2 + 0.12);
    flush(darkWood, null);
    b(tW + 0.3, 0.3, 0.22, tc, tTop + 0.15, wallZ + 0.03); // Otoshigake
    flush(wood, null);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, railY - FLOOR_Y, 14), wood);
    pillar.position.set(s > 0 ? tx1 + 0.3 : tx0 - 0.3, (railY + FLOOR_Y) / 2, wallZ + 0.1);
    pillar.castShadow = pillar.receiveShadow = true;
    this.dynamic.add(pillar);

    // ---- Draußen: Veranda, Moos, Garten im Gegenlicht
    const strip = (w: number, d: number, mat: THREE.Material, y: number, zc: number, ru: number, rv: number) => {
      const g = new THREE.PlaneGeometry(w, d);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
      const m = new THREE.Mesh(g, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(0, y, zc);
      m.receiveShadow = true;
      this.dynamic.add(m);
    };
    strip(sideX * 2 + 10, 2.4, this.mats.planks, FLOOR_Y + 0.02, wallZ - 1.2, (sideX * 2 + 10) / 8, 1);
    strip(sideX * 2 + 40, 12, this.mats.moss, FLOOR_Y + 0.015, wallZ - 8.4, (sideX * 2 + 40) / 12, 1);
    const out = new THREE.Mesh(new THREE.PlaneGeometry(winW + 30, 17), this.mats.outside);
    out.position.set(wc, FLOOR_Y + 8.4, wallZ - 14.4);
    this.dynamic.add(out);

    // ---- Stimmung der Tageszeit
    const o = day.outside;
    this.mats.outside.color.setRGB(o[0] * 0.6, o[1] * 0.6, o[2] * 0.6);
    this.mats.moss.color.setRGB(o[0] * 0.5, o[1] * 0.5, o[2] * 0.5);
    this.mats.paper.emissive.setRGB(...day.paperEmissive);
    this.mats.paper.emissiveIntensity = day.paperIntensity;
    (this.dustMat.uniforms.uColor!.value as THREE.Color).setRGB(...day.beamColor).multiplyScalar(day.dust);
    this.lantern.visible = day.lantern;
    this.lanternLight.visible = day.lantern;
    this.lantern.position.set(-s * (across + 1.5), 0, along * 0.2);

    // ---- Fensterlicht für Lichtstrahlen und Staub
    const L = this.light;
    L.uRoomInv.value.copy(this.group.matrixWorld).invert();
    L.uSunL.value.copy(dirLocal);
    L.uWin.value.set(x0, x1, sill, glassTop);
    L.uWin2.value.set(wallZ, paperTop, pw, ph);
    L.uBar.value = BW / 2;
    (this.dustMat.uniforms.uBoxMin!.value as THREE.Vector3).set(-(across + 7), FLOOR_Y + 0.1, wallZ + 0.2);
    (this.dustMat.uniforms.uBoxSize!.value as THREE.Vector3).set((across + 7) * 2, paperTop - FLOOR_Y, along * 2 + 8);

    this.ambience.layout({
      across,
      along,
      wallZ,
      s,
      glassTop,
      sunDir: dirLocal,
      day,
      scroll: new THREE.Vector3(tc - 0.7, 4.7, wallZ - tDepth + 0.05),
      ikebana: new THREE.Vector3(tc + 1.0, FLOOR_Y + 0.32, wallZ - tDepth * 0.5),
      winCenter: wc,
    });
    this.sunDir.copy(dirLocal).applyAxisAngle(new THREE.Vector3(0, 1, 0), az);
  }

  /** Holz an Wänden ausblenden, durch die die Kamera gerade von außen schaut */
  cull(camWorld: THREE.Vector3) {
    this.group.worldToLocal(this.camLocal.copy(camWorld));
    for (const c of this.cullable) c.mesh.visible = c.visibleFrom(this.camLocal);
  }

  update(dt: number, time: number, pixelScale: number) {
    this.dustMat.uniforms.uTime!.value = time;
    this.dustMat.uniforms.uScale!.value = pixelScale;
    this.ambience.update(time, dt);
    if (this.lantern.visible) {
      this.lanternLight.intensity = 30 * (0.92 + Math.sin(time * 7.3) * 0.03 + Math.sin(time * 13.1) * 0.025 + Math.random() * 0.03);
    }
  }
}
