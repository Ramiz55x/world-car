// Procedural prop geometry: trees, rocks, cacti, buildings, ramps, walls, roads and lakes.
import * as THREE from "three";
import { BuildingDef, ROAD_HALF, Ramp, RoadPath, WallDef, World } from "./world";
import { hash2, lerp, mulberry32 } from "./noise";
import { makeIceTexture, makeRoadTexture, makeWaterNormal } from "./textures";

type Col = number; // hex

function colorize(g: THREE.BufferGeometry, hex: Col, jitter = 0.08, seed = 0): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g.clone();
  ng.deleteAttribute("uv");
  ng.computeVertexNormals();
  const p = ng.getAttribute("position");
  const c = new THREE.Color(hex);
  const arr = new Float32Array(p.count * 3);
  // per-triangle jitter keeps the low-poly facets readable
  for (let i = 0; i < p.count; i += 3) {
    const j = 1 + (hash2(i, seed, 7) - 0.5) * 2 * jitter;
    for (let k = 0; k < 3; k++) {
      arr[(i + k) * 3] = c.r * j;
      arr[(i + k) * 3 + 1] = c.g * j;
      arr[(i + k) * 3 + 2] = c.b * j;
    }
  }
  ng.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return ng;
}

function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  for (const g of list) {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const c = g.getAttribute("color");
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.getX(i), c.getY(i), c.getZ(i));
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}

function blob(r: number, x: number, y: number, z: number, hex: Col, seed: number, sy = 0.85, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const vx = p.getX(i);
    const vy = p.getY(i);
    const vz = p.getZ(i);
    const k = 1 + (hash2(Math.round(vx * 40), Math.round(vy * 40) + Math.round(vz * 40), seed) - 0.5) * 0.35;
    p.setXYZ(i, vx * k, vy * k * sy, vz * k);
  }
  g.translate(x, y, z);
  return colorize(g, hex, 0.12, seed);
}

function cyl(rt: number, rb: number, h: number, x: number, y: number, z: number, hex: Col, seg = 7, seed = 0) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1);
  g.translate(x, y + h / 2, z);
  return colorize(g, hex, 0.06, seed);
}

function cone(r: number, h: number, y: number, hex: Col, seg = 8, seed = 0) {
  const g = new THREE.ConeGeometry(r, h, seg, 1);
  g.translate(0, y + h / 2, 0);
  return colorize(g, hex, 0.1, seed);
}

export interface PropGeos {
  oak: THREE.BufferGeometry;
  pine: THREE.BufferGeometry;
  snowPine: THREE.BufferGeometry;
  cactus: THREE.BufferGeometry;
  palm: THREE.BufferGeometry;
  bush: THREE.BufferGeometry;
  rock: THREE.BufferGeometry;
}

