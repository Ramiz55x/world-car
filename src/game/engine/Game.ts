// Main game orchestrator: renderer, world streaming, vehicle simulation, damage, effects, audio, HUD.
import * as THREE from "three";
import { MapDef, SURFACES, getMap } from "../data/maps";
import { CarSpec, getCar } from "../data/cars";
import { World } from "../world/world";
import { ChunkManager } from "../world/chunks";
import { buildLakes, buildPropGeos, buildRampMesh, buildRoadMeshes, buildWallMesh, PropGeos, WaterSet } from "../world/props";
import { SkySystem, Weather } from "../world/sky";
import { GrassField } from "../world/grass";
import { makeDetailTexture } from "../world/textures";
import { Vehicle } from "../vehicle/physics";
import { CarModel, Damage } from "../vehicle/carModel";
import { clamp, lerp } from "../world/noise";
import { ParticleSystem, TrackMarks } from "./effects";
import { GameAudio } from "./audio";
import { DriveCamera, CAM_MODES } from "./camera";
import { MiniMap } from "./minimap";
import { input } from "./input";
import { settingsStore } from "../settings";
import { GfxSettings } from "../quality";

export interface HudState {
  speed: number;
  rpm: number;
  rpmMax: number;
  idle: number;
  gear: number;
  throttle: number;
  brake: number;
  steer: number;
  damage: Damage;
  surf: number;
  fps: number;
  abs: boolean;
  tcs: boolean;
  esc: boolean;
  hour: number;
  lights: "auto" | "on" | "off";
  cam: string;
  x: number;
  z: number;
  yaw: number;
  inWater: boolean;
  airborne: boolean;
  pending: number;
  limiter: boolean;
}

export interface Notice {
  ar: string;
  en: string;
}

export interface GameOptions {
  canvas: HTMLCanvasElement;
  mapId: string;
  carId: string;
  color: number;
  onHud: (h: HudState) => void;
  onNotice: (n: Notice) => void;
}

const DUST: Record<string, [number, number, number]> = {
  dust: [0.52, 0.45, 0.35],
  sand: [0.84, 0.72, 0.5],
  snow: [0.96, 0.98, 1.0],
  mud: [0.22, 0.15, 0.09],
  water: [0.88, 0.94, 1.0],
};

