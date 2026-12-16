// Cross-platform auto update manager.
//  - Web / PWA   : service worker (public/sw.js) downloads the new build in the background with retries
//  - Android APK : Capgo live-update bundle (zip) downloaded from the update server with retries
//  - Windows EXE : Electron main process downloads files into userData and hot-swaps them
// All paths are resilient to weak connections: timeouts, exponential back-off, resumable per-file progress.
import { APP_BUILD, APP_VERSION } from "./version";
import { UPDATE_BASE_URL } from "./config";
import { settingsStore } from "./settings";

export type UpdateState = "idle" | "checking" | "downloading" | "ready" | "uptodate" | "error" | "offline" | "unconfigured";
export interface UpdateStatus {
  state: UpdateState;
  progress: number;
  remote?: string;
  platform: "web" | "android" | "desktop";
  error?: string;
  lastCheck?: number;
}

interface CarworldBridge {
  isElectron: boolean;
  onUpdate: (cb: (s: { state: string; progress?: number; remote?: string; error?: string }) => void) => void;
  checkUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
}

interface Capacitorish {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url: string, tries = 3, timeout = 8000, init: RequestInit = {}): Promise<Response> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout * (1 + i * 0.5));
    try {
      const r = await fetch(url, { ...init, signal: ctl.signal, cache: "no-store" });
      clearTimeout(t);
      if (r.ok) return r;
      err = new Error("HTTP " + r.status);
    } catch (e) {
      clearTimeout(t);
      err = e;
    }
    await wait(800 * Math.pow(2, i));
  }
  throw err;
}

function ensureSlash(u: string) {
  return u.endsWith("/") ? u : u + "/";
}

export function updateBase(): string {
  const custom = settingsStore.get().update.url.trim();
  if (custom) return ensureSlash(custom);
  if (UPDATE_BASE_URL && !UPDATE_BASE_URL.startsWith("__")) return ensureSlash(UPDATE_BASE_URL);
  return "";
}

class UpdateManager {
  status: UpdateStatus = { state: "idle", progress: 0, platform: "web" };
  private listeners = new Set<(s: UpdateStatus) => void>();
  private started = false;
  private reg: ServiceWorkerRegistration | null = null;
  private hadController = false;
  private reloading = false;
  private busy = false;
  private nativeBundle: string | null = null;
  private timer: number | undefined;
  private retryT: number | undefined;
  version = APP_VERSION;
  build = APP_BUILD;

