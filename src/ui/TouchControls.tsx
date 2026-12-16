import { useEffect, useRef, useState } from "react";
import { input } from "../game/engine/input";
import { DEFAULT_TOUCH, TouchId, settingsStore, useSettings } from "../game/settings";
import { useTr } from "./common";

interface Def {
  id: TouchId;
  icon: string;
  action?: string; // held action
  tap?: string; // one-shot action
  color: string;
  base: number;
}

const DEFS: Def[] = [
  { id: "left", icon: "◀", action: "left", color: "bg-sky-500/60", base: 78 },
  { id: "right", icon: "▶", action: "right", color: "bg-sky-500/60", base: 78 },
  { id: "throttle", icon: "⛽", action: "accelerate", color: "bg-emerald-500/70", base: 92 },
  { id: "brake", icon: "⏹", action: "brake", color: "bg-red-500/70", base: 80 },
  { id: "handbrake", icon: "P", action: "handbrake", color: "bg-amber-500/70", base: 64 },
  { id: "repair", icon: "🔧", tap: "repair", color: "bg-cyan-500/60", base: 58 },
  { id: "reset", icon: "↺", tap: "reset", color: "bg-violet-500/60", base: 58 },
  { id: "camera", icon: "🎥", tap: "camera", color: "bg-slate-500/60", base: 52 },
  { id: "lights", icon: "💡", tap: "lights", color: "bg-slate-500/60", base: 52 },
  { id: "horn", icon: "📯", action: "horn", color: "bg-slate-500/60", base: 52 },
  { id: "map", icon: "🗺", tap: "map", color: "bg-slate-500/60", base: 52 },
  { id: "pause", icon: "⏸", tap: "pause", color: "bg-slate-600/70", base: 52 },
];

