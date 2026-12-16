// Multi-mode driving camera: chase, far chase, hood, cockpit and free orbit. Springy & collision-safe.
import * as THREE from "three";
import { CarModel } from "../vehicle/carModel";
import { Vehicle } from "../vehicle/physics";
import { World } from "../world/world";
import { clamp, lerp } from "../world/noise";

export const CAM_MODES = ["chase", "far", "hood", "cockpit"] as const;
export type CamMode = (typeof CAM_MODES)[number];

export class DriveCamera {
  mode = 0;
  heading = new THREE.Vector3(0, 0, -1);
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  yawOff = 0;
  pitchOff = 0;
  userLook = false;
  shake = 0;
  lookBack = false;
  private initialised = false;
  private fovCur = 70;
  private yawBack = 0;

  constructor(public cam: THREE.PerspectiveCamera) {}

  snap() {
    this.initialised = false;
  }

  cycle() {
    this.mode = (this.mode + 1) % CAM_MODES.length;
    this.initialised = false;
  }

  update(dt: number, v: Vehicle, model: CarModel, world: World, baseFov: number, shakeScale: number) {
    const spec = v.spec;
    const fwd = v.fwd;
    // smoothed travel heading (blend body forward with velocity direction)
    const fl = Math.hypot(fwd.x, fwd.z) || 1;
    this.tmp.set(fwd.x / fl, 0, fwd.z / fl);
    const sp = Math.hypot(v.vel.x, v.vel.z);
    if (sp > 5 && v.speed > 0) {
      this.tmp2.set(v.vel.x / sp, 0, v.vel.z / sp);
      this.tmp.lerp(this.tmp2, clamp((sp - 5) / 20, 0, 0.55));
    }
    const k = 1 - Math.exp(-dt * (this.mode === 0 || this.mode === 1 ? 3.2 : 12));
    if (!this.initialised) this.heading.copy(this.tmp);
    else this.heading.lerp(this.tmp, k).normalize();

    const yawTarget = this.lookBack ? Math.PI : 0;
    this.yawBack += (yawTarget - this.yawBack) * (1 - Math.exp(-dt * 10));
    if (!this.userLook) {
      this.yawOff *= Math.exp(-dt * 2.2);
      this.pitchOff *= Math.exp(-dt * 2.2);
    }
    const yaw = this.yawOff + this.yawBack;
    const speedFov = clamp(sp * 0.35, 0, 20);
    const targetFov = baseFov + speedFov * (this.mode >= 2 ? 0.7 : 1);
    this.fovCur += (targetFov - this.fovCur) * (1 - Math.exp(-dt * 3));

    const len = spec.wheelbase + spec.ovF + spec.ovR;
    const m = CAM_MODES[this.mode];
    const desired = this.tmp2;
    if (m === "chase" || m === "far") {
      const dist = (len * 0.95 + 2.6 + spec.height * 0.5) * (m === "far" ? 1.55 : 1);
      const h = spec.height * 0.55 + 1.5 + (m === "far" ? 1.6 : 0);
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const hx = this.heading.x * c - this.heading.z * s;
      const hz = this.heading.x * s + this.heading.z * c;
      const pitch = this.pitchOff;
      desired.set(v.pos.x - hx * dist * Math.cos(pitch), v.pos.y - spec.comY + h + Math.sin(pitch) * dist, v.pos.z - hz * dist * Math.cos(pitch));
      const gh = world.groundHeight(desired.x, desired.z) + 0.7;
      if (desired.y < gh) desired.y = gh;
      if (!this.initialised) {
        this.pos.copy(desired);
      } else {
        const kp = 1 - Math.exp(-dt * (m === "far" ? 5 : 7));
        this.pos.lerp(desired, kp);
        // keep distance bounded
        const dx = this.pos.x - v.pos.x;
        const dz = this.pos.z - v.pos.z;
        const dl = Math.hypot(dx, dz);
        const mx = dist * 1.6;
        if (dl > mx) {
          this.pos.x = v.pos.x + (dx / dl) * mx;
          this.pos.z = v.pos.z + (dz / dl) * mx;
        }
      }
      const gh2 = world.groundHeight(this.pos.x, this.pos.z) + 0.6;
      if (this.pos.y < gh2) this.pos.y = gh2;
      this.look.set(v.pos.x + hx * (3 + sp * 0.08), v.pos.y - spec.comY + spec.height * 0.62 + 0.3, v.pos.z + hz * (3 + sp * 0.08));
    } else {
      // first person style: anchored to the car body
      const b = spec.body;
      const len2 = len;
      this.tmp.set(0, 0, 0);
      if (m === "cockpit") {
        const uSeat = -(spec.wheelbase / 2 + spec.ovR) + b.seatT * len2;
        this.tmp.set(-b.width * b.cabinW * 0.25, (b.roof ? Math.max(...b.roof.map((r) => r[1])) : spec.height) - 0.2, -uSeat + 0.15);
      } else {
        this.tmp.set(0, spec.height + 0.12, -(spec.wheelbase / 2 + spec.ovF) + len2 * 0.32);
      }
      model.model.localToWorld(this.tmp);
      this.pos.copy(this.tmp);
      // look direction: body forward with user offsets
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      this.tmp.set(fwd.x * c - fwd.z * s, fwd.y, fwd.x * s + fwd.z * c);
      this.look.copy(this.pos).addScaledVector(this.tmp, 10);
      this.look.y += this.pitchOff * 8;
    }
    this.initialised = true;
    this.shake *= Math.exp(-dt * 5);
    const sh = this.shake * shakeScale;
    this.cam.position.copy(this.pos);
    if (sh > 0.001) {
      this.cam.position.x += (Math.random() - 0.5) * sh;
      this.cam.position.y += (Math.random() - 0.5) * sh;
      this.cam.position.z += (Math.random() - 0.5) * sh;
    }
    // slight rumble from speed on rough ground
    this.cam.lookAt(this.look);
    if (m === "cockpit" || m === "hood") {
      // roll with the car in first person
      this.cam.up.copy(v.up).lerp(this.tmp.set(0, 1, 0), 0.5).normalize();
      this.cam.lookAt(this.look);
    } else this.cam.up.set(0, 1, 0);
    if (Math.abs(this.cam.fov - this.fovCur) > 0.05) {
      this.cam.fov = this.fovCur;
      this.cam.updateProjectionMatrix();
    }
  }

  addShake(a: number) {
    this.shake = Math.min(1.2, this.shake + a);
  }

  get modeName(): CamMode {
    return CAM_MODES[this.mode];
  }
}

export { lerp };
