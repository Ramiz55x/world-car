// Headless world model: terrain height field, surfaces, roads, lakes, ramps, obstacles.
// Everything is procedural + deterministic, so physics, rendering and the minimap always agree.

import { LakeDef, MapDef, S, SURF_COUNT, SURFACES } from "../data/maps";
import { Noise, clamp, lerp, mulberry32, smoothstep } from "./noise";

export interface Obstacle {
  kind: 0 | 1; // 0 = circle, 1 = oriented box
  type: "tree" | "rock" | "wall" | "building" | "pole" | "cactus";
  x: number;
  z: number;
  r: number;
  hx: number;
  hz: number;
  c: number;
  s: number;
  y0: number;
  y1: number;
}

export interface GroundSample {
  h: number;
  nx: number;
  ny: number;
  nz: number;
  surf: number;
}

export interface Ramp {
  x: number;
  z: number;
  a: number; // direction of rise (angle in xz plane: dir = (cos a, sin a))
  L: number;
  W: number;
  H: number;
  base: number;
}

export interface Lake extends LakeDef {
  p1: number;
  p2: number;
  p3: number;
}

export interface BuildingDef {
  kind: "house" | "shop" | "silo" | "pole" | "hut";
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  a: number;
  tint: number;
  roof: number;
}

export interface WallDef {
  x: number;
  z: number;
  y: number;
  hx: number;
  hz: number;
  h: number;
  a: number;
  mat: "concrete" | "brick" | "pillar";
}

export interface RoadPath {
  x: Float32Array;
  z: Float32Array;
  y: Float32Array;
  closed: boolean;
  half: number;
}

export interface Poi {
  name: { ar: string; en: string };
  x: number;
  z: number;
  yaw: number;
}

export const CHUNK = 256;
export const ROAD_HALF = 4.6;

export class World {
  readonly def: MapDef;
  readonly noise: Noise;
  readonly half: number;
  readonly lakes: Lake[] = [];
  readonly roads: RoadPath[] = [];
  readonly ramps: Ramp[] = [];
  readonly walls: WallDef[] = [];
  readonly buildings: BuildingDef[] = [];
  readonly pois: Poi[] = [];
  readonly flats: { x: number; z: number; r: number; blend: number; h: number }[] = [];
  readonly palette: Float32Array[][] = [];
  zoneH = 0;

  // road segment spatial index
  private sax: number[] = [];
  private saz: number[] = [];
  private sbx: number[] = [];
  private sbz: number[] = [];
  private say: number[] = [];
  private sby: number[] = [];
  private segGrid = new Map<number, number[]>();
  private static SEG_CELL = 64;
  rn = { d: 1e9, y: 0, seg: -1 };

  // obstacles
  private grid = new Map<number, Obstacle[]>();
  static OB_CELL = 16;

  /** blend weights of the last classify() call */
  readonly weights = new Float32Array(SURF_COUNT);

  constructor(def: MapDef) {
    this.def = def;
    this.noise = new Noise(def.seed);
    this.half = def.size / 2;
    for (let s = 0; s < SURF_COUNT; s++) {
      const [a, b] = def.palette[s];
      this.palette.push([hexLinear(a), hexLinear(b)]);
    }
    const rnd = mulberry32(def.seed + 99);
    for (const l of def.lakes) {
      this.lakes.push({ ...l, p1: rnd() * 6.28, p2: rnd() * 6.28, p3: rnd() * 6.28 });
    }
    // lake level from low-frequency terrain at the centre
    for (const lk of this.lakes) {
      lk.level = this.baseHeight(lk.x, lk.z) - 0.8;
    }
    this.zoneH = this.baseHeight(0, 0);
    this.flats.push({ x: 0, z: 0, r: 170, blend: 160, h: this.zoneH });
    this.buildRoads();
    this.buildSettlements();
    this.buildPark();
  }

  // ---------------------------------------------------------------- terrain

