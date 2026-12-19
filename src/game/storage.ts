export interface SaveData {
  /** Nächstes Level (1-basiert) */
  level: number;
  /** Abgeschlossene Becken */
  basins: number;
  /** Gesamtpunkte */
  points: number;
  /** Bestzeit pro Level in Sekunden */
  best: Record<number, number>;
  /** Spieler-Salz für die prozedurale Generierung */
  salt: number;
  muted: boolean;
  /** Musiklautstärke 0..1 */
  musicVolume: number;
}

const KEY = "zen-garden-save-v1";

export function loadSave(): SaveData {
  const fresh: SaveData = {
    level: 1,
    basins: 0,
    points: 0,
    best: {},
    salt: Math.floor(Math.random() * 1e9),
    muted: false,
    musicVolume: 0.5,
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh;
    return { ...fresh, ...JSON.parse(raw) };
  } catch {
    return fresh;
  }
}

export function writeSave(data: SaveData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* Speicher nicht verfügbar – Spiel läuft trotzdem */
  }
}

export function levelSeed(salt: number, level: number): number {
  let h = (salt ^ Math.imul(level, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