export function buildPropGeos(): PropGeos {
  const oak = mergeGeos([
    cyl(0.22, 0.38, 3.2, 0, 0, 0, 0x5a4026, 7, 1),
    blob(2.0, 0, 4.6, 0, 0x3c6b2a, 11),
    blob(1.5, 1.2, 3.9, 0.4, 0x4a7a30, 12),
    blob(1.5, -1.1, 4.0, -0.5, 0x356325, 13),
    blob(1.4, 0.2, 5.6, 0.7, 0x4f8034, 14),
    blob(1.3, -0.4, 4.2, 1.3, 0x3f6e2b, 15),
  ]);
  const pineParts: THREE.BufferGeometry[] = [cyl(0.16, 0.3, 2.4, 0, 0, 0, 0x4d3a26, 6, 2)];
  const snowParts: THREE.BufferGeometry[] = [cyl(0.16, 0.3, 2.4, 0, 0, 0, 0x4d3a26, 6, 2)];
  const layers = [
    [2.5, 3.0, 1.9],
    [2.1, 2.8, 3.8],
    [1.7, 2.6, 5.6],
    [1.2, 2.4, 7.3],
    [0.7, 2.0, 8.8],
  ];
  layers.forEach(([r, h, y], i) => {
    pineParts.push(cone(r, h, y, i % 2 ? 0x1f4a2a : 0x255532, 8, 20 + i));
    // snowy variant: white-ish cone + green underside
    const sg = cone(r, h, y, 0x2a5236, 8, 30 + i);
    snowParts.push(sg);
    const cap = cone(r * 0.78, h * 0.78, y + h * 0.28, 0xf2f6fa, 8, 40 + i);
    snowParts.push(cap);
  });
  const pine = mergeGeos(pineParts);
  const snowPine = mergeGeos(snowParts);
  const green = 0x4e7a45;
  const cactus = mergeGeos([
    cyl(0.34, 0.4, 4.6, 0, 0, 0, green, 8, 3),
    cyl(0.2, 0.2, 1.3, 0.75, 2.0, 0, green, 7, 4),
    cyl(0.2, 0.2, 0.9, 0.46, 1.9, 0, green, 7, 4),
    cyl(0.2, 0.2, 1.1, -0.72, 2.6, 0.05, green, 7, 5),
    cyl(0.2, 0.2, 0.9, -0.46, 2.5, 0.0, green, 7, 5),
  ]);
  const palmParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const g = new THREE.CylinderGeometry(0.2 - i * 0.012, 0.24 - i * 0.012, 1.4, 6, 1);
    g.translate(0, 0.7, 0);
    g.rotateZ(0.04 * i);
    g.translate(i * 0.06, i * 1.38, 0);
    palmParts.push(colorize(g, 0x7a6244, 0.1, 50 + i));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const g = new THREE.ConeGeometry(0.35, 3.4, 4, 1);
    g.translate(0, 1.7, 0);
    g.rotateZ(1.25);
    g.scale(1, 1, 0.45);
    g.rotateY(a);
    g.translate(0.4, 8.4, 0);
    palmParts.push(colorize(g, i % 2 ? 0x3f7a2e : 0x4a8a34, 0.1, 60 + i));
  }
  const palm = mergeGeos(palmParts);
  const bush = mergeGeos([blob(0.75, 0, 0.5, 0, 0x4a7a35, 70, 0.8, 1), blob(0.55, 0.6, 0.35, 0.2, 0x5b8a3c, 71, 0.8, 1), blob(0.5, -0.5, 0.35, -0.3, 0x3f6e2e, 72, 0.8, 1)]);
  const rock = mergeGeos([blob(1.0, 0, 0.45, 0, 0x8b8780, 80, 0.7, 2)]);
  return { oak, pine, snowPine, cactus, palm, bush, rock };
}

// ------------------------------------------------------------------ buildings

const THEMES: Record<string, { walls: number[]; roofs: number[]; trim: number }> = {
  temperate: { walls: [0xe8dcc0, 0xcfc4a8, 0xb85c43, 0xe9e5d8, 0xa9b8c4], roofs: [0x7c3a2c, 0x5a4638, 0x3d4a58], trim: 0xf4f0e6 },
  desert: { walls: [0xd7b98a, 0xc9a773, 0xe1c9a0, 0xbf9a68], roofs: [0xb9955f, 0xa6824f], trim: 0xf0e2c4 },
  snow: { walls: [0x6b4a30, 0x7a5638, 0x5c4129, 0x8a6a48], roofs: [0xf4f8fc, 0xe6eef6], trim: 0x3c2b1c },
};

