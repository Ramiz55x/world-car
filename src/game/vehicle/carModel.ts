// Procedural car body with GTA-style soft-body deformation:
//  - lofted, finely tessellated shell / cabin / hood meshes whose vertices are dented on impact
//  - glass that cracks and finally pops out, hood that buckles & flies off, bolt-ons that break away
//  - zone-based damage model that feeds back into the physics (power, steering, grip, brakes)

import * as THREE from "three";
import { BodySpec, CarSpec } from "../data/cars";
import { clamp, hash2, lerp, smoothstep } from "../world/noise";
import type { ImpactEvent, Vehicle } from "./physics";
import type { World } from "../world/world";

type V3 = THREE.Vector3;

// ------------------------------------------------------------------ helpers

function hermite(keys: [number, number][], t: number): number {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const [t0, y0] = keys[i];
  const [t1, y1] = keys[i + 1];
  const h = t1 - t0;
  const u = (t - t0) / h;
  const m0 = i > 0 ? (y1 - keys[i - 1][1]) / (t1 - keys[i - 1][0]) : (y1 - y0) / h;
  const m1 = i < n - 2 ? (keys[i + 2][1] - y0) / (keys[i + 2][0] - t0) : (y1 - y0) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * m1;
}

const sgnPow = (v: number, e: number) => Math.sign(v) * Math.pow(Math.abs(v), e);

export interface DeformPart {
  name: string;
  mesh: THREE.Mesh;
  glass?: THREE.Mesh;
  pos: THREE.BufferAttribute;
  orig: Float32Array;
  colors: THREE.BufferAttribute;
  colorsOrig: Float32Array;
  gColors?: THREE.BufferAttribute;
  gColorsOrig?: Float32Array;
  glassFlag?: Uint8Array;
  offset: THREE.Vector3; // part-local -> model space
  dirty: boolean;
  geos: THREE.BufferGeometry[];
}

interface Bolt {
  obj: THREE.Object3D;
  home: THREE.Vector3;
  radius: number;
  broken: boolean;
  parent: THREE.Object3D;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  hardness: number;
  light?: "head" | "tail";
}

interface Debris {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  rest: boolean;
}

export interface Damage {
  front: number;
  rear: number;
  left: number;
  right: number;
  top: number;
  total: number;
  engine: number;
}

