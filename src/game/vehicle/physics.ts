// Rigid-body vehicle simulation: raycast suspension, brush/Pacejka-style tyres with combined slip,
// engine + automatic gearbox, aero, ground scraping, buoyancy and obstacle collisions.
// Local axes: +x right, +y up, -z forward. Origin = centre of mass.

import * as THREE from "three";
import { CarSpec } from "../data/cars";
import { SURFACES, SURF_COUNT } from "../data/maps";
import { Obstacle, World, GroundSample } from "../world/world";
import { clamp, lerp } from "../world/noise";

const G = 9.81;
const RHO = 1.2;

export interface DriveInput {
  throttle: number;
  brake: number;
  steer: number; // -1 left .. +1 right
  handbrake: number;
}

export interface Assists {
  abs: boolean;
  tcs: boolean;
  esc: number; // 0..1
}

export interface Wheel {
  front: boolean;
  right: boolean;
  driven: boolean;
  steer: boolean;
  radius: number;
  // local mount (top of suspension) relative to COM
  mx: number;
  my: number;
  mz: number;
  // state
  grounded: boolean;
  s: number; // suspension length (mount -> hub)
  c: number; // compression
  cPrev: number;
  omega: number;
  angle: number;
  steerAngle: number;
  load: number;
  surf: number;
  slip: number; // combined normalised slip
  slipLat: number;
  slipLong: number;
  inWater: boolean;
  contact: THREE.Vector3;
  normal: THREE.Vector3;
  mu: number;
  roll: number;
  loose: number;
  sink: number;
  speedLong: number;
  lastMark: THREE.Vector3;
  hasMark: boolean;
}

export interface ImpactEvent {
  kind: "obstacle" | "ground" | "roof";
  type: string;
  // model-space contact point (origin at ground below wheelbase centre)
  px: number;
  py: number;
  pz: number;
  // direction the surface is pushed (into the car), model space
  dx: number;
  dy: number;
  dz: number;
  speed: number;
}

interface Contact {
  x: number;
  z: number;
  nx: number;
  nz: number;
  pen: number;
  type: string;
  vn: number;
  jn: number;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const v4 = new THREE.Vector3();
const v5 = new THREE.Vector3();
const qi = new THREE.Quaternion();
const gs: GroundSample = { h: 0, nx: 0, ny: 1, nz: 0, surf: 1 };

export class Vehicle {
  spec: CarSpec;
  pos = new THREE.Vector3();
  q = new THREE.Quaternion();
  vel = new THREE.Vector3();
  ang = new THREE.Vector3();
  fwd = new THREE.Vector3(0, 0, -1);
  right = new THREE.Vector3(1, 0, 0);
  up = new THREE.Vector3(0, 1, 0);
  wheels: Wheel[] = [];

  mass: number;
  Ix: number;
  Iy: number;
  Iz: number;
  comModel: THREE.Vector3;

  // drivetrain
  rpm: number;
  gear = 1;
  reversing = false;
  shiftTimer = 0;
  cutTimer = 0;
  throttleOut = 0;
  brakeOut = 0;
  steerAngle = 0;
  speed = 0; // signed forward speed m/s
  speedAbs = 0;
  tcsActive = false;
  absActive = false;
  escActive = false;
  tcsMul = 1;

  // damage coupling (set by damage model)
  powerMul = 1;
  gripMul = 1;
  brakeMul = 1;
  steerBias = 0;
  steerLimit = 1;

  assists: Assists = { abs: true, tcs: true, esc: 0.4 };

  // contact tracking
  airborne = false;
  airTime = 0;
  inWaterDepth = 0;
  scrape = 0; // 0..1 intensity of body scraping
  scrapePoint = new THREE.Vector3();
  roofContact = false;
  impacts: ImpactEvent[] = [];
  lands: number[] = [];
  surfaceUnder = 1;
  lastVy = 0;

  // geometry
  hullGround: THREE.Vector3[] = [];
  hullGroundTop: boolean[] = [];
  hullPrev: boolean[] = [];
  perim: [number, number][] = [];
  hl: number;
  hw: number;
  boxOff: number;
  yBottom: number;
  yTop: number;

  private Fx = new THREE.Vector3();
  private Tq = new THREE.Vector3();
  private contacts: Contact[] = [];
  private obs: Obstacle[] = [];
  private torqueNorm: number;
  private tdv = [0, 0, 0, 0];
  private dvTmp = new THREE.Vector3();
  private dwTmp = new THREE.Vector3();
  private limiterTimer = 0;
  private kSpring: number[] = [];
  private cDamp: number[] = [];
  private iw: number;

