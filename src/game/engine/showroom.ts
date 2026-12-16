// Studio scene used by the main menu and garage to show the cars in 3D.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CarSpec } from "../data/cars";
import { CarModel } from "../vehicle/carModel";

export class Showroom {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
  private car: CarModel | null = null;
  private raf = 0;
  private yaw = 0.7;
  private pitch = 0.16;
  private dist = 8;
  private targetDist = 8;
  private auto = true;
  private drag = -1;
  private lastX = 0;
  private lastY = 0;
  private idle = 0;
  private spec: CarSpec | null = null;
  private cleanup: (() => void)[] = [];
  private t = 0;
  private ring: THREE.Mesh;
  private last = performance.now();
  private interactive: boolean;

  constructor(
    private canvas: HTMLCanvasElement,
    interactive: boolean,
    lowPower = false,
  ) {
    this.interactive = interactive;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowPower, alpha: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.9;
    pm.dispose();

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(14, 72),
      new THREE.MeshStandardMaterial({ color: 0x0b0f16, roughness: 0.3, metalness: 0.75 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(4.6, 4.7, 96), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.01;
    this.scene.add(this.ring);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(6.2, 6.24, 96), new THREE.MeshBasicMaterial({ color: 0x35c8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = 0.01;
    this.scene.add(ring2);

    const key = new THREE.SpotLight(0xffffff, 700, 40, 0.5, 0.7, 1.4);
    key.position.set(5, 11, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    const warm = new THREE.PointLight(0xff8a3a, 120, 30, 1.5);
    warm.position.set(-7, 3, -4);
    const cool = new THREE.PointLight(0x4aa8ff, 140, 30, 1.5);
    cool.position.set(7, 2.5, -5);
    this.scene.add(warm, cool);

    if (interactive) {
      const down = (e: PointerEvent) => {
        this.drag = e.pointerId;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.auto = false;
        this.idle = 0;
        canvas.setPointerCapture(e.pointerId);
      };
      const move = (e: PointerEvent) => {
        if (e.pointerId !== this.drag) return;
        this.yaw -= (e.clientX - this.lastX) * 0.008;
        this.pitch = Math.max(0.02, Math.min(0.9, this.pitch + (e.clientY - this.lastY) * 0.005));
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      };
      const up = (e: PointerEvent) => {
        if (e.pointerId === this.drag) this.drag = -1;
      };
      const wheel = (e: WheelEvent) => {
        this.targetDist = Math.max(4.5, Math.min(16, this.targetDist + e.deltaY * 0.01));
        this.idle = 0;
      };
      canvas.addEventListener("pointerdown", down);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerup", up);
      canvas.addEventListener("pointercancel", up);
      canvas.addEventListener("wheel", wheel, { passive: true });
      this.cleanup.push(() => {
        canvas.removeEventListener("pointerdown", down);
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerup", up);
        canvas.removeEventListener("pointercancel", up);
        canvas.removeEventListener("wheel", wheel);
      });
    }
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.cleanup.push(() => ro.disconnect());
    this.resize();
    this.loop();
  }

  private resize() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // wide layouts: shift the car to the side a little through view offset
    this.camera.updateProjectionMatrix();
  }

  setCar(spec: CarSpec, color: number) {
    if (this.car) this.car.dispose();
    this.spec = spec;
    this.car = new CarModel(spec, color);
    const c = this.car;
    c.root.position.set(0, spec.comY, -spec.comZ);
    c.model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).receiveShadow = false;
    });
    c.lightsOn = true;
    c.headMat.emissiveIntensity = 1.2;
    this.scene.add(c.root);
    const len = spec.wheelbase + spec.ovF + spec.ovR;
    this.targetDist = Math.max(7, len * 1.75 + spec.height);
    this.dist = this.targetDist * 1.25;
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  setColor(color: number) {
    this.car?.setColor(color);
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    this.idle += dt;
    if (!this.interactive || this.idle > 4) this.auto = true;
    if (this.auto) this.yaw += dt * 0.28;
    this.dist += (this.targetDist - this.dist) * Math.min(1, dt * 3);
    const h = this.spec ? this.spec.height : 1.5;
    const ty = h * 0.42;
    this.camera.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist, ty + Math.sin(this.pitch) * this.dist, Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist);
    this.camera.lookAt(0, ty, 0);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(this.t * 2) * 0.2;
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.car?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
