// Near-camera grass / dry tuft fields, generated per 16 m cell around the player.
import * as THREE from "three";
import { S } from "../data/maps";
import { hash2, lerp, mulberry32 } from "./noise";
import { World } from "./world";

const CELL = 16;

interface Cell {
  mesh: THREE.Mesh;
}

export class GrassField {
  private cells = new Map<number, Cell>();
  private mat: THREE.MeshLambertMaterial;
  private group = new THREE.Group();
  private timeU = { value: 0 };
  private radius = 4;
  private perCell = 120;
  private lastX = 1e9;
  private lastZ = 1e9;
  private queue: [number, number][] = [];
  private tipA = new THREE.Color();
  private baseA = new THREE.Color();
  private enabled = true;

  constructor(
    private scene: THREE.Scene,
    private world: World,
    amount: number,
  ) {
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const tu = this.timeU;
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = tu;
      sh.vertexShader = "uniform float uTime;\n" + sh.vertexShader.replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3(position);
         float tipk = uv.y;
         float ph = position.x * 0.35 + position.z * 0.27;
         transformed.x += sin(uTime * 1.9 + ph) * 0.11 * tipk * tipk;
         transformed.z += cos(uTime * 1.5 + ph * 1.2) * 0.08 * tipk * tipk;`,
      );
    };
    scene.add(this.group);
    this.setAmount(amount);
    const id = world.def.id;
    if (id === "temperate") {
      this.baseA.set(0x254a1a);
      this.tipA.set(0x8db84e);
    } else if (id === "desert") {
      this.baseA.set(0x7a6032);
      this.tipA.set(0xd8bd78);
    } else {
      this.baseA.set(0x6f6a50);
      this.tipA.set(0xcfc6a0);
    }
  }

  setAmount(a: number) {
    this.enabled = a > 0.02;
    this.radius = a > 1 ? 5 : a > 0.6 ? 4 : 3;
    this.perCell = Math.round(150 * Math.min(1.6, Math.max(0.2, a)));
    this.clear();
  }

  clear() {
    for (const [, c] of this.cells) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
    }
    this.cells.clear();
    this.queue = [];
    this.lastX = 1e9;
  }

  update(x: number, z: number, time: number) {
    this.timeU.value = time;
    if (!this.enabled) return;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    if (Math.abs(x - this.lastX) > 6 || Math.abs(z - this.lastZ) > 6) {
      this.lastX = x;
      this.lastZ = z;
      const R = this.radius;
      const want = new Set<number>();
      const q: [number, number, number][] = [];
      for (let dx = -R; dx <= R; dx++)
        for (let dz = -R; dz <= R; dz++) {
          if (dx * dx + dz * dz > R * R + 1) continue;
          const k = (cx + dx) * 100000 + (cz + dz);
          want.add(k);
          if (!this.cells.has(k)) q.push([cx + dx, cz + dz, dx * dx + dz * dz]);
        }
      for (const [k, c] of this.cells)
        if (!want.has(k)) {
          this.group.remove(c.mesh);
          c.mesh.geometry.dispose();
          this.cells.delete(k);
        }
      q.sort((a, b) => a[2] - b[2]);
      this.queue = q.map((e) => [e[0], e[1]]);
    }
    let n = 0;
    while (this.queue.length && n < 2) {
      const [gx, gz] = this.queue.shift()!;
      const k = gx * 100000 + gz;
      if (this.cells.has(k)) continue;
      const g = this.build(gx, gz);
      const mesh = new THREE.Mesh(g, this.mat);
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.cells.set(k, { mesh });
      n++;
    }
  }

  private build(gx: number, gz: number): THREE.BufferGeometry {
    const w = this.world;
    const desert = w.def.id === "desert";
    const snow = w.def.id === "snow";
    const rnd = mulberry32(gx * 7919 + gz * 104729 + w.def.seed);
    const pos: number[] = [];
    const col: number[] = [];
    const uv: number[] = [];
    const x0 = gx * CELL;
    const z0 = gz * CELL;
    const c1 = new THREE.Color();
    const c2 = new THREE.Color();
    for (let i = 0; i < this.perCell; i++) {
      const x = x0 + rnd() * CELL;
      const z = z0 + rnd() * CELL;
      const h = w.terrainHeight(x, z);
      const hx = w.terrainHeight(x + 1, z);
      const ny = 1 / Math.hypot(h - hx, 1);
      let ok = false;
      w.classify(x, z, h, ny);
      const wt = w.weights;
      if (desert) ok = (wt[S.DIRT] * 0.5 + wt[S.SAND] * 0.12 + wt[S.GRASS]) > rnd() * 1.4;
      else if (snow) ok = wt[S.DIRT] * 0.7 > rnd();
      else ok = wt[S.GRASS] + wt[S.DIRT] * 0.25 > rnd() * 1.05;
      if (!ok || wt[S.ASPHALT] > 0.1 || wt[S.WATER] > 0.1 || wt[S.ICE] > 0.1) continue;
      const hgt = (desert || snow ? 0.35 : 0.5) + rnd() * (desert ? 0.4 : 0.55);
      const blades = 3;
      const tint = hash2(Math.floor(x / 5), Math.floor(z / 5), 3);
      c1.copy(this.baseA).lerp(c2.set(0x143010), tint * 0.4);
      c2.copy(this.tipA).offsetHSL((tint - 0.5) * 0.04, 0, (tint - 0.5) * 0.12);
      for (let b = 0; b < blades; b++) {
        const a = rnd() * Math.PI * 2;
        const ox = (rnd() - 0.5) * 0.35;
        const oz = (rnd() - 0.5) * 0.35;
        const bh = hgt * (0.7 + rnd() * 0.5);
        const bw = 0.05 + rnd() * 0.03;
        const lean = (rnd() - 0.5) * 0.35;
        const cx = Math.cos(a);
        const sz = Math.sin(a);
        const bx = x + ox;
        const bz = z + oz;
        const by = h - 0.03;
        // base-left, base-right, tip
        pos.push(bx - cx * bw, by, bz - sz * bw, bx + cx * bw, by, bz + sz * bw, bx + lean * sz + 0, by + bh, bz - lean * cx);
        uv.push(0, 0, 1, 0, 0.5, 1);
        col.push(c1.r, c1.g, c1.b, c1.r, c1.g, c1.b, c2.r, c2.g, c2.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    const normals = new Float32Array(pos.length);
    for (let i = 0; i < normals.length; i += 3) normals[i + 1] = 1;
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.computeBoundingSphere();
    return g;
  }

  dispose() {
    this.clear();
    this.scene.remove(this.group);
    this.mat.dispose();
  }
}

export { lerp };
