import musicUrl from "../assets/zen-garden-music.m4a";

/** Prozeduraler Sound: Rieseln beim Rechen + Klangschale beim Abschluss, dazu Hintergrundmusik */
export class SandAudio {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private master: GainNode | null = null;
  private level = 0;
  muted = false;
  /** Musiklautstärke 0..1 (Reglerwert) */
  musicVolume = 0.5;
  private musicEl: HTMLAudioElement | null = null;
  private musicGain: GainNode | null = null;

  /** Muss nach einer Nutzer-Geste aufgerufen werden */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return;
    const ctx: AudioContext = new AC();
    this.ctx = ctx;

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // körniges Rauschen: Rauschen mit zufälligen "Körnern"
    for (let i = 0; i < len; i++) {
      const grain = Math.random() < 0.02 ? (Math.random() * 2 - 1) * 1.6 : 0;
      data[i] = (Math.random() * 2 - 1) * 0.35 + grain;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 2200;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 1;

    src.connect(filter).connect(gain).connect(master).connect(ctx.destination);
    src.start();
    this.filter = filter;
    this.gain = gain;
    this.master = master;
    this.startMusic();
  }

  // ------------------------------------------------------------ Musik
  private startMusic() {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.musicEl) return;
    const el = new Audio(musicUrl);
    el.loop = true;
    el.preload = "auto";
    const g = ctx.createGain();
    g.gain.value = 0;
    try {
      ctx.createMediaElementSource(el).connect(g).connect(this.master);
    } catch {
      return;
    }
    this.musicEl = el;
    this.musicGain = g;
    // sanft einblenden
    g.gain.setTargetAtTime(this.musicLevel(), ctx.currentTime + 0.2, 1);
    this.syncMusicPlayback();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        el.pause();
      } else {
        void this.ctx?.resume();
        this.syncMusicPlayback();
      }
    });
  }

  private musicLevel() {
    const v = Math.max(0, Math.min(1, this.musicVolume));
    return v * v * 0.8;
  }

  private syncMusicPlayback() {
    const el = this.musicEl;
    if (!el) return;
    if (this.musicVolume > 0 && !document.hidden) {
      if (el.paused) el.play().catch(() => {});
    } else if (!el.paused) {
      el.pause();
    }
  }

  setMusicVolume(v: number) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(this.musicLevel(), this.ctx.currentTime, 0.08);
    this.syncMusicPlayback();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  /** speed: Welteinheiten pro Sekunde */
  setRakeSpeed(speed: number) {
    if (!this.ctx || !this.gain || !this.filter) return;
    const target = Math.min(1, speed / 8) * 0.22;
    this.level += (target - this.level) * 0.3;
    const t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(this.level, t, 0.04);
    this.filter.frequency.setTargetAtTime(1500 + Math.min(1, speed / 10) * 2500, t, 0.08);
  }

  // ------------------------------------------------------------ Umgebung
  private ambId = "";
  private wind: GainNode | null = null;
  private chirpT = 2;

  setAmbience(id: string) {
    this.ambId = id;
    this.chirpT = 1.5;
  }

  private tone(freq0: number, freq1: number, t: number, dur: number, vol: number, type: OscillatorType = "sine") {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq0, t);
    o.frequency.exponentialRampToValueAtTime(freq1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Leiser Wind, Vögel am Tag, Windspiel am Abend, Grillen in der Nacht */
  updateAmbience(dt: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (!this.wind) {
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 420;
      this.wind = ctx.createGain();
      this.wind.gain.value = 0;
      src.connect(lp).connect(this.wind).connect(this.master);
      src.start();
    }
    const now = ctx.currentTime;
    this.wind.gain.setTargetAtTime(0.035 + 0.025 * Math.sin(now * 0.21) + 0.012 * Math.sin(now * 0.53), now, 0.6);

    this.chirpT -= dt;
    if (this.chirpT > 0) return;
    const r = Math.random;
    if (this.ambId === "nacht") {
      // Grille: kurze Pulsfolge
      const f = 4300 + r() * 500;
      for (let k = 0; k < 3; k++) this.tone(f, f * 0.98, now + k * 0.07, 0.045, 0.012);
      this.chirpT = 0.8 + r() * 1.1;
    } else if (this.ambId === "abend" && r() < 0.45) {
      // Windspiel (Furin)
      const f = 1700 + r() * 900;
      this.tone(f, f * 0.995, now, 1.8, 0.03);
      this.tone(f * 2.76, f * 2.75, now, 0.9, 0.008);
      this.chirpT = 6 + r() * 9;
    } else {
      // Vogel: zwei bis vier kurze Triller
      const n = 2 + Math.floor(r() * 3);
      const f = 2600 + r() * 1500;
      for (let k = 0; k < n; k++) this.tone(f * (1 + r() * 0.1), f * (1.25 + r() * 0.3), now + k * 0.13, 0.09, 0.02);
      this.chirpT = this.ambId === "morgen" ? 1.8 + r() * 4 : 5 + r() * 8;
    }
  }

  /** Stein trifft Stein: kurzes, hölzern-hartes Klacken */
  clack(strength: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const s = Math.max(0.05, Math.min(1, strength));
    const len = Math.floor(ctx.sampleRate * 0.09);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.12));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1400 + Math.random() * 900;
    bp.Q.value = 4;
    const g = ctx.createGain();
    g.gain.value = 0.9 * s;
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);

    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = 520 + Math.random() * 260;
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.18 * s, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(og).connect(this.master);
    o.start(t);
    o.stop(t + 0.14);
  }

  /** Sanfte Klangschale / pentatonisches Arpeggio */
  chime() {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      const t = ctx.currentTime + i * 0.14;
      for (const [mult, amp] of [[1, 0.14], [2.76, 0.04], [5.4, 0.015]] as const) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f * mult;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(amp, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
        o.connect(g).connect(this.master!);
        o.start(t);
        o.stop(t + 2.5);
      }
    });
  }
}