export default function TouchControls({ editing = false, onDone }: { editing?: boolean; onDone?: () => void }) {
  const tr = useTr();
  const s = useSettings();
  const t = s.touch;
  const [sel, setSel] = useState<TouchId | null>(null);
  const drag = useRef<{ id: TouchId; dx: number; dy: number } | null>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const [wheelAng, setWheelAng] = useState(0);
  const wheelActive = useRef(-1);

  useEffect(() => {
    return () => {
      input.touchSteerActive = false;
      for (const d of DEFS) if (d.action) input.setTouch(d.action, false);
    };
  }, []);

  const visible = (id: TouchId) => {
    if (id === "left" || id === "right") return t.steerMode === "buttons";
    if (id === "wheel") return t.steerMode === "wheel";
    return true;
  };

  const startDrag = (e: React.PointerEvent, id: TouchId) => {
    const el = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    const it = t.layout[id];
    drag.current = { id, dx: e.clientX - it.x * el.width, dy: e.clientY - it.y * el.height };
    setSel(id);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const el = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    const x = Math.min(0.97, Math.max(0.03, (e.clientX - d.dx) / el.width));
    const y = Math.min(0.97, Math.max(0.05, (e.clientY - d.dy) / el.height));
    settingsStore.set((st) => {
      st.touch.layout[d.id].x = x;
      st.touch.layout[d.id].y = y;
    });
  };

  const press = (d: Def, down: boolean) => {
    if (editing) return;
    if (d.action) input.setTouch(d.action, down);
    if (d.tap && down) {
      input.trigger(d.tap as never);
      if (t.haptics && navigator.vibrate) navigator.vibrate(12);
    }
  };

  const wheelMove = (e: React.PointerEvent) => {
    if (editing || wheelActive.current !== e.pointerId) return;
    const r = wheelRef.current!.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const ang = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const a = Math.max(-120, Math.min(120, ang));
    setWheelAng(a);
    input.touchSteer = Math.max(-1, Math.min(1, a / 100));
    input.touchSteerActive = true;
  };

  const sc = t.scale;
  const items: React.ReactNode[] = [];
  for (const d of DEFS) {
    if (!visible(d.id)) continue;
    const it = t.layout[d.id];
    const size = d.base * it.s * sc;
    items.push(
      <div
        key={d.id}
        className={"absolute flex items-center justify-center rounded-full border border-white/30 text-white shadow-lg backdrop-blur-sm active:scale-95 " + d.color + (sel === d.id && editing ? " ring-4 ring-yellow-300" : "")}
        style={{ left: it.x * 100 + "%", top: it.y * 100 + "%", width: size, height: size, transform: "translate(-50%,-50%)", opacity: t.opacity, fontSize: size * 0.42, touchAction: "none", pointerEvents: "auto" }}
        onPointerDown={(e) => {
          if (editing) startDrag(e, d.id);
          else {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            press(d, true);
          }
        }}
        onPointerMove={editing ? moveDrag : undefined}
        onPointerUp={(e) => {
          if (editing) drag.current = null;
          else press(d, false);
          void e;
        }}
        onPointerCancel={() => {
          drag.current = null;
          if (!editing) press(d, false);
        }}
      >
        <span className="pointer-events-none">{d.icon}</span>
      </div>,
    );
  }
  if (visible("wheel")) {
    const it = t.layout.wheel;
    const size = 170 * it.s * sc;
    items.push(
      <div
        key="wheel"
        ref={wheelRef}
        className={"absolute rounded-full border-4 border-white/40 bg-black/30 " + (sel === "wheel" && editing ? "ring-4 ring-yellow-300" : "")}
        style={{ left: it.x * 100 + "%", top: it.y * 100 + "%", width: size, height: size, transform: "translate(-50%,-50%)", opacity: t.opacity, touchAction: "none", pointerEvents: "auto" }}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          if (editing) startDrag(e, "wheel");
          else {
            wheelActive.current = e.pointerId;
            wheelMove(e);
          }
        }}
        onPointerMove={(e) => (editing ? moveDrag(e) : wheelMove(e))}
        onPointerUp={() => {
          drag.current = null;
          wheelActive.current = -1;
          input.touchSteerActive = false;
          setWheelAng(0);
        }}
        onPointerCancel={() => {
          drag.current = null;
          wheelActive.current = -1;
          input.touchSteerActive = false;
          setWheelAng(0);
        }}
      >
        <svg viewBox="-100 -100 200 200" className="pointer-events-none h-full w-full" style={{ transform: `rotate(${wheelAng}deg)`, transition: wheelActive.current === -1 ? "transform .15s" : "none" }}>
          <circle r="86" fill="none" stroke="white" strokeWidth="12" opacity="0.8" />
          <path d="M-86 0 H-20 M86 0 H20 M0 20 V86" stroke="white" strokeWidth="12" strokeLinecap="round" opacity="0.8" />
          <circle r="16" fill="#ff7a1a" />
          <path d="M0 -86 V-70" stroke="#ff3b30" strokeWidth="12" strokeLinecap="round" />
        </svg>
      </div>,
    );
  }

  const cur = sel ? t.layout[sel] : null;
  return (
    <div className="pointer-events-none absolute inset-0 z-20" dir="ltr">
      {items}
      {t.steerMode === "tilt" && !editing && <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-3 py-1 text-xs text-white/80">📱 {tr("قيادة بالميل", "Tilt steering")}</div>}
      {editing && (
        <div className="pointer-events-auto absolute inset-x-0 top-0 z-30 mx-auto mt-3 w-[min(94vw,640px)] rounded-2xl border border-white/20 bg-black/70 p-4 text-white backdrop-blur-xl" dir={s.lang === "ar" ? "rtl" : "ltr"}>
          <div className="mb-2 text-lg font-bold">{tr("تعديل أزرار اللمس", "Edit touch controls")}</div>
          <div className="mb-3 text-xs text-white/70">{tr("اسحب أي زر لنقله، واضغط عليه لتغيير حجمه.", "Drag any button to move it, tap it to resize.")}</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="text-sm">
              {tr("حجم الزر المحدد", "Selected size")}: {cur ? cur.s.toFixed(2) : "—"}
              <input
                type="range"
                min={0.5}
                max={2.2}
                step={0.05}
                disabled={!cur}
                value={cur?.s ?? 1}
                onChange={(e) =>
                  settingsStore.set((st) => {
                    if (sel) st.touch.layout[sel].s = parseFloat(e.target.value);
                  })
                }
              />
            </label>
            <label className="text-sm">
              {tr("الحجم العام", "Global scale")}: {t.scale.toFixed(2)}
              <input type="range" min={0.6} max={1.6} step={0.05} value={t.scale} onChange={(e) => settingsStore.set((st) => void (st.touch.scale = parseFloat(e.target.value)))} />
            </label>
            <label className="text-sm">
              {tr("الشفافية", "Opacity")}: {Math.round(t.opacity * 100)}%
              <input type="range" min={0.25} max={1} step={0.05} value={t.opacity} onChange={(e) => settingsStore.set((st) => void (st.touch.opacity = parseFloat(e.target.value)))} />
            </label>
            <div className="flex flex-wrap items-end gap-2">
              {(["buttons", "wheel", "tilt"] as const).map((m) => (
                <button key={m} onClick={() => settingsStore.set((st) => void (st.touch.steerMode = m))} className={"rounded-lg px-3 py-2 text-sm " + (t.steerMode === m ? "bg-orange-500" : "bg-white/15")}>
                  {m === "buttons" ? tr("أزرار", "Buttons") : m === "wheel" ? tr("عجلة", "Wheel") : tr("ميل", "Tilt")}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button className="rounded-lg bg-white/15 px-4 py-2 text-sm" onClick={() => settingsStore.set((st) => void (st.touch.layout = JSON.parse(JSON.stringify(DEFAULT_TOUCH))))}>
              {tr("استعادة الافتراضي", "Reset layout")}
            </button>
            <button className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-bold" onClick={onDone}>
              ✔ {tr("تم", "Done")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