  /** natural terrain without lakes, roads or flat zones */
  baseHeight(x: number, z: number): number {
    const n = this.noise;
    const id = this.def.id;
    const dist0 = Math.sqrt(x * x + z * z);
    const near = smoothstep(450, 1500, dist0);
    const sup = this.lakeSuppress(x, z);
    let h = 0;
    if (id === "temperate") {
      h = 16 + n.fbm(x * 0.0011, z * 0.0011, 5) * 26;
      const m = smoothstep(0.02, 0.5, n.fbm(x * 0.0002 + 30, z * 0.0002 - 10, 3));
      h += m * near * sup * (30 + n.ridged(x * 0.00055, z * 0.00055, 6) * 230);
      h += n.fbm(x * 0.012, z * 0.012, 3) * 1.2 * near;
    } else if (id === "desert") {
      h = 10 + n.fbm(x * 0.0007, z * 0.0007, 4) * 16;
      const ca = 0.55;
      const u = x * Math.cos(ca) + z * Math.sin(ca);
      const v = -x * Math.sin(ca) + z * Math.cos(ca);
      const duneMask = smoothstep(-0.35, 0.15, n.fbm(x * 0.0005 + 50, z * 0.0005, 3)) * (0.35 + near * 0.65);
      const d1 = 1 - Math.abs(n.n2(u * 0.0065, v * 0.019));
      const d2 = 1 - Math.abs(n.n2(u * 0.016 + 9, v * 0.045));
      h += (d1 * d1 * d1 * 13 + d2 * d2 * 2.4) * duneMask * sup;
      const mesaN = n.fbm(x * 0.0004 + 200, z * 0.0004 - 100, 3);
      const mesa = smoothstep(0.17, 0.23, mesaN) * near * sup;
      h += mesa * (44 + n.fbm(x * 0.01, z * 0.01, 3) * 4 + n.ridged(x * 0.004, z * 0.004, 3) * 10);
    } else {
      h = 22 + n.fbm(x * 0.0009, z * 0.0009, 5) * 22;
      const m = smoothstep(-0.12, 0.32, n.fbm(x * 0.00022 + 7, z * 0.00022, 3)) * near * sup;
      h += m * (50 + n.ridged(x * 0.00062, z * 0.00062, 6) * 300);
      h += n.fbm(x * 0.01, z * 0.01, 3) * 1.4;
    }
    // mountain ring at the map border
    const e = smoothstep(this.half - 560, this.half - 90, Math.max(Math.abs(x), Math.abs(z)));
    h += e * (260 + n.fbm(x * 0.003, z * 0.003, 3) * 60);
    return h;
  }