  subscribe(fn: (s: UpdateStatus) => void) {
    this.listeners.add(fn);
    fn(this.status);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(p: Partial<UpdateStatus>) {
    this.status = { ...this.status, ...p };
    this.listeners.forEach((l) => l(this.status));
  }

  private get bridge(): CarworldBridge | undefined {
    return (window as unknown as { carworld?: CarworldBridge }).carworld;
  }

  private get native(): Capacitorish | undefined {
    return (window as unknown as { Capacitor?: Capacitorish }).Capacitor;
  }

  async start() {
    if (this.started) return;
    this.started = true;
    const br = this.bridge;
    if (br?.isElectron) {
      this.set({ platform: "desktop" });
      br.onUpdate((s) => {
        const st = s.state as UpdateState;
        this.set({ state: st, progress: s.progress ?? this.status.progress, remote: s.remote ?? this.status.remote, error: s.error });
      });
    } else if (this.native?.isNativePlatform?.()) {
      this.set({ platform: "android" });
      try {
        const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
        await CapacitorUpdater.notifyAppReady();
        void CapacitorUpdater.addListener("updaterEvent", (e) => {
          const ev = e as unknown as { type: string; data?: { percent?: number } };
          if (ev.type === "download" && ev.data?.percent != null) this.set({ state: "downloading", progress: ev.data.percent / 100 });
        });
      } catch (e) {
        console.warn("updater plugin unavailable", e);
      }
    } else {
      await this.initWeb();
    }
    const schedule = () => {
      if (!settingsStore.get().update.auto) return;
      void this.check(false);
    };
    setTimeout(schedule, 3500);
    this.timer = window.setInterval(schedule, 10 * 60 * 1000);
    window.addEventListener("online", schedule);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) schedule();
    });
  }

  private async initWeb() {
    if (!("serviceWorker" in navigator) || !(location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) return;
    try {
      this.hadController = !!navigator.serviceWorker.controller;
      const reg = await navigator.serviceWorker.register("./sw.js");
      this.reg = reg;
      navigator.serviceWorker.addEventListener("message", (e) => {
        const d = e.data as { type?: string; done?: number; total?: number } | undefined;
        if (d?.type === "progress" && d.total) this.set({ state: "downloading", progress: (d.done ?? 0) / d.total });
      });
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!this.hadController) {
          this.hadController = true;
          return;
        }
        if (this.reloading) return;
        this.reloading = true;
        location.reload();
      });
      const track = (w: ServiceWorker | null) => {
        if (!w) return;
        this.set({ state: "downloading", progress: 0 });
        w.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) this.set({ state: "ready", progress: 1 });
          else if (w.state === "redundant" && this.status.state === "downloading") {
            this.set({ state: "error", error: "download interrupted" });
            window.clearTimeout(this.retryT);
            this.retryT = window.setTimeout(() => void this.check(false), 30000);
          }
        });
      };
      if (reg.waiting && navigator.serviceWorker.controller) this.set({ state: "ready", progress: 1 });
      else if (reg.installing) track(reg.installing);
      reg.addEventListener("updatefound", () => track(reg.installing));
    } catch (e) {
      console.warn("sw register failed", e);
    }
  }

  async check(manual: boolean) {
    if (this.busy) return;
    if (this.status.state === "ready") return;
    this.busy = true;
    try {
      if (this.bridge?.isElectron) {
        this.set({ state: "checking" });
        await this.bridge.checkUpdate();
        this.set({ lastCheck: Date.now() });
        return;
      }
      if (!navigator.onLine) {
        this.set({ state: "offline", lastCheck: Date.now() });
        return;
      }
      const native = !!this.native?.isNativePlatform?.();
      const base = updateBase();
      if (native && !base) {
        this.set({ state: "unconfigured", lastCheck: Date.now() });
        return;
      }
      this.set({ state: "checking", progress: 0 });
      const url = (base || new URL("./", location.href).toString()) + "version.json?t=" + Date.now();
      const res = await fetchRetry(url, manual ? 4 : 2, 8000);
      const remote = (await res.json()) as { build: number; version: string; bundle?: string };
      this.set({ remote: remote.version, lastCheck: Date.now() });
      if (!(remote.build > APP_BUILD)) {
        this.set({ state: "uptodate", progress: 1 });
        if (this.reg) void this.reg.update();
        return;
      }
      if (native) await this.downloadNative(remote, base);
      else {
        this.set({ state: "downloading", progress: 0.02 });
        if (this.reg) await this.reg.update();
        else this.set({ state: "ready", progress: 1 });
      }
    } catch (e) {
      this.set({ state: navigator.onLine ? "error" : "offline", error: String(e), lastCheck: Date.now() });
    } finally {
      this.busy = false;
    }
  }

  private async downloadNative(remote: { build: number; version: string; bundle?: string }, base: string) {
    this.set({ state: "downloading", progress: 0 });
    const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
    const url = base + (remote.bundle || "bundle.zip");
    let lastErr: unknown;
    for (let i = 0; i < 5; i++) {
      try {
        const b = await CapacitorUpdater.download({ url, version: remote.version });
        this.nativeBundle = b.id;
        try {
          await CapacitorUpdater.next({ id: b.id });
        } catch {
          /* optional */
        }
        this.set({ state: "ready", progress: 1 });
        return;
      } catch (e) {
        lastErr = e;
        await wait(1500 * Math.pow(2, i));
      }
    }
    throw lastErr;
  }

  async apply() {
    if (this.bridge?.isElectron) {
      await this.bridge.applyUpdate();
      return;
    }
    if (this.native?.isNativePlatform?.() && this.nativeBundle) {
      const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
      await CapacitorUpdater.set({ id: this.nativeBundle });
      return;
    }
    if (this.reg?.waiting) {
      this.reg.waiting.postMessage({ type: "SKIP_WAITING" });
      setTimeout(() => location.reload(), 2500);
      return;
    }
    location.reload();
  }

  dispose() {
    window.clearInterval(this.timer);
  }
}

export const updater = new UpdateManager();
