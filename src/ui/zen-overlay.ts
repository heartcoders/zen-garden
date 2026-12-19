import { LitElement, html, css, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { RoundResult } from "../game/game";
import { fmtNumber, fmtTimePrecise, fmtTime } from "./format";
import "./zen-count";
import { keyed } from "lit/directives/keyed.js";

export type OverlayMode = "complete" | null;

@customElement("zen-overlay")
export class ZenOverlay extends LitElement {
  @property() mode: OverlayMode = null;
  @property({ attribute: false }) result: RoundResult | null = null;
  @property() photoUrl: string | null = null;

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      padding: 24px;
      box-sizing: border-box;
      background: radial-gradient(ellipse at center, rgba(28, 25, 22, 0.35), rgba(28, 25, 22, 0.75));
      animation: fade 0.5s ease both;
      font-family: var(--sans);
    }
    :host([hidden]) {
      display: none;
    }
    @keyframes fade {
      from { opacity: 0; }
    }
    @keyframes rise {
      from { opacity: 0; transform: translateY(16px); }
    }
    .card {
      width: min(380px, 100%);
      background: var(--paper);
      color: var(--ink);
      border-radius: 20px;
      padding: 28px 24px 22px;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
      text-align: center;
      animation: rise 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) both;
      animation-delay: 0.1s;
    }
    button.photo {
      display: block;
      margin: -6px auto 12px;
      padding: 0;
      border: 0;
      background: none;
      cursor: pointer;
      transform: rotate(-2deg);
      animation: develop 1.2s ease both;
    }
    button.photo img {
      display: block;
      width: 150px;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.35);
    }
    @keyframes develop {
      from { opacity: 0; filter: brightness(2.2) saturate(0.2); transform: rotate(-6deg) scale(0.9); }
    }
    .enso {
      width: 64px;
      height: 64px;
      margin: 0 auto 8px;
      display: block;
    }
    h1 {
      font: 400 34px/1.1 var(--serif);
      margin: 0 0 6px;
      letter-spacing: 0.02em;
    }
    h2 {
      font: 400 28px/1.15 var(--serif);
      margin: 0 0 4px;
    }
    p {
      margin: 0 0 18px;
      font-size: 15px;
      line-height: 1.45;
      color: #5c554b;
    }
    .rows {
      margin: 18px 0 16px;
      text-align: left;
      border-top: 1px solid #e2d8c4;
    }
    .row {
      animation: row 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.1) both;
      animation-delay: calc(var(--i, 0) * 110ms + 350ms);
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding: 9px 2px;
      border-bottom: 1px solid #e2d8c4;
      font-size: 15px;
      font-variant-numeric: tabular-nums;
    }
    .row small {
      color: #8a8172;
      font-size: 12px;
      margin-left: 6px;
    }
    .row.total {
      font-weight: 600;
      font-size: 17px;
      border-bottom: none;
    }
    @keyframes row {
      from { opacity: 0; transform: translateX(-10px); }
    }
    .badge {
      animation: stamp 0.5s cubic-bezier(0.3, 1.9, 0.5, 1) 0.9s both;
      display: inline-block;
      background: var(--accent);
      color: #fff;
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 2px 7px;
      border-radius: 6px;
      margin-left: 6px;
      vertical-align: 2px;
    }
    .summary {
      font-size: 13px;
      color: #7a7265;
      margin-bottom: 18px;
    }
    button.primary {
      width: 100%;
      height: 54px;
      border: 0;
      border-radius: 27px;
      background: var(--accent);
      color: #fff;
      font: 600 17px var(--sans);
      letter-spacing: 0.02em;
      cursor: pointer;
      box-shadow: 0 6px 18px rgba(165, 62, 40, 0.35);
    }
    @keyframes stamp {
      from { opacity: 0; transform: scale(2) rotate(-12deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
    }
    button.primary {
      transition: transform 0.22s cubic-bezier(0.3, 1.8, 0.5, 1), filter 0.2s;
    }
    button.primary:hover {
      filter: brightness(1.08);
    }
    button.primary:active {
      transform: scale(0.98);
    }
    button.link {
      margin-top: 14px;
      background: none;
      border: 0;
      color: #8a8172;
      font: 13px var(--sans);
      text-decoration: underline;
      cursor: pointer;
    }
    .how {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
      margin: 0 0 20px;
      font-size: 13px;
      color: #6d6558;
    }
    .how span {
      background: #ece3d1;
      border-radius: 999px;
      padding: 5px 10px;
      white-space: nowrap;
    }
  `;

  private emit(name: string) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true }));
  }

  private enso() {
    return html`<svg class="enso" viewBox="0 0 64 64" aria-hidden="true">
      <path
        d="M47 13.5A24 24 0 1 0 54 26"
        fill="none"
        stroke="#2b2824"
        stroke-width="5"
        stroke-linecap="round"
      />
    </svg>`;
  }

  private renderComplete() {
    const r = this.result;
    if (!r) return nothing;
    return html`<div class="card">
      ${this.photoUrl
        ? html`<button class="photo" @click=${() => this.emit("zen-open-last-photo")} aria-label="Foto ansehen">
            <img src=${this.photoUrl} alt="Foto des fertigen Beckens" />
          </button>`
        : html`${this.enso()}`}
      <h2>Runde ${r.round} geschafft</h2>
      <p>${this.photoUrl ? "Foto im Album gespeichert." : "Der Sand liegt still."}</p>
      <div class="rows">
        <div class="row" style="--i:0">
          <span>Zeit</span>
          <span>${fmtTimePrecise(r.time)}${r.newBest ? html`<span class="badge">Bestzeit</span>` : nothing}</span>
        </div>
        <div class="row" style="--i:1"><span>Fläche</span><span>+${fmtNumber(r.areaPoints)}</span></div>
        <div class="row" style="--i:2">
          <span>Zeitbonus<small>Ziel ${fmtTime(r.par)}</small></span>
          <span>+${fmtNumber(r.timeBonus)}</span>
        </div>
        <div class="row" style="--i:3"><span>Runden‑Bonus</span><span>+${fmtNumber(r.roundBonus)}</span></div>
        ${r.knocks > 0
          ? html`<div class="row" style="--i:4"><span>Umgestoßen<small>${r.knocks}× Steinturm</small></span><span>−${fmtNumber(r.penalty)}</span></div>`
          : nothing}
        <div class="row total" style="--i:5"><span>Summe</span><span>${keyed(r.round, html`<zen-count .from=${0} .value=${r.total} .duration=${1200} prefix="+"></zen-count>`)}</span></div>
      </div>
      <div class="summary">Gesamt ${fmtNumber(r.totalPoints)} Punkte · ${fmtNumber(r.basins)} Becken</div>
      <button class="primary" @click=${() => this.emit("zen-next")}>Nächste Runde</button>
      <button class="link" @click=${() => this.emit("zen-home")}>Zum Home‑Bildschirm</button>
    </div>`;
  }

  render() {
    if (this.mode === "complete") return this.renderComplete();
    return nothing;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-overlay": ZenOverlay;
  }
}