  private lakeSuppress(x: number, z: number): number {
    let s = 1;
    for (let i = 0; i < this.lakes.length; i++) {
      const lk = this.lakes[i];
      const dx = (x - lk.x) / lk.rx;
      const dz = (z - lk.z) / lk.rz;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < 3.2) s = Math.min(s, smoothstep(1.1, 3.2, d));
    }
    return s;
  }

  /** normalised ellipse distance (1 = shoreline) including a wobbly shape */
  lakeDist(lk: Lake, x: number, z: number): number {
    const dx = x - lk.x;
    const dz = z - lk.z;
    const ang = Math.atan2(dz, dx);
    const rr = 1 + 0.13 * Math.sin(2 * ang + lk.p1) + 0.09 * Math.sin(3 * ang + lk.p2) + 0.05 * Math.sin(5 * ang + lk.p3);
    return Math.sqrt((dx * dx) / (lk.rx * lk.rx) + (dz * dz) / (lk.rz * lk.rz)) / rr;
  }

  /** polygon of the lake outline at d = k */
  lakeOutline(lk: Lake, k: number, n = 96): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2;
      const rr = 1 + 0.13 * Math.sin(2 * ang + lk.p1) + 0.09 * Math.sin(3 * ang + lk.p2) + 0.05 * Math.sin(5 * ang + lk.p3);
      out.push([lk.x + Math.cos(ang) * lk.rx * rr * k, lk.z + Math.sin(ang) * lk.rz * rr * k]);
    }
    return out;
  }

  private lakeNear(lk: Lake, x: number, z: number): boolean {
    return Math.abs(x - lk.x) < lk.rx * 2.1 && Math.abs(z - lk.z) < lk.rz * 2.1;
  }

  terrainHeight(x: number, z: number): number {
    let h = this.baseHeight(x, z);
    // flat zones
    for (let i = 0; i < this.flats.length; i++) {
      const f = this.flats[i];
      const dx = x - f.x;
      const dz = z - f.z;
      const d2 = dx * dx + dz * dz;
      const R = f.r + f.blend;
      if (d2 < R * R) {
        const w = 1 - smoothstep(f.r, R, Math.sqrt(d2));
        h = lerp(h, f.h, w);
      }
    }
    // lakes
    for (let i = 0; i < this.lakes.length; i++) {
      const lk = this.lakes[i];
      if (!this.lakeNear(lk, x, z)) continue;
      const d = this.lakeDist(lk, x, z);
      if (d >= 1.9) continue;
      if (d >= 1) {
        const s = smoothstep(1.9, 1.0, d);
        const bank = lk.level + (d - 1) * 14;
        h = lerp(h, bank, s);
      } else {
        const bed = lk.level - lk.depth * Math.pow(1 - d * d, 0.75) - this.noise.n2(x * 0.02, z * 0.02) * 0.3 * (1 - d);
        h = bed;
      }
    }
    // roads
    this.nearestRoad(x, z);
    const rn = this.rn;
    if (rn.d < ROAD_HALF + 16) {
      const w = 1 - smoothstep(ROAD_HALF + 0.5, ROAD_HALF + 15, rn.d);
      h = lerp(h, rn.y - (rn.d > ROAD_HALF ? (rn.d - ROAD_HALF) * 0.02 : 0), w);
    }
    return h;
  }

  /** physics ground: terrain + ice sheet + ramps */
  groundHeight(x: number, z: number): number {
    let h = this.terrainHeight(x, z);
    for (let i = 0; i < this.lakes.length; i++) {
      const lk = this.lakes[i];
      if (!lk.frozen || !this.lakeNear(lk, x, z)) continue;
      if (this.lakeDist(lk, x, z) < 1) h = Math.max(h, lk.level);
    }
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      const dx = x - r.x;
      const dz = z - r.z;
      if (dx * dx + dz * dz > (r.L + r.W) * (r.L + r.W)) continue;
      const c = Math.cos(r.a);
      const s = Math.sin(r.a);
      const u = dx * c + dz * s;
      const v = -dx * s + dz * c;
      if (u < 0 || u > r.L) continue;
      const side = smoothstep(r.W / 2, r.W / 2 - 0.5, Math.abs(v));
      if (side <= 0) continue;
      const hh = r.H * Math.pow(u / r.L, 1.5) * side;
      h += hh;
    }
    return h;
  }

  /** water surface height at xz, or -1e9 when there is no open water */
  waterLevelAt(x: number, z: number): number {
    for (let i = 0; i < this.lakes.length; i++) {
      const lk = this.lakes[i];
      if (lk.frozen || !this.lakeNear(lk, x, z)) continue;
      if (this.lakeDist(lk, x, z) < 1.02) return lk.level;
    }
    return -1e9;
  }

  // ---------------------------------------------------------------- surfaces

  private layer(idx: number, amt: number) {
    if (amt <= 0) return;
    const w = this.weights;
    const k = 1 - amt;
    for (let i = 0; i < SURF_COUNT; i++) w[i] *= k;
    w[idx] += amt;
  }

  /** fills this.w with surface weights; returns the dominant surface */
  classify(x: number, z: number, h: number, ny: number): number {
    const w = this.weights;
    const n = this.noise;
    const id = this.def.id;
    w.fill(0);
    const sl = 1 - ny;
    if (id === "temperate") {
      w[S.GRASS] = 1;
      this.layer(S.DIRT, smoothstep(0.3, 0.55, n.fbm(x * 0.006 + 9, z * 0.006, 2)) * 0.95);
      this.layer(S.MUD, smoothstep(0.5, 0.68, n.n2(x * 0.004 + 3, z * 0.004 - 8)) * (h < 30 ? 0.9 : 0));
      this.layer(S.ROCK, smoothstep(0.1, 0.26, sl));
      this.layer(S.SNOW, smoothstep(110, 150, h + n.n2(x * 0.02, z * 0.02) * 12) * (1 - smoothstep(0.2, 0.4, sl) * 0.6));
    } else if (id === "desert") {
      w[S.SAND] = 1;
      this.layer(S.DIRT, smoothstep(0.1, 0.4, n.fbm(x * 0.0026 + 4, z * 0.0026, 2)) * 0.95);
      this.layer(S.ROCK, smoothstep(0.1, 0.28, sl));
    } else {
      w[S.SNOW] = 1;
      this.layer(S.ROCK, smoothstep(0.16, 0.34, sl));
      this.layer(S.DIRT, smoothstep(0.55, 0.7, n.fbm(x * 0.005 + 40, z * 0.005, 2)) * (h < 60 ? 0.6 : 0));
    }
    // lakes & shores
    for (let i = 0; i < this.lakes.length; i++) {
      const lk = this.lakes[i];
      if (!this.lakeNear(lk, x, z)) continue;
      const d = this.lakeDist(lk, x, z);
      if (d > 1.9) continue;
      if (id === "desert") this.layer(S.GRASS, smoothstep(1.8, 1.2, d) * 0.95);
      if (d < 1.14) {
        const shore = id === "snow" ? S.SNOW : id === "desert" ? S.MUD : S.SAND;
        this.layer(shore, smoothstep(1.14, 1.0, d) * 0.9);
      }
      if (d < 1.0) {
        if (lk.frozen) {
          this.layer(S.ICE, smoothstep(0.98, 0.9, d));
          if (d > 0.9) this.layer(S.SNOW, smoothstep(0.9, 1.0, d) * 0.5);
        } else if (h < lk.level + 0.15) {
          this.layer(S.WATER, smoothstep(lk.level + 0.15, lk.level - 0.15, h));
        }
      }
    }
    // paved plaza around the spawn point
    const dO = Math.sqrt(x * x + z * z);
    if (dO < 80) this.layer(S.ASPHALT, 1 - smoothstep(62, 78, dO));
    // roads
    const rd = this.rn.d;
    if (rd < ROAD_HALF + 5) {
      this.layer(S.DIRT, (1 - smoothstep(ROAD_HALF + 0.4, ROAD_HALF + 4, rd)) * 0.55);
      this.layer(S.ASPHALT, 1 - smoothstep(ROAD_HALF - 0.4, ROAD_HALF + 0.5, rd));
    }
    let best = 0;
    let bw = -1;
    for (let i = 0; i < SURF_COUNT; i++) {
      if (w[i] > bw) {
        bw = w[i];
        best = i;
      }
    }
    return best;
  }

  /** vertex colour (linear) written to out */
  colorAt(x: number, z: number, h: number, ny: number, out: number[], o = 0): void {
    // road info must be fresh for this point
    this.nearestRoad(x, z);
    this.classify(x, z, h, ny);
    const w = this.weights;
    const nz = this.noise.n2(x * 0.045, z * 0.045) * 0.5 + 0.5;
    const nz2 = this.noise.n2(x * 0.31 + 5, z * 0.31) * 0.5 + 0.5;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < SURF_COUNT; i++) {
      const wi = w[i];
      if (wi < 0.002) continue;
      const p = this.palette[i];
      const t = clamp(nz * 0.8 + nz2 * 0.4, 0, 1);
      r += wi * lerp(p[0][0], p[1][0], t);
      g += wi * lerp(p[0][1], p[1][1], t);
      b += wi * lerp(p[0][2], p[1][2], t);
    }
    const shade = 0.9 + nz2 * 0.2;
    out[o] = r * shade;
    out[o + 1] = g * shade;
    out[o + 2] = b * shade;
  }

  /** full ground sample used by vehicle physics */
  sample(x: number, z: number, o: GroundSample): void {
    const e = 0.45;
    const h0 = this.groundHeight(x, z);
    const hx = this.groundHeight(x + e, z);
    const hz = this.groundHeight(x, z + e);
    let nx = (h0 - hx) / e;
    let nz = (h0 - hz) / e;
    const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
    nx *= inv;
    nz *= inv;
    const ny = inv;
    this.nearestRoad(x, z);
    const surf = this.classify(x, z, h0, ny);
    const sp = SURFACES[surf];
    let bump = 0;
    if (sp.bump > 0) bump = sp.bump * (this.noise.n2(x * 1.1, z * 1.1) + 0.4 * this.noise.n2(x * 3.1 + 7, z * 3.1));
    o.h = h0 + bump;
    o.nx = nx;
    o.ny = ny;
    o.nz = nz;
    o.surf = surf;
  }

  // ---------------------------------------------------------------- roads

  nearestRoad(x: number, z: number) {
    const rn = this.rn;
    rn.d = 1e9;
    rn.seg = -1;
    const C = World.SEG_CELL;
    const list = this.segGrid.get(keyOf(Math.floor(x / C), Math.floor(z / C)));
    if (!list) return;
    let bd = 1e18;
    let by = 0;
    let bs = -1;
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const ax = this.sax[i];
      const az = this.saz[i];
      const dx = this.sbx[i] - ax;
      const dz = this.sbz[i] - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - x;
      const pz = az + dz * t - z;
      const d2 = px * px + pz * pz;
      if (d2 < bd) {
        bd = d2;
        bs = i;
        by = this.say[i] + (this.sby[i] - this.say[i]) * t;
      }
    }
    if (bs >= 0) {
      rn.d = Math.sqrt(bd);
      rn.y = by;
      rn.seg = bs;
    }
  }

  private addPath(pts: [number, number][], closed: boolean) {
    const n = pts.length;
    const xs = new Float32Array(n);
    const zs = new Float32Array(n);
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = pts[i][0];
      zs[i] = pts[i][1];
      ys[i] = this.baseHeight(xs[i], zs[i]);
    }
    // smooth elevation + grade limit
    const tmp = new Float32Array(n);
    for (let pass = 0; pass < 14; pass++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        let c = 0;
        for (let k = -6; k <= 6; k++) {
          let j = i + k;
          if (closed) j = (j + n) % n;
          else if (j < 0 || j >= n) continue;
          s += ys[j];
          c++;
        }
        tmp[i] = s / c;
      }
      ys.set(tmp);
    }
    const maxStep = 0.09 * 8;
    for (let pass = 0; pass < (closed ? 2 : 1); pass++) {
      for (let i = 1; i < n; i++) ys[i] = clamp(ys[i], ys[i - 1] - maxStep, ys[i - 1] + maxStep);
      for (let i = n - 2; i >= 0; i--) ys[i] = clamp(ys[i], ys[i + 1] - maxStep, ys[i + 1] + maxStep);
    }
    // pull towards spawn plateau
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(xs[i], zs[i]);
      ys[i] = lerp(ys[i], this.zoneH, 1 - smoothstep(170, 330, d));
    }
    const path: RoadPath = { x: xs, z: zs, y: ys, closed, half: ROAD_HALF };
    this.roads.push(path);
    const C = World.SEG_CELL;
    const m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % n;
      const id = this.sax.length;
      this.sax.push(xs[i]);
      this.saz.push(zs[i]);
      this.sbx.push(xs[j]);
      this.sbz.push(zs[j]);
      this.say.push(ys[i]);
      this.sby.push(ys[j]);
      const inf = ROAD_HALF + 18;
      const x0 = Math.floor((Math.min(xs[i], xs[j]) - inf) / C);
      const x1 = Math.floor((Math.max(xs[i], xs[j]) + inf) / C);
      const z0 = Math.floor((Math.min(zs[i], zs[j]) - inf) / C);
      const z1 = Math.floor((Math.max(zs[i], zs[j]) + inf) / C);
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const k = keyOf(cx, cz);
          let l = this.segGrid.get(k);
          if (!l) {
            l = [];
            this.segGrid.set(k, l);
          }
          l.push(id);
        }
    }
    return path;
  }

  private buildRoads() {
    const rnd = mulberry32(this.def.seed + 5);
    const K = 12;
    const ctrl: [number, number][] = [];
    for (let i = 0; i < K; i++) {
      const a = (i / K) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
      const r = 760 + rnd() * 520;
      ctrl.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const loop = catmull(ctrl, true, 8);
    this.addPath(loop, true);
    // connector from spawn plateau to the loop
    let bi = 0;
    let bd = 1e18;
    for (let i = 0; i < loop.length; i++) {
      const d = Math.hypot(loop[i][0] - 900, loop[i][1]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    const end = loop[bi];
    const cpts: [number, number][] = [];
    const N = 8;
    const start: [number, number] = [70, 0];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const wob = Math.sin(t * Math.PI) * 60 * (rnd() - 0.5);
      cpts.push([lerp(start[0], end[0], t), lerp(start[1], end[1], t) + wob]);
    }
    this.addPath(catmull(cpts, false, 8), false);
    // branch roads to the lakes
    for (const lk of this.lakes) {
      const dirx = lk.x;
      const dirz = lk.z;
      const dl = Math.hypot(dirx, dirz);
      const ux = dirx / dl;
      const uz = dirz / dl;
      let si = 0;
      let sd = 1e18;
      for (let i = 0; i < loop.length; i++) {
        const d = Math.hypot(loop[i][0] - ux * 1000, loop[i][1] - uz * 1000);
        if (d < sd) {
          sd = d;
          si = i;
        }
      }
      const s0 = loop[si];
      const reach = dl - Math.max(lk.rx, lk.rz) * 1.45 - 90;
      const e0: [number, number] = [ux * reach, uz * reach];
      const pts: [number, number][] = [];
      const M = 9;
      for (let i = 0; i <= M; i++) {
        const t = i / M;
        const px = lerp(s0[0], e0[0], t);
        const pz = lerp(s0[1], e0[1], t);
        const wob = Math.sin(t * Math.PI) * 220 * (rnd() - 0.5) * (i === 0 || i === M ? 0 : 1);
        pts.push([px - uz * wob, pz + ux * wob]);
      }
      this.addPath(catmull(pts, false, 8), false);
      this.flats.push({ x: e0[0], z: e0[1], r: 28, blend: 40, h: this.roadYAt(e0[0], e0[1]) });
      this.pois.push({ name: { ar: "ضفة البحيرة", en: "Lake shore" }, x: e0[0], z: e0[1], yaw: Math.atan2(-uz, -ux) });
    }
  }

  private roadYAt(x: number, z: number): number {
    this.nearestRoad(x, z);
    return this.rn.d < 1e8 ? this.rn.y : this.baseHeight(x, z);
  }

  // ---------------------------------------------------------------- structures

  private buildSettlements() {
    const loop = this.roads[0];
    const n = loop.x.length;
    const rnd = mulberry32(this.def.seed + 21);
    const count = this.def.settlements;
    const names = [
      { ar: "قرية الوادي", en: "Valley Village" },
      { ar: "بلدة الطريق", en: "Roadside Town" },
      { ar: "قرية الشرق", en: "East Hamlet" },
      { ar: "المحطة الجبلية", en: "Mountain Station" },
    ];
    for (let k = 0; k < count; k++) {
      const idx = Math.floor(((k + 0.5) / count) * n + (rnd() - 0.5) * (n / count) * 0.3) % n;
      const cx = loop.x[idx];
      const cz = loop.z[idx];
      const cy = loop.y[idx];
      this.flats.push({ x: cx, z: cz, r: 105, blend: 80, h: cy });
      const poi = names[k % names.length];
      // heading along the road
      const i2 = (idx + 3) % n;
      const tx = loop.x[i2] - cx;
      const tz = loop.z[i2] - cz;
      const tl = Math.hypot(tx, tz) || 1;
      this.pois.push({ name: poi, x: cx, z: cz, yaw: Math.atan2(-tx / tl, -tz / tl) });
      const a = Math.atan2(tz, tx);
      const dx = tx / tl;
      const dz = tz / tl;
      const nx = -dz;
      const nz = dx;
      for (let side = -1; side <= 1; side += 2) {
        for (let j = -4; j <= 4; j++) {
          if (rnd() < 0.18) continue;
          const along = j * 24 + (rnd() - 0.5) * 8;
          const off = side * (17 + rnd() * 10);
          const px = cx + dx * along + nx * off;
          const pz = cz + dz * along + nz * off;
          const kind = rnd() < 0.2 ? "shop" : rnd() < 0.1 ? "hut" : "house";
          const w = kind === "shop" ? 14 + rnd() * 6 : 8 + rnd() * 4;
          const d = kind === "shop" ? 10 + rnd() * 4 : 7 + rnd() * 3;
          const h = kind === "shop" ? 5 : 3.4 + rnd() * 2.4;
          this.buildings.push({ kind, x: px, z: pz, y: cy, w, d, h, a, tint: rnd(), roof: rnd() });
        }
        // street lights
        for (let j = -5; j <= 5; j++) {
          const along = j * 24 + 12;
          const px = cx + dx * along + nx * side * 7.2;
          const pz = cz + dz * along + nz * side * 7.2;
          this.buildings.push({ kind: "pole", x: px, z: pz, y: cy, w: 0.4, d: 0.4, h: 7, a, tint: 0, roof: 0 });
        }
      }
      if (rnd() < 0.8) {
        const along = 60;
        this.buildings.push({ kind: "silo", x: cx + dx * along + nx * 60, z: cz + dz * along + nz * 60, y: cy, w: 7, d: 7, h: 16, a, tint: rnd(), roof: 0 });
      }
    }
  }

  private buildPark() {
    const y = this.zoneH;
    // crash-test walls and pillars (all collidable)
    this.walls.push({ x: 0, z: 95, y, hx: 24, hz: 1.6, h: 4, a: 0, mat: "concrete" });
    this.walls.push({ x: -75, z: 40, y, hx: 1.4, hz: 18, h: 3.2, a: 0, mat: "brick" });
    this.walls.push({ x: 90, z: -85, y, hx: 16, hz: 1.2, h: 2.4, a: 0.5, mat: "brick" });
    for (let i = 0; i < 7; i++) this.walls.push({ x: -40 + i * 12, z: -95, y, hx: 0.7, hz: 0.7, h: 5, a: 0, mat: "pillar" });
    // jump ramps
    this.ramps.push({ x: -120, z: -40, a: 0, L: 22, W: 9, H: 3.4, base: y });
    this.ramps.push({ x: 20, z: -140, a: 0, L: 34, W: 12, H: 6.5, base: y });
    this.ramps.push({ x: 60, z: 30, a: Math.PI * 0.5, L: 16, W: 7, H: 2.2, base: y });
    this.ramps.push({ x: 150, z: 70, a: Math.PI, L: 26, W: 10, H: 4.4, base: y });
    this.ramps.push({ x: -20, z: 150, a: -Math.PI * 0.5, L: 20, W: 8, H: 3.0, base: y });
    this.pois.unshift({ name: { ar: "ساحة الانطلاق", en: "Spawn park" }, x: 0, z: 0, yaw: -Math.PI / 2 });
  }

  // ---------------------------------------------------------------- obstacle hash

  addObstacle(o: Obstacle) {
    const C = World.OB_CELL;
    const rad = o.kind === 0 ? o.r : Math.hypot(o.hx, o.hz);
    const x0 = Math.floor((o.x - rad) / C);
    const x1 = Math.floor((o.x + rad) / C);
    const z0 = Math.floor((o.z - rad) / C);
    const z1 = Math.floor((o.z + rad) / C);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = keyOf(cx, cz);
        let l = this.grid.get(k);
        if (!l) {
          l = [];
          this.grid.set(k, l);
        }
        l.push(o);
      }
  }

  removeObstacle(o: Obstacle) {
    const C = World.OB_CELL;
    const rad = o.kind === 0 ? o.r : Math.hypot(o.hx, o.hz);
    const x0 = Math.floor((o.x - rad) / C);
    const x1 = Math.floor((o.x + rad) / C);
    const z0 = Math.floor((o.z - rad) / C);
    const z1 = Math.floor((o.z + rad) / C);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = keyOf(cx, cz);
        const l = this.grid.get(k);
        if (!l) continue;
        const i = l.indexOf(o);
        if (i >= 0) l.splice(i, 1);
        if (l.length === 0) this.grid.delete(k);
      }
  }

  /** collect obstacles overlapping a circle (may contain duplicates, filtered by stamp) */
  queryObstacles(x: number, z: number, radius: number, out: Obstacle[]) {
    out.length = 0;
    const C = World.OB_CELL;
    const x0 = Math.floor((x - radius) / C);
    const x1 = Math.floor((x + radius) / C);
    const z0 = Math.floor((z - radius) / C);
    const z1 = Math.floor((z + radius) / C);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const l = this.grid.get(keyOf(cx, cz));
        if (!l) continue;
        for (let i = 0; i < l.length; i++) if (out.indexOf(l[i]) < 0) out.push(l[i]);
      }
  }

  registerStatics() {
    for (const w of this.walls) {
      const c = Math.cos(w.a);
      const s = Math.sin(w.a);
      if (w.mat === "pillar") {
        this.addObstacle({ kind: 0, type: "wall", x: w.x, z: w.z, r: w.hx, hx: 0, hz: 0, c, s, y0: w.y, y1: w.y + w.h });
      } else {
        this.addObstacle({ kind: 1, type: "wall", x: w.x, z: w.z, r: 0, hx: w.hx, hz: w.hz, c, s, y0: w.y, y1: w.y + w.h });
      }
    }
  }

  /** nearest height-safe spawn position near (x,z) */
  spawnHeight(x: number, z: number) {
    return this.groundHeight(x, z);
  }
}

function keyOf(cx: number, cz: number) {
  return (cx + 4096) * 8192 + (cz + 4096);
}

function srgbToLin(c: number) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function hexLinear(hex: number): Float32Array {
  return new Float32Array([srgbToLin(((hex >> 16) & 255) / 255), srgbToLin(((hex >> 8) & 255) / 255), srgbToLin((hex & 255) / 255)]);
}

/** Catmull-Rom spline resampled to roughly `spacing` metres */
function catmull(ctrl: [number, number][], closed: boolean, spacing: number): [number, number][] {
  const n = ctrl.length;
  const out: [number, number][] = [];
  const segs = closed ? n : n - 1;
  const get = (i: number) => (closed ? ctrl[(i + n) % n] : ctrl[clamp(i, 0, n - 1)]);
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(2, Math.round(len / spacing));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([cr(p0[0], p1[0], p2[0], p3[0], t), cr(p0[1], p1[1], p2[1], p3[1], t)]);
    }
  }
  if (!closed) out.push(ctrl[n - 1]);
  return out;
}
function cr(a: number, b: number, c: number, d: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

