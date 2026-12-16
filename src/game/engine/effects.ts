// Particle systems (dust, smoke, sparks, spray) and persistent tyre tracks.
import * as THREE from "three";
import { clamp, lerp } from "../world/noise";
import { makeTrackTexture } from "../world/textures";

export class ParticleSystem {
  readonly points: THREE.Points;
  private n: number;
  private pos: Float32Array;
  private col: Float32Array; // rgba
  private size: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private a0: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private head = 0;
  private mat: THREE.ShaderMaterial;
  private cr: Float32Array;
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private sizeAttr: THREE.BufferAttribute;

  constructor(scene: THREE.Scene, max: number, additive: boolean) {
    this.n = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.cr = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -9999;
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("position", this.posAttr);
    this.geo.setAttribute("aColor", this.colAttr);
    this.geo.setAttribute("aSize", this.sizeAttr);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vCol;
        void main(){
          vCol = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * uScale / max(0.3, -mv.z), 0.0, 220.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLight; varying vec4 vCol;
        void main(){
          vec2 c = gl_PointCoord - 0.5; float d = length(c);
          float a = smoothstep(0.5, 0.0, d) * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb * uLight, a);
        }`,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, s0: number, s1: number, life: number, r: number, g: number, b: number, a: number, grav = 0, drag = 1) {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = a;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.cr[i * 3] = r;
    this.cr[i * 3 + 1] = g;
    this.cr[i * 3 + 2] = b;
  }

  update(dt: number, light: number, screenH: number, fov: number) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const l = this.life[i];
      if (l <= 0) {
        this.col[i * 4 + 3] = 0;
        this.size[i] = 0;
        continue;
      }
      const nl = l - dt;
      this.life[i] = nl;
      if (nl <= 0) {
        this.col[i * 4 + 3] = 0;
        this.size[i] = 0;
        this.pos[i * 3 + 1] = -9999;
        continue;
      }
      const k = this.drag[i] === 1 ? 1 : Math.pow(this.drag[i], dt * 60);
      this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const t = 1 - nl / this.maxLife[i];
      this.size[i] = lerp(this.s0[i], this.s1[i], t);
      const fade = Math.min(1, t * 8) * (1 - t);
      this.col[i * 4] = this.cr[i * 3];
      this.col[i * 4 + 1] = this.cr[i * 3 + 1];
      this.col[i * 4 + 2] = this.cr[i * 3 + 2];
      this.col[i * 4 + 3] = this.a0[i] * fade;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.mat.uniforms.uScale.value = (screenH * 0.5) / Math.tan((fov * Math.PI) / 360);
    this.mat.uniforms.uLight.value = light;
  }

  clear() {
    this.life.fill(0);
  }

  dispose() {
    this.points.parent?.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** Ring-buffer of ground decals (skid marks / wheel ruts) */
export class TrackMarks {
  private mesh: THREE.InstancedMesh;
  private head = 0;
  private count = 0;
  private m = new THREE.Matrix4();
  private col = new THREE.Color();
  private mat: THREE.MeshBasicMaterial;
  private tex: THREE.Texture;
  private px = new THREE.Vector3();
  private fx = new THREE.Vector3();
  private sx = new THREE.Vector3();
  private nx = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private max: number,
  ) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    this.tex = makeTrackTexture();
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, opacity: 0.6, fog: true });
    this.mesh = new THREE.InstancedMesh(g, this.mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) {
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.col.setRGB(0, 0, 0));
    }
  }

  /** add a decal from a to b (world), width w, ground normal n */
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, nx: number, ny: number, nz: number, r: number, g: number, b: number) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return;
    this.fx.set(dx / len, dy / len, dz / len);
    this.nx.set(nx, ny, nz).normalize();
    this.sx.crossVectors(this.fx, this.nx).normalize();
    this.fx.crossVectors(this.nx, this.sx).normalize();
    this.m.makeBasis(this.sx.multiplyScalar(w), this.nx, this.fx.multiplyScalar(len * 1.15));
    this.px.set((ax + bx) / 2 + nx * 0.03, (ay + by) / 2 + ny * 0.035, (az + bz) / 2 + nz * 0.03);
    this.m.setPosition(this.px);
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
    this.mesh.count = this.count;
    this.mesh.setMatrixAt(i, this.m);
    this.mesh.setColorAt(i, this.col.setRGB(r, g, b));
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  setLight(l: number) {
    this.mat.color.setScalar(clamp(l, 0.15, 1));
  }

  clear() {
    this.count = 0;
    this.head = 0;
    this.mesh.count = 0;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}