export class CarModel {
  spec: CarSpec;
  root = new THREE.Group();
  model = new THREE.Group();
  paintMat: THREE.MeshPhysicalMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  parts: DeformPart[] = [];
  shell!: DeformPart;
  cabin?: DeformPart;
  hood?: DeformPart;
  hoodPivot = new THREE.Group();
  hoodAngle = 0;
  hoodGone = false;
  interior = new THREE.Group();
  wheelSteer: THREE.Group[] = [];
  wheelSpin: THREE.Group[] = [];
  axles: THREE.Mesh[] = [];
  bolts: Bolt[] = [];
  debris: Debris[] = [];
  damage: Damage = { front: 0, rear: 0, left: 0, right: 0, top: 0, total: 0, engine: 1 };
  damageScale = 1;
  headMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.2 });
  tailMat = new THREE.MeshStandardMaterial({ color: 0x6a0000, emissive: 0xff0000, emissiveIntensity: 0.25, roughness: 0.3 });
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private com: THREE.Vector3;
  uR: number;
  len: number;
  hw: number;
  cabinRange: [number, number] = [0.4, 0.7];
  private smokeLevel = 0;
  lastWheelSurf = 1;

  constructor(spec: CarSpec, color?: number) {
    this.spec = spec;
    const b = spec.body;
    this.len = spec.wheelbase + spec.ovF + spec.ovR;
    this.uR = -(spec.wheelbase / 2 + spec.ovR);
    this.hw = b.width / 2;
    this.com = new THREE.Vector3(0, spec.comY, -spec.comZ);
    this.root.add(this.model);
    this.model.position.copy(this.com).multiplyScalar(-1);

    this.paintMat = new THREE.MeshPhysicalMaterial({
      color: color ?? spec.colors[0],
      metalness: 0.55,
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      vertexColors: true,
      envMapIntensity: 1.1,
    });
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a1218,
      metalness: 0.2,
      roughness: 0.04,
      vertexColors: true,
      transparent: true,
      envMapIntensity: 1.6,
      depthWrite: false,
    });
    this.mats.push(this.paintMat, this.glassMat, this.headMat, this.tailMat);

    this.buildShell();
    if (b.roof) this.buildCabin();
    this.buildHood();
    this.buildInterior();
    this.buildWheels();
    this.buildExtras();
    this.buildLights();
    if (b.solidAxle) this.buildChassis();
    this.setShadows(true);
  }

  // ------------------------------------------------------------------ materials utils
  private mat(color: number, rough = 0.6, metal = 0.1, extra: THREE.MeshStandardMaterialParameters = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
    this.mats.push(m);
    return m;
  }
  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  setColor(hex: number) {
    this.paintMat.color.setHex(hex);
  }

  setShadows(on: boolean) {
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).castShadow = on;
      }
    });
    if (this.glassMat) {
      // glass should not cast
      for (const p of this.parts) if (p.glass) p.glass.castShadow = false;
    }
  }

  // ------------------------------------------------------------------ shell
  private bottomAt(t: number) {
    const b = this.spec.body;
    const e = Math.min(t, 1 - t) * this.len;
    return b.bottom + 0.1 * (1 - smoothstep(0, 0.5, e));
  }

  private hoodDrop(t: number) {
    const [h0, h1] = this.spec.body.hood;
    return 0.045 * smoothstep(h0 - 0.02, h0 + 0.02, t) * (1 - smoothstep(h1 - 0.02, h1 + 0.01, t));
  }

  private buildShell() {
    const spec = this.spec;
    const b = spec.body;
    const N = 76;
    const M = 48;
    const len = this.len;
    const pos = new Float32Array((N * M + 2) * 3);
    const col = new Float32Array((N * M + 2) * 4);
    const idx: number[] = [];
    const exp = 2 / b.n;
    const archWheels: { u: number; side: number }[] = [];
    for (const f of [true, false])
      for (const s of [-1, 1]) archWheels.push({ u: f ? spec.wheelbase / 2 : -spec.wheelbase / 2, side: s });
    const R = spec.wheelRadius;
    const archR = R + 0.07;
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1);
      const t = 0.5 - 0.5 * Math.cos(Math.PI * s);
      const u = this.uR + t * len;
      const top = hermite(b.top, t) - this.hoodDrop(t);
      const bot = this.bottomAt(t);
      const dEnd = Math.min(t, 1 - t) * len;
      const cap = t > 0.5 ? b.capF : b.capR;
      let e = 1;
      if (dEnd < cap) {
        const x = 1 - dEnd / cap;
        e = Math.sqrt(Math.max(0, 1 - x * x));
      }
      const ew = Math.max(0.12, e);
      const eh = 0.35 + 0.65 * ew;
      const hh = ((top - bot) / 2) * eh;
      const yc = (top + bot) / 2 - (1 - eh) * 0.0;
      const hw = this.hw * ew;
      for (let j = 0; j < M; j++) {
        const a = (j / M) * Math.PI * 2;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        let x = hw * sgnPow(c, exp);
        const y = yc + hh * sgnPow(sn, exp);
        let dark = 1;
        // dark lower cladding & underbody
        const fy = (y - bot) / Math.max(0.01, top - bot);
        if (fy < b.cladding) dark = 0.07;
        if (sn < -0.55) dark = 0.05;
        // wheel arches
        if (b.arch) {
          for (const w of archWheels) {
            if (Math.sign(x) !== w.side) continue;
            const track = (w.u > 0 ? spec.trackF : spec.trackR) / 2;
            const inner = track - spec.wheelWidth / 2 - 0.03;
            const d = Math.hypot(u - w.u, y - R);
            if (d < archR + 0.14 && Math.abs(x) > inner) {
              const k = 1 - smoothstep(archR - 0.03, archR + 0.13, d);
              x = lerp(x, w.side * inner, k);
              dark = Math.min(dark, lerp(1, 0.04, smoothstep(0.15, 0.85, k)));
            }
          }
        }
        // cargo bed liner
        if (b.bed && sn > 0.92 && t > b.bed[0] && t < b.bed[1]) dark = 0.05;
        const k = (i * M + j) * 3;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = -u;
        const kc = (i * M + j) * 4;
        col[kc] = col[kc + 1] = col[kc + 2] = dark;
        col[kc + 3] = 1;
      }
    }
    // cap centres
    const cr = N * M;
    const cf = N * M + 1;
    const mid = (i: number, out: number) => {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let j = 0; j < M; j++) {
        sx += pos[(i * M + j) * 3];
        sy += pos[(i * M + j) * 3 + 1];
        sz += pos[(i * M + j) * 3 + 2];
      }
      pos[out * 3] = sx / M;
      pos[out * 3 + 1] = sy / M;
      pos[out * 3 + 2] = sz / M;
      col[out * 4] = col[out * 4 + 1] = col[out * 4 + 2] = 1;
      col[out * 4 + 3] = 1;
    };
    mid(0, cr);
    mid(N - 1, cf);
    for (let i = 0; i < N - 1; i++)
      for (let j = 0; j < M; j++) {
        const j1 = (j + 1) % M;
        const a = i * M + j;
        const bb = i * M + j1;
        const c = (i + 1) * M + j;
        const d = (i + 1) * M + j1;
        idx.push(a, c, bb, bb, c, d);
      }
    for (let j = 0; j < M; j++) {
      const j1 = (j + 1) % M;
      idx.push(cr, j, j1);
      idx.push(cf, (N - 1) * M + j1, (N - 1) * M + j);
    }
    const geo = this.track(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(pos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", posAttr);
    const colAttr = new THREE.BufferAttribute(col, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("color", colAttr);
    geo.setIndex(idx);
    geo.computeVertexNormals();
    (geo.getAttribute("normal") as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.Mesh(geo, this.paintMat);
    this.model.add(mesh);
    this.shell = this.makePart("shell", mesh, posAttr, colAttr, geo);
  }

  private makePart(
    name: string,
    mesh: THREE.Mesh,
    pos: THREE.BufferAttribute,
    colors: THREE.BufferAttribute,
    geo: THREE.BufferGeometry,
    offset = new THREE.Vector3(),
  ): DeformPart {
    const p: DeformPart = {
      name,
      mesh,
      pos,
      orig: new Float32Array(pos.array as Float32Array),
      colors,
      colorsOrig: new Float32Array(colors.array as Float32Array),
      offset,
      dirty: false,
      geos: [geo],
    };
    this.parts.push(p);
    return p;
  }

  // ------------------------------------------------------------------ cabin
  private buildCabin() {
    const spec = this.spec;
    const b = spec.body;
    const roofKeys = b.roof!;
    const t0 = roofKeys[0][0];
    const t1 = roofKeys[roofKeys.length - 1][0];
    this.cabinRange = [t0, t1];
    const N = 46;
    const M = 36;
    const len = this.len;
    const pos = new Float32Array(N * M * 3);
    const colP = new Float32Array(N * M * 4);
    const colG = new Float32Array(N * M * 4);
    const bn = new Float32Array(N * M * 3);
    const exp = 2 / 3.4;
    const info: { belt: number; roof: number; t: number }[] = [];
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1);
      const t = t0 + (t1 - t0) * (0.5 - 0.5 * Math.cos(Math.PI * s));
      const u = this.uR + t * len;
      const roof = hermite(roofKeys, t);
      const belt = hermite(b.top, t) - this.hoodDrop(t);
      const bottom = belt - 0.12;
      const h = Math.max(0.03, roof - bottom);
      const wf = lerp(0.84, 1, smoothstep(0, 0.4, roof - belt));
      const hw = this.hw * b.cabinW * wf;
      const yc = bottom + h / 2;
      info.push({ belt, roof, t });
      for (let j = 0; j < M; j++) {
        const a = (j / M) * Math.PI * 2;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const k = (i * M + j) * 3;
        pos[k] = hw * sgnPow(c, exp);
        pos[k + 1] = yc + (h / 2) * sgnPow(sn, exp);
        pos[k + 2] = -u;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++)
      for (let j = 0; j < M; j++) {
        const j1 = (j + 1) % M;
        const a = i * M + j;
        const bb = i * M + j1;
        const c = (i + 1) * M + j;
        const d = (i + 1) * M + j1;
        idx.push(a, c, bb, bb, c, d);
      }
    // close caps (tiny) with fans
    const base = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    base.setAttribute("position", posAttr);
    base.setIndex(idx);
    base.computeVertexNormals();
    const nrm = base.getAttribute("normal").array as Float32Array;
    bn.set(nrm);
    // glass classification
    const flag = new Uint8Array(N * M);
    for (let i = 0; i < N; i++) {
      const inf = info[i];
      const thick = inf.roof - inf.belt;
      for (let j = 0; j < M; j++) {
        const k = i * M + j;
        const ny = nrm[k * 3 + 1];
        const nx = nrm[k * 3];
        const y = pos[k * 3 + 1];
        const vfrac = thick > 0.001 ? (y - inf.belt) / thick : 0;
        let glass = ny < 0.84 && y > inf.belt + 0.03 && thick > 0.1 && vfrac < 0.97;
        if (glass && Math.abs(nx) > 0.45) {
          for (const [p0, p1] of b.pillars) if (inf.t > p0 && inf.t < p1) glass = false;
          if (vfrac > 0.9) glass = false;
        }
        flag[k] = glass ? 1 : 0;
        const dark = 1;
        colP[k * 4] = colP[k * 4 + 1] = colP[k * 4 + 2] = dark;
        colP[k * 4 + 3] = 1;
        colG[k * 4] = 0.08;
        colG[k * 4 + 1] = 0.11;
        colG[k * 4 + 2] = 0.14;
        colG[k * 4 + 3] = 0.5;
      }
    }
    const idxP: number[] = [];
    const idxG: number[] = [];
    for (let f = 0; f < idx.length; f += 3) {
      const a = idx[f];
      const bb = idx[f + 1];
      const c = idx[f + 2];
      if (flag[a] && flag[bb] && flag[c]) idxG.push(a, bb, c);
      else idxP.push(a, bb, c);
    }
    const geoP = this.track(new THREE.BufferGeometry());
    geoP.setAttribute("position", posAttr);
    const cP = new THREE.BufferAttribute(colP, 4);
    cP.setUsage(THREE.DynamicDrawUsage);
    geoP.setAttribute("color", cP);
    geoP.setIndex(idxP);
    geoP.computeVertexNormals();
    const geoG = this.track(new THREE.BufferGeometry());
    geoG.setAttribute("position", posAttr);
    const cG = new THREE.BufferAttribute(colG, 4);
    cG.setUsage(THREE.DynamicDrawUsage);
    geoG.setAttribute("color", cG);
    geoG.setIndex(idxG);
    geoG.computeVertexNormals();
    base.dispose();
    const meshP = new THREE.Mesh(geoP, this.paintMat);
    const meshG = new THREE.Mesh(geoG, this.glassMat);
    meshG.renderOrder = 2;
    this.model.add(meshP, meshG);
    const part = this.makePart("cabin", meshP, posAttr, cP, geoP);
    part.glass = meshG;
    part.gColors = cG;
    part.gColorsOrig = new Float32Array(colG);
    part.glassFlag = flag;
    part.geos.push(geoG);
    this.cabin = part;
    void bn;
  }

  // ------------------------------------------------------------------ hood
  private buildHood() {
    const b = this.spec.body;
    const [h0, h1] = b.hood;
    const NU = 22;
    const NW = 10;
    const len = this.len;
    const uStart = this.uR + h0 * len;
    const pivot = new THREE.Vector3(0, hermite(b.top, h0), -uStart);
    this.hoodPivot.position.copy(pivot);
    const pos = new Float32Array((NU + 1) * (NW + 1) * 3);
    const col = new Float32Array((NU + 1) * (NW + 1) * 4);
    const idx: number[] = [];
    for (let i = 0; i <= NU; i++) {
      const t = h0 + (h1 - h0) * (i / NU);
      const u = this.uR + t * len;
      const dEnd = (1 - t) * len;
      const cap = b.capF;
      let e = 1;
      if (dEnd < cap) {
        const x = 1 - dEnd / cap;
        e = Math.sqrt(Math.max(0, 1 - x * x));
      }
      const w = this.hw * (0.86 * Math.max(0.2, e) - 0.04);
      const top = hermite(b.top, t);
      for (let j = 0; j <= NW; j++) {
        const f = (j / NW) * 2 - 1;
        const x = f * w;
        const y = top - 0.002 - 0.06 * Math.pow(Math.abs(f), 3) * 1.0 + 0.012;
        const k = (i * (NW + 1) + j) * 3;
        pos[k] = x - pivot.x;
        pos[k + 1] = y - pivot.y;
        pos[k + 2] = -u - pivot.z;
        const kc = (i * (NW + 1) + j) * 4;
        // hood centre stripes / scoop base remain paint colour
        col[kc] = col[kc + 1] = col[kc + 2] = 1;
        col[kc + 3] = 1;
      }
    }
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < NW; j++) {
        const a = i * (NW + 1) + j;
        const bb = a + 1;
        const c = (i + 1) * (NW + 1) + j;
        const d = c + 1;
        // hood faces up: ensure normal +y (z decreases with i)
        idx.push(a, bb, c, bb, d, c);
      }
    const geo = this.track(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(pos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", posAttr);
    const colAttr = new THREE.BufferAttribute(col, 4);
    geo.setAttribute("color", colAttr);
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const hoodMat = this.paintMat.clone();
    hoodMat.side = THREE.DoubleSide;
    this.mats.push(hoodMat);
    this.hoodMat = hoodMat;
    const mesh = new THREE.Mesh(geo, hoodMat);
    this.hoodPivot.add(mesh);
    this.model.add(this.hoodPivot);
    this.hood = this.makePart("hood", mesh, posAttr, colAttr, geo, pivot.clone());
    // paint sync
    this.hoodMat.color = this.paintMat.color;
  }
  hoodMat!: THREE.MeshPhysicalMaterial;

  // ------------------------------------------------------------------ interior
  private buildInterior() {
    const spec = this.spec;
    const b = spec.body;
    if (!b.roof) return;
    const len = this.len;
    const [t0, t1] = this.cabinRange;
    const uA = this.uR + t0 * len;
    const uB = this.uR + t1 * len;
    const belt = hermite(b.top, (t0 + t1) / 2);
    const roofMax = Math.max(...b.roof.map((r) => r[1]));
    const g = this.interior;
    const dark = this.mat(0x141517, 0.9, 0.0, { side: THREE.BackSide });
    const tub = new THREE.Mesh(this.track(new THREE.BoxGeometry(this.hw * b.cabinW * 1.6, roofMax - belt + 0.1, uB - uA - 0.3)), dark);
    tub.position.set(0, belt + (roofMax - belt) / 2 - 0.02, -(uA + uB) / 2);
    g.add(tub);
    const seatMat = this.mat(0x1d1f22, 0.8);
    const uSeat = this.uR + b.seatT * len;
    const seatW = Math.min(0.5, this.hw * b.cabinW * 0.55);
    for (const sx of [-1, 1]) {
      const base = new THREE.Mesh(this.track(new THREE.BoxGeometry(seatW, 0.14, 0.5)), seatMat);
      base.position.set(sx * this.hw * b.cabinW * 0.5, belt - 0.06, -uSeat);
      const back = new THREE.Mesh(this.track(new THREE.BoxGeometry(seatW, 0.55, 0.12)), seatMat);
      back.position.set(sx * this.hw * b.cabinW * 0.5, belt + 0.22, -uSeat + 0.26);
      back.rotation.x = -0.15;
      g.add(base, back);
    }
    const dash = new THREE.Mesh(this.track(new THREE.BoxGeometry(this.hw * b.cabinW * 1.7, 0.22, 0.4)), this.mat(0x202226, 0.7));
    const dashT = hermite(b.roof, t0 + (t1 - t0) * 0.12);
    dash.position.set(0, belt + 0.06, -(uSeat - 0.78));
    g.add(dash);
    void dashT;
    const wheel = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.17, 0.02, 8, 20)), this.mat(0x0a0a0a, 0.6));
    wheel.position.set(-this.hw * b.cabinW * 0.5, belt + 0.26, -(uSeat - 0.5));
    wheel.rotation.x = -1.1;
    g.add(wheel);
    this.model.add(g);
  }

  // ------------------------------------------------------------------ wheels
  private buildWheels() {
    const spec = this.spec;
    const R = spec.wheelRadius;
    const ww = spec.wheelWidth;
    const rimR = R * spec.tire.rim;
    // tyre via lathe (axis = Y, then rotate to X)
    const prof: THREE.Vector2[] = [
      new THREE.Vector2(rimR * 0.98, -ww * 0.45),
      new THREE.Vector2(R * 0.84, -ww * 0.5),
      new THREE.Vector2(R * 0.95, -ww * 0.47),
      new THREE.Vector2(R * 0.993, -ww * 0.34),
      new THREE.Vector2(R, -ww * 0.2),
      new THREE.Vector2(R, ww * 0.2),
      new THREE.Vector2(R * 0.993, ww * 0.34),
      new THREE.Vector2(R * 0.95, ww * 0.47),
      new THREE.Vector2(R * 0.84, ww * 0.5),
      new THREE.Vector2(rimR * 0.98, ww * 0.45),
    ];
    const tireGeo = new THREE.LatheGeometry(prof, 36);
    tireGeo.rotateZ(-Math.PI / 2);
    this.geos.push(tireGeo);
    const tireMat = this.mat(0x0d0d0e, 0.92, 0.0);
    const rimMat = this.mat(0xb8bcc2, 0.28, 0.9);
    const darkMat = this.mat(0x16171a, 0.5, 0.6);
    const discMat = this.mat(0x6b6d70, 0.45, 0.8);
    const calMat = this.mat(0xc7141a, 0.4, 0.3);
    // rim barrel + face
    const barrel = new THREE.LatheGeometry(
      [new THREE.Vector2(rimR * 0.2, ww * 0.5), new THREE.Vector2(rimR, ww * 0.44), new THREE.Vector2(rimR * 1.02, ww * 0.2), new THREE.Vector2(rimR, -ww * 0.4), new THREE.Vector2(rimR * 0.9, -ww * 0.4)],
      28,
    );
    barrel.rotateZ(-Math.PI / 2);
    this.geos.push(barrel);
    const spokes: THREE.BufferGeometry[] = [];
    const nS = spec.tire.spokes;
    for (let i = 0; i < nS; i++) {
      const sp = new THREE.BoxGeometry(ww * 0.12, rimR * 0.92, rimR * 0.16);
      sp.translate(ww * 0.4, rimR * 0.5, 0);
      sp.rotateX((i / nS) * Math.PI * 2);
      spokes.push(sp);
    }
    const hub = new THREE.CylinderGeometry(rimR * 0.2, rimR * 0.2, ww * 0.2, 14);
    hub.rotateZ(Math.PI / 2);
    hub.translate(ww * 0.42, 0, 0);
    spokes.push(hub);
    const spokeGeo = mergeSimple(spokes);
    spokes.forEach((s) => s.dispose());
    this.geos.push(spokeGeo);
    const disc = new THREE.CylinderGeometry(rimR * 0.85, rimR * 0.85, 0.025, 24);
    disc.rotateZ(Math.PI / 2);
    disc.translate(-ww * 0.12, 0, 0);
    this.geos.push(disc);
    const cal = new THREE.BoxGeometry(0.06, rimR * 0.5, rimR * 0.4);
    cal.translate(-ww * 0.12, rimR * 0.5, -rimR * 0.2);
    this.geos.push(cal);
    // lugs for off-road tyres
    let lugGeo: THREE.BufferGeometry | null = null;
    if (spec.tire.tread) {
      const lugs: THREE.BufferGeometry[] = [];
      const nl = spec.wheelRadius > 0.6 ? 30 : 24;
      for (let i = 0; i < nl; i++) {
        const l = new THREE.BoxGeometry(ww * 0.9, R * 0.07, R * (spec.wheelRadius > 0.6 ? 0.13 : 0.16));
        l.translate(0, R * 0.985, 0);
        l.rotateX((i / nl) * Math.PI * 2);
        lugs.push(l);
      }
      lugGeo = mergeSimple(lugs);
      lugs.forEach((l) => l.dispose());
      this.geos.push(lugGeo);
    }
    const hubY = (side: number) => side;
    void hubY;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = i % 2 === 1;
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      const face = new THREE.Group();
      face.rotation.y = right ? 0 : Math.PI;
      spin.add(new THREE.Mesh(tireGeo, tireMat));
      if (lugGeo) spin.add(new THREE.Mesh(lugGeo, tireMat));
      spin.add(new THREE.Mesh(barrel, rimMat));
      spin.add(new THREE.Mesh(spokeGeo, rimMat));
      spin.add(new THREE.Mesh(disc, discMat));
      face.add(spin);
      const calM = new THREE.Mesh(cal, calMat);
      face.add(calM);
      const hubBack = new THREE.Mesh(this.track(new THREE.CylinderGeometry(rimR * 0.9, rimR * 0.9, 0.02, 16)), darkMat);
      hubBack.rotation.z = Math.PI / 2;
      hubBack.position.x = -ww * 0.3;
      face.add(hubBack);
      steer.add(face);
      this.model.add(steer);
      this.wheelSteer.push(steer);
      this.wheelSpin.push(spin);
      void front;
    }
    this.placeWheels([0, 0, 0, 0]);
  }

  /** s = suspension length per wheel (mount->hub) */
  private placeWheels(sl: number[]) {
    const spec = this.spec;
    const trav = spec.susp.travel;
    const cStatic = (0.4 * trav) / spec.susp.stiff;
    const mountY = spec.wheelRadius + trav - cStatic;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = i % 2 === 1;
      const track = front ? spec.trackF : spec.trackR;
      const s = sl[i] === 0 ? trav - cStatic : sl[i];
      this.wheelSteer[i].position.set((right ? 1 : -1) * (track / 2), mountY - s, front ? -spec.wheelbase / 2 : spec.wheelbase / 2);
    }
  }

  // ------------------------------------------------------------------ chassis (monster / off-road)
  private buildChassis() {
    const spec = this.spec;
    const m = this.mat(0x15161a, 0.5, 0.7);
    const rail = new THREE.BoxGeometry(0.16, 0.2, this.len * 0.85);
    this.geos.push(rail);
    for (const sx of [-1, 1]) {
      const r = new THREE.Mesh(rail, m);
      r.position.set(sx * this.hw * 0.55, spec.body.bottom - 0.1, 0);
      this.model.add(r);
    }
    const axleGeo = new THREE.CylinderGeometry(0.11, 0.11, spec.trackF - spec.wheelWidth * 0.7, 10);
    axleGeo.rotateZ(Math.PI / 2);
    this.geos.push(axleGeo);
    for (const f of [true, false]) {
      const a = new THREE.Mesh(axleGeo, m);
      this.model.add(a);
      this.axles.push(a);
      void f;
    }
    // shocks (static)
    const shockMat = this.mat(0xffcc00, 0.4, 0.3);
    for (const f of [true, false])
      for (const sx of [-1, 1]) {
        const sh = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 8)), shockMat);
        sh.position.set(sx * (spec.trackF / 2 - 0.25), spec.body.bottom - 0.4, f ? -spec.wheelbase / 2 : spec.wheelbase / 2);
        sh.rotation.z = sx * 0.12;
        this.model.add(sh);
      }
  }

  // ------------------------------------------------------------------ extras / lights
  private addBolt(obj: THREE.Object3D, radius: number, hardness = 1, light?: "head" | "tail") {
    const parent = obj.parent ?? this.model;
    if (!obj.parent) this.model.add(obj);
    this.bolts.push({
      obj,
      home: obj.position.clone(),
      radius,
      broken: false,
      parent,
      homePos: obj.position.clone(),
      homeQuat: obj.quaternion.clone(),
      hardness,
      light,
    });
  }

  private buildExtras() {
    const spec = this.spec;
    const b = spec.body;
    const len = this.len;
    const uF = this.uR + len;
    const uRr = this.uR;
    const trim = this.mat(0x101113, 0.55, 0.4);
    const chrome = this.mat(0xc8ccd2, 0.2, 1.0);
    const topAt = (t: number) => hermite(b.top, t);
    const roofMax = b.roof ? Math.max(...b.roof.map((r) => r[1])) : topAt(0.5);
    for (const ex of b.extras) {
      if (ex === "wing") {
        const g = new THREE.Group();
        const plane = new THREE.Mesh(this.track(new THREE.BoxGeometry(b.width * 0.98, 0.04, 0.42)), this.paintMat);
        plane.position.y = 0.32;
        const endL = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.03, 0.2, 0.42)), this.paintMat);
        endL.position.set(-b.width * 0.49, 0.32, 0);
        const endR = endL.clone();
        endR.position.x = b.width * 0.49;
        for (const sx of [-0.3, 0.3]) {
          const st = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.05, 0.34, 0.12)), trim);
          st.position.set(sx * b.width * 0.5, 0.16, 0);
          g.add(st);
        }
        g.add(plane, endL, endR);
        g.position.set(0, topAt(0.06) - 0.05, -(uRr + 0.28));
        this.model.add(g);
        this.addBolt(g, 0.9, 0.8);
      } else if (ex === "spoiler") {
        const sp = new THREE.Mesh(this.track(new THREE.BoxGeometry(b.width * 0.8, 0.05, 0.22)), this.paintMat);
        sp.position.set(0, topAt(0.06) + 0.06, -(uRr + 0.28));
        sp.rotation.x = 0.1;
        this.model.add(sp);
        this.addBolt(sp, 0.8, 0.8);
      } else if (ex === "scoop") {
        const sc = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.46, 0.07, 0.62)), trim);
        sc.position.set(0, topAt(0.86) + 0.05, -(this.uR + len * 0.86));
        this.model.add(sc);
        this.addBolt(sc, 0.5, 1);
      } else if (ex === "lightbar") {
        if (!b.roof) continue;
        const lb = new THREE.Mesh(
          this.track(new THREE.BoxGeometry(b.width * 0.5, 0.09, 0.14)),
          this.mat(0xffffff, 0.3, 0.2, { emissive: 0xffffee, emissiveIntensity: 0.3 }),
        );
        const tm = (b.roof[0][0] + b.roof[b.roof.length - 1][0]) / 2 + 0.12;
        lb.position.set(0, roofMax + 0.07, -(this.uR + tm * len));
        this.model.add(lb);
        this.addBolt(lb, 0.6, 1);
      } else if (ex === "bullbar") {
        const g = new THREE.Group();
        const tube = this.track(new THREE.CylinderGeometry(0.03, 0.03, b.width * 0.8, 8));
        tube.rotateZ(Math.PI / 2);
        const t1 = new THREE.Mesh(tube, chrome);
        t1.position.set(0, 0.3, 0);
        const t2 = t1.clone();
        t2.position.y = 0.62;
        g.add(t1, t2);
        for (const sx of [-1, 1]) {
          const v = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8)), chrome);
          v.position.set(sx * b.width * 0.38, 0.46, 0);
          g.add(v);
        }
        g.position.set(0, b.bottom + 0.15, -(uF + 0.08));
        this.model.add(g);
        this.addBolt(g, 0.9, 1.5);
      } else if (ex === "roofrack") {
        if (!b.roof) continue;
        const tm = (b.roof[0][0] + b.roof[b.roof.length - 1][0]) / 2;
        const g = new THREE.Group();
        const rl = this.track(new THREE.BoxGeometry(0.03, 0.04, len * 0.3));
        for (const sx of [-1, 1]) {
          const r = new THREE.Mesh(rl, trim);
          r.position.set(sx * this.hw * b.cabinW * 0.62, 0, 0);
          g.add(r);
        }
        for (let i = 0; i < 4; i++) {
          const cr = new THREE.Mesh(this.track(new THREE.BoxGeometry(this.hw * b.cabinW * 1.3, 0.03, 0.03)), trim);
          cr.position.z = (i - 1.5) * 0.28;
          g.add(cr);
        }
        g.position.set(0, roofMax + 0.05, -(this.uR + tm * len));
        this.model.add(g);
        this.addBolt(g, 1, 1.3);
      } else if (ex === "snorkel") {
        const sn = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.04, 0.04, 1.0, 8)), trim);
        sn.position.set(this.hw * 0.78, topAt(0.7) + 0.45, -(this.uR + len * 0.7));
        this.model.add(sn);
        this.addBolt(sn, 0.4, 1);
      } else if (ex === "exhaust") {
        for (const sx of [-1, 1]) {
          const ex2 = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 10)), chrome);
          ex2.rotation.x = Math.PI / 2;
          ex2.position.set(sx * b.width * 0.28, b.bottom + 0.1, -(uRr - 0.02));
          this.model.add(ex2);
          this.addBolt(ex2, 0.3, 1.5);
        }
      } else if (ex === "bedrollbar" || ex === "cage") {
        const g = new THREE.Group();
        const hoopW = b.width * 0.82;
        const mk = (x0: number, y0: number, x1: number, y1: number, z: number) => {
          const dx = x1 - x0;
          const dy = y1 - y0;
          const l = Math.hypot(dx, dy);
          const m = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.03, 0.03, l, 8)), chrome);
          m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
          m.rotation.z = -Math.atan2(dx, dy);
          g.add(m);
        };
        const hb = ex === "cage" ? 0.9 : 0.62;
        for (const zz of ex === "cage" ? [-0.4, 0.4, 1.2] : [0]) {
          mk(-hoopW / 2, 0, -hoopW / 2, hb, zz);
          mk(hoopW / 2, 0, hoopW / 2, hb, zz);
          mk(-hoopW / 2, hb, hoopW / 2, hb, zz);
        }
        const tm = b.bed ? (b.bed[0] + b.bed[1]) / 2 : 0.2;
        g.position.set(0, topAt(tm), -(this.uR + tm * len) - (ex === "cage" ? 0 : 0.0));
        this.model.add(g);
        this.addBolt(g, 1.0, 1.4);
      }
    }
    // mirrors
    if (b.roof) {
      const t = b.roof[0][0] + (b.roof[b.roof.length - 1][0] - b.roof[0][0]) * 0.18;
      for (const sx of [-1, 1]) {
        const mr = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.16, 0.1, 0.07)), this.paintMat);
        mr.position.set(sx * (this.hw * b.cabinW + 0.1), hermite(b.top, t) + 0.14, -(this.uR + t * len));
        this.model.add(mr);
        this.addBolt(mr, 0.25, 0.6);
      }
    }
    // plates + grille
    const plate = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.5, 0.12, 0.02)), this.mat(0xeeeeee, 0.5));
    plate.position.set(0, b.bottom + 0.34, -(uF - 0.01));
    this.model.add(plate);
    const grille = new THREE.Mesh(this.track(new THREE.BoxGeometry(b.width * 0.46, 0.14, 0.03)), this.mat(0x050505, 0.7));
    grille.position.set(0, hermite(b.top, 0.97) - 0.2, -(uF - 0.06));
    this.model.add(grille);
  }

  private buildLights() {
    const spec = this.spec;
    const b = spec.body;
    const len = this.len;
    const uF = this.uR + len;
    const uRr = this.uR;
    const hGeo = this.track(new THREE.BoxGeometry(0.34, 0.1, 0.06));
    const tGeo = this.track(new THREE.BoxGeometry(0.4, 0.08, 0.05));
    for (const sx of [-1, 1]) {
      const h = new THREE.Mesh(hGeo, this.headMat);
      const tt = 0.955;
      h.position.set(sx * b.width * 0.31, hermite(b.top, tt) - 0.08, -(this.uR + tt * len) + 0.02);
      h.rotation.y = sx * 0.2;
      this.model.add(h);
      this.addBolt(h, 0.3, 0.6, "head");
      const t = new THREE.Mesh(tGeo, this.tailMat);
      const tr = 0.045;
      t.position.set(sx * b.width * 0.33, hermite(b.top, tr) - 0.06, -(this.uR + tr * len) - 0.02);
      t.rotation.y = sx * 0.12;
      this.model.add(t);
      this.addBolt(t, 0.3, 0.6, "tail");
    }
    void uF;
    void uRr;
  }

  // ------------------------------------------------------------------ per-frame sync
  private tmpV = new THREE.Vector3();
  brakeLights = false;
  lightsOn = false;

  sync(v: Vehicle, dt: number) {
    this.root.position.copy(v.pos);
    this.root.quaternion.copy(v.q);
    const sl = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      sl[i] = w.grounded ? Math.max(w.s, -0.03) : v.spec.susp.travel;
      this.wheelSteer[i].rotation.y = -w.steerAngle;
      this.wheelSpin[i].rotation.x = w.angle;
    }
    this.placeWheels(sl.map((s) => (s === 0 ? 1e-6 : s)));
    // solid axles follow wheel heights
    if (this.axles.length === 2) {
      for (let k = 0; k < 2; k++) {
        const a = this.axles[k];
        const l = this.wheelSteer[k * 2];
        const r = this.wheelSteer[k * 2 + 1];
        a.position.set(0, (l.position.y + r.position.y) / 2, l.position.z);
        a.rotation.z = Math.atan2(r.position.y - l.position.y, r.position.x - l.position.x);
      }
    }
    this.brakeLights = v.brakeOut > 0.05 || (v.reversing && v.throttleOut > 0.05 && false);
    this.tailMat.emissiveIntensity = this.lightsOn ? (this.brakeLights ? 2.2 : 0.9) : this.brakeLights ? 2.0 : 0.15;
    this.headMat.emissiveIntensity = this.lightsOn ? 2.4 : 0.1;
    // reverse lights white-ish ignored for brevity
    this.updateDebris(dt);
    this.updateHood(dt);
    this.flushDirty();
  }

  private updateHood(dt: number) {
    if (!this.hood || this.hoodGone) return;
    const target = this.damage.front > 0.3 ? clamp((this.damage.front - 0.3) * 1.1, 0, 0.95) : 0;
    this.hoodAngle += (target - this.hoodAngle) * Math.min(1, dt * 4);
    this.hoodPivot.rotation.x = this.hoodAngle;
  }

  private flushDirty() {
    for (const p of this.parts) {
      if (!p.dirty) continue;
      p.dirty = false;
      p.pos.needsUpdate = true;
      p.colors.needsUpdate = true;
      if (p.gColors) p.gColors.needsUpdate = true;
      for (const g of p.geos) {
        g.computeVertexNormals();
        g.computeBoundingSphere();
        g.computeBoundingBox();
      }
    }
  }

  // ------------------------------------------------------------------ damage
  /** apply an impact event. Returns the severity (0..1+) so the game can play effects */
  applyImpact(ev: ImpactEvent, damageMul: number): number {
    if (damageMul <= 0) return 0;
    const spec = this.spec;
    const v = ev.speed;
    if (v < 2.2) return 0;
    const dur = spec.durability;
    const sev = clamp(Math.pow((v - 2.0) / 24, 1.15) / dur, 0, 1.4) * damageMul;
    const typeScale = ev.type === "tree" || ev.type === "pole" ? 0.7 : ev.type === "rock" ? 0.9 : 1.1;
    const depth = Math.min(1.1, (v - 2.0) * 0.05 * damageMul / dur);
    const radius = (0.5 + Math.min(1.0, v * 0.045)) * typeScale;
    const p = this.tmpV.set(ev.px, ev.py, ev.pz);
    const dir = new THREE.Vector3(ev.dx, ev.dy, ev.dz).normalize();
    // glass breaks first
    for (const part of this.parts) this.deformPart(part, p, dir, depth, radius, sev);
    // zone damage
    const add = sev * 0.55;
    if (ev.kind === "roof" || dir.y < -0.6) this.damage.top = Math.min(1, this.damage.top + add);
    else if (Math.abs(dir.z) > Math.abs(dir.x)) {
      if (dir.z > 0) this.damage.front = Math.min(1, this.damage.front + add);
      else this.damage.rear = Math.min(1, this.damage.rear + add);
    } else if (dir.x > 0) this.damage.left = Math.min(1, this.damage.left + add);
    else this.damage.right = Math.min(1, this.damage.right + add);
    const d = this.damage;
    d.total = Math.min(1, (d.front + d.rear + d.left + d.right + d.top) / 2.2);
    d.engine = clamp(1 - d.front * 0.85 - d.total * 0.15, 0, 1);
    // bolt-ons break
    for (const bo of this.bolts) {
      if (bo.broken) continue;
      const dist = bo.obj.position.distanceTo(p);
      if (dist < bo.radius + radius * 0.6 && v > 6 / bo.hardness) this.detach(bo, dir, v);
    }
    // hood flies off in a heavy frontal
    if (!this.hoodGone && this.hood && d.front > 0.85 && v > 14 && dir.z > 0.4) this.detachHood(dir, v);
    return sev;
  }

  private deformPart(part: DeformPart, p: V3, dir: V3, depth: number, radius: number, sev: number) {
    const pos = part.pos.array as Float32Array;
    const orig = part.orig;
    const col = part.colors.array as Float32Array;
    const ox = part.offset.x;
    const oy = part.offset.y;
    const oz = part.offset.z;
    const nrm = part.mesh.geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const R2 = radius * radius;
    const maxDef = 1.25;
    const n = pos.length / 3;
    let touched = false;
    const gcol = part.gColors ? (part.gColors.array as Float32Array) : null;
    const flag = part.glassFlag;
    const crackR = radius * 1.6;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3] + ox;
      const y = pos[i * 3 + 1] + oy;
      const z = pos[i * 3 + 2] + oz;
      const dx = x - p.x;
      const dy = y - p.y;
      const dz = z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      // glass cracking has a larger radius
      if (gcol && flag && flag[i] && d2 < crackR * crackR) {
        const w = 1 - Math.sqrt(d2) / crackR;
        if (sev * w > 0.12) {
          const k = i * 4;
          const crack = clamp((sev * w - 0.12) * 3, 0, 1);
          const h = hash2(i, 7, 3);
          gcol[k] = lerp(gcol[k], 0.72 + h * 0.2, crack);
          gcol[k + 1] = lerp(gcol[k + 1], 0.78 + h * 0.18, crack);
          gcol[k + 2] = lerp(gcol[k + 2], 0.82 + h * 0.15, crack);
          gcol[k + 3] = lerp(gcol[k + 3], sev * w > 0.6 ? 0.0 : 0.85, crack);
          touched = true;
        }
      }
      if (d2 > R2) continue;
      const d = Math.sqrt(d2);
      let w = 1 - d / radius;
      w = w * w * (3 - 2 * w);
      let k = 0.7 + 0.6 * hash2(i, 13, 5);
      if (nrm) {
        const facing = nrm.getX(i) * dir.x + nrm.getY(i) * dir.y + nrm.getZ(i) * dir.z;
        if (facing > 0.55) k *= 0.35; // far side of the part
      }
      const disp = depth * w * k;
      let nx = x + dir.x * disp + (hash2(i, 1, 9) - 0.5) * 0.22 * disp;
      let ny = y + dir.y * disp + (hash2(i, 2, 9) - 0.5) * 0.22 * disp;
      let nz = z + dir.z * disp + (hash2(i, 3, 9) - 0.5) * 0.22 * disp;
      // limit total deformation from the original shape
      const lx = orig[i * 3] + ox;
      const ly = orig[i * 3 + 1] + oy;
      const lz = orig[i * 3 + 2] + oz;
      const ex = nx - lx;
      const ey = ny - ly;
      const ez = nz - lz;
      const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (el > maxDef) {
        const s = maxDef / el;
        nx = lx + ex * s;
        ny = ly + ey * s;
        nz = lz + ez * s;
      }
      pos[i * 3] = nx - ox;
      pos[i * 3 + 1] = ny - oy;
      pos[i * 3 + 2] = nz - oz;
      // scratch / scorch the paint
      const c = i * 4;
      const f = 1 - clamp(w * sev * 0.55, 0, 0.7);
      col[c] *= f;
      col[c + 1] *= f;
      col[c + 2] *= f;
      touched = true;
    }
    if (touched) part.dirty = true;
  }

  private detach(bo: Bolt, dir: V3, speed: number) {
    bo.broken = true;
    const parent = this.root.parent;
    if (bo.light) {
      bo.obj.visible = false;
      return;
    }
    if (!parent) {
      bo.obj.visible = false;
      return;
    }
    parent.attach(bo.obj);
    const vel = new THREE.Vector3(dir.x, 0.4, dir.z).applyQuaternion(this.root.quaternion).multiplyScalar(-speed * 0.15 * (0.5 + Math.random()));
    vel.y += 2 + Math.random() * 2;
    this.debris.push({ obj: bo.obj, vel, spin: new THREE.Vector3(Math.random() * 6 - 3, Math.random() * 6 - 3, Math.random() * 6 - 3), life: 60, rest: false });
  }

  private detachHood(dir: V3, speed: number) {
    if (!this.hood) return;
    this.hoodGone = true;
    const parent = this.root.parent;
    if (!parent) {
      this.hoodPivot.visible = false;
      return;
    }
    parent.attach(this.hoodPivot);
    const vel = new THREE.Vector3(0, 5 + speed * 0.2, 0).add(new THREE.Vector3(dir.x, 0, dir.z).applyQuaternion(this.root.quaternion).multiplyScalar(-speed * 0.3));
    this.debris.push({ obj: this.hoodPivot, vel, spin: new THREE.Vector3(Math.random() * 4, Math.random() * 3, Math.random() * 3), life: 60, rest: false });
  }

  worldRef: World | null = null;

  private updateDebris(dt: number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      if (d.rest) continue;
      d.vel.y -= 9.81 * dt;
      d.obj.position.addScaledVector(d.vel, dt);
      d.obj.rotation.x += d.spin.x * dt;
      d.obj.rotation.y += d.spin.y * dt;
      d.obj.rotation.z += d.spin.z * dt;
      const gh = this.worldRef ? this.worldRef.groundHeight(d.obj.position.x, d.obj.position.z) : -1e9;
      if (d.obj.position.y < gh + 0.15) {
        d.obj.position.y = gh + 0.15;
        if (d.vel.y < -1.5) {
          d.vel.y *= -0.35;
          d.vel.x *= 0.7;
          d.vel.z *= 0.7;
          d.spin.multiplyScalar(0.6);
        } else {
          d.vel.set(0, 0, 0);
          d.spin.set(0, 0, 0);
          d.rest = true;
        }
      }
    }
  }

  /** world position of the front of the hood (smoke / fire source) */
  engineWorldPos(out: V3) {
    const b = this.spec.body;
    out.set(0, hermite(b.top, 0.88) + 0.1, -(this.uR + this.len * 0.86));
    return this.model.localToWorld(out);
  }

  // ------------------------------------------------------------------ repair
  repair() {
    for (const p of this.parts) {
      (p.pos.array as Float32Array).set(p.orig);
      (p.colors.array as Float32Array).set(p.colorsOrig);
      if (p.gColors && p.gColorsOrig) (p.gColors.array as Float32Array).set(p.gColorsOrig);
      p.pos.needsUpdate = true;
      p.colors.needsUpdate = true;
      if (p.gColors) p.gColors.needsUpdate = true;
      for (const g of p.geos) {
        g.computeVertexNormals();
        g.computeBoundingSphere();
      }
      p.dirty = false;
    }
    for (const bo of this.bolts) {
      if (bo.broken || bo.obj.parent !== bo.parent) {
        bo.parent.add(bo.obj);
        bo.obj.position.copy(bo.homePos);
        bo.obj.quaternion.copy(bo.homeQuat);
        bo.obj.scale.set(1, 1, 1);
        bo.broken = false;
      }
      bo.obj.visible = true;
    }
    if (this.hood) {
      this.model.add(this.hoodPivot);
      this.hoodPivot.position.copy(this.hood.offset);
      this.hoodPivot.rotation.set(0, 0, 0);
      this.hoodPivot.visible = true;
    }
    this.hoodGone = false;
    this.hoodAngle = 0;
    this.debris.length = 0;
    this.damage = { front: 0, rear: 0, left: 0, right: 0, top: 0, total: 0, engine: 1 };
    this.smokeLevel = 0;
  }

  get smoke() {
    return this.smokeLevel;
  }

  dispose() {
    for (const d of this.debris) d.obj.parent?.remove(d.obj);
    this.root.parent?.remove(this.root);
    for (const g of this.geos) g.dispose();
    for (const p of this.parts) for (const g of p.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

/** merge geometries (position/normal only, non-indexed) without extra deps */
function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    if (g !== g0) g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

export type { BodySpec };
