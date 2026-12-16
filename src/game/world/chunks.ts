// Streams the huge world in 256 m chunks: terrain meshes with 3 LODs + skirts, instanced props,
// buildings and collision obstacles. Generation work is time-budgeted per frame.
import * as THREE from "three";
import { CHUNK, Obstacle, ROAD_HALF, World } from "./world";
import { clamp, hash2, smoothstep } from "./noise";
import { GfxSettings } from "../quality";
import { PropGeos, buildBuildingGeo } from "./props";

interface Chunk {
  cx: number;
  cz: number;
  key: number;
  lod: number;
  terrain: THREE.Mesh | null;
  props: THREE.Object3D[];
  obstacles: Obstacle[];
  hasProps: boolean;
}

interface Task {
  kind: "terrain" | "props";
  cx: number;
  cz: number;
  dist: number;
}

const SKIRT = 7;

export class ChunkManager {
  private chunks = new Map<number, Chunk>();
  private tasks: Task[] = [];
  private nChunks: number;
  readonly group = new THREE.Group();
  private terrainMat: THREE.MeshStandardMaterial;
  private propMat: THREE.MeshStandardMaterial;
  private bldgMat: THREE.MeshStandardMaterial;
  windUniform = { value: 0 };
  private lastCx = -999;
  private lastCz = -999;
  ready = false;