  constructor(spec: CarSpec) {
    this.spec = spec;
    this.mass = spec.mass;
    const b = spec.body;
    const len = spec.wheelbase + spec.ovF + spec.ovR;
    this.comModel = new THREE.Vector3(0, spec.comY, -spec.comZ);
    const hgt = spec.height;
    const k = 1.05;
    this.Ix = (spec.mass / 12) * (hgt * hgt + len * len) * k;
    this.Iy = (spec.mass / 12) * (b.width * b.width + len * len) * 1.15;
    this.Iz = (spec.mass / 12) * (b.width * b.width + hgt * hgt) * 1.1;
    this.rpm = spec.idle;
    this.iw = 1.4 * Math.pow(spec.wheelRadius / 0.34, 2.2);

    // static weight distribution from COM position
    const wb = spec.wheelbase;
    const frontShare = clamp(0.5 - spec.comZ / wb, 0.3, 0.7);
    const R = spec.wheelRadius;
    const trav = spec.susp.travel;
    const cStatic = (0.4 * trav) / spec.susp.stiff;
    const mountY = R + trav - cStatic;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = i % 2 === 1;
      const track = front ? spec.trackF : spec.trackR;
      const wz = front ? -wb / 2 : wb / 2;
      const mx = (right ? 1 : -1) * (track / 2);
      const w: Wheel = {
        front,
        right,
        driven: spec.drive === "AWD" || (spec.drive === "RWD" && !front) || (spec.drive === "FWD" && front),
        steer: front,
        radius: R,
        mx,
        my: mountY - this.comModel.y,
        mz: wz - this.comModel.z,
        grounded: false,
        s: trav,
        c: 0,
        cPrev: 0,
        omega: 0,
        angle: 0,
        steerAngle: 0,
        load: 0,
        surf: 1,
        slip: 0,
        slipLat: 0,
        slipLong: 0,
        inWater: false,
        contact: new THREE.Vector3(),
        normal: new THREE.Vector3(0, 1, 0),
        mu: 1,
        roll: 0.015,
        loose: 1,
        sink: 0,
        speedLong: 0,
        lastMark: new THREE.Vector3(),
        hasMark: false,
      };
      this.wheels.push(w);
      const share = (front ? frontShare : 1 - frontShare) / 2;
      const m = spec.mass * share;
      const kk = (m * G) / cStatic;
      this.kSpring.push(kk);
      this.cDamp.push(spec.susp.damp * 2 * Math.sqrt(kk * m));
    }

    // hull points
    const hw = b.width / 2;
    const zf = -(wb / 2 + spec.ovF);
    const zr = wb / 2 + spec.ovR;
    const yb = Math.max(b.bottom, 0.1);
    const toLocal = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).sub(this.comModel);
    const pushGround = (x: number, y: number, z: number, top = false) => {
      this.hullGround.push(toLocal(x, y, z));
      this.hullGroundTop.push(top);
      this.hullPrev.push(false);
    };
    pushGround(-hw * 0.95, yb, zf * 0.96);
    pushGround(hw * 0.95, yb, zf * 0.96);
    pushGround(-hw * 0.95, yb, zr * 0.96);
    pushGround(hw * 0.95, yb, zr * 0.96);
    pushGround(0, yb, zf * 0.9);
    pushGround(0, yb, zr * 0.9);
    pushGround(0, yb, 0);
    const roof = hgt;
    const zc1 = zf * 0.35 + zr * 0.2;
    const zc2 = zr * 0.35 + zf * 0.2;
    pushGround(-hw * 0.7, roof, zc1, true);
    pushGround(hw * 0.7, roof, zc1, true);
    pushGround(-hw * 0.7, roof, zc2, true);
    pushGround(hw * 0.7, roof, zc2, true);
    this.hl = (wb + spec.ovF + spec.ovR) / 2;
    this.hw = hw;
    this.boxOff = (spec.ovF - spec.ovR) / 2 - spec.comZ;
    this.yBottom = yb;
    this.yTop = hgt;
    const hl = this.hl;
    for (const bb of [-hw, -hw / 2, 0, hw / 2, hw]) {
      this.perim.push([hl, bb]);
      this.perim.push([-hl, bb]);
    }
    for (const a of [-hl / 2, 0, hl / 2]) {
      this.perim.push([a, -hw]);
      this.perim.push([a, hw]);
    }

