/** Tageszeiten: jede Runde rückt der Tag weiter (Morgen → Mittag → Abend → Nacht → …) */

export type DayTimeId = "morgen" | "mittag" | "abend" | "nacht";
type RGB = [number, number, number];

export interface DayTime {
  id: DayTimeId;
  label: string;
  /** Sonnen-/Mondhöhe in Grad und seitlicher Einfallswinkel (rad) */
  sunEl: number;
  sunSide: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  envZenith: RGB;
  envHorizon: RGB;
  envGround: RGB;
  /** Helligkeit des Sonnen-/Mondhofs in der Umgebung */
  envSun: number;
  envIntensity: number;
  exposure: number;
  background: number;
  beamColor: RGB;
  beamIntensity: number;
  dust: number;
  /** Farbe und Helligkeit des Gartens vor dem Fenster */
  outside: RGB;
  paperEmissive: RGB;
  paperIntensity: number;
  lantern: boolean;
}

export const DAYTIMES: DayTime[] = [
  {
    id: "morgen",
    label: "Morgen",
    sunEl: 24,
    sunSide: -0.55,
    sunColor: 0xffd9a8,
    sunIntensity: 3.6,
    hemiSky: 0xfff1dc,
    hemiGround: 0x8a7758,
    hemiIntensity: 0.65,
    envZenith: [0.85, 0.84, 0.8],
    envHorizon: [1.0, 0.93, 0.8],
    envGround: [0.55, 0.47, 0.34],
    envSun: 0.5,
    envIntensity: 0.45,
    exposure: 0.95,
    background: 0x1b1c1e,
    beamColor: [1.0, 0.86, 0.6],
    beamIntensity: 0.4,
    dust: 1.1,
    outside: [2.6, 2.45, 2.0],
    paperEmissive: [1.0, 0.92, 0.76],
    paperIntensity: 1.3,
    lantern: false,
  },
  {
    id: "mittag",
    label: "Mittag",
    sunEl: 52,
    sunSide: 0.15,
    sunColor: 0xfff6ea,
    sunIntensity: 3.6,
    hemiSky: 0xfff8ee,
    hemiGround: 0x75644f,
    hemiIntensity: 0.75,
    envZenith: [0.85, 0.88, 0.9],
    envHorizon: [1.0, 0.98, 0.94],
    envGround: [0.55, 0.47, 0.36],
    envSun: 0.7,
    envIntensity: 0.5,
    exposure: 0.9,
    background: 0x221f1b,
    beamColor: [1.0, 0.97, 0.9],
    beamIntensity: 0.18,
    dust: 0.6,
    outside: [2.8, 2.8, 2.7],
    paperEmissive: [1.0, 0.97, 0.9],
    paperIntensity: 1.0,
    lantern: false,
  },
  {
    id: "abend",
    label: "Abend",
    sunEl: 27,
    sunSide: 0.42,
    sunColor: 0xffd7a3,
    sunIntensity: 3.4,
    hemiSky: 0xfff3e2,
    hemiGround: 0x6b5640,
    hemiIntensity: 0.55,
    envZenith: [0.78, 0.82, 0.86],
    envHorizon: [0.98, 0.95, 0.89],
    envGround: [0.5, 0.44, 0.36],
    envSun: 0.6,
    envIntensity: 0.45,
    exposure: 0.95,
    background: 0x1e1b18,
    beamColor: [1.0, 0.82, 0.55],
    beamIntensity: 0.32,
    dust: 0.9,
    outside: [2.5, 2.25, 1.9],
    paperEmissive: [1.0, 0.9, 0.74],
    paperIntensity: 0.85,
    lantern: false,
  },
  {
    id: "nacht",
    label: "Nacht",
    sunEl: 38,
    sunSide: 0.08,
    sunColor: 0xb9c8ff,
    sunIntensity: 2.3,
    hemiSky: 0x6f82b8,
    hemiGround: 0x3a3028,
    hemiIntensity: 1.0,
    envZenith: [0.2, 0.25, 0.42],
    envHorizon: [0.28, 0.31, 0.42],
    envGround: [0.16, 0.13, 0.1],
    envSun: 0.25,
    envIntensity: 0.85,
    exposure: 1.3,
    background: 0x12141c,
    beamColor: [0.55, 0.65, 1.0],
    beamIntensity: 0.2,
    dust: 0.45,
    outside: [0.09, 0.12, 0.24],
    paperEmissive: [0.36, 0.42, 0.6],
    paperIntensity: 0.4,
    lantern: true,
  },
];

export function dayTimeFor(round: number): DayTime {
  return DAYTIMES[(Math.max(1, round) - 1) % DAYTIMES.length]!;
}
