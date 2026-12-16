// Vehicle catalogue. Every number here feeds the physics model and the procedural body builder.
// Forward axis of the model is -Z (three.js convention). Profiles use t in [0,1]: 0 = rear bumper, 1 = nose.

export type Drive = "RWD" | "FWD" | "AWD";
export type Extra =
  | "wing"
  | "spoiler"
  | "scoop"
  | "lightbar"
  | "bullbar"
  | "roofrack"
  | "snorkel"
  | "exhaust"
  | "flares"
  | "bedrollbar"
  | "cage";

export interface BodySpec {
  width: number;
  bottom: number;
  /** lower shell top profile [t, y] */
  top: [number, number][];
  /** cabin roof profile [t, y]; first/last point sit on the belt line */
  roof: [number, number][] | null;
  cabinW: number;
  /** side-glass pillar paint zones [t0, t1] */
  pillars: [number, number][];
  /** cargo bed liner zone */
  bed?: [number, number];
  /** hood zone: [windshield base t, nose t] */
  hood: [number, number];
  capF: number;
  capR: number;
  /** superellipse exponent of the shell cross-section (higher = boxier) */
  n: number;
  arch: boolean;
  /** fraction of shell height painted black as lower cladding */
  cladding: number;
  extras: Extra[];
  /** sits above chassis with visible axle (monster / offroad) */
  solidAxle?: boolean;
  /** seat position t */
  seatT: number;
}

export interface CarSpec {
  id: string;
  name: string;
  cls: { ar: string; en: string };
  tagline: { ar: string; en: string };
  mass: number;
  wheelbase: number;
  ovF: number;
  ovR: number;
  trackF: number;
  trackR: number;
  wheelRadius: number;
  wheelWidth: number;
  comY: number;
  /** COM forward shift from wheelbase centre (m, + = forward) */
  comZ: number;
  hp: number;
  idle: number;
  peakRpm: number;
  redline: number;
  gears: number[];
  reverse: number;
  finalDrive: number;
  drive: Drive;
  /** rear share of drive torque when AWD */
  awdRear: number;
  brake: number; // max total brake torque per axle-ish (Nm at wheel, front)
  brakeBias: number; // front share
  cdA: number;
  downforce: number; // N per (m/s)^2 total
  susp: { travel: number; stiff: number; damp: number; arb: number };
  steerMax: number;
  grip: number;
  offroad: number; // 0 = road tyres, 1 = mud-terrain
  durability: number;
  engine: { cyl: number; tone: number; turbo?: boolean };
  colors: number[];
  rating: { speed: number; accel: number; handling: number; offroad: number; durability: number };
  body: BodySpec;
  tire: { tread: boolean; spokes: number; rim: number };
  height: number;
}

