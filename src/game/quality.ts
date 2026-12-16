// Graphics presets. Every value can be overridden individually in the settings screen.
export interface GfxSettings {
  renderScale: number; // multiplier on devicePixelRatio
  viewChunks: number; // terrain radius in 256 m chunks
  propChunks: number; // radius where trees/rocks/buildings are created
  shadows: 0 | 1 | 2 | 3; // off, 1024, 2048, 4096
  treeDensity: number;
  grass: number; // 0..1.5
  particles: number; // 0..2
  tracks: boolean;
  reflections: boolean;
  clouds: boolean;
  antialias: boolean;
  terrainDetail: number;
  fpsCap: number; // 0 = unlimited
  adaptive: boolean;
}

export type QualityName = "potato" | "low" | "medium" | "high" | "ultra";

export const PRESETS: Record<QualityName, GfxSettings> = {
  potato: { renderScale: 0.55, viewChunks: 2, propChunks: 1, shadows: 0, treeDensity: 0.25, grass: 0, particles: 0.3, tracks: false, reflections: false, clouds: false, antialias: false, terrainDetail: 0.5, fpsCap: 30, adaptive: true },
  low: { renderScale: 0.75, viewChunks: 3, propChunks: 2, shadows: 0, treeDensity: 0.5, grass: 0, particles: 0.5, tracks: true, reflections: false, clouds: false, antialias: false, terrainDetail: 0.625, fpsCap: 0, adaptive: true },
  medium: { renderScale: 1, viewChunks: 4, propChunks: 3, shadows: 1, treeDensity: 0.8, grass: 0.5, particles: 0.8, tracks: true, reflections: true, clouds: true, antialias: false, terrainDetail: 0.75, fpsCap: 0, adaptive: true },
  high: { renderScale: 1, viewChunks: 5, propChunks: 4, shadows: 2, treeDensity: 1, grass: 0.85, particles: 1, tracks: true, reflections: true, clouds: true, antialias: true, terrainDetail: 1, fpsCap: 0, adaptive: false },
  ultra: { renderScale: 1.25, viewChunks: 6, propChunks: 5, shadows: 3, treeDensity: 1.25, grass: 1.2, particles: 1.6, tracks: true, reflections: true, clouds: true, antialias: true, terrainDetail: 1.25, fpsCap: 0, adaptive: false },
};

/** pick a sensible default for the device */
export function guessQuality(): QualityName {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 4;
  if (mobile) return mem >= 6 && cores >= 8 ? "medium" : mem >= 4 ? "low" : "potato";
  return cores >= 8 && mem >= 8 ? "high" : cores >= 4 ? "medium" : "low";
}
