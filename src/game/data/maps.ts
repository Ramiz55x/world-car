// Map + surface definitions. Edit this file to tweak worlds, add new maps or retune surfaces.

export const S = {
  ASPHALT: 0,
  GRASS: 1,
  DIRT: 2,
  SAND: 3,
  SNOW: 4,
  ICE: 5,
  ROCK: 6,
  MUD: 7,
  WATER: 8,
} as const;
export const SURF_COUNT = 9;

export type DustKind = "none" | "dust" | "sand" | "snow" | "mud" | "water";

export interface SurfaceProps {
  id: number;
  name: { ar: string; en: string };
  /** grip with road tyres */
  mu: number;
  /** grip with off-road tyres */
  muOff: number;
  /** rolling resistance coefficient */
  roll: number;
  /** how deep tyres sink (m) */
  sink: number;
  /** slip peak widening (loose surfaces slide more progressively) */
  loose: number;
  /** micro bumpiness amplitude (m) */
  bump: number;
  dust: DustKind;
  /** tyre-mark colour (sRGB 0..1) */
  track: [number, number, number];
  trackAlpha: number;
  sound: "hard" | "gravel" | "soft" | "snow" | "water";
}

export const SURFACES: SurfaceProps[] = [
  { id: 0, name: { ar: "أسفلت", en: "Asphalt" }, mu: 1.08, muOff: 0.92, roll: 0.013, sink: 0, loose: 1.0, bump: 0.004, dust: "none", track: [0.02, 0.02, 0.02], trackAlpha: 0.6, sound: "hard" },
  { id: 1, name: { ar: "عشب", en: "Grass" }, mu: 0.66, muOff: 0.82, roll: 0.05, sink: 0.025, loose: 1.5, bump: 0.014, dust: "dust", track: [0.12, 0.17, 0.07], trackAlpha: 0.35, sound: "soft" },
  { id: 2, name: { ar: "تراب", en: "Dirt" }, mu: 0.76, muOff: 0.92, roll: 0.035, sink: 0.03, loose: 1.6, bump: 0.03, dust: "dust", track: [0.2, 0.14, 0.09], trackAlpha: 0.45, sound: "gravel" },
  { id: 3, name: { ar: "رمل", en: "Sand" }, mu: 0.52, muOff: 0.7, roll: 0.125, sink: 0.07, loose: 2.0, bump: 0.014, dust: "sand", track: [0.55, 0.45, 0.28], trackAlpha: 0.5, sound: "soft" },
  { id: 4, name: { ar: "ثلج", en: "Snow" }, mu: 0.3, muOff: 0.52, roll: 0.08, sink: 0.09, loose: 1.9, bump: 0.01, dust: "snow", track: [0.58, 0.64, 0.74], trackAlpha: 0.55, sound: "snow" },
  { id: 5, name: { ar: "جليد", en: "Ice" }, mu: 0.095, muOff: 0.15, roll: 0.01, sink: 0, loose: 1.3, bump: 0.003, dust: "none", track: [0.6, 0.7, 0.8], trackAlpha: 0.1, sound: "hard" },
  { id: 6, name: { ar: "صخور", en: "Rock" }, mu: 0.88, muOff: 0.92, roll: 0.026, sink: 0, loose: 1.1, bump: 0.04, dust: "dust", track: [0.2, 0.2, 0.2], trackAlpha: 0.15, sound: "gravel" },
  { id: 7, name: { ar: "طين", en: "Mud" }, mu: 0.4, muOff: 0.65, roll: 0.115, sink: 0.1, loose: 1.9, bump: 0.03, dust: "mud", track: [0.1, 0.07, 0.04], trackAlpha: 0.65, sound: "soft" },
  { id: 8, name: { ar: "ماء", en: "Water" }, mu: 0.14, muOff: 0.2, roll: 0.28, sink: 0, loose: 1.5, bump: 0, dust: "water", track: [0, 0, 0], trackAlpha: 0, sound: "water" },
];

export interface LakeDef {
  x: number;
  z: number;
  rx: number;
  rz: number;
  /** water / ice surface elevation (m) */
  level: number;
  depth: number;
  frozen: boolean;
  seed: number;
}

export type MapId = "temperate" | "desert" | "snow";

export interface MapDef {
  id: MapId;
  name: { ar: string; en: string };
  desc: { ar: string; en: string };
  /** square map width (m) */
  size: number;
  seed: number;
  lakes: LakeDef[];
  settlements: number;
  /** two tints per surface, used for vertex colour variation (hex sRGB) */
  palette: Record<number, [number, number]>;
  fogColor: number;
  fogDensity: number;
  defaultHour: number;
  weather: "clear" | "snow";
  cloudCover: number;
  treeDensity: number;
  /** CSS gradient for menu cards */
  gradient: string;
  stats: { size: string; terrain: { ar: string; en: string }; grip: { ar: string; en: string } };
}

const lakeSeed = (n: number) => n * 7919 + 13;

