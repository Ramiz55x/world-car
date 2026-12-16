// Procedural canvas textures (no external assets -> tiny download, works offline).
import * as THREE from "three";
import { mulberry32 } from "./noise";

function tileNoise(size: number, oct: number, seed: number) {
  const out = new Float32Array(size * size);
  const rnd = mulberry32(seed);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < oct; o++) {
    const f = 4 << o;
    const lat = new Float32Array(f * f);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * f;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * f;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = lat[(y0 % f) * f + (x0 % f)];
        const b = lat[(y0 % f) * f + ((x0 + 1) % f)];
        const c = lat[((y0 + 1) % f) * f + (x0 % f)];
        const d = lat[((y0 + 1) % f) * f + ((x0 + 1) % f)];
        out[y * size + x] += (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy) * amp;
      }
    }
    norm += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

function canvasTex(c: HTMLCanvasElement, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function makeDetailTexture(seed = 1) {
  const size = 256;
  const n = tileNoise(size, 5, seed);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 0.55 + n[i] * 0.75;
    const b = Math.max(0, Math.min(255, Math.round(v * 200)));
    img.data[i * 4] = b;
    img.data[i * 4 + 1] = b;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = canvasTex(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function makeWaterNormal() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  const h = new Float32Array(size * size);
  const rnd = mulberry32(77);
  const waves: [number, number, number, number][] = [];
  for (let i = 0; i < 9; i++) waves.push([1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6), rnd() * 6.28, 0.5 / (1 + i * 0.5)]);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const [fx, fy, ph, a] of waves) v += Math.sin(((x * fx * (Math.random() > 2 ? 1 : 1) + y * fy) / size) * Math.PI * 2 + ph) * a;
      h[y * size + x] = v;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x + size - 1) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const u = h[((y + size - 1) % size) * size + x];
      const d = h[((y + 1) % size) * size + x];
      const nx = (l - r) * 1.2;
      const ny = (u - d) * 1.2;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (y * size + x) * 4;
      img.data[k] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[k + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[k + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = canvasTex(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function makeIceTexture() {
  const size = 512;
  const n = tileNoise(size, 5, 31);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = n[i];
    img.data[i * 4] = 190 + v * 50;
    img.data[i * 4 + 1] = 222 + v * 28;
    img.data[i * 4 + 2] = 240 + v * 15;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // cracks
  const rnd = mulberry32(5);
  g.strokeStyle = "rgba(255,255,255,0.55)";
  for (let i = 0; i < 46; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    let a = rnd() * 6.28;
    g.lineWidth = 0.6 + rnd() * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 6 + Math.floor(rnd() * 12);
    for (let s = 0; s < steps; s++) {
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * (10 + rnd() * 26);
      y += Math.sin(a) * (10 + rnd() * 26);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.strokeStyle = "rgba(90,140,175,0.35)";
  for (let i = 0; i < 30; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    let a = rnd() * 6.28;
    g.lineWidth = 1 + rnd() * 2;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      a += (rnd() - 0.5) * 0.8;
      x += Math.cos(a) * (14 + rnd() * 30);
      y += Math.sin(a) * (14 + rnd() * 30);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return canvasTex(c);
}

export function makeRoadTexture() {
  const w = 256;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const rnd = mulberry32(9);
  g.fillStyle = "#3a3b3e";
  g.fillRect(0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  for (let i = 0; i < w * h; i++) {
    const v = (rnd() - 0.5) * 34;
    img.data[i * 4] += v;
    img.data[i * 4 + 1] += v;
    img.data[i * 4 + 2] += v;
  }
  g.putImageData(img, 0, 0);
  // worn tyre lanes
  g.fillStyle = "rgba(0,0,0,0.12)";
  for (const x of [0.28, 0.38, 0.62, 0.72]) g.fillRect(x * w - 9, 0, 18, h);
  // edge lines
  g.fillStyle = "#e8e8e0";
  g.fillRect(w * 0.075, 0, 7, h);
  g.fillRect(w * 0.925 - 7, 0, 7, h);
  // centre dashes
  g.fillStyle = "#f2e6a0";
  g.fillRect(w * 0.5 - 4, 0, 8, h * 0.4);
  // cracks
  g.strokeStyle = "rgba(10,10,10,0.35)";
  for (let i = 0; i < 10; i++) {
    g.lineWidth = 1;
    g.beginPath();
    let x = rnd() * w;
    let y = rnd() * h;
    g.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (rnd() - 0.5) * 30;
      y += rnd() * 30;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return canvasTex(c);
}

export function makeSoftSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.5, "rgba(255,255,255,0.5)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function makeTrackTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createLinearGradient(0, 0, 64, 0);
  gr.addColorStop(0, "rgba(255,255,255,0)");
  gr.addColorStop(0.18, "rgba(255,255,255,0.9)");
  gr.addColorStop(0.82, "rgba(255,255,255,0.9)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  // treads
  g.fillStyle = "rgba(0,0,0,0.28)";
  for (let y = 0; y < 64; y += 8) g.fillRect(8, y, 48, 3);
  return new THREE.CanvasTexture(c);
}
