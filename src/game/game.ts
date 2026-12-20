import * as THREE from "three";
import { generateBasin, difficulty, type BasinSpec } from "./basin";
import { SandField, DEFAULT_RAKE } from "./sand";
import { buildBasinDecor, disposeGroup, RIM_TOP, type BasinDecor } from "./world";
import { RakeModel } from "./rake";
import { SandSpray } from "./spray";
import { SandAudio } from "./audio";
import { Pond } from "./pond";
import { WATER_Y } from "./basin";
import { loadSave, writeSave, levelSeed, type SaveData } from "./storage";
import { Room } from "./room";
import { PostFX } from "./post";
import { savePhoto, type Photo } from "./photos";
import { dayTimeFor, type DayTime } from "./daytime";
import { siteUrl } from "../config";

export type GamePhase = "idle" | "playing" | "finishing" | "complete";

export interface HudState {
  phase: GamePhase;
  round: number;
  time: number;
  progress: number;
  /** Punkte inkl. laufendem Becken */
  points: number;
  basins: number;
  muted: boolean;
  /** Musiklautstärke 0..1 */
  musicVolume: number;
  /** Ruhe der Bewegung 0..1 (1 = ruhig/sauber) */
  calm: number;
  raking: boolean;
  toast: string | null;
  daytime: string;
  daytimeId: string;
}

export interface RoundResult {
  round: number;
  time: number;
  par: number;
  best: number | null;
  newBest: boolean;
  areaPoints: number;
  timeBonus: number;
  roundBonus: number;
  knocks: number;
  penalty: number;
  total: number;
  totalPoints: number;
  basins: number;
}

export interface GameStats {
  rounds: number;
  points: number;
  nextRound: number;
  nextDaytime: string;
  nextDaytimeId: string;
  started: boolean;
  phase: GamePhase;
}

const AUTO_FINISH_AT = 0.985;
const STEP = 0.04; // Abstand der Rechen-Schritte in Welteinheiten
const KNOCK_PENALTY = 150;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.0;
/** Die Kamera bleibt im Zimmer: höchstens so weit um das Becken drehen (rad) */
const AZ_LIMIT = THREE.MathUtils.degToRad(60);

