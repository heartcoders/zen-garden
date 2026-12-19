import { LitElement, html, css } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { fmtNumber } from "./format";

const reduced = () => {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

/**
 * Zahl, die zu ihrem neuen Wert hochzählt und bei größeren Sprüngen kurz „aufploppt“.
 * from: Startwert beim ersten Anzeigen (z. B. 0 für Count-up auf dem Home-Bildschirm).
 */
@customElement("zen-count")
export class ZenCount extends LitElement {
  @property({ type: Number }) value = 0;
  @property({ type: Number }) from: number | null = null;
  @property({ type: Number }) duration = 700;
  /** ab dieser Änderung gibt es einen kleinen Hüpfer */
  @property({ type: Number }) pop = 50;
  @property() prefix = "";
  @state() private shown = 0;
  @state() private popping = false;
  private raf = 0;
  private started = false;

  static styles = css`
    :host {
      display: inline-block;
      font-variant-numeric: tabular-nums;
    }
    span {
      display: inline-block;
      transform-origin: 50% 70%;
    }
    span.pop {
      animation: pop 0.42s cubic-bezier(0.3, 1.8, 0.5, 1);
    }
    @keyframes pop {
      0% { transform: scale(1); }
      35% { transform: scale(1.14); color: #fff6d8; text-shadow: 0 0 12px rgba(255, 220, 150, 0.55); }
      100% { transform: scale(1); }
    }
    @media (prefers-reduced-motion: reduce) {
      span.pop { animation: none; }
    }
  `;

  protected willUpdate(changed: Map<string, unknown>) {
    if (!changed.has("value")) return;
    const target = this.value;
    if (!this.started) {
      this.started = true;
      this.shown = this.from ?? target;
      if (this.from === null) return;
    }
    const start = this.shown;
    if (start === target) return;
    if (Math.abs(target - start) >= this.pop && target > start) {
      this.popping = false;
      requestAnimationFrame(() => (this.popping = true));
      setTimeout(() => (this.popping = false), 450);
    }
    if (reduced()) {
      this.shown = target;
      return;
    }
    cancelAnimationFrame(this.raf);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / this.duration);
      const e = 1 - Math.pow(1 - k, 3);
      this.shown = start + (target - start) * e;
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    cancelAnimationFrame(this.raf);
  }

  render() {
    return html`<span class=${this.popping ? "pop" : ""}>${this.prefix}${fmtNumber(this.shown)}</span>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-count": ZenCount;
  }
}