export const MAPS: MapDef[] = [
  {
    id: "temperate",
    name: { ar: "الوادي المعتدل", en: "Emerald Valley" },
    desc: {
      ar: "تلال خضراء، غابات كثيفة، بحيرة صافية وجبال شاهقة. طرق أسفلتية تربط القرى.",
      en: "Rolling green hills, dense forests, a clear lake and towering mountains. Paved roads link the villages.",
    },
    size: 8192,
    seed: 1337,
    lakes: [
      { x: 2350, z: -1700, rx: 520, rz: 360, level: 9, depth: 7, frozen: false, seed: lakeSeed(1) },
      { x: -2600, z: 1900, rx: 360, rz: 300, level: 14, depth: 5, frozen: false, seed: lakeSeed(2) },
    ],
    settlements: 4,
    palette: {
      0: [0x3c3c40, 0x47474b],
      1: [0x3f6b2a, 0x56803a],
      2: [0x7a5c3b, 0x8c6c46],
      3: [0xc8b484, 0xd6c394],
      4: [0xf2f6fa, 0xe4eaf0],
      5: [0xbfd9e6, 0xd2e8f2],
      6: [0x6e6a64, 0x857f77],
      7: [0x4a3a28, 0x3c2f20],
      8: [0x244a5c, 0x2a5668],
    },
    fogColor: 0xb7cde0,
    fogDensity: 0.00022,
    defaultHour: 10,
    weather: "clear",
    cloudCover: 0.5,
    treeDensity: 1,
    gradient: "linear-gradient(160deg,#9fd3ff 0%,#6fb36a 45%,#2f6b2a 100%)",
    stats: {
      size: "8 × 8 km",
      terrain: { ar: "تلال وغابات", en: "Hills & forests" },
      grip: { ar: "متوسط", en: "Medium" },
    },
  },
  {
    id: "desert",
    name: { ar: "الصحراء الكبرى", en: "Great Dunes" },
    desc: {
      ar: "كثبان رملية لا نهائية، هضاب صخرية، واحة ومنحدرات حادة. الرمال العميقة تختبر قوة سيارتك.",
      en: "Endless sand dunes, rocky mesas, a hidden oasis and steep slopes. Deep sand tests your machine.",
    },
    size: 8192,
    seed: 2024,
    lakes: [
      { x: -2300, z: -2000, rx: 330, rz: 230, level: 6, depth: 4.5, frozen: false, seed: lakeSeed(3) },
    ],
    settlements: 3,
    palette: {
      0: [0x3e3e42, 0x4a4a4e],
      1: [0x5d7a34, 0x71903f],
      2: [0x9a7448, 0xb08656],
      3: [0xd9b673, 0xe6c88a],
      4: [0xf0f0f0, 0xe0e0e0],
      5: [0xbfd9e6, 0xd2e8f2],
      6: [0x9b5f3c, 0xb27148],
      7: [0x5b4a34, 0x4a3b28],
      8: [0x2d6a75, 0x347a86],
    },
    fogColor: 0xe6cfa5,
    fogDensity: 0.00026,
    defaultHour: 13,
    weather: "clear",
    cloudCover: 0.12,
    treeDensity: 0.7,
    gradient: "linear-gradient(160deg,#ffd9a0 0%,#e7b361 45%,#b4742f 100%)",
    stats: {
      size: "8 × 8 km",
      terrain: { ar: "كثبان وهضاب", en: "Dunes & mesas" },
      grip: { ar: "منخفض (رمل)", en: "Low (sand)" },
    },
  },
  {
    id: "snow",
    name: { ar: "القمم الجليدية", en: "Frozen Peaks" },
    desc: {
      ar: "جبال مغطاة بالثلوج، غابات صنوبر، وبحيرة متجمدة ضخمة تختبر تحكمك بالانزلاق.",
      en: "Snow-covered mountains, pine forests and a huge frozen lake that tests your slide control.",
    },
    size: 8192,
    seed: 777,
    lakes: [
      { x: 1900, z: 2200, rx: 780, rz: 520, level: 18, depth: 6, frozen: true, seed: lakeSeed(4) },
      { x: -2500, z: -1800, rx: 320, rz: 250, level: 30, depth: 4, frozen: true, seed: lakeSeed(5) },
    ],
    settlements: 3,
    palette: {
      0: [0x3a3c40, 0x45474b],
      1: [0x4f6a3c, 0x5d7a46],
      2: [0x6b5a48, 0x7a6850],
      3: [0xc8bfa8, 0xd8cfb8],
      4: [0xf4f8fc, 0xe2eaf2],
      5: [0xaed0e2, 0xc4e2f0],
      6: [0x5e6068, 0x72747c],
      7: [0x4a3d30, 0x3d3228],
      8: [0x1f4558, 0x25566a],
    },
    fogColor: 0xc9d8e6,
    fogDensity: 0.0003,
    defaultHour: 11,
    weather: "snow",
    cloudCover: 0.75,
    treeDensity: 1,
    gradient: "linear-gradient(160deg,#dff1ff 0%,#a9c9e4 45%,#5d84ab 100%)",
    stats: {
      size: "8 × 8 km",
      terrain: { ar: "جبال وجليد", en: "Mountains & ice" },
      grip: { ar: "منخفض جداً", en: "Very low" },
    },
  },
];

export const getMap = (id: string): MapDef => MAPS.find((m) => m.id === id) ?? MAPS[0];
