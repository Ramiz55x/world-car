// Persistent user settings (localStorage) with a tiny observable store + React hook.
import { useSyncExternalStore } from "react";
import { GfxSettings, PRESETS, QualityName, guessQuality } from "./quality";

export type Action =
  | "accelerate"
  | "brake"
  | "left"
  | "right"
  | "handbrake"
  | "camera"
  | "repair"
  | "reset"
  | "horn"
  | "lights"
  | "map"
  | "pause"
  | "lookBack";

export const ACTIONS: Action[] = ["accelerate", "brake", "left", "right", "handbrake", "camera", "repair", "reset", "horn", "lights", "map", "pause", "lookBack"];

export const DEFAULT_KEYS: Record<Action, string[]> = {
  accelerate: ["KeyW", "ArrowUp"],
  brake: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  handbrake: ["Space"],
  camera: ["KeyC"],
  repair: ["KeyR"],
  reset: ["KeyT"],
  horn: ["KeyH"],
  lights: ["KeyL"],
  map: ["KeyM"],
  pause: ["Escape", "KeyP"],
  lookBack: ["KeyB"],
};

export type TouchId = "left" | "right" | "throttle" | "brake" | "handbrake" | "camera" | "repair" | "reset" | "horn" | "lights" | "map" | "pause" | "wheel";

export interface TouchItem {
  x: number; // 0..1 of viewport width (centre)
  y: number; // 0..1 of viewport height (centre)
  s: number; // size multiplier
}

export const DEFAULT_TOUCH: Record<TouchId, TouchItem> = {
  left: { x: 0.07, y: 0.8, s: 1 },
  right: { x: 0.19, y: 0.8, s: 1 },
  wheel: { x: 0.15, y: 0.72, s: 1 },
  throttle: { x: 0.92, y: 0.78, s: 1.15 },
  brake: { x: 0.8, y: 0.84, s: 1 },
  handbrake: { x: 0.7, y: 0.68, s: 0.85 },
  repair: { x: 0.94, y: 0.47, s: 0.8 },
  reset: { x: 0.94, y: 0.6, s: 0.8 },
  camera: { x: 0.8, y: 0.1, s: 0.75 },
  lights: { x: 0.72, y: 0.1, s: 0.75 },
  horn: { x: 0.64, y: 0.1, s: 0.75 },
  map: { x: 0.88, y: 0.1, s: 0.75 },
  pause: { x: 0.95, y: 0.1, s: 0.75 },
};

export interface Settings {
  version: number;
  lang: "ar" | "en";
  quality: QualityName | "custom";
  gfx: GfxSettings;
  audio: { master: number; engine: number; sfx: number };
  controls: {
    keys: Record<Action, string[]>;
    steerSens: number;
    gamepadDead: number;
    invertLook: boolean;
  };
  touch: {
    steerMode: "buttons" | "wheel" | "tilt";
    opacity: number;
    scale: number;
    haptics: boolean;
    layout: Record<TouchId, TouchItem>;
  };
  game: {
    units: "kmh" | "mph";
    damage: "off" | "arcade" | "realistic";
    abs: boolean;
    tcs: boolean;
    esc: number;
    hudMinimap: boolean;
    showFps: boolean;
    timeAuto: boolean;
    hour: number;
    camShake: number;
    fov: number;
  };
  update: { auto: boolean; url: string };
  lastCar: string;
  lastMap: string;
  carColors: Record<string, number>;
}

const KEY = "carworld.settings.v1";

export function defaultSettings(): Settings {
  const q = guessQuality();
  return {
    version: 1,
    lang: "ar",
    quality: q,
    gfx: { ...PRESETS[q] },
    audio: { master: 0.8, engine: 0.8, sfx: 0.9 },
    controls: { keys: JSON.parse(JSON.stringify(DEFAULT_KEYS)), steerSens: 1, gamepadDead: 0.1, invertLook: false },
    touch: { steerMode: "buttons", opacity: 0.7, scale: 1, haptics: true, layout: JSON.parse(JSON.stringify(DEFAULT_TOUCH)) },
    game: { units: "kmh", damage: "realistic", abs: true, tcs: true, esc: 0.4, hudMinimap: true, showFps: false, timeAuto: true, hour: 10, camShake: 1, fov: 70 },
    update: { auto: true, url: "" },
    lastCar: "falcon",
    lastMap: "temperate",
    carColors: {},
  };
}

function deepMerge<T>(base: T, over: unknown): T {
  if (over === null || typeof over !== "object" || Array.isArray(over)) return (over === undefined ? base : (over as T)) ?? base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const k of Object.keys(over as object)) {
    const bv = (base as Record<string, unknown>)[k];
    const ov = (over as Record<string, unknown>)[k];
    if (bv && typeof bv === "object" && !Array.isArray(bv)) out[k] = deepMerge(bv, ov);
    else if (ov !== undefined) out[k] = ov;
  }
  return out as T;
}

function load(): Settings {
  const def = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return deepMerge(def, JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return def;
}

let current: Settings = load();
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* storage full / blocked */
    }
  }, 250);
}

export const settingsStore = {
  get: () => current,
  set(fn: (draft: Settings) => void) {
    const next: Settings = JSON.parse(JSON.stringify(current));
    fn(next);
    current = next;
    persist();
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  reset() {
    current = defaultSettings();
    persist();
    listeners.forEach((l) => l());
  },
  applyQuality(q: QualityName) {
    this.set((s) => {
      s.quality = q;
      s.gfx = { ...PRESETS[q] };
    });
  },
};

export function useSettings(): Settings {
  return useSyncExternalStore(settingsStore.subscribe, settingsStore.get);
}
