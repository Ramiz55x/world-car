import { useCallback, useEffect, useRef, useState } from "react";
import { Game, HudState, Notice } from "../game/engine/Game";
import { input } from "../game/engine/input";
import { settingsStore, useSettings } from "../game/settings";
import { CARS, getCar } from "../game/data/cars";
import { SURFACES, getMap } from "../game/data/maps";
import { Btn, Panel, useTr } from "./common";
import TouchControls from "./TouchControls";
import SettingsScreen from "./SettingsScreen";

function dmgColor(v: number) {
  const r = Math.round(60 + v * 195);
  const g = Math.round(220 - v * 170);
  return `rgb(${r},${g},70)`;
}

function DamageWidget({ d }: { d: HudState["damage"] }) {
  return (
    <svg viewBox="0 0 60 100" className="h-24 w-14 drop-shadow">
      <rect x="12" y="8" width="36" height="84" rx="14" fill="rgba(255,255,255,.08)" stroke="rgba(255,255,255,.3)" />
      <path d="M14 22 Q30 2 46 22 L46 30 L14 30Z" fill={dmgColor(d.front)} opacity="0.9" />
      <path d="M14 78 L46 78 L46 86 Q30 98 14 86Z" fill={dmgColor(d.rear)} opacity="0.9" />
      <rect x="9" y="32" width="7" height="44" rx="3" fill={dmgColor(d.left)} />
      <rect x="44" y="32" width="7" height="44" rx="3" fill={dmgColor(d.right)} />
      <rect x="19" y="36" width="22" height="36" rx="6" fill={dmgColor(d.top)} opacity="0.9" />
    </svg>
  );
}

function Gauge({ h, kmh, units }: { h: HudState; kmh: boolean; units: string }) {
  const speed = Math.abs(h.speed) * (kmh ? 3.6 : 2.23694);
  const segs = 28;
  const frac = Math.max(0, Math.min(1, (h.rpm - h.idle * 0.6) / (h.rpmMax - h.idle * 0.6)));
  return (
    <div className="select-none rounded-2xl border border-white/15 bg-black/50 px-4 py-2 text-white backdrop-blur-md" dir="ltr">
      <div className="flex items-end gap-4">
        <div>
          <div className="text-5xl font-black italic leading-none tabular-nums md:text-6xl">{Math.round(speed)}</div>
          <div className="text-xs tracking-widest text-white/60">{units}</div>
        </div>
        <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-lg border-2 border-orange-400 text-3xl font-black text-orange-300">{h.gear < 0 ? "R" : h.gear === 0 ? "N" : h.gear}</div>
      </div>
      <div className="mt-2 flex gap-[2px]">
        {Array.from({ length: segs }).map((_, i) => {
          const on = i / segs < frac;
          const red = i / segs > 0.82;
          return <div key={i} className={"h-2 w-[6px] rounded-sm " + (on ? (red ? "bg-red-500" : i / segs > 0.6 ? "bg-amber-400" : "bg-cyan-300") : "bg-white/15")} />;
        })}
      </div>
      <div className="mt-1 flex gap-2 text-[10px] font-bold">
        <span className={h.abs ? "text-amber-300 blink" : "text-white/25"}>ABS</span>
        <span className={h.tcs ? "text-amber-300 blink" : "text-white/25"}>TCS</span>
        <span className={h.esc ? "text-amber-300 blink" : "text-white/25"}>ESC</span>
        <span className={h.lights !== "off" ? "text-sky-300" : "text-white/25"}>💡{h.lights}</span>
      </div>
    </div>
  );
}

