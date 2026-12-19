import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import type { HudState } from "../game/game";
import { fmtTime } from "./format";
import { dayIcon } from "./icons";
import "./zen-count";

const reduced = () => {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

/** Kleine Symbol-Animation per Web Animations API */
function wiggle(e: Event, frames: Keyframe[], duration = 420) {
  if (reduced()) return;
  const svg = (e.currentTarget as HTMLElement).querySelector("svg");
  svg?.animate(frames, { duration, easing: "cubic-bezier(0.3, 1.5, 0.5, 1)" });
}

@customElement("zen-hud")
export class ZenHud extends LitElement {
  @property({ attribute: false }) state: HudState | null = null;
  @state() private milestone = 0;
  @state() private milestoneKey = 0;
  @state() private musicOpen = false;
  private lastQuarter = 0;
  private lastRound = 0;

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      pointer-events: none;
      color: var(--paper);
      font-family: var(--sans);
    }
    .top {
      position: absolute;
      top: max(12px, env(safe-area-inset-top));
      left: 14px;
      right: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      animation: drop 0.55s cubic-bezier(0.2, 0.9, 0.3, 1.15) both;
    }
    @keyframes drop {
      from { opacity: 0; transform: translateY(-18px); }
    }
    .stats {
      display: flex;
      gap: 8px;
    }
    .stat {
      flex: 1;
      background: rgba(30, 27, 24, 0.55);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      border: 1px solid rgba(240, 232, 216, 0.12);
      border-radius: 12px;
      padding: 7px 10px 6px;
      min-width: 0;
      animation: drop 0.55s cubic-bezier(0.2, 0.9, 0.3, 1.15) both;
    }
    .stat:nth-child(2) { animation-delay: 0.06s; }
    .stat:nth-child(3) { animation-delay: 0.12s; }
    .label {
      font-size: 10px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      opacity: 0.6;
    }
    .value {
      font-family: var(--serif);
      font-size: 22px;
      line-height: 1.15;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .progress {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .bar {
      position: relative;
      flex: 1;
      height: 6px;
      border-radius: 3px;
      background: rgba(240, 232, 216, 0.16);
      overflow: hidden;
    }
    .bar.glow {
      animation: glow 0.9s ease-out;
    }
    @keyframes glow {
      0% { box-shadow: 0 0 0 0 rgba(255, 226, 160, 0.9); }
      40% { box-shadow: 0 0 14px 3px rgba(255, 226, 160, 0.75); }
      100% { box-shadow: 0 0 0 0 rgba(255, 226, 160, 0); }
    }
    .fill {
      position: relative;
      height: 100%;
      background: linear-gradient(90deg, #c9b994, #f0e8d8);
      border-radius: 3px;
      transition: width 0.35s cubic-bezier(0.2, 0.8, 0.3, 1);
      overflow: hidden;
    }
    .fill::after {
      content: "";
      position: absolute;
      inset: 0;
      width: 40%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.75), transparent);
      transform: translateX(-120%);
      animation: sheen 3.2s ease-in-out infinite;
    }
    @keyframes sheen {
      0%, 55% { transform: translateX(-120%); }
      100% { transform: translateX(320%); }
    }
    .pct {
      font-size: 13px;
      font-variant-numeric: tabular-nums;
      min-width: 3.2em;
      text-align: right;
      opacity: 0.85;
    }
    .level {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      opacity: 0.8;
      white-space: nowrap;
    }
    .level svg {
      width: 15px;
      height: 15px;
      animation: rise 0.9s cubic-bezier(0.2, 1.3, 0.4, 1) both;
    }
    @keyframes rise {
      from { opacity: 0; transform: translateY(6px) rotate(-60deg) scale(0.6); }
    }
    .milestone {
      position: absolute;
      left: 50%;
      top: calc(max(12px, env(safe-area-inset-top)) + 96px);
      transform: translateX(-50%);
      font: italic 15px var(--serif);
      color: #fff3d6;
      text-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
      animation: float 1.6s ease-out forwards;
      white-space: nowrap;
    }
    @keyframes float {
      0% { opacity: 0; transform: translate(-50%, 8px) scale(0.9); }
      20% { opacity: 1; transform: translate(-50%, 0) scale(1); }
      75% { opacity: 1; }
      100% { opacity: 0; transform: translate(-50%, -14px); }
    }
    .bottom {
      position: absolute;
      bottom: max(16px, env(safe-area-inset-bottom));
      right: 12px;
      left: 12px;
      display: flex;
      justify-content: space-between;
      pointer-events: none;
      animation: lift 0.55s cubic-bezier(0.2, 0.9, 0.3, 1.15) 0.1s both;
    }
    @keyframes lift {
      from { opacity: 0; transform: translateY(22px); }
    }
    button {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 44px;
      padding: 0 18px;
      border-radius: 24px;
      border: 1px solid rgba(240, 232, 216, 0.18);
      background: rgba(30, 27, 24, 0.6);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      color: var(--paper);
      font: 500 14px var(--sans);
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition: transform 0.22s cubic-bezier(0.3, 1.8, 0.5, 1), background 0.2s, border-color 0.2s;
    }
    button:hover {
      background: rgba(50, 44, 38, 0.7);
      border-color: rgba(240, 232, 216, 0.32);
    }
    button:active {
      transform: scale(0.86);
      transition-duration: 0.08s;
    }
    button:focus-visible {
      outline: 2px solid #f0e8d8;
      outline-offset: 2px;
    }
    button.round {
      width: 44px;
      padding: 0;
      justify-content: center;
    }
    .group {
      display: flex;
      gap: 6px;
    }
    .toast {
      position: absolute;
      left: 50%;
      bottom: calc(max(16px, env(safe-area-inset-bottom)) + 64px);
      transform: translateX(-50%);
      background: rgba(168, 68, 44, 0.92);
      color: #fff;
      font: 500 14px var(--sans);
      padding: 9px 16px;
      border-radius: 18px;
      white-space: nowrap;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
      animation: toast 2.4s cubic-bezier(0.2, 0.9, 0.3, 1.2) forwards;
    }
    @keyframes toast {
      0% { opacity: 0; transform: translate(-50%, 14px) scale(0.92); }
      10% { opacity: 1; transform: translate(-50%, 0) scale(1); }
      14% { transform: translate(-50%, 0) rotate(-1.5deg); }
      18% { transform: translate(-50%, 0) rotate(1.2deg); }
      22% { transform: translate(-50%, 0) rotate(0); }
      88% { opacity: 1; transform: translate(-50%, 0); }
      100% { opacity: 0; transform: translate(-50%, 8px); }
    }
    .tempo {
      pointer-events: none;
      align-self: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 5px;
      padding: 7px 8px;
      border-radius: 14px;
      background: rgba(30, 27, 24, 0.55);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      border: 1px solid rgba(240, 232, 216, 0.12);
      transition: opacity 0.4s, border-color 0.3s;
      min-width: 84px;
    }
    .tempo.rush {
      animation: shake 0.45s ease-in-out infinite;
      border-color: rgba(217, 87, 59, 0.6);
    }
    @keyframes shake {
      0%, 100% { transform: translateX(0); }
      25% { transform: translateX(-2px) rotate(-1deg); }
      75% { transform: translateX(2px) rotate(1deg); }
    }
    .tempo .t {
      font-size: 11px;
      letter-spacing: 0.08em;
      white-space: nowrap;
      transition: color 0.3s;
    }
    .tempo .track {
      width: 70px;
      height: 5px;
      border-radius: 3px;
      background: rgba(240, 232, 216, 0.16);
      overflow: hidden;
    }
    .tempo .lvl {
      height: 100%;
      border-radius: 3px;
      transition: width 0.18s ease-out, background 0.3s;
    }
    svg {
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .music-backdrop {
      position: absolute;
      inset: 0;
      pointer-events: auto;
    }
    .music-pop {
      position: absolute;
      right: 12px;
      bottom: calc(max(16px, env(safe-area-inset-bottom)) + 56px);
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 4px 14px;
      border-radius: 22px;
      background: rgba(30, 27, 24, 0.72);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      border: 1px solid rgba(240, 232, 216, 0.18);
      font-size: 12px;
      letter-spacing: 0.08em;
      animation: pop 0.28s cubic-bezier(0.2, 1.3, 0.4, 1) both;
      transform-origin: bottom right;
    }
    @keyframes pop {
      from { opacity: 0; transform: translateY(8px) scale(0.92); }
    }
    .music-pop input {
      width: 150px;
      height: 40px;
      margin: 0;
      accent-color: #d9c9a3;
      cursor: pointer;
    }
    .music-pop .val {
      min-width: 2.6em;
      text-align: right;
      font-variant-numeric: tabular-nums;
      opacity: 0.8;
    }
    button.on {
      border-color: rgba(240, 232, 216, 0.45);
      background: rgba(60, 52, 44, 0.75);
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
    }
  `;

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  protected willUpdate() {
    const s = this.state;
    if (!s) return;
    if (s.round !== this.lastRound) {
      this.lastRound = s.round;
      this.lastQuarter = 0;
    }
    const q = Math.floor(s.progress * 4 + 1e-6);
    if (q > this.lastQuarter && q >= 1 && q <= 3) {
      this.milestone = q * 25;
      this.milestoneKey++;
    }
    this.lastQuarter = Math.max(this.lastQuarter, q);
  }

  private renderTempo(s: HudState) {
    const rush = 1 - s.calm;
    // vier Stufen: ruhig → zügig → schnell → zu schnell
    const label = s.calm > 0.85 ? "ruhig" : s.calm > 0.6 ? "zügig" : s.calm > 0.4 ? "schnell" : "zu schnell!";
    const hue = 95 - rush * 85;
    const color = `hsl(${hue} 45% ${52 + rush * 4}%)`;
    return html`<div class="tempo ${s.raking && s.calm < 0.4 ? "rush" : ""}" style="opacity:${s.raking ? 1 : 0.45}" aria-live="polite">
      <span class="t" style="color:${s.calm > 0.5 ? "var(--paper)" : color}">Tempo · ${label}</span>
      <div class="track"><div class="lvl" style="width:${Math.max(6, rush * 100)}%;background:${color}"></div></div>
    </div>`;
  }

  render() {
    const s = this.state;
    if (!s) return nothing;
    const pct = Math.floor(s.progress * 1000) / 10;
    const playing = s.phase === "playing" || s.phase === "finishing";
    const quotes: Record<number, string> = { 25: "Ein Viertel ist still", 50: "Die Hälfte geharkt", 75: "Fast vollendet" };
    return html`
      <div class="top">
        <div class="stats">
          <div class="stat">
            <div class="label">Zeit</div>
            <div class="value">${fmtTime(s.time)}</div>
          </div>
          <div class="stat">
            <div class="label">Punkte</div>
            <div class="value"><zen-count .value=${s.points} .pop=${100}></zen-count></div>
          </div>
          <div class="stat">
            <div class="label">Becken</div>
            <div class="value"><zen-count .value=${s.basins} .pop=${1}></zen-count></div>
          </div>
        </div>
        <div class="progress">
          <span class="level">${dayIcon(s.daytimeId)} Runde ${s.round} · ${s.daytime}</span>
          ${this.milestone
            ? keyed(this.milestoneKey, html`<div class="bar glow"><div class="fill" style="width:${pct}%"></div></div>`)
            : html`<div class="bar"><div class="fill" style="width:${pct}%"></div></div>`}
          <span class="pct">${pct.toLocaleString("de-DE", { minimumFractionDigits: 1 })} %</span>
        </div>
      </div>
      ${this.milestone && playing
        ? keyed(this.milestoneKey, html`<div class="milestone" @animationend=${() => (this.milestone = 0)}>${quotes[this.milestone]}</div>`)
        : nothing}
      ${playing && this.musicOpen
        ? html`<div class="music-backdrop" @pointerdown=${() => (this.musicOpen = false)}></div>`
        : nothing}
      ${playing
        ? html`<div class="bottom">
            <div class="group">
              <button
                class="round"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "translateY(0)" }, { transform: "translateY(-5px)" }, { transform: "translateY(0)" }], 360);
                  this.emit("zen-home");
                }}
                aria-label="Home"
              >
                <svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-5h4v5" /></svg>
              </button>
              <button
                class="round"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "scaleY(1)" }, { transform: "scaleY(0.1)" }, { transform: "scaleY(1)" }], 300);
                  this.emit("zen-hint");
                }}
                aria-label="Hinweis: unfertige Stellen zeigen"
              >
                <svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
              </button>
              <button
                class="round"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "rotate(0)" }, { transform: "rotate(-90deg)" }]);
                  this.emit("zen-rotate", -1);
                }}
                aria-label="Kamera nach links drehen"
              >
                <svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 3v5h5" /></svg>
              </button>
            </div>
            ${this.renderTempo(s)}
            <div class="group">
              <button
                class="round"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "rotate(0)" }, { transform: "rotate(90deg)" }]);
                  this.emit("zen-rotate", 1);
                }}
                aria-label="Kamera nach rechts drehen"
              >
                <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v5h-5" /></svg>
              </button>
              <button
                class="round ${this.musicOpen ? "on" : ""}"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "translateY(0)" }, { transform: "translateY(-4px) rotate(-8deg)" }, { transform: "translateY(0)" }], 380);
                  this.musicOpen = !this.musicOpen;
                }}
                aria-label="Musiklautstärke"
                aria-expanded=${this.musicOpen ? "true" : "false"}
              >
                <svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>
              </button>
              <button
                class="round"
                @click=${(e: Event) => {
                  wiggle(e, [{ transform: "rotate(0)" }, { transform: "rotate(-12deg)" }, { transform: "rotate(10deg)" }, { transform: "rotate(0)" }], 380);
                  this.emit("zen-mute");
                }}
                aria-label=${s.muted ? "Ton an" : "Ton aus"}
              >
                ${s.muted
                  ? html`<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m23 9-6 6M17 9l6 6" /></svg>`
                  : html`<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" /></svg>`}
              </button>
            </div>
          </div>`
        : nothing}
      ${playing && this.musicOpen
        ? html`<label class="music-pop">
              Musik
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                .value=${String(s.musicVolume)}
                @input=${(e: Event) => this.emit("zen-music-volume", Number((e.target as HTMLInputElement).value))}
              />
              <span class="val">${Math.round(s.musicVolume * 100)} %</span>
            </label>`
        : nothing}
      ${s.toast ? html`<div class="toast" role="status">${s.toast}</div>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-hud": ZenHud;
  }
}