export function buildBuildingGeo(list: BuildingDef[], mapId: string, world: World): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const th = THEMES[mapId] ?? THEMES.temperate;
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const place = (g: THREE.BufferGeometry, b: BuildingDef, oy = 0) => {
    // local x axis = (cos a, sin a) -> rotation about Y by -a
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -b.a);
    m.compose(new THREE.Vector3(b.x, b.y - 0.4 + oy, b.z), q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    g.computeVertexNormals();
    parts.push(g);
  };
  for (const b of list) {
    const gy = world.groundHeight(b.x, b.z);
    b.y = Math.max(b.y, gy);
    const wallC = th.walls[Math.floor(b.tint * th.walls.length) % th.walls.length];
    const roofC = th.roofs[Math.floor(b.roof * th.roofs.length) % th.roofs.length];
    if (b.kind === "house" || b.kind === "hut") {
      const body = new THREE.BoxGeometry(b.w, b.h, b.d);
      body.translate(0, b.h / 2, 0);
      place(colorize(body, wallC, 0.04, 1), b);
      // pitched roof
      const rg = new THREE.ConeGeometry(Math.hypot(b.w, b.d) * 0.5 * 1.08, b.h * 0.5, 4, 1);
      rg.rotateY(Math.PI / 4);
      rg.scale(b.w / Math.hypot(b.w, b.d) * 1.45, 1, b.d / Math.hypot(b.w, b.d) * 1.45);
      rg.translate(0, b.h + b.h * 0.25, 0);
      place(colorize(rg, roofC, 0.05, 2), b);
      // door + windows
      const door = new THREE.BoxGeometry(1.1, 2.1, 0.12);
      door.translate(0, 1.05, b.d / 2 + 0.02);
      place(colorize(door, 0x3a2a1c, 0.05, 3), b);
      for (const sx of [-1, 1]) {
        const w1 = new THREE.BoxGeometry(1.2, 1.1, 0.1);
        w1.translate(sx * b.w * 0.3, b.h * 0.58, b.d / 2 + 0.02);
        place(colorize(w1, 0x1b2a38, 0.05, 4), b);
        const w2 = new THREE.BoxGeometry(1.2, 1.1, 0.1);
        w2.translate(sx * b.w * 0.3, b.h * 0.58, -b.d / 2 - 0.02);
        place(colorize(w2, 0x1b2a38, 0.05, 5), b);
      }
    } else if (b.kind === "shop") {
      const body = new THREE.BoxGeometry(b.w, b.h, b.d);
      body.translate(0, b.h / 2, 0);
      place(colorize(body, wallC, 0.04, 6), b);
      const roof = new THREE.BoxGeometry(b.w + 0.6, 0.4, b.d + 0.6);
      roof.translate(0, b.h + 0.2, 0);
      place(colorize(roof, roofC, 0.04, 7), b);
      const aw = new THREE.BoxGeometry(b.w * 0.9, 0.2, 2.2);
      aw.translate(0, 3.4, b.d / 2 + 1.0);
      place(colorize(aw, 0xb23a3a, 0.05, 8), b);
      const glass = new THREE.BoxGeometry(b.w * 0.8, 2.2, 0.1);
      glass.translate(0, 1.4, b.d / 2 + 0.03);
      place(colorize(glass, 0x1b2a38, 0.05, 9), b);
    } else if (b.kind === "silo") {
      const body = new THREE.CylinderGeometry(b.w / 2, b.w / 2, b.h, 14, 1);
      body.translate(0, b.h / 2, 0);
      place(colorize(body, 0xb9bec4, 0.05, 10), b);
      const top = new THREE.ConeGeometry(b.w / 2 + 0.2, 2.4, 14, 1);
      top.translate(0, b.h + 1.2, 0);
      place(colorize(top, 0x8a8f95, 0.05, 11), b);
    } else if (b.kind === "pole") {
      const pole = new THREE.CylinderGeometry(0.1, 0.16, b.h, 6, 1);
      pole.translate(0, b.h / 2, 0);
      place(colorize(pole, 0x3b3f44, 0.04, 12), b);
      const arm = new THREE.BoxGeometry(1.6, 0.12, 0.12);
      arm.translate(0.7, b.h - 0.1, 0);
      place(colorize(arm, 0x3b3f44, 0.04, 13), b);
      const lamp = new THREE.BoxGeometry(0.55, 0.14, 0.3);
      lamp.translate(1.4, b.h - 0.2, 0);
      place(colorize(lamp, 0xfff2c0, 0.02, 14), b);
    }
  }
  if (!parts.length) return null;
  return mergeGeos(parts);
}