export class Game {
  readonly canvas: HTMLCanvasElement;
  renderer!: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, 1, 0.3, 6500);
  driveCam!: DriveCamera;
  world!: World;
  def: MapDef;
  chunks!: ChunkManager;
  sky!: SkySystem;
  weather!: Weather;
  grass!: GrassField;
  water!: WaterSet;
  vehicle!: Vehicle;
  car!: CarModel;
  spec: CarSpec;
  carColor: number;
  audio = new GameAudio();
  particles!: ParticleSystem;
  glow!: ParticleSystem;
  tracks!: TrackMarks;
  minimap!: MiniMap;
  propGeos!: PropGeos;
  staticGroup = new THREE.Group();
  spots: THREE.SpotLight[] = [];

  private running = false;
  private raf = 0;
  private last = 0;
  private time = 0;
  paused = false;
  private hudTimer = 0;
  private fps = 60;
  private fpsAcc = 0;
  private fpsN = 0;
  private lowFpsT = 0;
  private highFpsT = 0;
  private adaptScale = 1;
  private lightsMode: "auto" | "on" | "off" = "auto";
  private pullSign = Math.random() < 0.5 ? -1 : 1;
  private acc: number[] = [0, 0, 0, 0];
  private exhaustAcc = 0;
  private smokeAcc = 0;
  private prevThrottle = 0;
  private unsub: (() => void) | null = null;
  private gfxKey = "";
  private partScale = 1;
  private disposed = false;
  private pointerId = -1;
  private lastPX = 0;
  private lastPY = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private cleanup: (() => void)[] = [];
  private lastFrameT = 0;
  private waterSplashT = 0;
  private glassBroken = false;

  constructor(private opts: GameOptions) {
    this.canvas = opts.canvas;
    this.def = getMap(opts.mapId);
    this.spec = getCar(opts.carId);
    this.carColor = opts.color;
  }

  // ------------------------------------------------------------------ init
  async init(progress: (p: number, label: { ar: string; en: string }) => void) {
    const s = settingsStore.get();
    const g = s.gfx;
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: g.antialias, powerPreference: "high-performance", alpha: false, stencil: false });
    this.renderer = renderer;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x000000);
    this.resize();
    progress(0.04, { ar: "إنشاء العالم...", en: "Creating world..." });
    await tick();

    this.world = new World(this.def);
    this.world.registerStatics();
    this.propGeos = buildPropGeos();
    progress(0.1, { ar: "بناء التضاريس...", en: "Shaping terrain..." });
    await tick();

    this.sky = new SkySystem(this.scene, renderer, this.def, g.clouds);
    this.sky.setHour(s.game.timeAuto ? this.def.defaultHour : s.game.hour);
    this.sky.weatherFog = this.def.weather === "snow" ? 1.7 : 1;
    this.weather = new Weather(this.scene, this.def.weather === "snow" ? "snow" : "none", g.particles);
    this.chunks = new ChunkManager(this.scene, this.world, this.propGeos, g, makeDetailTexture(this.def.seed));
    this.grass = new GrassField(this.scene, this.world, g.grass);
    this.water = buildLakes(this.world, g.reflections);
    this.scene.add(this.water.group);
    this.scene.add(buildRoadMeshes(this.world));
    // static park
    const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    for (const w of this.world.walls) this.staticGroup.add(buildWallMesh(w, concrete));
    const rampMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    for (const r of this.world.ramps) this.staticGroup.add(buildRampMesh(r, rampMat, this.world));
    this.scene.add(this.staticGroup);

    this.particles = new ParticleSystem(this.scene, 1400, false);
    this.glow = new ParticleSystem(this.scene, 500, true);
    this.tracks = new TrackMarks(this.scene, g.tracks ? 2400 : 8);
    this.driveCam = new DriveCamera(this.camera);

    this.createCar(this.spec, this.carColor);
    this.placeAt(0, 0, -Math.PI / 2, true);
    this.applySettings(true);
    progress(0.15, { ar: "تحميل المناطق المحيطة...", en: "Streaming surroundings..." });

    // preload chunks around the spawn
    const total0 = Math.max(1, (g.viewChunks * 2 + 1) ** 2);
    let guard = 0;
    for (;;) {
      const left = this.chunks.update(0, 0, 14);
      progress(0.15 + 0.55 * clamp(1 - left / (total0 * 1.6), 0, 1), { ar: "تحميل المناطق المحيطة...", en: "Streaming surroundings..." });
      await tick();
      if (this.disposed) return;
      if (left === 0 || ++guard > 600) break;
    }
    this.minimap = new MiniMap(this.world);
    await this.minimap.build((p) => progress(0.7 + p * 0.28, { ar: "رسم الخريطة...", en: "Drawing map..." }));
    this.sky.update(0.016, this.vehicle.pos, this.camera.position, 0, false, g.reflections);
    this.driveCam.update(0.016, this.vehicle, this.car, this.world, s.game.fov, 0);
    progress(1, { ar: "جاهز!", en: "Ready!" });
    await tick();

    // pointer look + audio unlock
    const cvs = this.canvas;
    const down = (e: PointerEvent) => {
      this.audio.start();
      if (this.pointerId !== -1) return;
      this.pointerId = e.pointerId;
      this.lastPX = e.clientX;
      this.lastPY = e.clientY;
      this.driveCam.userLook = true;
      try {
        cvs.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== this.pointerId) return;
      const dx = e.clientX - this.lastPX;
      const dy = e.clientY - this.lastPY;
      this.lastPX = e.clientX;
      this.lastPY = e.clientY;
      const inv = settingsStore.get().controls.invertLook ? -1 : 1;
      this.driveCam.yawOff -= dx * 0.005;
      this.driveCam.pitchOff = clamp(this.driveCam.pitchOff + dy * 0.004 * inv, -0.35, 0.7);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== this.pointerId) return;
      this.pointerId = -1;
      this.driveCam.userLook = false;
    };
    cvs.addEventListener("pointerdown", down);
    cvs.addEventListener("pointermove", move);
    cvs.addEventListener("pointerup", up);
    cvs.addEventListener("pointercancel", up);
    const key = () => this.audio.start();
    window.addEventListener("keydown", key);
    const onResize = () => this.resize();
    window.addEventListener("resize", onResize);
    const vis = () => {
      if (document.hidden) this.audio.suspend();
      else this.audio.resume();
    };
    document.addEventListener("visibilitychange", vis);
    this.cleanup.push(() => {
      cvs.removeEventListener("pointerdown", down);
      cvs.removeEventListener("pointermove", move);
      cvs.removeEventListener("pointerup", up);
      cvs.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", vis);
    });

    input.attach();
    input.on("camera", () => this.driveCam.cycle());
    input.on("repair", () => this.repair());
    input.on("reset", () => this.resetCar());
    input.on("lights", () => this.cycleLights());
    this.unsub = settingsStore.subscribe(() => this.applySettings(false));
  }

  // ------------------------------------------------------------------ car handling
  private createCar(spec: CarSpec, color: number) {
    if (this.car) this.car.dispose();
    for (const sp of this.spots) sp.parent?.remove(sp);
    this.spots = [];
    this.spec = spec;
    this.carColor = color;
    this.vehicle = new Vehicle(spec);
    this.car = new CarModel(spec, color);
    this.car.worldRef = this.world;
    this.scene.add(this.car.root);
    // head lights
    for (const sx of [-1, 1]) {
      const sp = new THREE.SpotLight(0xfff0d0, 0, 110, 0.5, 0.6, 1.1);
      sp.position.set(sx * spec.body.width * 0.3, spec.body.bottom + 0.5, -(spec.wheelbase / 2 + spec.ovF) + 0.2);
      const tgt = new THREE.Object3D();
      tgt.position.set(sx * spec.body.width * 0.2, 0.2, -(spec.wheelbase / 2 + spec.ovF) - 25);
      this.car.model.add(sp, tgt);
      sp.target = tgt;
      this.spots.push(sp);
    }
    this.acc = [0, 0, 0, 0];
    this.applySettings(true);
  }

  setCar(carId: string, color: number) {
    const spec = getCar(carId);
    const pos = this.vehicle.pos.clone();
    const yaw = Math.atan2(-this.vehicle.fwd.x, -this.vehicle.fwd.z);
    const v = this.vehicle.vel.clone();
    this.createCar(spec, color);
    this.vehicle.reset(pos.x, pos.z, yaw, this.world, 0.6);
    this.vehicle.pos.y = Math.max(this.vehicle.pos.y, pos.y);
    this.vehicle.vel.copy(v).multiplyScalar(0.5);
    for (const w of this.vehicle.wheels) w.omega = this.vehicle.speed / w.radius;
    this.driveCam.snap();
    settingsStore.set((st) => {
      st.lastCar = carId;
      st.carColors[carId] = color;
    });
  }

  setColor(color: number) {
    this.carColor = color;
    this.car.setColor(color);
    settingsStore.set((st) => {
      st.carColors[this.spec.id] = color;
    });
  }

  placeAt(x: number, z: number, yaw: number, instant = false) {
    this.vehicle.reset(x, z, yaw, this.world, 0.25);
    this.car.repair();
    this.glassBroken = false;
    this.applyDamage();
    this.tracks?.clear();
    this.particles?.clear();
    this.driveCam?.snap();
    this.car.sync(this.vehicle, 0.016);
    if (!instant) {
      let guard = 0;
      while (this.chunks.update(x, z, 60) > 0 && guard++ < 40);
    }
  }

  teleport(i: number) {
    const p = this.world.pois[i];
    if (!p) return;
    this.placeAt(p.x, p.z, p.yaw);
    this.notice({ ar: "تم الانتقال: " + p.name.ar, en: "Teleported: " + p.name.en });
  }

  repair() {
    const had = this.car.damage.total > 0.01 || this.car.hoodGone || this.car.bolts.some((b) => b.broken);
    this.car.repair();
    this.glassBroken = false;
    this.applyDamage();
    this.audio.repair();
    for (let i = 0; i < 16; i++) {
      const p = this.car.engineWorldPos(this.tmp);
      this.glow.emit(p.x + (Math.random() - 0.5), p.y, p.z + (Math.random() - 0.5), (Math.random() - 0.5) * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 3, 0.14, 0.02, 0.7, 0.5, 0.8, 1, 1, 6, 0.98);
    }
    this.notice(had ? { ar: "🔧 تم إصلاح السيارة بالكامل", en: "🔧 Vehicle fully repaired" } : { ar: "السيارة سليمة بالفعل", en: "Vehicle is already intact" });
  }

  resetCar() {
    this.vehicle.flipUpright(this.world);
    this.driveCam.snap();
    this.notice({ ar: "↺ تم تعديل وضع السيارة", en: "↺ Vehicle righted" });
  }

  cycleLights() {
    this.lightsMode = this.lightsMode === "auto" ? "on" : this.lightsMode === "on" ? "off" : "auto";
    this.notice({ ar: { auto: "الإضاءة: تلقائي", on: "الإضاءة: تشغيل", off: "الإضاءة: إيقاف" }[this.lightsMode], en: { auto: "Lights: Auto", on: "Lights: On", off: "Lights: Off" }[this.lightsMode] });
  }

  cycleCamera() {
    this.driveCam.cycle();
  }

  setLookBack(b: boolean) {
    this.driveCam.lookBack = b;
  }

  private notice(n: Notice) {
    this.opts.onNotice(n);
  }

  // ------------------------------------------------------------------ settings
  private resize() {
    if (!this.renderer) return;
    const s = settingsStore.get();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const ratio = clamp(dpr * s.gfx.renderScale * this.adaptScale, 0.4, 3);
    this.renderer.setPixelRatio(ratio);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  applySettings(force: boolean) {
    const s = settingsStore.get();
    const g: GfxSettings = s.gfx;
    this.resize();
    this.sky.setShadows(g.shadows, [0, 48, 72, 105][g.shadows]);
    this.sky.setClouds(g.clouds);
    this.car.setShadows(g.shadows > 0);
    this.renderer.shadowMap.enabled = g.shadows > 0;
    const key = [g.viewChunks, g.propChunks, g.treeDensity, g.terrainDetail, g.shadows > 0].join("|");
    if (force || key !== this.gfxKey) {
      if (this.gfxKey !== "" || force) this.chunks.setGfx(g);
      this.gfxKey = key;
    }
    this.grass.setAmount(g.grass);
    this.partScale = g.particles;
    this.audio.setVolumes(s.audio.master, s.audio.engine, s.audio.sfx);
    const v = this.vehicle;
    v.assists.abs = s.game.abs;
    v.assists.tcs = s.game.tcs;
    v.assists.esc = s.game.esc;
    if (!s.game.timeAuto) this.sky.setHour(s.game.hour);
    this.scene.fog = this.sky.fog;
    for (const sp of this.spots) sp.visible = g.shadows > 0 || g.renderScale >= 0.75;
  }

  // ------------------------------------------------------------------ loop
  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const cap = settingsStore.get().gfx.fpsCap;
      if (cap > 0 && now - this.lastFrameT < 1000 / cap - 1.5) return;
      this.lastFrameT = now;
      const dt = Math.min(0.05, Math.max(0.0005, (now - this.last) / 1000));
      this.last = now;
      try {
        this.frame(dt);
      } catch (e) {
        console.error(e);
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  setPaused(p: boolean) {
    this.paused = p;
    input.enabled = !p;
    if (p) {
      this.audio.horn(false);
      this.audio.suspend();
    } else this.audio.resume();
  }

  private frame(dt: number) {
    const s = settingsStore.get();
    const v = this.vehicle;
    const g = s.gfx;
    this.time += dt;
    // FPS + adaptive resolution
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc >= 0.5) {
      this.fps = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
      if (g.adaptive) {
        if (this.fps < 30) {
          this.lowFpsT += 0.5;
          this.highFpsT = 0;
          if (this.lowFpsT >= 1.5 && this.adaptScale > 0.5) {
            this.adaptScale = Math.max(0.5, this.adaptScale - 0.08);
            this.lowFpsT = 0;
            this.resize();
          }
        } else if (this.fps > 56) {
          this.highFpsT += 0.5;
          this.lowFpsT = 0;
          if (this.highFpsT >= 6 && this.adaptScale < 1) {
            this.adaptScale = Math.min(1, this.adaptScale + 0.05);
            this.highFpsT = 0;
            this.resize();
          }
        }
      } else if (this.adaptScale !== 1) {
        this.adaptScale = 1;
        this.resize();
      }
    }

    let simDt = dt;
    if (this.paused) simDt = 0;
    if (simDt > 0) {
      input.update(simDt, v.speed);
      const st = input.state;
      v.update(simDt, { throttle: st.throttle, brake: st.brake, steer: st.steer, handbrake: st.handbrake }, this.world);
      this.postPhysics(simDt);
      this.car.lightsOn = this.lightsActive();
      this.car.sync(v, simDt);
      this.effects(simDt);
    }
    // camera + world
    const hourAuto = s.game.timeAuto && !this.paused;
    this.driveCam.update(dt, v, this.car, this.world, s.game.fov, s.game.camShake);
    this.sky.update(dt, v.pos, this.camera.position, this.time, hourAuto, g.reflections);
    this.water.update(dt);
    this.chunks.windUniform.value = this.time;
    this.chunks.update(v.pos.x, v.pos.z, this.chunks.ready ? 3 : 7);
    this.grass.update(v.pos.x, v.pos.z, this.time);
    const L = this.sky.state.light;
    const size = this.renderer.getSize(this.tmp2 as unknown as THREE.Vector2);
    void size;
    const h = this.renderer.domElement.height;
    this.weather.update(this.time, this.camera.position, L, h, this.camera.fov);
    this.particles.update(simDt || 0, 0.25 + L * 0.75, h, this.camera.fov);
    this.glow.update(simDt || 0, 1, h, this.camera.fov);
    this.tracks.setLight(L);
    // lights
    const on = this.lightsActive();
    for (const sp of this.spots) sp.intensity = on ? 220 : 0;
    // audio
    if (simDt > 0) this.updateAudio(simDt);
    this.renderer.render(this.scene, this.camera);

    this.hudTimer += dt;
    if (this.hudTimer > 0.09) {
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  private lightsActive() {
    return this.lightsMode === "on" || (this.lightsMode === "auto" && this.sky.state.day < 0.5);
  }

  private applyDamage() {
    const v = this.vehicle;
    const mode = settingsStore.get().game.damage;
    const d = this.car.damage;
    if (mode === "off") {
      v.powerMul = 1;
      v.gripMul = 1;
      v.brakeMul = 1;
      v.steerBias = 0;
      v.steerLimit = 1;
      return;
    }
    const k = mode === "arcade" ? 0.5 : 1;
    v.powerMul = lerp(0.15, 1, Math.pow(clamp(1 - (1 - d.engine) * k, 0, 1), 0.9));
    v.gripMul = 1 - 0.12 * d.total * k;
    v.brakeMul = 1 - 0.3 * d.front * k;
    v.steerLimit = 1 - 0.25 * Math.max(d.front, Math.max(d.left, d.right)) * k;
    const pull = (d.left - d.right) * 0.015 + this.pullSign * Math.max(0, d.front - 0.25) * 0.035;
    v.steerBias = clamp(pull * k, -0.08, 0.08);
  }

  private modelToWorld(px: number, py: number, pz: number, out: THREE.Vector3) {
    out.set(px, py, pz);
    return this.car.model.localToWorld(out);
  }

  private postPhysics(dt: number) {
    const v = this.vehicle;
    const mode = settingsStore.get().game.damage;
    const dmul = mode === "off" ? 0 : mode === "arcade" ? 0.55 : 1;
    // impacts -> deformation, sparks, sound, shake
    let maxSev = 0;
    let maxSpeed = 0;
    for (const ev of v.impacts) {
      const before = this.car.damage.total;
      const sev = this.car.applyImpact(ev, dmul);
      maxSev = Math.max(maxSev, sev);
      maxSpeed = Math.max(maxSpeed, ev.speed);
      const p = this.modelToWorld(ev.px, ev.py, ev.pz, this.tmp);
      const n = Math.min(28, Math.floor(ev.speed * 0.9 * this.partScale));
      for (let i = 0; i < n; i++) {
        const sp = 3 + Math.random() * ev.speed * 0.5;
        this.glow.emit(p.x, p.y, p.z, (Math.random() - 0.5) * sp, Math.random() * sp * 0.7 + 1, (Math.random() - 0.5) * sp, 0.09, 0.02, 0.35 + Math.random() * 0.7, 1, 0.65 + Math.random() * 0.25, 0.25, 1, 9.8, 0.985);
      }
      if (ev.speed > 5) {
        for (let i = 0; i < 6; i++) this.particles.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 4, 1 + Math.random() * 2, (Math.random() - 0.5) * 4, 0.4, 1.8, 1.2, 0.5, 0.5, 0.5, 0.35, -0.3, 0.97);
      }
      if (sev > 0.18 && this.car.damage.total > before) {
        // glass shards
        for (let i = 0; i < 10 * this.partScale; i++)
          this.particles.emit(p.x, p.y + 0.3, p.z, (Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6, 0.06, 0.04, 1.2, 0.75, 0.88, 0.95, 0.9, 9.8, 0.99);
      }
    }
    if (maxSpeed > 2.5) {
      const sev = clamp(maxSev, 0.1, 1.3);
      this.audio.crash(sev, maxSev > 0.2);
      this.driveCam.addShake(clamp(maxSpeed * 0.02, 0.05, 0.7));
      this.applyDamage();
      if (this.opts && this.car.damage.total > 0.5 && !this.glassBroken) this.glassBroken = true;
      if (settingsStore.get().touch.haptics && navigator.vibrate) navigator.vibrate(Math.min(200, 30 + maxSpeed * 6));
    }
    for (const l of v.lands) {
      this.audio.land(l);
      this.driveCam.addShake(clamp(l * 0.012, 0.03, 0.3));
    }
    // world bounds
    const lim = this.world.half - 30;
    if (Math.abs(v.pos.x) > lim) {
      v.pos.x = clamp(v.pos.x, -lim, lim);
      v.vel.x *= -0.3;
    }
    if (Math.abs(v.pos.z) > lim) {
      v.pos.z = clamp(v.pos.z, -lim, lim);
      v.vel.z *= -0.3;
    }
    // safety net against falling through the world
    const gh = this.world.groundHeight(v.pos.x, v.pos.z);
    if (v.pos.y < gh - 4 && this.world.waterLevelAt(v.pos.x, v.pos.z) < -1e8) {
      v.reset(v.pos.x, v.pos.z, Math.atan2(-v.fwd.x, -v.fwd.z), this.world, 0.8);
    }
    void dt;
  }

  // ------------------------------------------------------------------ effects
  private effects(dt: number) {
    const v = this.vehicle;
    const ps = this.partScale;
    if (ps <= 0) return;
    const tracksOn = settingsStore.get().gfx.tracks;
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      if (!w.grounded) {
        w.hasMark = false;
        continue;
      }
      const sf = SURFACES[w.surf];
      const spd = Math.abs(w.speedLong);
      const spin = Math.abs(w.omega * w.radius);
      const slipSpeed = Math.max(Math.abs(spin - spd) * (w.driven || v.brakeOut > 0.2 ? 1 : 0.3), Math.abs(w.slipLat) * Math.max(spd, 3) * 0.9);
      // dust / spray
      if (sf.dust !== "none") {
        const base = sf.dust === "water" ? 0 : 0.8;
        const rate = (spd * 0.35 + slipSpeed * 1.6) * (sf.dust === "snow" ? 1.4 : sf.dust === "sand" ? 1.2 : base || 0.6) * ps * (w.surf === 6 ? 0.4 : 1);
        this.acc[i] += rate * dt;
        const c = DUST[sf.dust];
        while (this.acc[i] > 1) {
          this.acc[i] -= 1;
          const sz = sf.dust === "mud" ? 0.18 : sf.dust === "snow" ? 0.7 : 0.55;
          const up = 0.6 + Math.random() * (1 + slipSpeed * 0.15);
          const back = -w.speedLong * 0.12;
          this.particles.emit(
            w.contact.x + (Math.random() - 0.5) * 0.3,
            w.contact.y + 0.15,
            w.contact.z + (Math.random() - 0.5) * 0.3,
            v.vel.x * 0.18 + (Math.random() - 0.5) * 1.6 + v.fwd.x * back,
            up,
            v.vel.z * 0.18 + (Math.random() - 0.5) * 1.6 + v.fwd.z * back,
            sz * 0.6,
            sz * (1.4 + Math.min(1.2, spd * 0.03)),
            sf.dust === "mud" ? 0.9 : 1.1 + Math.random() * 0.9,
            c[0],
            c[1],
            c[2],
            sf.dust === "snow" ? 0.55 : sf.dust === "mud" ? 0.85 : 0.4,
            sf.dust === "mud" ? 6 : -0.4,
            sf.dust === "mud" ? 0.99 : 0.965,
          );
        }
      }
      // tyre smoke on hard surfaces
      if ((w.surf === 0 || w.surf === 5) && w.slip > 1.35 && spd > 3) {
        this.smokeAcc += dt * 60 * ps * Math.min(1.5, w.slip - 1);
        while (this.smokeAcc > 1) {
          this.smokeAcc -= 1;
          this.particles.emit(w.contact.x, w.contact.y + 0.1, w.contact.z, (Math.random() - 0.5) * 0.6 + v.vel.x * 0.1, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6 + v.vel.z * 0.1, 0.3, 1.5, 1.4, 0.82, 0.82, 0.84, 0.32, -0.15, 0.97);
        }
      }
      // water spray
      if (w.inWater && spd > 2) {
        const n = Math.min(4, 0.25 * spd * ps * dt * 6);
        for (let k = 0; k < n; k++) {
          this.particles.emit(w.contact.x, w.contact.y + 0.2, w.contact.z, v.vel.x * 0.25 + (Math.random() - 0.5) * 2.5, 1.5 + Math.random() * 2.5, v.vel.z * 0.25 + (Math.random() - 0.5) * 2.5, 0.25, 0.7, 0.9, 0.85, 0.93, 1, 0.5, 9, 0.99);
        }
        this.waterSplashT += dt;
        if (this.waterSplashT > 0.6 && spd > 6) {
          this.waterSplashT = 0;
          this.audio.splash(spd / 20);
        }
      }
      // tracks
      if (tracksOn && sf.trackAlpha > 0.05) {
        const skid = (w.surf === 0 || w.surf === 6) && w.slip > 1.25 && spd > 2;
        const soft = w.surf === 1 || w.surf === 2 || w.surf === 3 || w.surf === 4 || w.surf === 7;
        if (skid || (soft && spd > 0.6)) {
          if (!w.hasMark) {
            w.lastMark.copy(w.contact);
            w.hasMark = true;
          } else {
            const d = w.lastMark.distanceTo(w.contact);
            if (d > (skid ? 0.5 : 0.7)) {
              const tr = sf.track;
              const wd = v.spec.wheelWidth * (skid ? 0.85 : 0.95);
              this.tracks.add(w.lastMark.x, w.lastMark.y, w.lastMark.z, w.contact.x, w.contact.y, w.contact.z, wd, w.normal.x, w.normal.y, w.normal.z, tr[0], tr[1], tr[2]);
              w.lastMark.copy(w.contact);
            }
          }
        } else w.hasMark = false;
      } else w.hasMark = false;
    }
    // exhaust
    const th = v.throttleOut;
    this.exhaustAcc += dt * (8 + th * 40) * ps;
    if (this.car.damage.engine > 0.15)
      while (this.exhaustAcc > 1) {
        this.exhaustAcc -= 1;
        const p = this.modelToWorld(0.4, v.spec.body.bottom + 0.16, v.spec.wheelbase / 2 + v.spec.ovR, this.tmp);
        this.particles.emit(p.x, p.y, p.z, -v.fwd.x * 1.5 + (Math.random() - 0.5) * 0.4, 0.3 + Math.random() * 0.3, -v.fwd.z * 1.5 + (Math.random() - 0.5) * 0.4, 0.1, 0.5, 0.9, 0.6, 0.6, 0.62, 0.06 + th * 0.1, 0, 0.96);
      }
    // overrun flames
    if (this.prevThrottle > 0.85 && th < 0.1 && v.rpm > v.spec.redline * 0.6 && v.spec.engine.turbo) {
      const p = this.modelToWorld(0.4, v.spec.body.bottom + 0.16, v.spec.wheelbase / 2 + v.spec.ovR, this.tmp);
      for (let i = 0; i < 4; i++) this.glow.emit(p.x, p.y, p.z, -v.fwd.x * 6, 0.3, -v.fwd.z * 6, 0.25, 0.05, 0.14, 1, 0.55, 0.15, 0.9, 0, 0.9);
    }
    this.prevThrottle = th;
    // engine damage smoke / fire
    const front = this.car.damage.front;
    if (front > 0.45) {
      const p = this.car.engineWorldPos(this.tmp);
      const sev = clamp((front - 0.45) / 0.55, 0, 1);
      const n = (10 + sev * 40) * dt * ps;
      this.exhaustAcc += 0;
      let k = n;
      while (k > 0) {
        if (Math.random() < Math.min(1, k)) {
          const dark = 0.9 - sev * 0.7;
          this.particles.emit(p.x + (Math.random() - 0.5) * 0.4, p.y, p.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.6 + v.vel.x * 0.5, 1.4 + Math.random() * 1.4, (Math.random() - 0.5) * 0.6 + v.vel.z * 0.5, 0.35, 1.9, 2.1, dark, dark, dark, 0.25 + sev * 0.3, -0.5, 0.98);
        }
        k -= 1;
      }
      if (front > 0.8) {
        const nf = 22 * dt * ps;
        let kk = nf;
        while (kk > 0) {
          if (Math.random() < Math.min(1, kk))
            this.glow.emit(p.x + (Math.random() - 0.5) * 0.5, p.y - 0.05, p.z + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5, 1 + Math.random() * 1.5, (Math.random() - 0.5) * 0.5, 0.3, 0.05, 0.5 + Math.random() * 0.4, 1, 0.45 + Math.random() * 0.3, 0.1, 0.8, -1.2, 0.97);
          kk -= 1;
        }
      }
    }
    // body scraping sparks
    if (v.scrape > 0.1) {
      const sp = v.scrapePoint;
      const n = Math.floor(v.scrape * 6 * ps);
      for (let i = 0; i < n; i++) this.glow.emit(sp.x, sp.y, sp.z, (Math.random() - 0.5) * 3 - v.vel.x * 0.2, Math.random() * 3, (Math.random() - 0.5) * 3 - v.vel.z * 0.2, 0.07, 0.015, 0.3 + Math.random() * 0.4, 1, 0.7, 0.3, 1, 9.8, 0.985);
    }
    // vehicle-in-water splash on entry
    void dt;
  }

  private updateAudio(dt: number) {
    const v = this.vehicle;
    let skid = 0;
    let surf = 1;
    let water = false;
    let grounded = false;
    for (const w of v.wheels) {
      if (!w.grounded) continue;
      grounded = true;
      surf = w.surf;
      if (w.inWater) water = true;
      const spd = Math.abs(w.speedLong);
      if (spd > 3) skid = Math.max(skid, clamp((w.slip - 1.1) * 0.9, 0, 1));
    }
    if (this.audio.started && !this.paused) {
      this.audio.horn(input.isHeld("horn"));
    }
    this.audio.update(
      {
        rpm: v.rpm,
        throttle: v.throttleOut,
        speed: v.speedAbs,
        skid,
        surf,
        inWater: water,
        grounded,
        cyl: v.spec.engine.cyl,
        tone: v.spec.engine.tone,
        idle: v.spec.idle,
        redline: v.spec.redline,
        turbo: !!v.spec.engine.turbo,
        engineHealth: this.car.damage.engine,
        scrape: v.scrape,
        limiter: v.rpm >= v.spec.redline * 0.995,
      },
      dt,
    );
  }

  private emitHud() {
    const v = this.vehicle;
    let surf = 1;
    let n = 0;
    for (const w of v.wheels) if (w.grounded) {
      surf = w.surf;
      n++;
    }
    void n;
    this.opts.onHud({
      speed: v.speed,
      rpm: v.rpm,
      rpmMax: v.spec.redline,
      idle: v.spec.idle,
      gear: v.reversing ? -1 : v.gear,
      throttle: v.throttleOut,
      brake: v.brakeOut,
      steer: v.steerAngle / v.spec.steerMax,
      damage: { ...this.car.damage },
      surf,
      fps: this.fps,
      abs: v.absActive,
      tcs: v.tcsActive,
      esc: v.escActive,
      hour: this.sky.state.hour,
      lights: this.lightsMode,
      cam: CAM_MODES[this.driveCam.mode],
      x: v.pos.x,
      z: v.pos.z,
      yaw: Math.atan2(-v.fwd.x, -v.fwd.z),
      inWater: v.inWaterDepth > 0.3,
      airborne: v.airborne,
      pending: this.chunks.pending(),
      limiter: v.rpm >= v.spec.redline * 0.995,
    });
  }

  drawRadar(c: HTMLCanvasElement) {
    const v = this.vehicle;
    this.minimap?.drawRadar(c, v.pos.x, v.pos.z, Math.atan2(-v.fwd.x, -v.fwd.z), 420);
  }

  drawFullMap(c: HTMLCanvasElement) {
    const v = this.vehicle;
    this.minimap?.drawFull(c, v.pos.x, v.pos.z, Math.atan2(-v.fwd.x, -v.fwd.z));
  }

  teleportToMap(u: number, v: number) {
    const p = this.minimap.toWorld(u, v);
    const x = clamp(p.x, -this.world.half + 100, this.world.half - 100);
    const z = clamp(p.z, -this.world.half + 100, this.world.half - 100);
    this.placeAt(x, z, 0);
    this.notice({ ar: "تم الانتقال إلى الموقع المحدد", en: "Teleported to selected location" });
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.unsub?.();
    this.cleanup.forEach((f) => f());
    input.detach();
    this.audio.stop();
    this.chunks?.destroy();
    this.grass?.dispose();
    this.particles?.dispose();
    this.glow?.dispose();
    this.tracks?.dispose();
    this.weather?.dispose();
    this.sky?.dispose();
    this.car?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
  }
}

function tick() {
  return new Promise<void>((r) => setTimeout(r, 0));
}
