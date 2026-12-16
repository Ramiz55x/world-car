// Unified input: keyboard (rebindable), gamepad, on-screen touch controls and tilt steering.
import { ACTIONS, Action, settingsStore } from "../settings";

export interface DriveState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: number;
}

type Handler = () => void;

export class InputManager {
  private keys = new Set<string>();
  private held: Record<string, boolean> = {};
  private touchHeld: Record<string, boolean> = {};
  touchSteer = 0; // analog steering from wheel / tilt (-1..1), NaN when unused
  touchSteerActive = false;
  tilt = 0;
  tiltActive = false;
  private handlers = new Map<Action, Set<Handler>>();
  private steerDigital = 0;
  state: DriveState = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
  private padPrev: boolean[] = [];
  usingPad = false;
  lookX = 0;
  lookY = 0;
  private attached = false;
  enabled = true;

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    const a = this.actionOf(e.code);
    if (a) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (a) this.trigger(a);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };
  private onBlur = () => {
    this.keys.clear();
    this.touchHeld = {};
  };
  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.gamma == null && e.beta == null) return;
    // landscape: use beta/gamma depending on screen orientation angle
    const ang = (screen.orientation && screen.orientation.angle) || 0;
    let v = 0;
    if (ang === 90) v = e.beta ?? 0;
    else if (ang === 270 || ang === -90) v = -(e.beta ?? 0);
    else v = e.gamma ?? 0;
    this.tilt = Math.max(-1, Math.min(1, v / 28));
    this.tiltActive = true;
  };

  attach() {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("deviceorientation", this.onOrient);
  }

  detach() {
    this.attached = false;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("deviceorientation", this.onOrient);
    this.keys.clear();
    this.handlers.clear();
    this.touchHeld = {};
  }

  on(a: Action, h: Handler) {
    let s = this.handlers.get(a);
    if (!s) this.handlers.set(a, (s = new Set()));
    s.add(h);
    return () => s!.delete(h);
  }

  trigger(a: Action) {
    this.handlers.get(a)?.forEach((h) => h());
  }

  setTouch(a: string, down: boolean) {
    this.touchHeld[a] = down;
  }

  actionOf(code: string): Action | null {
    const keys = settingsStore.get().controls.keys;
    for (const a of ACTIONS) if (keys[a].includes(code)) return a;
    return null;
  }

  isHeld(a: Action) {
    const keys = settingsStore.get().controls.keys[a];
    for (const k of keys) if (this.keys.has(k)) return true;
    return !!this.touchHeld[a] || !!this.held[a];
  }

  private pad(): Gamepad | null {
    if (!navigator.getGamepads) return null;
    for (const p of navigator.getGamepads()) if (p && p.connected) return p;
    return null;
  }

  /** call once per frame */
  update(dt: number, speed: number) {
    const s = settingsStore.get();
    const st = this.state;
    let throttle = this.isHeld("accelerate") ? 1 : 0;
    let brake = this.isHeld("brake") ? 1 : 0;
    let handbrake = this.isHeld("handbrake") ? 1 : 0;
    const left = this.isHeld("left");
    const right = this.isHeld("right");
    let analog: number | null = null;

    const p = this.pad();
    if (p) {
      const dead = s.controls.gamepadDead;
      let ax = p.axes[0] ?? 0;
      if (Math.abs(ax) < dead) ax = 0;
      else ax = Math.sign(ax) * ((Math.abs(ax) - dead) / (1 - dead));
      if (ax !== 0) analog = Math.sign(ax) * Math.pow(Math.abs(ax), 1.4);
      const rt = p.buttons[7]?.value ?? 0;
      const lt = p.buttons[6]?.value ?? 0;
      if (rt > 0.05) throttle = Math.max(throttle, rt);
      if (lt > 0.05) brake = Math.max(brake, lt);
      if (p.buttons[0]?.pressed) handbrake = 1;
      if (rt > 0.05 || lt > 0.05 || ax !== 0) this.usingPad = true;
      const map: [number, Action][] = [[3, "camera"], [2, "repair"], [1, "horn"], [4, "reset"], [5, "lights"], [9, "pause"], [8, "map"]];
      for (const [bi, act] of map) {
        const down = !!p.buttons[bi]?.pressed;
        if (down && !this.padPrev[bi]) this.trigger(act);
        this.padPrev[bi] = down;
      }
      this.lookX = p.axes[2] ?? 0;
      this.lookY = p.axes[3] ?? 0;
      if (Math.abs(this.lookX) < 0.15) this.lookX = 0;
      if (Math.abs(this.lookY) < 0.15) this.lookY = 0;
    } else {
      this.lookX = 0;
      this.lookY = 0;
    }
    if (this.touchSteerActive) analog = this.touchSteer;
    else if (s.touch.steerMode === "tilt" && this.tiltActive) analog = Math.abs(this.tilt) < 0.06 ? 0 : this.tilt;

    const sens = s.controls.steerSens;
    let target: number;
    if (analog !== null) {
      target = Math.max(-1, Math.min(1, analog * sens));
      // light smoothing
      this.steerDigital += (target - this.steerDigital) * Math.min(1, dt * 18);
    } else {
      target = (right ? 1 : 0) - (left ? 1 : 0);
      const spd = Math.abs(speed);
      const up = 3.4 / (1 + spd / 16) * sens;
      const dn = 5.5;
      const toward = target !== 0 && Math.sign(target) === Math.sign(this.steerDigital || target);
      const rate = target === 0 ? dn : toward ? up : dn * 1.6;
      const diff = target - this.steerDigital;
      this.steerDigital += Math.max(-rate * dt, Math.min(rate * dt, diff));
    }
    st.throttle = throttle;
    st.brake = brake;
    st.handbrake = handbrake;
    st.steer = this.steerDigital;
    // touch buttons for left / right when in "buttons" mode feed isHeld through touchHeld["left"/"right"]
  }
}

export const input = new InputManager();
