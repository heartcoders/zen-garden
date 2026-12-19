import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";

export interface PhotoView {
  id: number;
  round: number;
  url: string;
}

/** Vollbild-Ansicht eines Fotos mit Teilen/Speichern und Löschen */
@customElement("zen-photo")
export class ZenPhoto extends LitElement {
  @property({ attribute: false }) photo: PhotoView | null = null;
  @property() note: string | null = null;
  @state() private confirmDelete = false;

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      background: rgba(14, 12, 10, 0.94);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 18px;
      padding: max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom));
      box-sizing: border-box;
      font-family: var(--sans);
      color: var(--paper);
      animation: fade 0.3s ease both;
      z-index: 5;
    }
    :host([hidden]) {
      display: none;
    }
    @keyframes fade {
      from { opacity: 0; }
    }
    img {
      max-width: 100%;
      max-height: calc(100% - 150px);
      object-fit: contain;
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
      transform: rotate(-1.2deg);
      animation: show 0.55s cubic-bezier(0.2, 1.1, 0.3, 1) both;
      -webkit-touch-callout: default;
      user-select: auto;
    }
    @keyframes show {
      from { opacity: 0; transform: rotate(-7deg) scale(0.85) translateY(20px); }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
    }
    button {
      transition: transform 0.2s cubic-bezier(0.3, 1.8, 0.5, 1);
    }
    button:active {
      transform: scale(0.93);
    }
    .row {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      justify-content: center;
    }
    button {
      min-height: 46px;
      padding: 0 20px;
      border-radius: 23px;
      border: 1px solid rgba(243, 236, 223, 0.25);
      background: rgba(243, 236, 223, 0.08);
      color: var(--paper);
      font: 500 15px var(--sans);
      cursor: pointer;
    }
    button.main {
      background: var(--accent);
      border-color: transparent;
      color: #fff;
    }
    .note {
      font-size: 13px;
      color: rgba(243, 236, 223, 0.7);
      text-align: center;
      max-width: 320px;
    }
  `;

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  private onDelete = () => {
    if (!this.confirmDelete) {
      this.confirmDelete = true;
      setTimeout(() => (this.confirmDelete = false), 3000);
      return;
    }
    this.confirmDelete = false;
    this.emit("zen-delete-photo", this.photo?.id);
  };

  render() {
    const p = this.photo;
    if (!p) return nothing;
    return html`
      <img src=${p.url} alt="Becken aus Runde ${p.round}" />
      <div class="row">
        <button class="main" @click=${() => this.emit("zen-share-photo", p.id)}>Teilen / Speichern</button>
        <button @click=${this.onDelete}>${this.confirmDelete ? "Wirklich löschen?" : "Löschen"}</button>
        <button @click=${() => this.emit("zen-close-photo")}>Schließen</button>
      </div>
      ${this.note ? html`<div class="note" role="status">${this.note}</div>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-photo": ZenPhoto;
  }
}