export const CARS: CarSpec[] = [
  {
    id: "falcon",
    name: "Falcon GT",
    cls: { ar: "سيارة سباق", en: "Race Car" },
    tagline: { ar: "تثبيت هائل على الأسفلت وقوة أيروديناميكية", en: "Huge downforce and razor-sharp handling" },
    mass: 1250,
    wheelbase: 2.72,
    ovF: 0.95,
    ovR: 0.95,
    trackF: 1.66,
    trackR: 1.62,
    wheelRadius: 0.345,
    wheelWidth: 0.3,
    comY: 0.36,
    comZ: -0.1,
    hp: 560,
    idle: 1000,
    peakRpm: 6500,
    redline: 8600,
    gears: [3.2, 2.3, 1.75, 1.4, 1.15, 0.98],
    reverse: 3.1,
    finalDrive: 3.8,
    drive: "RWD",
    awdRear: 1,
    brake: 3200,
    brakeBias: 0.62,
    cdA: 0.66,
    downforce: 2.6,
    susp: { travel: 0.13, stiff: 1.7, damp: 0.42, arb: 0.9 },
    steerMax: 0.5,
    grip: 1.28,
    offroad: 0,
    durability: 0.85,
    engine: { cyl: 8, tone: 1.25 },
    colors: [0xd81e1e, 0x1a56db, 0xf5c400, 0xf2f2f2, 0x111111, 0x13a86b],
    rating: { speed: 9, accel: 8, handling: 10, offroad: 1, durability: 3 },
    body: {
      width: 1.94,
      bottom: 0.14,
      top: [[0, 0.7], [0.12, 0.78], [0.3, 0.74], [0.5, 0.7], [0.72, 0.66], [0.9, 0.54], [1, 0.42]],
      roof: [[0.38, 0.72], [0.46, 1.04], [0.62, 1.13], [0.7, 1.07], [0.76, 0.7]],
      cabinW: 0.74,
      pillars: [[0.49, 0.51]],
      hood: [0.72, 0.99],
      capF: 0.34,
      capR: 0.3,
      n: 3.6,
      arch: true,
      cladding: 0.22,
      extras: ["wing", "exhaust"],
      seatT: 0.55,
    },
    tire: { tread: false, spokes: 5, rim: 0.7 },
    height: 1.15,
  },
  {
    id: "phantom",
    name: "Phantom SC",
    cls: { ar: "سيارة خارقة", en: "Hypercar" },
    tagline: { ar: "٩٠٠ حصان بدفع رباعي وسرعة أسطورية", en: "900 hp, all-wheel drive, mythical top speed" },
    mass: 1380,
    wheelbase: 2.7,
    ovF: 0.98,
    ovR: 1.0,
    trackF: 1.7,
    trackR: 1.66,
    wheelRadius: 0.35,
    wheelWidth: 0.31,
    comY: 0.34,
    comZ: -0.12,
    hp: 920,
    idle: 1000,
    peakRpm: 7000,
    redline: 9000,
    gears: [3.3, 2.4, 1.85, 1.5, 1.25, 1.05, 0.9],
    reverse: 3.3,
    finalDrive: 3.9,
    drive: "AWD",
    awdRear: 0.62,
    brake: 3600,
    brakeBias: 0.6,
    cdA: 0.58,
    downforce: 2.2,
    susp: { travel: 0.12, stiff: 1.6, damp: 0.42, arb: 0.85 },
    steerMax: 0.48,
    grip: 1.32,
    offroad: 0,
    durability: 0.8,
    engine: { cyl: 10, tone: 1.4, turbo: true },
    colors: [0x111111, 0xff5a00, 0x8e24aa, 0xe8e8e8, 0x00b3a4, 0xc00020],
    rating: { speed: 10, accel: 10, handling: 9, offroad: 1, durability: 2 },
    body: {
      width: 2.0,
      bottom: 0.12,
      top: [[0, 0.78], [0.16, 0.84], [0.34, 0.76], [0.5, 0.68], [0.74, 0.6], [0.9, 0.46], [1, 0.34]],
      roof: [[0.34, 0.7], [0.44, 0.98], [0.56, 1.06], [0.68, 1.0], [0.76, 0.64]],
      cabinW: 0.7,
      pillars: [[0.46, 0.49]],
      hood: [0.76, 0.99],
      capF: 0.38,
      capR: 0.3,
      n: 3.2,
      arch: true,
      cladding: 0.2,
      extras: ["spoiler", "exhaust", "scoop"],
      seatT: 0.52,
    },
    tire: { tread: false, spokes: 10, rim: 0.72 },
    height: 1.08,
  },
  {
    id: "stallion",
    name: "Stallion V8",
    cls: { ar: "سيارة عضلية", en: "Muscle Car" },
    tagline: { ar: "عزم هائل ودفع خلفي يعشق الدرفت", en: "Massive torque, tail-happy rear drive" },
    mass: 1680,
    wheelbase: 2.82,
    ovF: 1.1,
    ovR: 1.0,
    trackF: 1.6,
    trackR: 1.62,
    wheelRadius: 0.36,
    wheelWidth: 0.285,
    comY: 0.5,
    comZ: 0.1,
    hp: 520,
    idle: 800,
    peakRpm: 4600,
    redline: 6800,
    gears: [3.2, 2.1, 1.5, 1.2, 1.0],
    reverse: 3.2,
    finalDrive: 3.7,
    drive: "RWD",
    awdRear: 1,
    brake: 2800,
    brakeBias: 0.62,
    cdA: 0.92,
    downforce: 0.4,
    susp: { travel: 0.17, stiff: 1.35, damp: 0.34, arb: 0.55 },
    steerMax: 0.55,
    grip: 1.0,
    offroad: 0.05,
    durability: 1.1,
    engine: { cyl: 8, tone: 0.85 },
    colors: [0x0b3d91, 0xc62828, 0x222222, 0xff8f00, 0xe0e0e0, 0x2e7d32],
    rating: { speed: 7, accel: 8, handling: 5, offroad: 2, durability: 5 },
    body: {
      width: 1.95,
      bottom: 0.17,
      top: [[0, 0.98], [0.1, 1.0], [0.28, 0.97], [0.45, 0.94], [0.7, 0.96], [0.9, 0.92], [1, 0.82]],
      roof: [[0.36, 0.97], [0.45, 1.3], [0.58, 1.36], [0.64, 1.3], [0.68, 0.96]],
      cabinW: 0.76,
      pillars: [[0.5, 0.53]],
      hood: [0.68, 0.99],
      capF: 0.3,
      capR: 0.26,
      n: 4.2,
      arch: true,
      cladding: 0.2,
      extras: ["scoop", "exhaust"],
      seatT: 0.5,
    },
    tire: { tread: false, spokes: 5, rim: 0.66 },
    height: 1.38,
  },
  {
    id: "rally",
    name: "Rally Pro",
    cls: { ar: "سيارة رالي", en: "Rally Car" },
    tagline: { ar: "دفع رباعي مثالي للتراب والثلج والحصى", en: "AWD built for gravel, dirt and snow" },
    mass: 1320,
    wheelbase: 2.62,
    ovF: 0.85,
    ovR: 0.8,
    trackF: 1.58,
    trackR: 1.58,
    wheelRadius: 0.33,
    wheelWidth: 0.235,
    comY: 0.5,
    comZ: 0,
    hp: 400,
    idle: 900,
    peakRpm: 5200,
    redline: 7600,
    gears: [3.6, 2.5, 1.9, 1.5, 1.2, 1.0],
    reverse: 3.4,
    finalDrive: 4.6,
    drive: "AWD",
    awdRear: 0.55,
    brake: 2500,
    brakeBias: 0.6,
    cdA: 0.76,
    downforce: 0.9,
    susp: { travel: 0.3, stiff: 1.5, damp: 0.38, arb: 0.45 },
    steerMax: 0.6,
    grip: 1.08,
    offroad: 0.8,
    durability: 1.3,
    engine: { cyl: 4, tone: 1.1, turbo: true },
    colors: [0x1565c0, 0xf4f4f4, 0xffc107, 0xd32f2f, 0x2e7d32, 0x212121],
    rating: { speed: 7, accel: 8, handling: 8, offroad: 8, durability: 6 },
    body: {
      width: 1.84,
      bottom: 0.2,
      top: [[0, 0.98], [0.12, 1.0], [0.3, 0.96], [0.5, 0.94], [0.72, 0.92], [0.9, 0.84], [1, 0.7]],
      roof: [[0.14, 0.97], [0.2, 1.3], [0.34, 1.46], [0.6, 1.47], [0.72, 1.3], [0.78, 0.93]],
      cabinW: 0.8,
      pillars: [[0.38, 0.4], [0.56, 0.58]],
      hood: [0.78, 0.99],
      capF: 0.3,
      capR: 0.26,
      n: 4,
      arch: true,
      cladding: 0.25,
      extras: ["spoiler", "lightbar", "scoop", "flares"],
      seatT: 0.5,
    },
    tire: { tread: true, spokes: 6, rim: 0.62 },
    height: 1.5,
  },
  {
    id: "ranger",
    name: "Ranger 4x4",
    cls: { ar: "جيب", en: "Off-road Jeep" },
    tagline: { ar: "يتسلق الجبال ويعبر الطين والثلوج", en: "Climbs mountains, crawls through mud and snow" },
    mass: 2050,
    wheelbase: 2.65,
    ovF: 0.75,
    ovR: 0.75,
    trackF: 1.6,
    trackR: 1.6,
    wheelRadius: 0.43,
    wheelWidth: 0.285,
    comY: 0.82,
    comZ: 0.05,
    hp: 330,
    idle: 800,
    peakRpm: 3800,
    redline: 6000,
    gears: [3.5, 2.1, 1.4, 1.0, 0.78],
    reverse: 3.4,
    finalDrive: 7.0,
    drive: "AWD",
    awdRear: 0.55,
    brake: 3000,
    brakeBias: 0.58,
    cdA: 1.45,
    downforce: 0,
    susp: { travel: 0.38, stiff: 1.1, damp: 0.32, arb: 0.25 },
    steerMax: 0.62,
    grip: 1.0,
    offroad: 0.9,
    durability: 1.6,
    engine: { cyl: 6, tone: 0.8 },
    colors: [0x2e5a2e, 0xd9b04a, 0xb71c1c, 0xe0e0e0, 0x37474f, 0xe65100],
    rating: { speed: 5, accel: 5, handling: 5, offroad: 9, durability: 8 },
    body: {
      width: 1.9,
      bottom: 0.42,
      top: [[0, 1.3], [0.1, 1.32], [0.5, 1.28], [0.7, 1.26], [0.86, 1.22], [1, 1.1]],
      roof: [[0.06, 1.3], [0.1, 1.82], [0.55, 1.88], [0.64, 1.8], [0.7, 1.28]],
      cabinW: 0.88,
      pillars: [[0.32, 0.34], [0.52, 0.54]],
      hood: [0.7, 0.99],
      capF: 0.18,
      capR: 0.16,
      n: 6,
      arch: true,
      cladding: 0.3,
      extras: ["bullbar", "roofrack", "snorkel", "flares", "lightbar"],
      seatT: 0.46,
    },
    tire: { tread: true, spokes: 8, rim: 0.55 },
    height: 1.9,
  },
  {
    id: "bruiser",
    name: "Bruiser HD",
    cls: { ar: "بيك أب", en: "Heavy Pickup" },
    tagline: { ar: "ضخمة وقوية وتتحمل التحطم", en: "Heavy, powerful and tough as nails" },
    mass: 2750,
    wheelbase: 3.4,
    ovF: 1.0,
    ovR: 1.15,
    trackF: 1.72,
    trackR: 1.72,
    wheelRadius: 0.465,
    wheelWidth: 0.315,
    comY: 0.88,
    comZ: 0.1,
    hp: 450,
    idle: 750,
    peakRpm: 3200,
    redline: 5200,
    gears: [4.0, 2.4, 1.55, 1.0, 0.8],
    reverse: 3.8,
    finalDrive: 6.0,
    drive: "AWD",
    awdRear: 0.6,
    brake: 3800,
    brakeBias: 0.6,
    cdA: 1.55,
    downforce: 0,
    susp: { travel: 0.32, stiff: 1.2, damp: 0.34, arb: 0.35 },
    steerMax: 0.55,
    grip: 1.0,
    offroad: 0.65,
    durability: 2.0,
    engine: { cyl: 8, tone: 0.65 },
    colors: [0xe0e0e0, 0x1b1b1b, 0xb71c1c, 0x1d4e89, 0x6d4c41, 0xf9a825],
    rating: { speed: 5, accel: 5, handling: 4, offroad: 7, durability: 10 },
    body: {
      width: 2.02,
      bottom: 0.45,
      top: [[0, 1.3], [0.08, 1.34], [0.4, 1.3], [0.52, 1.28], [0.7, 1.4], [0.86, 1.38], [1, 1.2]],
      roof: [[0.5, 1.3], [0.57, 1.9], [0.7, 1.98], [0.76, 1.88], [0.82, 1.36]],
      cabinW: 0.88,
      pillars: [[0.64, 0.66]],
      bed: [0.04, 0.46],
      hood: [0.82, 0.99],
      capF: 0.2,
      capR: 0.14,
      n: 6,
      arch: true,
      cladding: 0.3,
      extras: ["bullbar", "bedrollbar", "flares", "exhaust"],
      seatT: 0.65,
    },
    tire: { tread: true, spokes: 8, rim: 0.56 },
    height: 2.0,
  },
  {
    id: "titan",
    name: "Titan Monster",
    cls: { ar: "سيارة وحشية ضخمة", en: "Monster Truck" },
    tagline: { ar: "إطارات عملاقة تسحق كل شيء في طريقها", en: "Giant tyres that crush everything in their path" },
    mass: 4600,
    wheelbase: 3.4,
    ovF: 0.9,
    ovR: 0.9,
    trackF: 2.95,
    trackR: 2.95,
    wheelRadius: 0.95,
    wheelWidth: 0.85,
    comY: 1.55,
    comZ: 0,
    hp: 1250,
    idle: 900,
    peakRpm: 3800,
    redline: 5200,
    gears: [2.3, 1.55, 1.0],
    reverse: 2.4,
    finalDrive: 10,
    drive: "AWD",
    awdRear: 0.5,
    brake: 15000,
    brakeBias: 0.5,
    cdA: 4.4,
    downforce: 0,
    susp: { travel: 0.72, stiff: 1.0, damp: 0.3, arb: 0.1 },
    steerMax: 0.5,
    grip: 1.05,
    offroad: 1.0,
    durability: 2.6,
    engine: { cyl: 8, tone: 0.55, turbo: true },
    colors: [0x76ff03, 0xff1744, 0x2979ff, 0xffd600, 0xaa00ff, 0xff6d00],
    rating: { speed: 5, accel: 6, handling: 3, offroad: 10, durability: 10 },
    body: {
      width: 1.95,
      bottom: 1.15,
      top: [[0, 1.9], [0.1, 1.95], [0.4, 1.9], [0.5, 1.85], [0.7, 1.9], [0.88, 1.84], [1, 1.66]],
      roof: [[0.42, 1.88], [0.5, 2.5], [0.62, 2.62], [0.72, 2.55], [0.78, 1.9]],
      cabinW: 0.84,
      pillars: [[0.56, 0.58]],
      bed: [0.04, 0.38],
      hood: [0.78, 0.99],
      capF: 0.25,
      capR: 0.2,
      n: 5,
      arch: false,
      cladding: 0.18,
      extras: ["lightbar", "exhaust", "cage", "scoop"],
      solidAxle: true,
      seatT: 0.55,
    },
    tire: { tread: true, spokes: 10, rim: 0.48 },
    height: 2.8,
  },
];

export const getCar = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS[0];
