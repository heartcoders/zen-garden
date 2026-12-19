import { html, svg } from "lit";

/** Kleine Symbole für die Tageszeiten */
export function dayIcon(id: string) {
  const inner =
    id === "morgen"
      ? svg`<path d="M3 17h18" /><path d="M7 17a5 5 0 0 1 10 0" /><path d="M12 7V4M5.6 10.6 3.8 8.8M18.4 10.6l1.8-1.8" />`
      : id === "mittag"
        ? svg`<circle cx="12" cy="12" r="4" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />`
        : id === "abend"
          ? svg`<path d="M3 18h18" /><path d="M6 18a6 6 0 0 1 12 0" /><path d="M8 21h8" />`
          : svg`<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />`;
  return html`<svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round">${inner}</svg>`;
}