  constructor(
    private scene: THREE.Scene,
    private world: World,
    private geos: PropGeos,
    private gfx: GfxSettings,
    detail: THREE.Texture,
  ) {
    this.nChunks = Math.round(world.def.size / CHUNK);
    scene.add(this.group);
    this.terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 1, metalness: 0 });
    this.terrainMat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec4 d1 = texture2D( map, vMapUv );
          vec4 d2 = texture2D( map, vMapUv * 0.0713 + vec2(0.31, 0.77) );
          diffuseColor.rgb *= (d1.rgb * 1.05 + 0.18) * (d2.rgb * 0.9 + 0.35);
        #endif`,
      );
    };
    this.propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    const wind = this.windUniform;
    this.propMat.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = wind;
      sh.vertexShader = "uniform float uWind;\n" + sh.vertexShader.replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3( position );
         #ifdef USE_INSTANCING
           float sw = max(0.0, position.y - 1.2) * 0.012;
           float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
           transformed.x += sin(uWind * 1.7 + ph) * sw;
           transformed.z += cos(uWind * 1.3 + ph * 1.3) * sw * 0.8;
         #endif`,
      );
    };
    this.bldgMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  }

  setGfx(g: GfxSettings) {
    this.gfx = g;
    this.clear();
  }

  private key(cx: number, cz: number) {
    return cx * 1024 + cz;
  }

  private lodFor(d: number) {
    return d <= 1 ? 0 : d <= 3 ? 1 : 2;
  }

  private segFor(lod: number) {
    const base = lod === 0 ? 64 : lod === 1 ? 32 : 16;
    const s = Math.round((base * this.gfx.terrainDetail) / 8) * 8;
    return clamp(s, lod === 2 ? 8 : 16, 96);
  }

  /** called every frame; returns true while still generating */
  update(px: number, pz: number, budgetMs = 5) {
    const half = this.world.half;
    const cx = Math.floor((px + half) / CHUNK);
    const cz = Math.floor((pz + half) / CHUNK);
    if (cx !== this.lastCx || cz !== this.lastCz) {
      this.lastCx = cx;
      this.lastCz = cz;
      this.rescan(cx, cz);
    }
    const t0 = performance.now();
    while (this.tasks.length && performance.now() - t0 < budgetMs) {
      const t = this.tasks.shift()!;
      this.runTask(t);
    }
    this.ready = this.tasks.length === 0;
    return this.tasks.length;
  }

  pending() {
    return this.tasks.length;
  }

  private rescan(cx: number, cz: number) {
    const R = this.gfx.viewChunks;
    const P = this.gfx.propChunks;
    const n = this.nChunks;
    const want = new Set<number>();
    const tasks: Task[] = [];
    for (let dx = -R; dx <= R; dx++)
      for (let dz = -R; dz <= R; dz++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || z < 0 || x >= n || z >= n) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dz));
        const k = this.key(x, z);
        want.add(k);
        const ch = this.chunks.get(k);
        const lod = this.lodFor(d);
        const dist = Math.hypot(dx, dz);
        if (!ch) tasks.push({ kind: "terrain", cx: x, cz: z, dist });
        else if (ch.lod !== lod) tasks.push({ kind: "terrain", cx: x, cz: z, dist: dist + 0.5 });
        if (d <= P && (!ch || !ch.hasProps)) tasks.push({ kind: "props", cx: x, cz: z, dist: dist + 0.25 });
      }
    for (const [k, ch] of this.chunks) {
      if (!want.has(k)) this.dispose(ch);
    }
    // props of chunks that moved out of prop range
    for (const [, ch] of this.chunks) {
      const d = Math.max(Math.abs(ch.cx - cx), Math.abs(ch.cz - cz));
      if (ch.hasProps && d > P + 1) this.dropProps(ch);
    }
    tasks.sort((a, b) => a.dist - b.dist);
    this.tasks = tasks;
  }

  private runTask(t: Task) {
    const k = this.key(t.cx, t.cz);
    let ch = this.chunks.get(k);
    const dx = this.lastCx - t.cx;
    const dz = this.lastCz - t.cz;
    const d = Math.max(Math.abs(dx), Math.abs(dz));
    if (Math.abs(dx) > this.gfx.viewChunks + 1 || Math.abs(dz) > this.gfx.viewChunks + 1) return;
    if (!ch) {
      ch = { cx: t.cx, cz: t.cz, key: k, lod: -1, terrain: null, props: [], obstacles: [], hasProps: false };
      this.chunks.set(k, ch);
    }
    if (t.kind === "terrain") {
      const lod = this.lodFor(d);
      if (ch.lod === lod && ch.terrain) return;
      const geo = this.buildTerrain(t.cx, t.cz, this.segFor(lod));
      if (ch.terrain) {
        ch.terrain.geometry.dispose();
        ch.terrain.geometry = geo;
      } else {
        const m = new THREE.Mesh(geo, this.terrainMat);
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        this.group.add(m);
        ch.terrain = m;
      }
      ch.lod = lod;
    } else {
      if (ch.hasProps) return;
      this.buildProps(ch);
    }
  }

  private buildTerrain(cx: number, cz: number, n: number): THREE.BufferGeometry {
    const w = this.world;
    const x0 = cx * CHUNK - w.half;
    const z0 = cz * CHUNK - w.half;
    const step = CHUNK / n;
    const gN = n + 3;
    const H = new Float32Array(gN * gN);
    for (let j = 0; j < gN; j++)
      for (let i = 0; i < gN; i++) H[j * gN + i] = w.terrainHeight(x0 + (i - 1) * step, z0 + (j - 1) * step);
    const vN = n + 3; // vertex grid includes skirt ring
    const pos = new Float32Array(vN * vN * 3);
    const nor = new Float32Array(vN * vN * 3);
    const col = new Float32Array(vN * vN * 3);
    const uv = new Float32Array(vN * vN * 2);
    const tmp = [0, 0, 0];
    for (let j = 0; j < vN; j++) {
      for (let i = 0; i < vN; i++) {
        const ii = clamp(i - 1, 0, n);
        const jj = clamp(j - 1, 0, n);
        const skirt = i === 0 || j === 0 || i === vN - 1 || j === vN - 1;
        const gi = ii + 1;
        const gj = jj + 1;
        const h = H[gj * gN + gi];
        const x = x0 + ii * step;
        const z = z0 + jj * step;
        const k = j * vN + i;
        pos[k * 3] = x;
        pos[k * 3 + 1] = h - (skirt ? SKIRT : 0);
        pos[k * 3 + 2] = z;
        const hl = H[gj * gN + gi - 1];
        const hr = H[gj * gN + gi + 1];
        const hd = H[(gj - 1) * gN + gi];
        const hu = H[(gj + 1) * gN + gi];
        let nx = hl - hr;
        let ny = 2 * step;
        let nz = hd - hu;
        const l = Math.hypot(nx, ny, nz);
        nx /= l;
        ny /= l;
        nz /= l;
        nor[k * 3] = nx;
        nor[k * 3 + 1] = ny;
        nor[k * 3 + 2] = nz;
        // colour: computed once per inner vertex, skirt copies the nearest inner vertex
        if (!skirt) {
          w.colorAt(x, z, h, ny, tmp);
          col[k * 3] = tmp[0];
          col[k * 3 + 1] = tmp[1];
          col[k * 3 + 2] = tmp[2];
        }
        uv[k * 2] = x / 7;
        uv[k * 2 + 1] = z / 7;
      }
    }
    // skirt colours
    for (let j = 0; j < vN; j++)
      for (let i = 0; i < vN; i++) {
        const skirt = i === 0 || j === 0 || i === vN - 1 || j === vN - 1;
        if (!skirt) continue;
        const ii = clamp(i, 1, vN - 2);
        const jj = clamp(j, 1, vN - 2);
        const s = (jj * vN + ii) * 3;
        const k = (j * vN + i) * 3;
        col[k] = col[s];
        col[k + 1] = col[s + 1];
        col[k + 2] = col[s + 2];
      }
    const idx = new Uint16Array((vN - 1) * (vN - 1) * 6);
    let p = 0;
    for (let j = 0; j < vN - 1; j++)
      for (let i = 0; i < vN - 1; i++) {
        const a = j * vN + i;
        const b = a + 1;
        const c = a + vN;
        const d = c + 1;
        idx[p++] = a;
        idx[p++] = c;
        idx[p++] = b;
        idx[p++] = b;
        idx[p++] = c;
        idx[p++] = d;
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  // ------------------------------------------------------------------ props
  private buildProps(ch: Chunk) {
    const w = this.world;
    const def = w.def;
    const id = def.id;
    const n = w.noise;
    const x0 = ch.cx * CHUNK - w.half;
    const z0 = ch.cz * CHUNK - w.half;
    const dens = this.gfx.treeDensity * def.treeDensity;
    const cell = 10.5;
    const cnt = Math.ceil(CHUNK / cell);
    type Inst = { x: number; y: number; z: number; r: number; s: number; tint: number };
    const lists: Record<string, Inst[]> = { oak: [], pine: [], snowPine: [], cactus: [], palm: [], bush: [], rock: [] };
    const seed = def.seed;
    const eps = 1.5;
    for (let iz = 0; iz < cnt; iz++)
      for (let ix = 0; ix < cnt; ix++) {
        const gx = ch.cx * cnt + ix;
        const gz = ch.cz * cnt + iz;
        const r0 = hash2(gx, gz, seed);
        const r1 = hash2(gx, gz, seed + 1);
        const r2 = hash2(gx, gz, seed + 2);
        const r3 = hash2(gx, gz, seed + 3);
        const x = x0 + (ix + r1) * cell;
        const z = z0 + (iz + r2) * cell;
        if (x < -w.half + 40 || x > w.half - 40 || z < -w.half + 40 || z > w.half - 40) continue;
        // exclusion: plaza, roads, settlements
        const dO = Math.hypot(x, z);
        if (dO < 190) continue;
        const h = w.terrainHeight(x, z);
        if (w.rn.d < ROAD_HALF + 7) continue;
        let skip = false;
        for (let i = 1; i < w.flats.length; i++) {
          const f = w.flats[i];
          if (Math.hypot(x - f.x, z - f.z) < f.r + 12) {
            skip = true;
            break;
          }
        }
        if (skip) continue;
        const hx = w.terrainHeight(x + eps, z);
        const hz = w.terrainHeight(x, z + eps);
        const ny = 1 / Math.hypot((h - hx) / eps, 1, (h - hz) / eps);
        // lakes
        let lakeD = 99;
        let lakeLevel = -1e9;
        for (const lk of w.lakes) {
          if (Math.abs(x - lk.x) > lk.rx * 2.2 || Math.abs(z - lk.z) > lk.rz * 2.2) continue;
          const d = w.lakeDist(lk, x, z);
          if (d < lakeD) {
            lakeD = d;
            lakeLevel = lk.level;
          }
        }
        if (lakeD < 1.05 && id !== "desert") continue;
        if (h < lakeLevel + 0.3 && lakeD < 1.3) continue;
        const fm = n.fbm(x * 0.0028 + 11, z * 0.0028, 3) * 0.5 + 0.5;
        const forest = smoothstep(0.46, 0.62, fm);
        if (id === "temperate" || id === "snow") {
          const maxH = id === "snow" ? 150 : 115;
          if (h < maxH && ny > 0.82) {
            const p = (forest * 0.85 + (id === "snow" ? 0.01 : 0.02)) * dens;
            if (r0 < p) {
              const pineBias = id === "snow" ? 1 : h > 60 ? 0.85 : 0.3;
              const kind = id === "snow" ? "snowPine" : r3 < pineBias ? "pine" : "oak";
              lists[kind].push({ x, y: h - 0.15, z, r: r1 * 6.28, s: 0.75 + r2 * 0.8, tint: r3 });
            } else if (r0 < p + (0.03 + forest * 0.08) * dens && id === "temperate") {
              lists.bush.push({ x, y: h - 0.05, z, r: r1 * 6.28, s: 0.7 + r2 * 0.8, tint: r3 });
            }
          }
          const rockP = (0.008 + smoothstep(0.7, 0.4, ny) * 0.1) * dens;
          if (r3 < rockP && lakeD > 1.1) lists.rock.push({ x, y: h - 0.1, z, r: r1 * 6.28, s: 0.7 + r2 * 2.2, tint: r0 });
        } else {
          // desert
          if (ny > 0.85 && lakeD > 1.15) {
            if (lakeD < 1.9 && lakeD > 1.05) {
              const pp = (1 - smoothstep(1.1, 1.9, lakeD)) * 0.5 * Math.max(0.5, dens);
              if (r0 < pp && h > lakeLevel + 0.4) lists.palm.push({ x, y: h - 0.1, z, r: r1 * 6.28, s: 0.8 + r2 * 0.5, tint: r3 });
            }
            const cm = smoothstep(-0.1, 0.5, n.fbm(x * 0.004 + 3, z * 0.004, 2));
            if (r0 < 0.012 * dens * (0.4 + cm) && lakeD > 2) lists.cactus.push({ x, y: h - 0.1, z, r: r1 * 6.28, s: 0.7 + r2 * 0.7, tint: r3 });
            else if (r0 > 0.9 && r3 < 0.35 * dens) lists.bush.push({ x, y: h - 0.05, z, r: r1 * 6.28, s: 0.5 + r2 * 0.6, tint: r3 });
          }
          const rockP = (0.01 + smoothstep(0.75, 0.45, ny) * 0.12) * dens;
          if (r3 < rockP) lists.rock.push({ x, y: h - 0.1, z, r: r1 * 6.28, s: 0.8 + r2 * 2.4, tint: r0 });
        }
      }

    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const sc = new THREE.Vector3();
    const pv = new THREE.Vector3();
    const tint = new THREE.Color();
    const castShadow = this.gfx.shadows > 0;
    const addInst = (kind: keyof PropGeos, list: Inst[]) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(this.geos[kind], this.propMat, list.length);
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        q.setFromAxisAngle(up, it.r);
        if (kind === "rock") sc.set(it.s * (0.8 + it.tint * 0.5), it.s * (0.6 + it.tint * 0.5), it.s * (1.1 - it.tint * 0.4));
        else sc.set(it.s, it.s * (0.9 + it.tint * 0.25), it.s);
        pv.set(it.x, it.y, it.z);
        m4.compose(pv, q, sc);
        im.setMatrixAt(i, m4);
        this.tintFor(kind, id, it.tint, tint);
        im.setColorAt(i, tint);
        // collisions
        if (kind === "oak" || kind === "pine" || kind === "snowPine") {
          const o: Obstacle = { kind: 0, type: "tree", x: it.x, z: it.z, r: 0.42 * it.s, hx: 0, hz: 0, c: 1, s: 0, y0: it.y, y1: it.y + 6 * it.s };
          w.addObstacle(o);
          ch.obstacles.push(o);
        } else if (kind === "cactus") {
          const o: Obstacle = { kind: 0, type: "cactus", x: it.x, z: it.z, r: 0.5 * it.s, hx: 0, hz: 0, c: 1, s: 0, y0: it.y, y1: it.y + 4 * it.s };
          w.addObstacle(o);
          ch.obstacles.push(o);
        } else if (kind === "palm") {
          const o: Obstacle = { kind: 0, type: "tree", x: it.x, z: it.z, r: 0.35 * it.s, hx: 0, hz: 0, c: 1, s: 0, y0: it.y, y1: it.y + 8 * it.s };
          w.addObstacle(o);
          ch.obstacles.push(o);
        } else if (kind === "rock") {
          const rr = 0.95 * Math.max(sc.x, sc.z);
          const o: Obstacle = { kind: 0, type: "rock", x: it.x, z: it.z, r: rr, hx: 0, hz: 0, c: 1, s: 0, y0: it.y, y1: it.y + 0.85 * sc.y + 0.2 };
          w.addObstacle(o);
          ch.obstacles.push(o);
        }
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = castShadow && kind !== "bush";
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      this.group.add(im);
      ch.props.push(im);
    };
    (Object.keys(lists) as (keyof PropGeos)[]).forEach((k) => addInst(k, lists[k]));

    // buildings & street lights
    const bl = w.buildings.filter((b) => b.x >= x0 && b.x < x0 + CHUNK && b.z >= z0 && b.z < z0 + CHUNK);
    if (bl.length) {
      const g = buildBuildingGeo(bl, id, w);
      if (g) {
        const mesh = new THREE.Mesh(g, this.bldgMat);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        ch.props.push(mesh);
      }
      for (const b of bl) {
        const gy = w.groundHeight(b.x, b.z);
        if (b.kind === "pole") {
          const o: Obstacle = { kind: 0, type: "pole", x: b.x, z: b.z, r: 0.2, hx: 0, hz: 0, c: 1, s: 0, y0: gy, y1: gy + b.h };
          w.addObstacle(o);
          ch.obstacles.push(o);
        } else if (b.kind === "silo") {
          const o: Obstacle = { kind: 0, type: "building", x: b.x, z: b.z, r: b.w / 2, hx: 0, hz: 0, c: 1, s: 0, y0: gy, y1: gy + b.h };
          w.addObstacle(o);
          ch.obstacles.push(o);
        } else {
          const o: Obstacle = { kind: 1, type: "building", x: b.x, z: b.z, r: 0, hx: b.w / 2, hz: b.d / 2, c: Math.cos(b.a), s: Math.sin(b.a), y0: gy, y1: gy + b.h };
          w.addObstacle(o);
          ch.obstacles.push(o);
        }
      }
    }
    ch.hasProps = true;
  }

  private tintFor(kind: string, map: string, t: number, out: THREE.Color) {
    if (kind === "rock") {
      if (map === "desert") out.setHSL(0.07, 0.35, 0.5 + t * 0.2);
      else if (map === "snow") out.setHSL(0.6, 0.08, 0.6 + t * 0.2);
      else out.setHSL(0.1, 0.05, 0.6 + t * 0.2);
    } else if (kind === "bush" && map === "desert") out.setHSL(0.11, 0.35, 0.5 + t * 0.15);
    else if (kind === "oak") out.setHSL(0.24 + t * 0.06, 0.25, 0.62 + t * 0.2);
    else if (kind === "pine" || kind === "snowPine") out.setHSL(0.33, 0.1, 0.7 + t * 0.3);
    else out.setHSL(0.25, 0.1, 0.8 + t * 0.2);
  }

  private dropProps(ch: Chunk) {
    for (const o of ch.props) {
      this.group.remove(o);
      const m = o as THREE.Mesh;
      if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      else m.geometry?.dispose();
    }
    ch.props.length = 0;
    for (const o of ch.obstacles) this.world.removeObstacle(o);
    ch.obstacles.length = 0;
    ch.hasProps = false;
  }

  private dispose(ch: Chunk) {
    this.dropProps(ch);
    if (ch.terrain) {
      this.group.remove(ch.terrain);
      ch.terrain.geometry.dispose();
    }
    this.chunks.delete(ch.key);
  }

  clear() {
    for (const [, ch] of this.chunks) this.dispose(ch);
    this.tasks = [];
    this.lastCx = -999;
  }

  destroy() {
    this.clear();
    this.scene.remove(this.group);
    this.terrainMat.dispose();
    this.propMat.dispose();
    this.bldgMat.dispose();
  }

  loadedCount() {
    return this.chunks.size;
  }
}