// ------------------------------------------------------------------ park statics

export function buildWallMesh(w: WallDef, mat: THREE.Material): THREE.Mesh {
  let geo: THREE.BufferGeometry;
  const col = w.mat === "brick" ? 0x9a5a44 : w.mat === "pillar" ? 0xb8b8b4 : 0xa9aaa6;
  if (w.mat === "pillar") geo = colorize(new THREE.CylinderGeometry(w.hx, w.hx, w.h, 12, 1), col, 0.03, 1);
  else geo = colorize(new THREE.BoxGeometry(w.hx * 2, w.h, w.hz * 2), col, 0.03, 2);
  const parts = [geo];
  if (w.mat !== "pillar") {
    // hazard stripes along the top edge
    const n = Math.floor((w.hx * 2) / 2);
    for (let i = 0; i < n; i++) {
      const s = new THREE.BoxGeometry(1.0, 0.16, w.hz * 2 + 0.04);
      s.translate(-w.hx + 1 + i * 2, w.h / 2 - 0.1, 0);
      parts.push(colorize(s, i % 2 ? 0x16161a : 0xf5c400, 0.02, 3 + i));
    }
  } else {
    const s = new THREE.CylinderGeometry(w.hx + 0.02, w.hx + 0.02, 0.4, 12, 1);
    s.translate(0, w.h / 2 - 0.5, 0);
    parts.push(colorize(s, 0xf5c400, 0.02, 90));
  }
  // translate parts so that y spans [0,h] then place
  const merged = parts.length > 1 ? mergeGeos(parts.map((g) => g)) : geo;
  merged.translate(0, w.h / 2, 0);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.position.set(w.x, w.y, w.z);
  mesh.rotation.y = -w.a;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildRampMesh(r: Ramp, mat: THREE.Material, world: World): THREE.Mesh {
  const NU = 18;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const hw = r.W / 2;
  const base = r.base - 0.5;
  const c1 = new THREE.Color(0x56575b);
  const c2 = new THREE.Color(0xf5c400);
  const topY = (u: number) => r.H * Math.pow(u / r.L, 1.5);
  const add = (x: number, y: number, z: number, c: THREE.Color) => {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  // simple surface: duplicated vertices for flat vertex colours
  const quad = (a: number[], b: number[], c: number[], d: number[], cc: THREE.Color) => {
    const i0 = add(a[0], a[1], a[2], cc);
    const i1 = add(b[0], b[1], b[2], cc);
    const i2 = add(c[0], c[1], c[2], cc);
    const i3 = add(d[0], d[1], d[2], cc);
    idx.push(i0, i1, i2, i2, i1, i3);
  };
  for (let i = 0; i < NU; i++) {
    const u0 = (i / NU) * r.L;
    const u1 = ((i + 1) / NU) * r.L;
    const y0 = topY(u0);
    const y1 = topY(u1);
    // surface (normal up): order so that cross product points up
    quad([u0, y0, -hw], [u0, y0, hw], [u1, y1, -hw], [u1, y1, hw], c1);
    // yellow edge strips
    quad([u0, y0 + 0.01, -hw], [u0, y0 + 0.01, -hw + 0.35], [u1, y1 + 0.01, -hw], [u1, y1 + 0.01, -hw + 0.35], c2);
    quad([u0, y0 + 0.01, hw - 0.35], [u0, y0 + 0.01, hw], [u1, y1 + 0.01, hw - 0.35], [u1, y1 + 0.01, hw], c2);
    // sides
    quad([u0, base, -hw], [u1, base, -hw], [u0, y0, -hw], [u1, y1, -hw], c1);
    quad([u1, base, hw], [u0, base, hw], [u1, y1, hw], [u0, y0, hw], c1);
  }
  // back wall
  quad([r.L, base, hw], [r.L, base, -hw], [r.L, r.H, hw], [r.L, r.H, -hw], c1);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.position.set(r.x, 0, r.z);
  mesh.rotation.y = -r.a;
  // y offset: ramp base follows plateau height (flat zone)
  mesh.position.y = world.groundHeight(r.x, r.z) - r.base;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ------------------------------------------------------------------ roads

export function buildRoadMeshes(world: World): THREE.Group {
  const group = new THREE.Group();
  const tex = makeRoadTexture();
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  for (const road of world.roads) {
    buildRoadChunks(road, world, mat, group);
  }
  return group;
}

function buildRoadChunks(road: RoadPath, world: World, mat: THREE.Material, group: THREE.Group) {
  const n = road.x.length;
  const half = ROAD_HALF + 0.5;
  const per = 40;
  const segs = road.closed ? n : n - 1;
  let dist = 0;
  for (let start = 0; start < segs; start += per) {
    const end = Math.min(segs, start + per);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let k = 0;
    for (let i = start; i <= end; i++) {
      const a = i % n;
      const pa = (i - 1 + n) % n;
      const na = (i + 1) % n;
      const prevI = road.closed || i > 0 ? pa : a;
      const nextI = road.closed || i < n - 1 ? na : a;
      let tx = road.x[nextI] - road.x[prevI];
      let tz = road.z[nextI] - road.z[prevI];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = -tz;
      const nz = tx;
      const x = road.x[a];
      const z = road.z[a];
      for (const s of [-1, 1]) {
        const px = x + nx * half * s;
        const pz = z + nz * half * s;
        pos.push(px, world.terrainHeight(px, pz) + 0.07, pz);
        uv.push(s < 0 ? 0 : 1, dist / 12);
      }
      if (i < end) {
        const j = (i + 1) % n;
        dist += Math.hypot(road.x[j] - road.x[a], road.z[j] - road.z[a]);
      }
      if (i > start) idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
      k += 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    // winding: make sure faces point up
    g.setIndex(idx);
    g.computeVertexNormals();
    const nA = g.getAttribute("normal");
    if (nA.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) {
        const t = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = t;
      }
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// ------------------------------------------------------------------ water / ice

export interface WaterSet {
  group: THREE.Group;
  normal: THREE.Texture;
  update(dt: number): void;
}

export function buildLakes(world: World, reflections: boolean): WaterSet {
  const group = new THREE.Group();
  const normal = makeWaterNormal();
  normal.repeat.set(1 / 24, 1 / 24);
  const iceTex = makeIceTexture();
  iceTex.repeat.set(1 / 40, 1 / 40);
  const water = new THREE.MeshPhysicalMaterial({
    color: 0x2a6f8a,
    roughness: 0.05,
    metalness: 0.0,
    transparent: true,
    opacity: 0.86,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    envMapIntensity: reflections ? 1.8 : 0.6,
    depthWrite: false,
  });
  const ice = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: iceTex,
    roughness: 0.14,
    metalness: 0.0,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    envMapIntensity: reflections ? 1.3 : 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  for (const lk of world.lakes) {
    const outline = world.lakeOutline(lk, 1.03, 128);
    const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    // uv in metres
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
    const mesh = new THREE.Mesh(g, lk.frozen ? ice : water);
    mesh.position.y = lk.level + (lk.frozen ? 0.02 : -0.05);
    mesh.receiveShadow = true;
    mesh.renderOrder = lk.frozen ? 0 : 1;
    group.add(mesh);
  }
  return {
    group,
    normal,
    update(dt: number) {
      normal.offset.x += dt * 0.004;
      normal.offset.y += dt * 0.0025;
    },
  };
}

export { lerp, mulberry32 };
