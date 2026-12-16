// Math helpers + seeded gradient noise. No DOM / THREE dependency so it can run headless.

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function mulberry32(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const GX = new Float32Array([1, -1, 1, -1, 1, -1, 0, 0]);
const GY = new Float32Array([1, 1, -1, -1, 0, 0, 1, -1]);

export class Noise {
  private p = new Uint8Array(512);

  constructor(seed: number) {
    const rnd = mulberry32(seed);
    const a: number[] = [];
    for (let i = 0; i < 256; i++) a.push(i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    for (let i = 0; i < 512; i++) this.p[i] = a[i & 255];
  }

  /** Perlin gradient noise, roughly in [-1, 1] */
  n2(x: number, y: number): number {
    const p = this.p;
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const xf = x - X;
    const yf = y - Y;
    const xi = X & 255;
    const yi = Y & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const aa = p[p[xi] + yi] & 7;
    const ab = p[p[xi] + yi + 1] & 7;
    const ba = p[p[xi + 1] + yi] & 7;
    const bb = p[p[xi + 1] + yi + 1] & 7;
    const g00 = GX[aa] * xf + GY[aa] * yf;
    const g10 = GX[ba] * (xf - 1) + GY[ba] * yf;
    const g01 = GX[ab] * xf + GY[ab] * (yf - 1);
    const g11 = GX[bb] * (xf - 1) + GY[bb] * (yf - 1);
    const x1 = g00 + u * (g10 - g00);
    const x2 = g01 + u * (g11 - g01);
    return (x1 + v * (x2 - x1)) * 1.35;
  }

  fbm(x: number, y: number, oct = 4, gain = 0.5, lac = 2): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let fx = x;
    let fy = y;
    for (let i = 0; i < oct; i++) {
      sum += this.n2(fx, fy) * amp;
      norm += amp;
      amp *= gain;
      fx = fx * lac + 17.3;
      fy = fy * lac - 9.1;
    }
    return sum / norm;
  }

  /** Ridged multifractal 0..1 (sharp mountain crests) */
  ridged(x: number, y: number, oct = 5): number {
    let amp = 0.5;
    let sum = 0;
    let norm = 0;
    let fx = x;
    let fy = y;
    let prev = 1;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(this.n2(fx, fy));
      n *= n;
      sum += n * amp * prev;
      norm += amp;
      prev = clamp(n * 1.6, 0.25, 1);
      amp *= 0.5;
      fx = fx * 2.03 + 5.7;
      fy = fy * 2.03 - 3.3;
    }
    return sum / norm;
  }
}