export class Game extends EventTarget {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.5, 160);
  private sun: THREE.DirectionalLight;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private raycaster = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private timer = new THREE.Timer();

  private spec!: BasinSpec;
  private sand!: SandField;
  private decor!: BasinDecor;
  private pond: Pond | null = null;
  private pondSun = new THREE.Color();
  private pondAmb = new THREE.Color();
  private pondMist = new THREE.Vector4();
  private rake = new RakeModel(DEFAULT_RAKE);
  private room!: Room;
  private post!: PostFX;
  private beamColor = new THREE.Color();
  private yRange = new THREE.Vector2();
  private day: DayTime = dayTimeFor(1);
  private hemi: THREE.HemisphereLight;
  private started = false;
  private lastResult: RoundResult | null = null;
  private spray = new SandSpray();
  private sunView = new THREE.Vector3();
  private audio = new SandAudio();
  private save: SaveData;

  private phase: GamePhase = "idle";
  private time = 0;
  private timerRunning = false;
  private hint = 0;
  private hintTimer = 0;
  private finishDelay = 0;
  private knocks = 0;
  private toast: string | null = null;
  private toastTimer = 0;
  private wobbleToastCooldown = 0;
  private clackCooldown = 0;

  // Kamera
  private viewW = 1;
  private viewH = 1;
  private camAz = 0;
  private camAzTarget = 0;
  private camAzBase = 0;
  private zoom = 1;
  private camTarget = new THREE.Vector3();
  private fitCache: { key: string; dist: number; offX: number; offY: number } | null = null;
  private needsOrient = true;

  // Eingabe
  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: { angle: number; dist: number; midX: number; midY: number } | null = null;
  private gestureLock = false;
  private mouseRotate: { x: number } | null = null;
  private pointerId: number | null = null;
  private last: THREE.Vector2 | null = null;
  private dir = new THREE.Vector2(0, -1);
  private rakePos = new THREE.Vector2();
  private lastT = 0;
  private speed = 0;
  private calm = 1;
  private calmShown = 1;
  private movedThisFrame = 0;
  private vibrateCooldown = 0;
  private hudCooldown = 0;
  private running = false;
  private raf = 0;

  constructor() {
    super();
    this.save = loadSave();
    this.audio.muted = this.save.muted;
    this.audio.musicVolume = this.save.musicVolume;

    this.canvas = document.createElement("canvas");
    this.canvas.style.touchAction = "none";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.post = new PostFX(this.renderer, navigator.maxTouchPoints > 0);
    this.room = new Room(this.post.light);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;

    this.scene.background = new THREE.Color(0x1e1b18);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environmentIntensity = 0.45;
    this.hemi = new THREE.HemisphereLight(0xfff3e2, 0x6b5640, 0.55);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffd7a3, 3.4);
    this.sun.castShadow = true;
    const touch = navigator.maxTouchPoints > 0;
    this.sun.shadow.mapSize.set(touch ? 2048 : 4096, touch ? 2048 : 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 3.5;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.rake.group, this.spray.points, this.room.group);

    this.bindInput();
    this.loadRound();
  }

  // ---------------------------------------------------------------- Lebenszyklus

  start() {
    if (this.running) return;
    this.running = true;
    this.timer.connect(document);
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.timer.update();
      // nie negativ oder zu groß (z. B. nach Tab-Wechsel)
      this.frame(Math.max(0, Math.min(0.05, this.timer.getDelta())));
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    const buf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.setSize(buf.x, buf.y);
    this.viewW = width;
    this.viewH = height;
    this.fitCache = null;
    if (this.needsOrient) this.autoOrient();
    else this.updateCamera();
  }

  /** Nutzer hat "Beginnen"/"Weiter" gedrückt */
  begin() {
    this.audio.unlock();
    if (this.phase === "complete") this.loadRound();
    this.phase = "playing";
    this.started = true;
    this.emitHud();
  }

  /** Zum Home-Bildschirm: Runde ruht, Zeit steht */
  pause() {
    if (this.phase === "playing") {
      this.pointerId = null;
      this.endStroke();
      this.phase = "idle";
    }
    this.emitHud();
  }

  get stats(): GameStats {
    return {
      rounds: this.save.basins,
      points: this.save.points,
      nextRound: this.save.level,
      nextDaytime: dayTimeFor(this.save.level).label,
      nextDaytimeId: dayTimeFor(this.save.level).id,
      started: this.started,
      phase: this.phase,
    };
  }

  nextRound() {
    this.loadRound();
    this.phase = "playing";
    this.emitHud();
  }

  showHint() {
    if (this.phase !== "playing") return;
    this.hintTimer = 2.2;
  }

  /** Kamera um einen Winkel drehen (animiert) */
  rotateBy(rad: number) {
    this.camAzTarget = this.clampAz(this.camAzTarget + rad);
  }

  private clampAz(az: number): number {
    return THREE.MathUtils.clamp(az, this.camAzBase - AZ_LIMIT, this.camAzBase + AZ_LIMIT);
  }

  toggleMute(): boolean {
    this.save.muted = !this.save.muted;
    this.audio.setMuted(this.save.muted);
    writeSave(this.save);
    this.emitHud();
    return this.save.muted;
  }

  private musicSaveTimer = 0;

  /** Musiklautstärke 0..1 (vom Regler) */
  setMusicVolume(v: number) {
    this.save.musicVolume = Math.max(0, Math.min(1, v));
    this.audio.setMusicVolume(this.save.musicVolume);
    clearTimeout(this.musicSaveTimer);
    this.musicSaveTimer = window.setTimeout(() => writeSave(this.save), 300);
    this.emitHud();
  }

  /** Spielstand zurücksetzen */
  resetProgress() {
    this.save = { ...loadSave(), level: 1, basins: 0, points: 0, best: {} };
    writeSave(this.save);
    this.loadRound();
    this.emitHud();
  }

  get hud(): HudState {
    const live = Math.floor((this.sand?.progress ?? 0) * 1000) - this.knocks * KNOCK_PENALTY;
    return {
      phase: this.phase,
      round: this.save.level,
      time: this.time,
      progress: this.sand?.progress ?? 0,
      points: this.phase === "complete" ? this.save.points : Math.max(0, this.save.points + live),
      basins: this.save.basins,
      muted: this.save.muted,
      musicVolume: this.save.musicVolume,
      calm: this.calmShown,
      raking: this.pointerId !== null,
      toast: this.toast,
      daytime: this.day.label,
      daytimeId: this.day.id,
    };
  }

  // ---------------------------------------------------------------- Runde

  private loadRound() {
    if (this.sand) {
      this.scene.remove(this.sand.mesh);
      this.sand.dispose();
    }
    if (this.decor) {
      this.scene.remove(this.decor.group);
      for (const t of this.decor.towers) t.dispose();
      disposeGroup(this.decor.group);
    }
    if (this.pond) {
      this.scene.remove(this.pond.group);
      this.pond.dispose();
      this.pond = null;
    }
    const round = this.save.level;
    this.day = dayTimeFor(round);
    this.audio.setAmbience(this.day.id);
    this.spec = generateBasin(round, levelSeed(this.save.salt, round));
    this.sand = new SandField(this.spec, this.post.light);
    if (this.spec.pond) {
      this.pond = new Pond(this.spec.pond, this.post.light, navigator.maxTouchPoints > 0);
      this.pond.onSplash = (s) => this.audio.plop(s);
      this.scene.add(this.pond.group);
    }
    this.audio.setWater(!!this.pond);
    this.spray.onWater = (x, z, vol) => this.pond?.splash(x, z, Math.min(0.8, 0.15 + vol * 40), 0.035);
    this.sand.onSpray = (x, y, z, vx, vy, vz, vol) => this.spray.spawn(x, y, z, vx, vy, vz, vol);
    this.spray.clear();
    this.decor = buildBasinDecor(this.spec);
    this.scene.add(this.sand.mesh, this.decor.group);

    this.time = 0;
    this.timerRunning = false;
    this.hint = this.hintTimer = 0;
    this.finishDelay = 0;
    this.knocks = 0;
    this.toast = null;

    // Kamera: beste Ausrichtung für das Becken, Zoom zurücksetzen
    this.fitCache = null;
    this.zoom = 1;
    this.camTarget.set(0, 0, 0);
    this.needsOrient = true;
    this.autoOrient();
  }

  /** Längere Beckenseite entlang der längeren Bildschirmseite ausrichten */
  private autoOrient() {
    if (!this.needsOrient || this.viewW <= 1) return;
    this.needsOrient = false;
    const a0 = this.fit(0).dist;
    const a1 = this.fit(Math.PI / 2).dist;
    this.camAz = this.camAzTarget = this.camAzBase = a1 < a0 * 0.97 ? Math.PI / 2 : 0;
    this.rake.resetAngle(this.camAz);
    const rotated = Math.abs(Math.sin(this.camAz)) > 0.5;
    const hw = this.spec.width / 2;
    const hd = this.spec.depth / 2;
    this.room.layout(this.camAz, rotated ? hw : hd, rotated ? hd : hw, this.day);
    this.placeSun();
    this.updateCamera();
  }

  private get par(): number {
    const area = this.spec.width * this.spec.depth;
    const towers = this.spec.rocks.filter((r) => r.stack.length).length;
    return Math.round(15 + area * 0.45 + difficulty(this.spec.level) * 30 + towers * 6);
  }

  private completeRound() {
    this.phase = "complete";
    const s = this.save;
    const round = s.level;
    const t = this.time;
    const par = this.par;
    const prevBest = s.best[round] ?? null;
    const newBest = prevBest === null || t < prevBest;
    if (newBest) s.best[round] = Math.round(t * 10) / 10;

    const areaPoints = 1000;
    const timeBonus = Math.max(0, Math.round((par - t) * 10));
    const roundBonus = 100 * round;
    const penalty = this.knocks * KNOCK_PENALTY;
    const total = Math.max(0, areaPoints + timeBonus + roundBonus - penalty);
    s.points += total;
    s.basins += 1;
    s.level += 1;
    writeSave(s);
    this.audio.chime();
    navigator.vibrate?.([20, 60, 20]);

    const result: RoundResult = {
      round,
      time: t,
      par,
      best: prevBest,
      newBest,
      areaPoints,
      timeBonus,
      roundBonus,
      knocks: this.knocks,
      penalty,
      total,
      totalPoints: s.points,
      basins: s.basins,
    };
    this.lastResult = result;
    this.dispatchEvent(new CustomEvent<RoundResult>("complete", { detail: result }));
    this.emitHud();
    void this.takePhoto(result);
  }

  // ---------------------------------------------------------------- Foto

  /** Schönes Foto des fertigen Beckens vor dem Fenster, als Polaroid gespeichert */
  async takePhoto(result: RoundResult | null = this.lastResult): Promise<Photo | null> {
    if (!result) return null;
    try {
      const blob = await this.capturePhoto(result);
      if (!blob) return null;
      const photo: Photo = {
        id: Date.now(),
        round: result.round,
        time: result.time,
        points: result.total,
        date: Date.now(),
        blob,
      };
      await savePhoto(photo);
      this.dispatchEvent(new CustomEvent<Photo>("photo", { detail: photo }));
      return photo;
    } catch (e) {
      console.warn("Foto fehlgeschlagen", e);
      return null;
    }
  }

  private capturePhoto(result: RoundResult): Promise<Blob | null> {
    const canvas = this.renderer.domElement;
    const W = canvas.width;
    const H = canvas.height;
    const portrait = H > W;
    const ratio = portrait ? 4 / 5 : 3 / 2;
    const cw = Math.min(W, H * ratio);
    const ch = cw / ratio;

    // Kamera: flacher Blick, Fenster im Hintergrund
    const cam = new THREE.PerspectiveCamera(34, W / H, 0.5, 160);
    const az = this.room.group.rotation.y + 0.18;
    const el = THREE.MathUtils.degToRad(28);
    const R = Math.hypot(this.spec.width, this.spec.depth) / 2 + 0.6;
    const t = Math.tan(THREE.MathUtils.degToRad(17));
    const half = Math.min(Math.atan((t * ch) / H), Math.atan((t * cw) / H));
    const d = (R / Math.sin(half)) * 0.8;
    const target = new THREE.Vector3(0, 1.5, 0);
    cam.position.set(Math.sin(az) * Math.cos(el) * d, target.y + Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d);
    cam.lookAt(target);
    cam.updateMatrixWorld();

    const rakeVisible = this.rake.group.visible;
    this.rake.group.visible = false;
    this.room.cull(cam.position);
    this.renderScene(cam, d, 2.2);

    // Polaroid
    const outW = Math.min(1080, Math.round(cw));
    const scale = outW / cw;
    const pw = outW;
    const phh = Math.round(ch * scale);
    const m = Math.round(pw * 0.045);
    const bottom = Math.round(pw * 0.21);
    const out = document.createElement("canvas");
    out.width = pw + m * 2;
    out.height = phh + m + bottom;
    const g = out.getContext("2d")!;
    g.fillStyle = "#f5f0e6";
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, (W - cw) / 2, (H - ch) / 2, cw, ch, m, m, pw, phh);
    this.rake.group.visible = rakeVisible;

    // Vignette und warme Abendstimmung
    const vg = g.createRadialGradient(m + pw / 2, m + phh / 2, pw * 0.25, m + pw / 2, m + phh / 2, pw * 0.8);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(20,10,0,0.38)");
    g.fillStyle = vg;
    g.fillRect(m, m, pw, phh);
    g.globalCompositeOperation = "soft-light";
    g.fillStyle = "rgba(255,190,120,0.18)";
    g.fillRect(m, m, pw, phh);
    g.globalCompositeOperation = "source-over";
    // feines Filmkorn
    const grain = g.getImageData(m, m, pw, phh);
    for (let i = 0; i < grain.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 10;
      grain.data[i] = grain.data[i]! + n;
      grain.data[i + 1] = grain.data[i + 1]! + n;
      grain.data[i + 2] = grain.data[i + 2]! + n;
    }
    g.putImageData(grain, m, m);

    // Beschriftung
    const date = new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
    const mins = Math.floor(result.time / 60);
    const secs = Math.floor(result.time % 60).toString().padStart(2, "0");
    g.fillStyle = "#2b2824";
    g.font = `italic ${Math.round(pw * 0.052)}px "Iowan Old Style", Palatino, Georgia, serif`;
    g.textBaseline = "middle";
    const cy = m + phh + bottom * 0.4;
    g.fillText(`Runde ${result.round} · ${this.day.label}`, m, cy);
    g.font = `${Math.round(pw * 0.032)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    g.fillStyle = "#6d6558";
    const right = `${mins}:${secs}  ·  ${result.total.toLocaleString("de-DE")} Punkte  ·  ${date}`;
    g.textAlign = "right";
    g.fillText(right, m + pw, cy);
    // Web-Adresse
    g.textAlign = "left";
    g.fillStyle = "#8a8172";
    g.font = `500 ${Math.round(pw * 0.028)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    const url = siteUrl();
    const uy = m + phh + bottom * 0.76;
    // kleines Enso als Marke
    const r = pw * 0.012;
    g.strokeStyle = "#a8442c";
    g.lineWidth = Math.max(1.5, pw * 0.0035);
    g.lineCap = "round";
    g.beginPath();
    g.arc(m + r, uy, r, -0.3, Math.PI * 1.75);
    g.stroke();
    g.fillText(url, m + r * 2 + pw * 0.014, uy);

    return new Promise((resolve) => out.toBlob((b) => resolve(b), "image/jpeg", 0.9));
  }

  // ---------------------------------------------------------------- Kamera

  private get elevation(): number {
    return THREE.MathUtils.degToRad(this.viewH > this.viewW ? 53 : 44);
  }

  /** Abstand, bei dem das Becken in den freien Bereich passt, plus Bildversatz */
  private fit(az: number) {
    const w = this.viewW;
    const h = this.viewH;
    const key = `${az.toFixed(3)}|${w}|${h}`;
    if (this.fitCache?.key === key) return this.fitCache;

    const hw = this.spec.width / 2 + 0.5;
    const hd = this.spec.depth / 2 + 0.5;
    const corners: THREE.Vector3[] = [];
    for (const x of [-hw, hw]) for (const z of [-hd, hd]) for (const y of [-0.3, RIM_TOP]) corners.push(new THREE.Vector3(x, y, z));

    // Platz für HUD oben und Knöpfe unten
    // oben bleibt Platz für Fenster und Wand, unten für die Knöpfe
    const topPx = h > w ? Math.max(118, h * 0.25) : 96;
    const bottomPx = h > w ? 92 : 16;
    const top = 1 - (2 * topPx) / h;
    const bottom = -1 + (2 * bottomPx) / h;
    const side = 1 - Math.min(0.08, 24 / w);
    const el = this.elevation;

    const cam = this.camera;
    cam.aspect = w / h;
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    const p = new THREE.Vector3();
    const measure = (dist: number) => {
      cam.position.set(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of corners) {
        p.copy(c).project(cam);
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      return { minX, maxX, minY, maxY };
    };
    let lo = 2, hi = 80;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      const b = measure(mid);
      if (b.maxX - b.minX <= 2 * side && b.maxY - b.minY <= top - bottom) hi = mid;
      else lo = mid;
    }
    const b = measure(hi);
    const wantY = (top + bottom) / 2;
    this.fitCache = {
      key,
      dist: hi,
      offX: (((b.maxX + b.minX) / 2) * w) / 2,
      offY: ((wantY - (b.maxY + b.minY) / 2) * h) / 2,
    };
    return this.fitCache;
  }

  private updateCamera() {
    if (!this.spec) return;
    const f = this.fit(this.camAz);
    const el = this.elevation;
    const dist = f.dist * this.zoom;
    const cam = this.camera;
    const t = this.camTarget;
    cam.position.set(
      t.x + Math.sin(this.camAz) * Math.cos(el) * dist,
      t.y + Math.sin(el) * dist,
      t.z + Math.cos(this.camAz) * Math.cos(el) * dist,
    );
    cam.lookAt(t);
    cam.setViewOffset(this.viewW, this.viewH, f.offX * this.zoom, f.offY * this.zoom, this.viewW, this.viewH);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /** Abendsonne scheint durchs Fenster; fest in der Welt, wandert beim Drehen nicht mit */
  private placeSun() {
    const d = this.day;
    this.sun.color.setHex(d.sunColor);
    this.sun.intensity = d.sunIntensity;
    this.hemi.color.setHex(d.hemiSky);
    this.hemi.groundColor.setHex(d.hemiGround);
    this.hemi.intensity = d.hemiIntensity;
    this.scene.environmentIntensity = d.envIntensity;
    this.renderer.toneMappingExposure = d.exposure;
    (this.scene.background as THREE.Color).setHex(d.background);
    this.sun.position.copy(this.room.sunDir).multiplyScalar(32);
    this.sun.target.position.set(0, 0, 0);
    const ext = Math.max(this.spec.width, this.spec.depth) / 2 + 4;
    const sc = this.sun.shadow.camera;
    sc.left = -ext;
    sc.right = ext;
    sc.top = ext;
    sc.bottom = -ext;
    sc.near = 2;
    sc.far = 70;
    sc.updateProjectionMatrix();
    this.buildEnvironment();
  }

  /**
   * Umgebungslicht als weicher Himmel: warmes Weiß oben, helle Horizontzone,
   * sandfarbene Rückstrahlung unten, heller Hof um die Sonne. Kein Blaustich.
   */
  private buildEnvironment() {
    const env = new THREE.Scene();
    const sunDir = this.sun.position.clone().normalize();
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSun: { value: sunDir },
        uZenith: { value: new THREE.Vector3(...this.day.envZenith) },
        uHorizon: { value: new THREE.Vector3(...this.day.envHorizon) },
        uGround: { value: new THREE.Vector3(...this.day.envGround) },
        uSunGlow: { value: this.day.envSun },
        uSunCol: { value: new THREE.Color(this.day.sunColor) },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uSun; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround;
        uniform float uSunGlow; uniform vec3 uSunCol; varying vec3 vDir;
        void main(){
          float y = vDir.y;
          vec3 zenith = uZenith;
          vec3 horizon = uHorizon;
          vec3 ground = uGround;
          vec3 c = y > 0.0 ? mix(horizon, zenith, pow(y, 0.6)) : mix(horizon * 0.8, ground, pow(-y, 0.4));
          float s = max(dot(vDir, uSun), 0.0);
          c += uSunCol * uSunGlow * (pow(s, 6.0) + pow(s, 300.0) * 40.0);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), mat);
    env.add(sphere);
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(env, 0, 0.1, 200);
    this.scene.environment = this.envRT.texture;
    sphere.geometry.dispose();
    mat.dispose();
  }

  private clampPan() {
    const lim = Math.max(0, 1 - this.zoom) * 1.15;
    const hw = this.spec.width / 2;
    const hd = this.spec.depth / 2;
    this.camTarget.x = THREE.MathUtils.clamp(this.camTarget.x, -hw * lim, hw * lim);
    this.camTarget.z = THREE.MathUtils.clamp(this.camTarget.z, -hd * lim, hd * lim);
  }

  // ---------------------------------------------------------------- Eingabe

  private bindInput() {
    const c = this.canvas;

    const gestureState = () => {
      const [a, b] = [...this.pointers.values()];
      return {
        angle: Math.atan2(b!.y - a!.y, b!.x - a!.x),
        dist: Math.hypot(b!.x - a!.x, b!.y - a!.y),
        midX: (a!.x + b!.x) / 2,
        midY: (a!.y + b!.y) / 2,
      };
    };

    c.addEventListener("pointerdown", (e) => {
      this.audio.unlock();
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* Zeiger nicht mehr aktiv */
      }
      e.preventDefault();

      // Maus: rechte Taste dreht die Kamera
      if (e.pointerType === "mouse" && (e.button === 2 || e.shiftKey)) {
        this.mouseRotate = { x: e.clientX };
        return;
      }

      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size >= 2) {
        // zweiter Finger: Rechen anheben, Kamera-Geste beginnen
        if (this.pointerId !== null) {
          this.pointerId = null;
          this.endStroke();
        }
        this.gesture = gestureState();
        this.gestureLock = true;
        return;
      }
      if (this.gestureLock || this.phase !== "playing") return;

      this.pointerId = e.pointerId;
      const p = this.pick(e.clientX, e.clientY);
      this.last = p;
      this.lastT = e.timeStamp;
      this.speed = 0;
      this.sand.load = 0;
      if (p) {
        this.rakePos.copy(p);
        this.rake.setActive(true);
      }
      if (!this.timerRunning) this.timerRunning = true;
    });

    c.addEventListener("pointermove", (e) => {
      if (this.mouseRotate) {
        this.camAz = this.clampAz(this.camAz - (e.clientX - this.mouseRotate.x) * 0.008);
        this.camAzTarget = this.camAz;
        this.mouseRotate.x = e.clientX;
        return;
      }
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.gesture && this.pointers.size >= 2) {
        const g = gestureState();
        let da = g.angle - this.gesture.angle;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        // drehen
        this.camAz = this.clampAz(this.camAz + da);
        this.camAzTarget = this.camAz;
        // zoomen
        if (this.gesture.dist > 10) {
          this.zoom = THREE.MathUtils.clamp(this.zoom * (this.gesture.dist / Math.max(10, g.dist)), ZOOM_MIN, ZOOM_MAX);
        }
        // verschieben (Sand "greifen")
        this.updateCamera();
        const before = this.pickRaw(this.gesture.midX, this.gesture.midY);
        const after = this.pickRaw(g.midX, g.midY);
        if (before && after) {
          this.camTarget.x += before.x - after.x;
          this.camTarget.z += before.z - after.z;
        }
        this.clampPan();
        this.gesture = g;
        e.preventDefault();
        return;
      }

      if (e.pointerId !== this.pointerId) return;
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      for (const ev of events.length ? events : [e]) {
        const p = this.pick(ev.clientX, ev.clientY);
        if (p) this.strokeTo(p, ev.timeStamp);
      }
      e.preventDefault();
    });

    const up = (e: PointerEvent) => {
      if (this.mouseRotate && e.pointerType === "mouse") {
        this.mouseRotate = null;
        return;
      }
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.gesture = null;
      if (this.pointers.size === 0) this.gestureLock = false;
      if (e.pointerId === this.pointerId) {
        this.pointerId = null;
        this.endStroke();
      }
    };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.0012), ZOOM_MIN, ZOOM_MAX);
        this.clampPan();
      },
      { passive: false },
    );
    window.addEventListener("keydown", (e) => {
      if (e.key === "q" || e.key === "Q" || e.key === "ArrowLeft") this.rotateBy(-Math.PI / 4);
      if (e.key === "e" || e.key === "E" || e.key === "ArrowRight") this.rotateBy(Math.PI / 4);
    });
  }

  private ndc = new THREE.Vector2();
  private hit = new THREE.Vector3();

  private pickRaw(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.plane, this.hit)) return null;
    return this.hit.clone();
  }

  private pick(clientX: number, clientY: number): THREE.Vector2 | null {
    const h = this.pickRaw(clientX, clientY);
    if (!h) return null;
    const hw = this.spec.width / 2;
    const hd = this.spec.depth / 2;
    return new THREE.Vector2(THREE.MathUtils.clamp(h.x, -hw, hw), THREE.MathUtils.clamp(h.z, -hd, hd));
  }

  /** Rechen anheben: mitgeführter Sand fällt herunter */
  private endStroke() {
    if (this.last && this.phase === "playing") {
      this.sand.dropLoad(this.last.x, this.last.y, this.dir.x, this.dir.y, DEFAULT_RAKE);
    }
    this.last = null;
    this.rake.setActive(false);
  }

  /** t: Zeitstempel in ms (PointerEvent.timeStamp) */
  strokeTo(p: THREE.Vector2, t: number = performance.now()) {
    if (this.phase !== "playing") return;
    if (!this.last) {
      this.last = p;
      this.lastT = t;
      return;
    }
    const dx = p.x - this.last.x;
    const dz = p.y - this.last.y;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.004) return;

    // Geschwindigkeit (geglättet), relativ zur Beckengröße – stufenweise statt abrupt
    const dt = Math.max(0.004, (t - this.lastT) / 1000);
    this.lastT = t;
    const inst = dist / dt;
    this.speed += (inst - this.speed) * Math.min(1, dt / 0.12);
    const scale = Math.max(this.spec.width, this.spec.depth);
    const norm = this.speed / scale; // Beckenlängen pro Sekunde
    this.calm = 1 - THREE.MathUtils.smoothstep(norm, 0.85, 2.8);

    // Der Rechenkopf ist symmetrisch: bei Umkehr sofort umdrehen statt quer zu schleifen
    if (this.dir.x * dx + this.dir.y * dz < -0.3 * dist) this.dir.multiplyScalar(-1);
    // Richtung glätten, damit die Rillen schöne Bögen ziehen
    const k = Math.min(1, dist / 0.25);
    this.dir.set(this.dir.x + (dx / dist - this.dir.x) * k, this.dir.y + (dz / dist - this.dir.y) * k);
    if (this.dir.lengthSq() < 1e-6) this.dir.set(dx / dist, dz / dist);
    this.dir.normalize();
    this.rake.setDirection(this.dir.x, this.dir.y);

    const steps = Math.max(1, Math.ceil(dist / STEP));
    const before = this.sand.doneCount;
    let px = this.last.x;
    let pz = this.last.y;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const nx = this.last.x + dx * f;
      const nz = this.last.y + dz * f;
      this.sand.rakeStep(px, pz, nx, nz, this.dir.x, this.dir.y, this.calm, this.speed, DEFAULT_RAKE);
      this.touchTowers(nx, nz);
      px = nx;
      pz = nz;
    }
    this.last = p;
    this.rakePos.copy(p);
    this.movedThisFrame += dist;

    if (this.sand.doneCount - before > 25 && this.vibrateCooldown <= 0) {
      navigator.vibrate?.(4);
      this.vibrateCooldown = 0.12;
    } else if (this.calm < 0.3 && this.vibrateCooldown <= 0) {
      navigator.vibrate?.(12);
      this.vibrateCooldown = 0.25;
    }
  }

  private touchTowers(x: number, z: number) {
    for (const tower of this.decor.towers) {
      const hit = tower.interact(x, z, this.dir.x, this.dir.y, DEFAULT_RAKE.width / 2, this.calm, this.speed);
      if (hit === "knock") {
        this.knocks++;
        this.audio.clack(1);
        navigator.vibrate?.([30, 40, 50]);
        this.showToast(`Steinturm umgestoßen! −${KNOCK_PENALTY}`);
      } else if (hit === "wobble") {
        this.audio.clack(0.25);
        navigator.vibrate?.(10);
        if (this.wobbleToastCooldown <= 0) {
          this.showToast("Vorsicht, der Turm wackelt – langsamer!");
          this.wobbleToastCooldown = 6;
        }
      }
    }
  }

  private showToast(text: string) {
    this.toast = text;
    this.toastTimer = 2.4;
    this.emitHud();
  }

  // ---------------------------------------------------------------- Frame

  private frame(dt: number) {
    const elapsed = this.timer.getElapsed();
    this.vibrateCooldown -= dt;
    this.wobbleToastCooldown -= dt;
    this.clackCooldown -= dt;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast = null;
    }

    if (this.phase === "playing" && this.timerRunning) this.time += dt;

    // Ton abhängig von der Rechen-Geschwindigkeit
    const moved = this.movedThisFrame;
    this.audio.setRakeSpeed(dt > 0 ? moved / dt : 0);
    this.movedThisFrame = 0;

    if (this.phase === "playing" && this.sand.progress >= AUTO_FINISH_AT) {
      this.pointerId = null;
      this.last = null;
      this.rake.setActive(false);
      this.sand.load = 0;
      this.phase = "finishing";
      this.hintTimer = 0;
    }
    if (this.phase === "finishing") {
      if (this.sand.autoFinishStep(dt)) {
        this.finishDelay += dt;
        if (this.finishDelay > 1.2) this.completeRound();
      }
    }

    // Steine, Bonsai
    for (const tower of this.decor.towers) {
      const loud = tower.update(dt, this.sand, this.spec, this.decor.colliders, this.decor.towers);
      if (loud > 0.12 && this.clackCooldown <= 0) {
        this.audio.clack(Math.min(1, loud));
        this.clackCooldown = 0.07;
      }
    }
    this.decor.bonsai?.update(elapsed);
    if (this.pond) {
      const raking = this.pointerId !== null && this.phase === "playing";
      this.pond.rake(this.rakePos.x, this.rakePos.y, this.dir.x, this.dir.y, DEFAULT_RAKE.width, raking);
      this.pond.update(dt, elapsed, this.rakePos.x, this.rakePos.y, raking);
      this.pondSun.copy(this.sun.color).multiplyScalar(this.sun.intensity);
      this.pondAmb.copy(this.hemi.color).multiplyScalar(this.hemi.intensity * 0.55);
      this.pond.setLighting(this.day.id, this.room.sunDir, this.pondSun, this.pondAmb);
      this.sand.setCausticColor(this.pondSun.multiplyScalar(0.3));
    }
    this.audio.updateAmbience(dt);
    this.room.update(dt, elapsed, this.post ? this.renderer.getDrawingBufferSize(this.tmpV2).y * 0.5 * this.camera.projectionMatrix.elements[5]! : 600);

    // Hinweis-Puls
    this.hintTimer = Math.max(0, this.hintTimer - dt);
    const targetHint = this.hintTimer > 0 ? 1 : 0;
    this.hint += (targetHint - this.hint) * (1 - Math.exp(-dt * 8));
    this.sand.setHint(this.hint);
    this.sand.setTime(elapsed);

    // Kamera (Knopf-Drehungen sanft animieren)
    if (Math.abs(this.camAzTarget - this.camAz) > 1e-4) {
      this.camAz += (this.camAzTarget - this.camAz) * (1 - Math.exp(-dt * 9));
    }
    this.updateCamera();
    this.room.cull(this.camera.position);

    this.spray.update(dt, this.sand);
    this.sunView.copy(this.sun.position).sub(this.sun.target.position).normalize().transformDirection(this.camera.matrixWorldInverse);
    this.sand.setSunView(this.sunView);
    this.sand.setSunWorld(this.room.sunDir);
    if (this.pointerId === null || moved === 0) this.calm += (1 - this.calm) * (1 - Math.exp(-dt * 3));
    this.calmShown += (this.calm - this.calmShown) * (1 - Math.exp(-dt * 10));

    let y = this.sand.heightAt(this.rakePos.x, this.rakePos.y);
    if (this.pond && this.sand.isPond(this.rakePos.x, this.rakePos.y)) y = Math.max(y, WATER_Y - 0.07);
    this.rake.update(this.rakePos.x, y, this.rakePos.y, dt);

    this.sand.flush();
    this.renderScene(this.camera, this.camera.position.distanceTo(this.camTarget), 1.5);
    this.adaptQuality();

    this.hudCooldown -= dt;
    if (this.hudCooldown <= 0) {
      this.hudCooldown = 0.1;
      this.emitHud();
    }
  }

  private tmpV2 = new THREE.Vector2();
  private perfT = 0;
  private perfN = 0;
  private perfLast = 0;

  /** Läuft es nicht flüssig, wird schrittweise die Auflösung gesenkt – die Effekte bleiben an */
  private adaptQuality() {
    const now = performance.now();
    const d = now - this.perfLast;
    this.perfLast = now;
    if (d > 250 || document.hidden) return; // Pausen nicht mitzählen
    this.perfT += d;
    if (++this.perfN < 90) return;
    const avg = this.perfT / this.perfN;
    this.perfT = this.perfN = 0;
    const ratio = this.renderer.getPixelRatio();
    if (avg > 24 && ratio > 1) {
      this.renderer.setPixelRatio(Math.max(1, ratio - 0.25));
      this.resize(this.viewW, this.viewH);
    }
  }

  /** Ganze Pipeline: Szene, AO, Lichtstrahlen, Bloom, Tiefenunschärfe, Tonemapping */
  private renderScene(camera: THREE.PerspectiveCamera, focus: number, dof: number) {
    const d = this.day;
    this.beamColor.setRGB(...d.beamColor).multiplyScalar(d.beamIntensity * 3.2);
    this.yRange.set(-1.3, this.room.volTop);
    this.pond?.renderReflection(this.renderer, this.scene, camera);
    this.post.render(this.scene, camera, {
      beamColor: this.beamColor,
      density: 0.045,
      focus,
      dof,
      bloom: 0.55,
      time: this.timer.getElapsed(),
      sunW: this.room.sunDir,
      yRange: this.yRange,
      pond: this.spec.pond ? this.pondMist.set(this.spec.pond.x, this.spec.pond.z, this.spec.pond.rMax, WATER_Y) : undefined,
    });
  }

  private emitHud() {
    this.dispatchEvent(new CustomEvent<HudState>("hud", { detail: this.hud }));
  }

  dispose() {
    this.stop();
    this.sand.dispose();
    this.spray.dispose();
    for (const t of this.decor.towers) t.dispose();
    disposeGroup(this.decor.group);
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
