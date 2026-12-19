import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { GameStats } from "../game/game";
import { dayIcon } from "./icons";
import "./zen-count";

export interface AlbumItem {
  id: number;
  round: number;
  url: string;
}

/** Startseite: Statistik, Weiterspielen, Fotoalbum */
@customElement("zen-home")
export class ZenHome extends LitElement {
  @property({ attribute: false }) stats: GameStats | null = null;
  @property({ attribute: false }) album: AlbumItem[] = [];
  @property({ type: Boolean }) muted = false;
  @property({ type: Number }) musicVolume = 0.5;
  @state() private confirmReset = false;

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      background: linear-gradient(180deg, rgba(24, 20, 16, 0.55) 0%, rgba(24, 20, 16, 0.86) 45%, rgba(24, 20, 16, 0.96) 100%);
      backdrop-filter: blur(3px);
      -webkit-backdrop-filter: blur(3px);
      color: var(--paper);
      font-family: var(--sans);
      animation: fade 0.45s ease both;
    }
    :host([hidden]) {
      display: none;
    }
    @keyframes fade {
      from { opacity: 0; }
    }
    .wrap {
      max-width: 520px;
      margin: 0 auto;
      padding: max(28px, env(safe-area-inset-top)) 20px max(28px, env(safe-area-inset-bottom));
      box-sizing: border-box;
      min-height: 100%;
      display: flex;
      flex-direction: column;
      gap: 22px;
    }
    header {
      text-align: center;
      padding-top: 18px;
    }
    .enso {
      width: 72px;
      height: 72px;
      display: block;
      margin: 0 auto 6px;
    }
    .enso path {
      stroke-dasharray: 140;
      stroke-dashoffset: 140;
      animation: draw 1.4s cubic-bezier(0.6, 0, 0.2, 1) 0.15s forwards;
    }
    @keyframes draw {
      to { stroke-dashoffset: 0; }
    }
    .in {
      animation: up 0.6s cubic-bezier(0.2, 0.9, 0.3, 1.1) both;
      animation-delay: calc(var(--i, 0) * 70ms + 200ms);
    }
    @keyframes up {
      from { opacity: 0; transform: translateY(14px); }
    }
    .next {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      justify-content: center;
      font-size: 13px;
      color: rgba(243, 236, 223, 0.7);
      margin-top: -10px;
    }
    .next svg {
      width: 16px;
      height: 16px;
    }
    h1 {
      font: 400 40px/1.05 var(--serif);
      margin: 0;
      letter-spacing: 0.02em;
    }
    .sub {
      margin: 8px 0 0;
      font-size: 15px;
      color: rgba(243, 236, 223, 0.72);
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .tile {
      background: rgba(243, 236, 223, 0.08);
      border: 1px solid rgba(243, 236, 223, 0.14);
      border-radius: 16px;
      padding: 14px 12px 12px;
      text-align: center;
    }
    .num {
      font: 400 30px/1.1 var(--serif);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lbl {
      font-size: 12px;
      color: rgba(243, 236, 223, 0.66);
      margin-top: 4px;
    }
    button.primary {
      width: 100%;
      height: 56px;
      border: 0;
      border-radius: 28px;
      background: var(--accent);
      color: #fff;
      font: 600 17px var(--sans);
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(168, 68, 44, 0.4);
      transition: transform 0.22s cubic-bezier(0.3, 1.8, 0.5, 1), filter 0.2s;
      animation: up 0.6s cubic-bezier(0.2, 0.9, 0.3, 1.1) 0.45s both, breathe 3.2s ease-in-out 1.2s infinite;
    }
    @keyframes breathe {
      0%, 100% { box-shadow: 0 8px 24px rgba(168, 68, 44, 0.4); }
      50% { box-shadow: 0 8px 34px rgba(210, 96, 60, 0.65); }
    }
    button.primary:hover {
      filter: brightness(1.08);
    }
    button.primary:active {
      transform: scale(0.95);
      transition-duration: 0.08s;
    }
    .how {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      font-size: 13px;
      color: rgba(243, 236, 223, 0.75);
    }
    .how span {
      border: 1px solid rgba(243, 236, 223, 0.18);
      border-radius: 999px;
      padding: 5px 11px;
      white-space: nowrap;
    }
    h2 {
      font: 400 22px var(--serif);
      margin: 6px 0 10px;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    h2 small {
      font: 13px var(--sans);
      color: rgba(243, 236, 223, 0.6);
    }
    .album {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .album button {
      padding: 0;
      border: 0;
      background: #f5f0e6;
      border-radius: 6px;
      overflow: hidden;
      aspect-ratio: 4 / 5;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
      transform: rotate(var(--r, 0deg));
      transition: transform 0.25s cubic-bezier(0.3, 1.6, 0.5, 1), box-shadow 0.25s;
      animation: drop 0.55s cubic-bezier(0.2, 1.2, 0.4, 1) both;
      animation-delay: calc(var(--i, 0) * 60ms + 500ms);
    }
    @keyframes drop {
      from { opacity: 0; transform: translateY(-16px) rotate(calc(var(--r, 0deg) * 4)) scale(0.9); }
    }
    .album button:hover,
    .album button:focus-visible {
      transform: rotate(0) translateY(-3px) scale(1.03);
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.45);
    }
    .album button:active {
      transform: scale(0.95);
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
      .enso path { stroke-dashoffset: 0; }
    }
    .album img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .empty {
      font-size: 14px;
      color: rgba(243, 236, 223, 0.6);
      text-align: center;
      padding: 22px 12px;
      border: 1px dashed rgba(243, 236, 223, 0.2);
      border-radius: 14px;
    }
    footer {
      margin-top: auto;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 6px 18px;
    }
    footer label {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      color: rgba(243, 236, 223, 0.6);
      font: 13px var(--sans);
      min-height: 44px;
    }
    footer input[type="range"] {
      width: 130px;
      margin: 0;
      accent-color: #d9c9a3;
      cursor: pointer;
    }
    footer button {
      background: none;
      border: 0;
      color: rgba(243, 236, 223, 0.6);
      font: 13px var(--sans);
      text-decoration: underline;
      cursor: pointer;
      min-height: 44px;
    }
  `;

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  private onReset = () => {
    if (!this.confirmReset) {
      this.confirmReset = true;
      setTimeout(() => (this.confirmReset = false), 3000);
      return;
    }
    this.confirmReset = false;
    this.emit("zen-reset");
  };

  render() {
    const s = this.stats;
    if (!s) return nothing;
    const label =
      s.phase === "complete"
        ? `Weiter mit Runde ${s.nextRound}`
        : s.started
          ? `Runde ${s.nextRound} fortsetzen`
          : s.rounds > 0
            ? `Weiter mit Runde ${s.nextRound}`
            : "Erste Runde beginnen";
    return html`<div class="wrap">
      <header>
        <svg class="enso" viewBox="0 0 64 64" aria-hidden="true">
          <path d="M47 13.5A24 24 0 1 0 54 26" fill="none" stroke="#f3ecdf" stroke-width="4.5" stroke-linecap="round" />
        </svg>
        <h1 class="in" style="--i:0">Zen‑Garten</h1>
        <p class="sub in" style="--i:1">Harke den Sand, bis er still liegt. Runde für Runde, ohne Ende.</p>
      </header>

      <div class="stats">
        <div class="tile in" style="--i:2"><div class="num"><zen-count .from=${0} .value=${s.rounds} .duration=${900} .pop=${1}></zen-count></div><div class="lbl">Runden gespielt</div></div>
        <div class="tile in" style="--i:3"><div class="num"><zen-count .from=${0} .value=${s.points} .duration=${1300}></zen-count></div><div class="lbl">Punkte gesamt</div></div>
        <div class="tile in" style="--i:4"><div class="num"><zen-count .from=${0} .value=${this.album.length} .duration=${900} .pop=${1}></zen-count></div><div class="lbl">Fotos</div></div>
      </div>

      <button class="primary" @click=${() => this.emit("zen-continue")}>${label}</button>
      <div class="next in" style="--i:6">${dayIcon(s.nextDaytimeId)} Runde ${s.nextRound} spielt ${({ morgen: "am Morgen", mittag: "am Mittag", abend: "am Abend", nacht: "in der Nacht" } as Record<string, string>)[s.nextDaytimeId] ?? ""}</div>

      <div class="how in" style="--i:7"><span>1 Finger = rechen</span><span>2 Finger = drehen &amp; zoomen</span><span>langsam = sauber</span></div>

      <section class="in" style="--i:8">
        <h2>Album <small>${this.album.length ? "Tippen zum Ansehen" : ""}</small></h2>
        ${this.album.length
          ? html`<div class="album">
              ${this.album.map(
                (p, i) => html`<button
                  style="--i:${Math.min(i, 12)};--r:${((p.id % 7) - 3) * 0.7}deg"
                  @click=${() => this.emit("zen-open-photo", p.id)}
                  aria-label="Foto Runde ${p.round}"
                >
                  <img src=${p.url} alt="Becken aus Runde ${p.round}" loading="lazy" />
                </button>`,
              )}
            </div>`
          : html`<div class="empty">Noch keine Fotos. Nach jeder geschafften Runde wird dein Becken fotografiert.</div>`}
      </section>

      <footer>
        <label
          >Musik
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            .value=${String(this.musicVolume)}
            @input=${(e: Event) => this.emit("zen-music-volume", Number((e.target as HTMLInputElement).value))}
            aria-label="Musiklautstärke"
          />
        </label>
        <button @click=${() => this.emit("zen-mute")}>${this.muted ? "Ton einschalten" : "Ton ausschalten"}</button>
        <button @click=${this.onReset}>${this.confirmReset ? "Wirklich alles löschen?" : "Spielstand zurücksetzen"}</button>
      </footer>
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-home": ZenHome;
  }
}
