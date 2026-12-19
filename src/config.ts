/**
 * Adresse, die unten auf jedem Foto steht.
 * Leer lassen = automatisch: Domain der Seite (z. B. „zen-garten.de“),
 * im Claude-Artifact dessen Link.
 */
export const PHOTO_URL = "";

/** Link dieses Spiels als Claude-Artifact */
export const ARTIFACT_URL = "claude.ai/artifact/1DJnD4GX1wwADaY4aGVY3f";

export function siteUrl(): string {
  if (PHOTO_URL) return PHOTO_URL;
  const inClaude = !!(window as unknown as { claude?: { use?: unknown } }).claude?.use;
  const host = location.host;
  if (inClaude || !host || /claude\.ai$|claudeusercontent\.com$|anthropic\.com$/.test(host)) return ARTIFACT_URL;
  const path = location.pathname.replace(/index\.html$/, "").replace(/\/$/, "");
  return host + path;
}