    // torque curve normalisation so that peak power ~= spec.hp
    const rpmP = spec.redline * 0.86;
    const wP = (rpmP * 2 * Math.PI) / 60;
    this.torqueNorm = (spec.hp * 745.7) / wP / this.curve(rpmP);
  }

  /** normalised torque curve 0..1 */
  private curve(rpm: number): number {
    const s = this.spec;
    if (rpm <= s.peakRpm) {
      const t = clamp((rpm - s.idle * 0.5) / (s.peakRpm - s.idle * 0.5), 0, 1);
      return lerp(0.55, 1, Math.sin(t * Math.PI * 0.5));
    }
    const t = clamp((rpm - s.peakRpm) / (s.redline - s.peakRpm), 0, 1.1);
    return lerp(1, 0.68, Math.pow(t, 1.25));
  }

  engineTorque(rpm: number): number {
    return this.torqueNorm * this.curve(rpm);
  }

  get gearRatio(): number {
    return this.gear > 0 ? this.spec.gears[this.gear - 1] : this.spec.reverse;
  }

  /** model-space point from local */
  localToModel(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).add(this.comModel);
  }

  reset(x: number, z: number, yaw: number, world: World, lift = 0.4) {
    const h = world.groundHeight(x, z);
    this.q.setFromAxisAngle(v1.set(0, 1, 0), yaw);
    this.pos.set(x, h + this.spec.comY + lift, z);
    this.vel.set(0, 0, 0);
    this.ang.set(0, 0, 0);
    this.rpm = this.spec.idle;
    this.gear = 1;
    this.reversing = false;
    for (const w of this.wheels) {
      w.omega = 0;
      w.c = 0;
      w.cPrev = 0;
      w.hasMark = false;
    }
    this.updateBasis();
  }

  /** put the car upright keeping heading */
  flipUpright(world: World) {
    this.updateBasis();
    const fx = this.fwd.x;
    const fz = this.fwd.z;
    const yaw = Math.atan2(-fx, -fz);
    const h = world.groundHeight(this.pos.x, this.pos.z);
    this.q.setFromAxisAngle(v1.set(0, 1, 0), yaw);
    this.pos.y = h + this.spec.comY + 0.8;
    this.vel.multiplyScalar(0.2);
    this.ang.set(0, 0, 0);
    this.updateBasis();
  }

  private updateBasis() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.q);
    this.right.set(1, 0, 0).applyQuaternion(this.q);
    this.up.set(0, 1, 0).applyQuaternion(this.q);
  }

  /** world position of a local point */
  worldPoint(l: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(l).applyQuaternion(this.q).add(this.pos);
  }

  update(frameDt: number, inp: DriveInput, world: World) {
    const step = 1 / 120;
    const t = Math.min(frameDt, 0.06);
    this.impacts.length = 0;
    this.lands.length = 0;
    const n = Math.max(1, Math.round(t / step));
    const dt = t / n;
    for (let i = 0; i < n; i++) this.step(dt, inp, world);
  }

  private step(dt: number, inp: DriveInput, world: World) {
    const spec = this.spec;
    const m = this.mass;
    this.updateBasis();
    const F = this.Fx.set(0, -m * G, 0);
    const T = this.Tq.set(0, 0, 0);
    const fwd = this.fwd;
    const right = this.right;
    const up = this.up;
    this.speed = this.vel.dot(fwd);
    this.speedAbs = Math.abs(this.speed);

    // ---------------------------------------------------------------- inputs / gearbox logic
    const steerIn = clamp(inp.steer, -1, 1);
    if (!this.reversing && inp.brake > 0.1 && inp.throttle < 0.1 && this.speed < 0.8) {
      this.reversing = true;
      this.gear = -1;
    } else if (this.reversing && inp.throttle > 0.1 && inp.brake < 0.1 && this.speed > -0.8) {
      this.reversing = false;
      this.gear = 1;
    }
    let drive = this.reversing ? inp.brake : inp.throttle;
    let brakeIn = this.reversing ? inp.throttle : inp.brake;
    if (this.assists.tcs && drive > 0) drive *= this.tcsMul;
    if (inp.throttle < 0.02 && inp.brake < 0.02 && this.speedAbs < 0.5 && inp.handbrake < 0.1) brakeIn = Math.max(brakeIn, 0.35);

    // average driven wheel speed
    let sumW = 0;
    let nd = 0;
    for (const w of this.wheels) {
      if (w.driven) {
        sumW += w.omega;
        nd++;
      }
    }
    const avgW = nd ? sumW / nd : 0;
    const ratio = this.gearRatio * spec.finalDrive;
    const rpmWheel = (Math.abs(avgW) * ratio * 60) / (2 * Math.PI);
    const rpmGround = (this.speedAbs / spec.wheelRadius) * ratio * (60 / (2 * Math.PI));
    const rpmShift = Math.max(rpmGround, Math.min(this.rpm, rpmGround * 1.5 + 1500));
    if (this.gear > 0 && !this.reversing) this.autoShift(drive, rpmShift, rpmGround);
    if (this.speedAbs < 1.5 && !this.reversing && this.gear > 1 && drive < 0.1) this.gear = 1;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.limiterTimer = Math.max(0, this.limiterTimer - dt);
    const launch = spec.idle + (spec.peakRpm * 0.75 - spec.idle) * drive;
    const clutchFloor = Math.abs(this.gear) === 1 ? launch : spec.idle;
    const rpmTarget = Math.max(rpmWheel, clutchFloor, spec.idle);
    this.rpm += (rpmTarget - this.rpm) * Math.min(1, dt * (rpmTarget > this.rpm ? 16 : 7));
    if (this.rpm > spec.redline) this.limiterTimer = 0.06;
    this.rpm = Math.min(this.rpm, spec.redline * 1.03);

    let wheelTorque = 0;
    if (this.shiftTimer <= 0 && this.limiterTimer <= 0) {
      const te = this.engineTorque(this.rpm) * drive * this.powerMul;
      let tr = te * ratio * 0.9;
      // engine braking when lifting
      if (drive < 0.05 && rpmWheel > spec.idle * 1.1) tr -= this.torqueNorm * 0.1 * (this.rpm / spec.redline) * ratio * 0.9;
      wheelTorque = this.reversing ? -tr : tr;
    }
    this.throttleOut = drive;
    this.brakeOut = brakeIn;

    // ---------------------------------------------------------------- steering
    const sp = this.speedAbs;
    // physical steering limit: never ask for much more lateral grip than the tyres can deliver
    let muAvg = 0;
    for (const w of this.wheels) muAvg += w.mu;
    muAvg = muAvg / 4 + (this.assists.esc > 0 ? 0.1 : 0);
    const aLat = G * (muAvg * 1.55 + 0.15);
    const lim = clamp(((aLat * spec.wheelbase) / Math.max(sp * sp, 1)) / spec.steerMax, 0.09, 1);
    const target = steerIn * spec.steerMax * lim * this.steerLimit + this.steerBias;
    const rate = (Math.abs(target) > Math.abs(this.steerAngle) ? 2.6 : 3.6) * (1 + 0.5 * (1 - lim));
    this.steerAngle += clamp(target - this.steerAngle, -rate * dt, rate * dt);

    // ---------------------------------------------------------------- suspension geometry pass
    const nW = this.wheels;
    let contacts = 0;
    for (let i = 0; i < 4; i++) {
      const w = nW[i];
      v1.set(w.mx, w.my, w.mz).applyQuaternion(this.q).add(this.pos); // mount world
      const upY = Math.max(up.y, 0.12);
      world.sample(v1.x, v1.z, gs);
      let L = (v1.y - gs.h) / upY;
      v2.copy(v1).addScaledVector(up, -L);
      world.sample(v2.x, v2.z, gs);
      L = (v1.y - gs.h) / upY;
      v2.copy(v1).addScaledVector(up, -L);
      // blended surface properties
      let mu = 0;
      let roll = 0;
      let sink = 0;
      let loose = 0;
      const wts = world.weights;
      let best = 0;
      for (let k = 0; k < SURF_COUNT; k++) {
        const wk = wts[k];
        if (wk < 0.001) continue;
        const sf = SURFACES[k];
        mu += wk * lerp(sf.mu, sf.muOff, spec.offroad);
        roll += wk * sf.roll;
        sink += wk * sf.sink;
        loose += wk * sf.loose;
        if (wk > wts[best]) best = k;
      }
      w.surf = best;
      w.mu = mu * spec.grip * this.gripMul;
      w.roll = roll;
      w.loose = loose;
      const sinkMul = clamp(0.28 / spec.wheelWidth, 0.3, 1.2);
      w.sink = sink * sinkMul;
      L += w.sink;
      const s = L - w.radius;
      w.grounded = up.y > 0.1 && s < spec.susp.travel;
      w.s = Math.min(s, spec.susp.travel);
      w.cPrev = w.c;
      w.c = w.grounded ? spec.susp.travel - s : 0;
      if (w.grounded) {
        contacts++;
        w.contact.set(v2.x, gs.h, v2.z);
        w.normal.set(gs.nx, gs.ny, gs.nz);
      }
      w.inWater = world.waterLevelAt(v1.x, v1.z) > v1.y - w.radius - 0.1 - spec.susp.travel * 0.5;
    }

    // landing detection
    const wasAir = this.airborne;
    this.airborne = contacts === 0;
    if (this.airborne) this.airTime += dt;
    else {
      if (wasAir && this.airTime > 0.25 && this.lastVy < -3) this.lands.push(-this.lastVy);
      this.airTime = 0;
    }
    this.lastVy = this.vel.y;

    // ---------------------------------------------------------------- suspension forces + tyres
    const t4 = this.mass * 0.25;
    const Fz0 = t4 * G;
    const tdv = this.tdv;
    for (let i = 0; i < 4; i++) {
      const w = nW[i];
      let td = 0;
      if (w.driven) {
        if (spec.drive === "AWD") td = (wheelTorque * (w.front ? 1 - spec.awdRear : spec.awdRear)) / 2;
        else td = wheelTorque / nd;
        if (this.assists.tcs && w.slipLong > 0.3) td *= clamp(1 - (w.slipLong - 0.3) * 3, 0.15, 1);
      }
      tdv[i] = td;
    }
    // limited-slip differential on each driven axle
    for (let p = 0; p < 4; p += 2) {
      const a = nW[p];
      const b = nW[p + 1];
      if (!a.driven || !b.driven) continue;
      const dw = (a.omega - b.omega) * a.radius;
      const cap = Math.abs(tdv[p] + tdv[p + 1]) * 0.75 + 250;
      const lock = clamp(dw * 900, -cap, cap);
      tdv[p] -= lock;
      tdv[p + 1] += lock;
    }
    let maxSlipDriven = 0;
    let anyAbs = false;
    let wheelsOn = 0;
    for (let i = 0; i < 4; i++) {
      const w = nW[i];
      const k = this.kSpring[i];
      let Fn = 0;
      if (w.grounded) {
        const cDot = (w.c - w.cPrev) / dt;
        const cd = this.cDamp[i] * (cDot > 0 ? 0.75 : 1.25);
        Fn = k * w.c + cd * cDot;
        if (w.s < 0) Fn += k * 8 * -w.s;
        // anti-roll bar
        const other = nW[i ^ 1];
        const arb = spec.susp.arb * k * (w.c - other.c);
        Fn += arb;
        if (Fn < 0) Fn = 0;
        // clamp absurd spikes (hard landings handled by bump stops)
        Fn = Math.min(Fn, Fz0 * 14);
      }
      w.load = Fn;

      // wheel drive / brake torque
      const Td = tdv[i];
      let Tb = 0;
      const bShare = w.front ? spec.brakeBias : 1 - spec.brakeBias;
      let bIn = brakeIn;
      if (w.grounded && this.assists.abs && bIn > 0.2 && w.slipLong < -0.17 && this.speedAbs > 3) {
        bIn *= 0.25;
        anyAbs = true;
      }
      Tb = bIn * spec.brake * 2 * bShare * 0.5 * this.brakeMul;
      if (!w.front && inp.handbrake > 0.1) Tb = Math.max(Tb, spec.brake * 1.4 * inp.handbrake);

      // steer angle per wheel
      w.steerAngle = w.steer ? this.steerAngle : 0;

      if (!w.grounded || Fn <= 0) {
        // free-spinning wheel
        w.omega += (Td / (this.iw + (w.driven ? 1.2 : 0))) * dt;
        const db = (dt * Tb) / this.iw;
        if (Math.abs(w.omega) <= db) w.omega = 0;
        else w.omega -= Math.sign(w.omega) * db;
        w.omega *= 1 - 0.1 * dt;
        w.slip = 0;
        w.slipLat = 0;
        w.slipLong = 0;
        w.angle += w.omega * dt;
        continue;
      }
      wheelsOn++;

      // suspension force along body up at the contact point
      v3.copy(w.contact);
      v4.copy(up).multiplyScalar(Fn);
      F.add(v4);
      v5.copy(v3).sub(this.pos);
      T.add(v1.crossVectors(v5, v4));

      // contact velocity
      const rr = v5;
      const vc = v2.copy(this.vel).add(v1.crossVectors(this.ang, rr));
      const gn = w.normal;
      // wheel forward (steered) projected on ground plane
      const sc = Math.cos(w.steerAngle);
      const ss = Math.sin(w.steerAngle);
      const wf = v3.copy(fwd).multiplyScalar(sc).addScaledVector(right, ss);
      wf.addScaledVector(gn, -wf.dot(gn)).normalize();
      const side = v4.crossVectors(wf, gn).normalize();
      const vlong = vc.dot(wf);
      const vlat = vc.dot(side);
      w.speedLong = vlong;

      const mu0 = w.mu * (1 - 0.05 * clamp(Fn / Fz0 - 1, -0.8, 2));
      const loose = w.loose || 1;
      const rollC = w.roll || 0.015;
      const kp = 0.13 * loose;
      const ap = 0.14 * loose;
      const vref = Math.max(Math.abs(vlong), 2.5);
      const R = w.radius;
      const drop = 0.2 / loose;

      const calc = (om: number) => {
        const kappa = (om * R - vlong) / vref;
        const ta = vlat / vref;
        const sx = kappa / kp;
        const sy = ta / ap;
        const nu = Math.sqrt(sx * sx + sy * sy);
        let f: number;
        if (nu < 1e-6) return { fx: 0, fy: 0, nu: 0, kappa, ta };
        f = nu < 1 ? Math.sin(nu * Math.PI * 0.5) : 1 - drop * (1 - Math.exp(-(nu - 1) * 1.2));
        const fm = mu0 * Fn * f;
        return { fx: (fm * sx) / nu, fy: (-fm * sy) / nu, nu, kappa, ta };
      };

      let r0 = calc(w.omega);
      const D = ((mu0 * Fn * 1.7) / (kp * vref)) * R;
      let om1 = w.omega + (dt * (Td - R * r0.fx)) / (this.iw + (w.driven ? 1.2 : 0) + dt * R * D);
      const db = (dt * Tb) / this.iw;
      if (Math.abs(om1) <= db) om1 = 0;
      else om1 -= Math.sign(om1) * db;
      w.omega = om1;
      r0 = calc(om1);
      let fx = r0.fx;
      let fy = r0.fy;
      // stability clamp: never reverse lateral / longitudinal velocity inside one step
      const fyMax = (t4 * Math.abs(vlat)) / dt;
      fy = clamp(fy, -fyMax, fyMax);
      const slipSpd = om1 * R - vlong;
      if (Tb > 0 && Math.abs(slipSpd) > 0) {
        // braking cannot push the car backwards through zero
        const fxMax = (t4 * Math.abs(vlong)) / dt + 50;
        if (om1 === 0 || vlong * (om1 * R - vlong) < 0) fx = clamp(fx, -fxMax, fxMax);
      }
      // rolling resistance & sand/snow bulldozing
      const frr = rollC * Fn * (1 + 0.012 * Math.abs(vlong)) * (vlong / (Math.abs(vlong) + 0.4));
      fx -= frr;
      // water drag
      if (w.inWater) fx -= vlong * Math.abs(vlong) * 40 + vlong * 600;

      v1.copy(wf).multiplyScalar(fx).addScaledVector(side, fy);
      F.add(v1);
      T.add(v2.crossVectors(rr, v1));

      w.slipLong = r0.kappa;
      w.slipLat = r0.ta;
      w.slip = r0.nu;
      w.angle += w.omega * dt;
      if (w.driven) maxSlipDriven = Math.max(maxSlipDriven, r0.kappa);
    }
    this.absActive = anyAbs;
    // traction control smoothing
    if (this.assists.tcs) {
      const want = maxSlipDriven > 0.4 ? clamp(1 - (maxSlipDriven - 0.4) * 2.5, 0.25, 1) : 1;
      this.tcsMul += (want - this.tcsMul) * Math.min(1, dt * (want < this.tcsMul ? 30 : 6));
      this.tcsActive = this.tcsMul < 0.9;
    } else {
      this.tcsMul = 1;
      this.tcsActive = false;
    }

    // ---------------------------------------------------------------- aero
    const vlen = this.vel.length();
    if (vlen > 0.01) {
      F.addScaledVector(this.vel, -0.5 * RHO * spec.cdA * vlen);
      if (spec.downforce > 0) F.addScaledVector(up, -spec.downforce * vlen * vlen * 0.55 * Math.max(0.2, up.y));
    }
    // lateral air damping on body (slip stream) tiny
    // ---------------------------------------------------------------- ESC
    this.escActive = false;
    if (this.assists.esc > 0 && wheelsOn >= 3 && this.speedAbs > 6) {
      const yawRate = this.ang.dot(up);
      const lat = this.vel.dot(right);
      const beta = Math.atan2(lat, Math.max(this.speedAbs, 1));
      const desired = -(this.speed * Math.tan(this.steerAngle)) / spec.wheelbase;
      const slipAmt = clamp((Math.abs(beta) - 0.1) / 0.25, 0, 1);
      if (slipAmt > 0) {
        const err = yawRate - desired;
        T.addScaledVector(up, -this.Iy * 5 * err * slipAmt * this.assists.esc);
        this.escActive = slipAmt > 0.3;
      }
    }

    // ---------------------------------------------------------------- hull vs ground / water
    this.scrape = 0;
    this.roofContact = false;
    const nHull = this.hullGround.length;
    const mp = this.mass / nHull;
    for (let i = 0; i < nHull; i++) {
      const lp = this.hullGround[i];
      this.worldPoint(lp, v1);
      const wl = world.waterLevelAt(v1.x, v1.z);
      v2.copy(v1).sub(this.pos); // r
      const vp = v3.copy(this.vel).add(v4.crossVectors(this.ang, v2));
      if (wl > -1e8 && v1.y < wl) {
        const depth = wl - v1.y;
        const fb = mp * G * clamp(depth / 0.7, 0, 2.6);
        v4.set(0, fb - mp * 3 * vp.y, 0);
        v4.x = -vp.x * mp * 2.2;
        v4.z = -vp.z * mp * 2.2;
        F.add(v4);
        T.add(v5.crossVectors(v2, v4));
        this.inWaterDepth = Math.max(this.inWaterDepth * 0.99, depth);
      }
      const gh = world.groundHeight(v1.x, v1.z);
      const pen = gh - v1.y;
      if (pen > 0) {
        const vn = vp.y;
        const fnl = Math.max(0, mp * (350 * pen - 22 * vn));
        v4.set(0, Math.min(fnl, mp * 120), 0);
        // friction: oppose tangential slip
        const vt = Math.hypot(vp.x, vp.z);
        if (vt > 0.05) {
          const f = Math.min(0.55 * v4.y, (mp * vt) / dt);
          v4.x = (-vp.x / vt) * f;
          v4.z = (-vp.z / vt) * f;
        }
        F.add(v4);
        T.add(v5.crossVectors(v2, v4));
        this.scrape = Math.max(this.scrape, clamp(vt / 20, 0, 1) * clamp(pen * 8, 0, 1));
        this.scrapePoint.copy(v1);
        if (!this.hullPrev[i] && vn < -3.5 && Math.abs(vn) > 0) {
          const top = this.hullGroundTop[i];
          this.pushImpact(top ? "roof" : "ground", "ground", lp, up.clone().multiplyScalar(top ? -1 : 1), -vn * 0.8);
        }
        if (this.hullGroundTop[i]) this.roofContact = true;
        this.hullPrev[i] = true;
      } else this.hullPrev[i] = false;
    }
    this.inWaterDepth *= 0.995;

    // ---------------------------------------------------------------- integrate
    this.vel.addScaledVector(F, dt / m);
    // torque to body frame
    qi.copy(this.q).invert();
    v1.copy(T).applyQuaternion(qi);
    v1.x /= this.Ix;
    v1.y /= this.Iy;
    v1.z /= this.Iz;
    // gyroscopic coupling in body frame
    v2.copy(this.ang).applyQuaternion(qi);
    v3.set(
      ((this.Iy - this.Iz) / this.Ix) * v2.y * v2.z,
      ((this.Iz - this.Ix) / this.Iy) * v2.z * v2.x,
      ((this.Ix - this.Iy) / this.Iz) * v2.x * v2.y,
    );
    v1.add(v3).applyQuaternion(this.q);
    this.ang.addScaledVector(v1, dt);
    // angular damping (tiny, mostly numerical)
    this.ang.multiplyScalar(1 - 0.05 * dt);
    const al = this.ang.length();
    if (al > 14) this.ang.multiplyScalar(14 / al);
    const vl = this.vel.length();
    if (vl > 140) this.vel.multiplyScalar(140 / vl);

    this.pos.addScaledVector(this.vel, dt);
    const qx = this.ang.x;
    const qy = this.ang.y;
    const qz = this.ang.z;
    const q = this.q;
    const hdt = 0.5 * dt;
    const nx = q.x + hdt * (qx * q.w + qy * q.z - qz * q.y);
    const ny = q.y + hdt * (qy * q.w + qz * q.x - qx * q.z);
    const nz = q.z + hdt * (qz * q.w + qx * q.y - qy * q.x);
    const nw = q.w + hdt * (-qx * q.x - qy * q.y - qz * q.z);
    q.set(nx, ny, nz, nw).normalize();

    // ---------------------------------------------------------------- obstacle collisions
    this.collide(world, dt);

    if (!Number.isFinite(this.pos.x + this.pos.y + this.pos.z + this.vel.x + this.vel.y + this.vel.z + q.x + q.w)) {
      this.reset(0, 0, 0, world);
    }
  }

  private autoShift(throttle: number, rpmEng: number, rpmWheel: number) {
    const s = this.spec;
    if (this.shiftTimer > 0) return;
    const g = this.gear;
    const nG = s.gears.length;
    const up = s.redline * (0.8 + 0.14 * throttle);
    if (g < nG && rpmEng > up && throttle > 0.05) {
      this.gear++;
      this.shiftTimer = 0.2;
      return;
    }
    if (g > 1) {
      const rpmDown = rpmWheel * (s.gears[g - 2] / s.gears[g - 1]);
      const low = s.redline * 0.34 + 150;
      if (rpmWheel < low || (throttle > 0.85 && rpmDown < s.redline * 0.88 && rpmWheel < s.peakRpm * 0.8)) {
        this.gear--;
        this.shiftTimer = 0.18;
      }
    }
  }

  private pushImpact(kind: ImpactEvent["kind"], type: string, local: THREE.Vector3, pushDirWorld: THREE.Vector3, speed: number) {
    qi.copy(this.q).invert();
    const d = pushDirWorld.clone().applyQuaternion(qi);
    this.impacts.push({
      kind,
      type,
      px: local.x + this.comModel.x,
      py: local.y + this.comModel.y,
      pz: local.z + this.comModel.z,
      dx: d.x,
      dy: d.y,
      dz: d.z,
      speed,
    });
  }

  // ------------------------------------------------------------------------------------ collisions
  private invIw(rn: THREE.Vector3, out: THREE.Vector3) {
    qi.copy(this.q).invert();
    out.copy(rn).applyQuaternion(qi);
    out.x /= this.Ix;
    out.y /= this.Iy;
    out.z /= this.Iz;
    out.applyQuaternion(this.q);
    return out;
  }

  private collide(world: World, dt: number) {
    const fl = Math.hypot(this.fwd.x, this.fwd.z);
    let fx: number;
    let fz: number;
    if (fl > 0.35) {
      fx = this.fwd.x / fl;
      fz = this.fwd.z / fl;
    } else {
      const ul = Math.hypot(this.up.x, this.up.z) || 1;
      fx = this.up.x / ul;
      fz = this.up.z / ul;
    }
    const rx = -fz;
    const rz = fx;
    // "right" in world must be consistent: right = fwd rotated -90deg about y (y up) -> (−fz, fx)? check handedness below
    // three.js: forward (0,0,-1), right (1,0,0): right = (-fz, 0, fx)*(-1)?  (0,0,-1) -> (1,0,0): rx=-fz=1 ok
    const hl = this.hl;
    const hw = this.hw;
    const off = this.boxOff;
    const bx = this.pos.x + fx * off;
    const bz = this.pos.z + fz * off;
    const radius = Math.hypot(hl, hw) + 1.5;
    world.queryObstacles(this.pos.x, this.pos.z, radius, this.obs);
    if (this.obs.length === 0) return;
    const yLow = this.pos.y - this.spec.comY + this.yBottom;
    const yHigh = this.pos.y - this.spec.comY + this.yTop;
    const cs = this.contacts;
    cs.length = 0;
    for (let oi = 0; oi < this.obs.length; oi++) {
      const o = this.obs[oi];
      if (o.y1 < yLow + 0.05 || o.y0 > yHigh) continue;
      if (o.kind === 0) {
        const dx = o.x - bx;
        const dz = o.z - bz;
        const a = dx * fx + dz * fz;
        const b = dx * rx + dz * rz;
        const qa = clamp(a, -hl, hl);
        const qb = clamp(b, -hw, hw);
        const da = a - qa;
        const db = b - qb;
        const dist = Math.hypot(da, db);
        if (dist < o.r) {
          let nA: number;
          let nB: number;
          let pen: number;
          if (dist > 1e-4) {
            nA = -da / dist;
            nB = -db / dist;
            pen = o.r - dist;
          } else {
            const l = Math.hypot(a, b) || 1;
            nA = -a / l;
            nB = -b / l;
            pen = o.r + Math.min(hl - Math.abs(a), hw - Math.abs(b));
          }
          cs.push({ x: bx + fx * qa + rx * qb, z: bz + fz * qa + rz * qb, nx: nA * fx + nB * rx, nz: nA * fz + nB * rz, pen, type: o.type, vn: 0, jn: 0 });
        }
      } else {
        // car perimeter points inside the box
        for (let k = 0; k < this.perim.length; k++) {
          const pa = this.perim[k][0];
          const pb = this.perim[k][1];
          const wx = bx + fx * pa + rx * pb;
          const wz = bz + fz * pa + rz * pb;
          const dx = wx - o.x;
          const dz = wz - o.z;
          const lx = dx * o.c + dz * o.s;
          const lz = -dx * o.s + dz * o.c;
          const px = o.hx - Math.abs(lx);
          const pz = o.hz - Math.abs(lz);
          if (px > 0 && pz > 0) {
            let nx: number;
            let nz: number;
            let pen: number;
            if (px < pz) {
              const sg = lx >= 0 ? 1 : -1;
              nx = o.c * sg;
              nz = o.s * sg;
              pen = px;
            } else {
              const sg = lz >= 0 ? 1 : -1;
              nx = -o.s * sg;
              nz = o.c * sg;
              pen = pz;
            }
            cs.push({ x: wx, z: wz, nx, nz, pen, type: o.type, vn: 0, jn: 0 });
          }
        }
        // box corners inside the car
        for (let c = 0; c < 4; c++) {
          const sx = c & 1 ? 1 : -1;
          const sz = c & 2 ? 1 : -1;
          const wx = o.x + o.c * o.hx * sx - o.s * o.hz * sz;
          const wz = o.z + o.s * o.hx * sx + o.c * o.hz * sz;
          const dx = wx - bx;
          const dz = wz - bz;
          const a = dx * fx + dz * fz;
          const b = dx * rx + dz * rz;
          const pa = hl - Math.abs(a);
          const pb = hw - Math.abs(b);
          if (pa > 0 && pb > 0) {
            let nA = 0;
            let nB = 0;
            let pen: number;
            if (pa < pb) {
              nA = a >= 0 ? -1 : 1;
              pen = pa;
            } else {
              nB = b >= 0 ? -1 : 1;
              pen = pb;
            }
            cs.push({ x: wx, z: wz, nx: nA * fx + nB * rx, nz: nA * fz + nB * rz, pen, type: o.type, vn: 0, jn: 0 });
          }
        }
      }
      if (cs.length > 24) break;
    }
    if (cs.length === 0) return;

    const m = this.mass;
    let corrX = 0;
    let corrZ = 0;
    const first: number[] = [];
    for (let ci = 0; ci < cs.length; ci++) {
      const c = cs[ci];
      v1.set(c.x - this.pos.x, 0, c.z - this.pos.z);
      v3.copy(this.vel).add(v4.crossVectors(this.ang, v1));
      c.vn = v3.x * c.nx + v3.z * c.nz;
      first.push(ci);
    }
    for (const c of cs) c.jn = 0;
    const relax = 1 / cs.length;
    const dv = this.dvTmp;
    const dw = this.dwTmp;
    // Jacobi iterations with under-relaxation: symmetric contacts get symmetric impulses
    for (let iter = 0; iter < 40; iter++) {
      dv.set(0, 0, 0);
      dw.set(0, 0, 0);
      for (let ci = 0; ci < cs.length; ci++) {
        const c = cs[ci];
        v1.set(c.x - this.pos.x, 0, c.z - this.pos.z); // r
        v2.set(c.nx, 0, c.nz); // n
        v3.copy(this.vel).add(v4.crossVectors(this.ang, v1)); // vp
        const vn = v3.dot(v2);
        if (vn >= 0) continue;
        v4.crossVectors(v1, v2);
        this.invIw(v4, v5);
        const term = v4.crossVectors(v5, v1).dot(v2);
        const invEff = 1 / m + term;
        const e = c.vn < -4 ? 0.12 : 0;
        const j = ((-(1 + e) * vn) / invEff) * relax;
        c.jn += j;
        dv.addScaledVector(v2, j / m);
        dw.addScaledVector(v5, j);
      }
      this.vel.add(dv);
      this.ang.add(dw);
    }
    // friction pass (after normals converged so it cannot skew a square hit)
    for (let iter = 0; iter < 6; iter++) {
      dv.set(0, 0, 0);
      dw.set(0, 0, 0);
      for (let ci = 0; ci < cs.length; ci++) {
        const c = cs[ci];
        if (c.jn <= 0) continue;
        v1.set(c.x - this.pos.x, 0, c.z - this.pos.z);
        v2.set(c.nx, 0, c.nz);
        v3.copy(this.vel).add(v4.crossVectors(this.ang, v1));
        v3.addScaledVector(v2, -v3.dot(v2));
        v3.y = 0;
        const tl = v3.length();
        if (tl > 0.02) {
          v3.multiplyScalar(1 / tl);
          v4.crossVectors(v1, v3);
          this.invIw(v4, v5);
          const termT = v4.crossVectors(v5, v1).dot(v3);
          const jt = clamp((tl / (1 / m + termT)) * relax, 0, 0.3 * c.jn * 0.2);
          dv.addScaledVector(v3, -jt / m);
          dw.addScaledVector(v5, -jt);
        }
      }
      this.vel.add(dv);
      this.ang.add(dw);
    }
    for (const c of cs) {
      if (c.pen > 0.003) {
        const px = c.nx * Math.min(c.pen, 0.35);
        const pz = c.nz * Math.min(c.pen, 0.35);
        if (Math.abs(px) > Math.abs(corrX)) corrX = px;
        if (Math.abs(pz) > Math.abs(corrZ)) corrZ = pz;
      }
    }
    this.pos.x += corrX * 0.95;
    this.pos.z += corrZ * 0.95;
    // events (one per contact, deformation module aggregates)
    for (const ci of first) {
      const c = cs[ci];
      if (c.vn < -1.2) {
        v1.set(c.x, this.pos.y, c.z);
        qi.copy(this.q).invert();
        v2.copy(v1).sub(this.pos).applyQuaternion(qi);
        v3.set(c.nx, 0, c.nz);
        this.pushImpact("obstacle", c.type, v2, v3, -c.vn);
      }
    }
    void dt;
  }
}

export type { Contact };
