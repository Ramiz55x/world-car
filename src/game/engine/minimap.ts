// Pre-rendered top-down map of the whole world + radar / full map drawing helpers.
import { SURFACES, S } from "../data/maps";
import { World } from "../world/world";
import { smoothstep } from "../world/noise";

const RES = 384;

export class MiniMap {
  private img: HTMLCanvasElement;
  ready = false;
  constructor(private world: World) {
    this.img = document.createElement("canvas");
    this.img.width = this.img.height = RES;
  }

  async build(onProgress?: (p: number) => void) {
    const w = this.world;
    const g = this.img.getContext("2d")!;
    const data = g.createImageData(RES, RES);
    const step = w.def.size / RES;
    const col = [0, 0, 0];
    const H = new Float32Array(RES * RES);
    for (let y = 0; y < RES; y++) {
      for (let x = 0; x < RES; x++) {
        H[y * RES + x] = w.terrainHeight(-w.half + (x + 0.5) * step, -w.half + (y + 0.5) * step);
      }
      if (y % 24 === 0) {
        onProgress?.((y / RES) * 0.5);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    for (let y = 0; y < RES; y++) {
      for (let x = 0; x < RES; x++) {
        const wx = -w.half + (x + 0.5) * step;
        const wz = -w.half + (y + 0.5) * step;
        const h = H[y * RES + x];
        const hl = H[y * RES + Math.max(0, x - 1)];
        const hr = H[y * RES + Math.min(RES - 1, x + 1)];
        const hu = H[Math.max(0, y - 1) * RES + x];
        const hd = H[Math.min(RES - 1, y + 1) * RES + x];
        const ny = 1 / Math.hypot((hl - hr) / (2 * step), 1, (hu - hd) / (2 * step));
        w.colorAt(wx, wz, h, ny, col);
        // hill shading from NW light
        const shade = 0.78 + ((hl - hr) * 0.5 + (hd - hu) * 0.5) * 0.045;
        const k = (y * RES + x) * 4;
        const lin = (v: number) => Math.pow(Math.max(0, Math.min(1, v * shade)), 1 / 2.2);
        data.data[k] = lin(col[0]) * 255;
        data.data[k + 1] = lin(col[1]) * 255;
        data.data[k + 2] = lin(col[2]) * 255;
        data.data[k + 3] = 255;
      }
      if (y % 24 === 0) {
        onProgress?.(0.5 + (y / RES) * 0.5);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    g.putImageData(data, 0, 0);
    // lakes tint
    this.ready = true;
    void SURFACES;
    void S;
    void smoothstep;
  }

  private drawRoads(g: CanvasRenderingContext2D, scale: number, lw: number) {
    const w = this.world;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const pass of [0, 1]) {
      g.strokeStyle = pass === 0 ? "rgba(20,20,22,0.9)" : "rgba(235,225,170,0.95)";
      g.lineWidth = pass === 0 ? lw + 2 : lw;
      for (const r of w.roads) {
        g.beginPath();
        for (let i = 0; i < r.x.length; i += 2) {
          const x = r.x[i] * scale;
          const y = r.z[i] * scale;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        if (r.closed) g.closePath();
        g.stroke();
      }
    }
  }

  /** circular rotating radar centred on the player */
  drawRadar(canvas: HTMLCanvasElement, px: number, pz: number, yaw: number, radiusM: number) {
    if (!this.ready) return;
    const g = canvas.getContext("2d");
    if (!g) return;
    const W = canvas.width;
    const size = this.world.def.size;
    const ppm = W / 2 / radiusM; // pixels per metre
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath();
    g.arc(W / 2, W / 2, W / 2 - 1, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = "#0b1220";
    g.fillRect(0, 0, W, W);
    g.translate(W / 2, W / 2);
    g.rotate(yaw + Math.PI); // heading up (forward = -z means yaw 0 faces up the map already)
    g.rotate(Math.PI);
    g.scale(ppm, ppm);
    g.translate(-px, -pz);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.img, -this.world.half, -this.world.half, size, size);
    this.drawRoads(g, 1, 9);
    this.drawPois(g, 40);
    g.restore();
    // rim
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2);
    g.stroke();
    // player arrow
    g.fillStyle = "#ff3b30";
    g.strokeStyle = "#fff";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(W / 2, W / 2 - 11);
    g.lineTo(W / 2 + 8, W / 2 + 9);
    g.lineTo(W / 2, W / 2 + 4);
    g.lineTo(W / 2 - 8, W / 2 + 9);
    g.closePath();
    g.fill();
    g.stroke();
  }

  private drawPois(g: CanvasRenderingContext2D, r: number) {
    g.fillStyle = "#ffd60a";
    for (const p of this.world.pois) {
      g.beginPath();
      g.arc(p.x, p.z, r, 0, Math.PI * 2);
      g.fill();
    }
  }

  /** full map view (north-up) */
  drawFull(canvas: HTMLCanvasElement, px: number, pz: number, yaw: number) {
    if (!this.ready) return;
    const g = canvas.getContext("2d");
    if (!g) return;
    const W = canvas.width;
    const size = this.world.def.size;
    const s = W / size;
    g.clearRect(0, 0, W, W);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.img, 0, 0, W, W);
    g.save();
    g.translate(W / 2, W / 2);
    this.drawRoads(g, s, 3);
    g.fillStyle = "#ffd60a";
    g.strokeStyle = "#000";
    g.lineWidth = 1.5;
    for (const p of this.world.pois) {
      g.beginPath();
      g.arc(p.x * s, p.z * s, 5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    g.translate(px * s, pz * s);
    g.rotate(-yaw + Math.PI);
    g.rotate(Math.PI);
    g.fillStyle = "#ff3b30";
    g.strokeStyle = "#fff";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(8, 9);
    g.lineTo(0, 4);
    g.lineTo(-8, 9);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }

  /** map pixel -> world metres for click teleports */
  toWorld(u: number, v: number) {
    return { x: (u - 0.5) * this.world.def.size, z: (v - 0.5) * this.world.def.size };
  }
}