export default function GameScreen({ mapId, carId, onExit, onLayout }: { mapId: string; carId: string; onExit: () => void; onLayout: () => void }) {
  const tr = useTr();
  const s = useSettings();
  const lang = s.lang;
  const host = useRef<HTMLDivElement>(null);
  const radar = useRef<HTMLCanvasElement>(null);
  const fullMap = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState({ ar: "تحميل...", en: "Loading..." });
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [hud, setHud] = useState<HudState | null>(null);
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hintVisible, setHintVisible] = useState(true);
  const touch = typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window);
  const pausedRef = useRef(false);
  const mapRef = useRef(false);
  const lastCar = useRef(carId);
  const map = getMap(mapId);

  const showNotice = useCallback(
    (n: Notice) => {
      const l = settingsStore.get().lang;
      setNotice({ text: l === "ar" ? n.ar : n.en, id: Date.now() });
    },
    [setNotice],
  );

  useEffect(() => {
    let cancelled = false;
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 h-full w-full touch-none";
    host.current!.appendChild(canvas);
    const st = settingsStore.get();
    const color = st.carColors[carId] ?? getCar(carId).colors[0];
    let game: Game;
    try {
      game = new Game({ canvas, mapId, carId, color, onHud: setHud, onNotice: showNotice });
    } catch (e) {
      setError(String(e));
      return;
    }
    gameRef.current = game;
    game
      .init((p, l) => {
        if (cancelled) return;
        setProgress(p);
        setLabel(l);
      })
      .then(() => {
        if (cancelled) return;
        setReady(true);
        game.start();
        const off1 = input.on("pause", () => {
          if (mapRef.current) {
            mapRef.current = false;
            setMapOpen(false);
            game.setPaused(false);
            return;
          }
          pausedRef.current = !pausedRef.current;
          setPaused(pausedRef.current);
          game.setPaused(pausedRef.current);
        });
        const off2 = input.on("map", () => {
          mapRef.current = !mapRef.current;
          setMapOpen(mapRef.current);
          game.setPaused(mapRef.current);
        });
        const off3 = input.on("lookBack", () => undefined);
        void off1;
        void off2;
        void off3;
        setTimeout(() => setHintVisible(false), 12000);
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) setError(String(e && e.message ? e.message : e));
      });
    return () => {
      cancelled = true;
      game.dispose();
      gameRef.current = null;
      canvas.remove();
    };
  }, [mapId, carId, showNotice]);

  // look back key (held)
  useEffect(() => {
    const dn = (e: KeyboardEvent) => {
      if (input.actionOf(e.code) === "lookBack") gameRef.current?.setLookBack(true);
    };
    const up = (e: KeyboardEvent) => {
      if (input.actionOf(e.code) === "lookBack") gameRef.current?.setLookBack(false);
    };
    window.addEventListener("keydown", dn);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", dn);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // notices fade
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  // radar + full map drawing
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => {
      const g = gameRef.current;
      if (!g) return;
      if (radar.current && settingsStore.get().game.hudMinimap) g.drawRadar(radar.current);
      if (mapRef.current && fullMap.current) g.drawFullMap(fullMap.current);
    }, 90);
    return () => clearInterval(id);
  }, [ready]);

  const resume = () => {
    pausedRef.current = false;
    setPaused(false);
    gameRef.current?.setPaused(false);
  };

  const units = s.game.units === "kmh" ? "km/h" : "mph";
  const surf = hud ? SURFACES[hud.surf] : null;

  if (error)
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black p-8 text-center text-white">
        <div className="text-2xl font-bold">⚠ {tr("تعذّر تشغيل الرسوميات (WebGL)", "Could not start graphics (WebGL)")}</div>
        <div className="max-w-xl text-sm text-white/60" dir="ltr">
          {error}
        </div>
        <Btn onClick={onExit}>{tr("رجوع", "Back")}</Btn>
      </div>
    );

  return (
    <div className="absolute inset-0 bg-black" dir="ltr">
      <div ref={host} className="absolute inset-0" />
      {!ready && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_50%_30%,#16304a_0%,#05080f_70%)] text-white" dir={lang === "ar" ? "rtl" : "ltr"}>
          <div className="bg-gradient-to-r from-orange-300 to-red-600 bg-clip-text text-5xl font-black italic text-transparent md:text-7xl" dir="ltr">
            CAR WORLD
          </div>
          <div className="mt-2 text-lg text-white/80">{tr(map.name.ar, map.name.en)}</div>
          <div className="mt-8 h-3 w-[min(80vw,420px)] overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-orange-400 to-red-500 transition-all" style={{ width: progress * 100 + "%" }} />
          </div>
          <div className="mt-3 text-sm text-white/70">{tr(label.ar, label.en)}</div>
        </div>
      )}
      {ready && hud && (
        <>
          {/* top-left: radar */}
          {s.game.hudMinimap && (
            <div className="pointer-events-none absolute start-3 top-3 z-10">
              <canvas ref={radar} width={340} height={340} className="h-[150px] w-[150px] rounded-full shadow-xl md:h-[190px] md:w-[190px]" />
              <div className="mt-1 text-center text-[10px] tracking-widest text-white/80 drop-shadow" dir="ltr">
                {hud.surf >= 0 && surf ? tr(surf.name.ar, surf.name.en) : ""} • {String(Math.floor(hud.hour)).padStart(2, "0")}:{String(Math.floor((hud.hour % 1) * 60)).padStart(2, "0")}
              </div>
            </div>
          )}
          {s.game.showFps && <div className="absolute end-3 top-16 z-10 rounded bg-black/50 px-2 py-1 text-xs text-lime-300">{Math.round(hud.fps)} FPS</div>}
          {/* notice */}
          {notice && (
            <div key={notice.id} className="pop pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center">
              <div className="rounded-full border border-white/20 bg-black/70 px-6 py-2 text-lg font-bold text-white backdrop-blur" dir={lang === "ar" ? "rtl" : "ltr"}>
                {notice.text}
              </div>
            </div>
          )}
          {hud.pending > 6 && <div className="absolute inset-x-0 top-3 z-10 text-center text-xs text-white/70">⟳ {tr("جارٍ تحميل المنطقة...", "Streaming area...")}</div>}
          {/* damage + repair */}
          <div className={"pointer-events-none absolute z-10 flex items-end gap-3 " + (touch ? "start-3 top-[210px]" : "bottom-3 start-3")}>
            <Panel className="flex items-center gap-2 p-2">
              <DamageWidget d={hud.damage} />
              <div className="w-20 text-[11px] text-white/80" dir={lang === "ar" ? "rtl" : "ltr"}>
                <div className="font-bold">{tr("حالة السيارة", "Condition")}</div>
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-white/15">
                  <div className="h-full" style={{ width: (1 - hud.damage.total) * 100 + "%", background: dmgColor(hud.damage.total) }} />
                </div>
                <div className="mt-1">{Math.round((1 - hud.damage.total) * 100)}%</div>
                {hud.damage.total > 0.05 && !touch && <div className="mt-1 font-bold text-cyan-300">[R] {tr("إصلاح", "Repair")}</div>}
              </div>
            </Panel>
            {!touch && hud.damage.total > 0.05 && (
              <button className="pointer-events-auto rounded-xl bg-cyan-500/80 px-4 py-3 text-sm font-bold text-white shadow-lg hover:bg-cyan-400" onClick={() => gameRef.current?.repair()}>
                🔧 {tr("إصلاح", "Repair")}
              </button>
            )}
          </div>
          {/* speedometer */}
          <div className={"pointer-events-none absolute z-10 " + (touch ? "bottom-2 left-1/2 -translate-x-1/2 scale-75" : "bottom-3 end-3")}>
            <Gauge h={hud} kmh={s.game.units === "kmh"} units={units} />
          </div>
          {/* top-right buttons (desktop) */}
          {!touch && (
            <div className="absolute end-3 top-3 z-10 flex gap-2">
              <button className="rounded-lg bg-black/50 px-3 py-2 text-xs text-white backdrop-blur hover:bg-black/70" onClick={() => input.trigger("map")}>
                🗺 M
              </button>
              <button className="rounded-lg bg-black/50 px-3 py-2 text-xs text-white backdrop-blur hover:bg-black/70" onClick={() => input.trigger("camera")}>
                🎥 C
              </button>
              <button className="rounded-lg bg-black/50 px-3 py-2 text-xs text-white backdrop-blur hover:bg-black/70" onClick={() => input.trigger("pause")}>
                ⏸ Esc
              </button>
            </div>
          )}
          {!touch && hintVisible && (
            <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 flex justify-center" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="rounded-xl bg-black/55 px-5 py-3 text-center text-xs text-white/85 backdrop-blur">
                WASD / ← ↑ → ↓ {tr("قيادة", "drive")} • Space {tr("فرامل يد", "handbrake")} • C {tr("كاميرا", "camera")} • R {tr("إصلاح", "repair")} • T {tr("قلب", "flip")} • L {tr("إضاءة", "lights")} • M {tr("خريطة", "map")} • {tr("اسحب بالماوس للنظر", "drag to look")}
              </div>
            </div>
          )}
          {touch && !paused && !mapOpen && <TouchControls />}
          {paused && !settingsOpen && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" dir={lang === "ar" ? "rtl" : "ltr"}>
              <Panel className="max-h-[92vh] w-[min(94vw,760px)] overflow-y-auto p-5 text-white">
                <div className="mb-4 text-center text-3xl font-black italic">{tr("إيقاف مؤقت", "PAUSED")}</div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  <Btn onClick={resume}>▶ {tr("متابعة", "Resume")}</Btn>
                  <Btn variant="good" onClick={() => { gameRef.current?.repair(); resume(); }}>🔧 {tr("إصلاح", "Repair")}</Btn>
                  <Btn variant="ghost" onClick={() => { gameRef.current?.resetCar(); resume(); }}>↺ {tr("قلب السيارة", "Flip upright")}</Btn>
                  <Btn variant="ghost" onClick={() => setSettingsOpen(true)}>⚙ {tr("الإعدادات", "Settings")}</Btn>
                  <Btn variant="ghost" onClick={() => { mapRef.current = true; setMapOpen(true); pausedRef.current = false; setPaused(false); }}>🗺 {tr("الخريطة", "Map")}</Btn>
                  <Btn variant="danger" onClick={onExit}>⏏ {tr("خروج للقائمة", "Exit to menu")}</Btn>
                </div>
                <div className="mt-5 mb-2 text-sm font-bold text-white/70">{tr("الانتقال السريع", "Quick travel")}</div>
                <div className="flex flex-wrap gap-2">
                  {gameRef.current?.world.pois.map((p, i) => (
                    <button key={i} className="rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/20" onClick={() => { gameRef.current?.teleport(i); resume(); }}>
                      📍 {tr(p.name.ar, p.name.en)}
                    </button>
                  ))}
                </div>
                <div className="mt-5 mb-2 text-sm font-bold text-white/70">{tr("تغيير السيارة", "Switch car")}</div>
                <div className="flex flex-wrap gap-2">
                  {CARS.map((c) => (
                    <button
                      key={c.id}
                      className={"rounded-lg px-3 py-2 text-sm " + (c.id === lastCar.current ? "bg-orange-500" : "bg-white/10 hover:bg-white/20")}
                      onClick={() => {
                        const col = settingsStore.get().carColors[c.id] ?? c.colors[0];
                        gameRef.current?.setCar(c.id, col);
                        lastCar.current = c.id;
                        resume();
                      }}
                    >
                      <span dir="ltr">{c.name}</span>
                    </button>
                  ))}
                </div>
              </Panel>
            </div>
          )}
          {mapOpen && (
            <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/80 p-3 backdrop-blur-sm" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="mb-2 flex w-full max-w-[min(92vh,92vw)] items-center justify-between text-white">
                <div className="font-bold">🗺 {tr(map.name.ar, map.name.en)} — {tr("اضغط على الخريطة للانتقال", "tap the map to teleport")}</div>
                <Btn variant="ghost" onClick={() => input.trigger("pause")}>✕</Btn>
              </div>
              <canvas
                ref={fullMap}
                width={720}
                height={720}
                className="aspect-square w-[min(88vh,92vw)] cursor-crosshair rounded-xl border border-white/30 shadow-2xl"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  gameRef.current?.teleportToMap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
                  mapRef.current = false;
                  setMapOpen(false);
                  gameRef.current?.setPaused(false);
                }}
              />
            </div>
          )}
          {settingsOpen && (
            <SettingsScreen
              overlay
              onBack={() => setSettingsOpen(false)}
              onLayout={() => {
                setSettingsOpen(false);
                onLayout();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
