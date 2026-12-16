import { Btn, Panel, useTr } from "./common";
import { MAPS } from "../game/data/maps";
import { getCar } from "../game/data/cars";
import { settingsStore, useSettings } from "../game/settings";
import type { Screen } from "./MainMenu";

function Art({ id }: { id: string }) {
  // simple layered SVG landscapes (no external assets)
  if (id === "desert")
    return (
      <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="ds" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffb86b" />
            <stop offset="1" stopColor="#ffe3b0" />
          </linearGradient>
        </defs>
        <rect width="400" height="200" fill="url(#ds)" />
        <circle cx="300" cy="55" r="28" fill="#fff4d0" />
        <path d="M0 140 Q80 90 170 130 T400 110 V200 H0Z" fill="#d79b52" />
        <path d="M0 165 Q110 120 230 160 T400 150 V200 H0Z" fill="#b9792f" />
        <path d="M250 110 l20 -34 l40 0 l16 34Z" fill="#8f4f2a" />
      </svg>
    );
  if (id === "snow")
    return (
      <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="ss" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9fc2e6" />
            <stop offset="1" stopColor="#e9f3fb" />
          </linearGradient>
        </defs>
        <rect width="400" height="200" fill="url(#ss)" />
        <path d="M0 150 L90 50 L140 110 L210 30 L300 120 L360 70 L400 120 V200 H0Z" fill="#cfdceb" />
        <path d="M0 175 L110 110 L190 160 L280 100 L400 170 V200 H0Z" fill="#f6fafd" />
        <ellipse cx="230" cy="185" rx="120" ry="14" fill="#a6d4ee" />
        {[...Array(26)].map((_, i) => (
          <circle key={i} cx={(i * 53) % 400} cy={(i * 37) % 160} r="1.8" fill="#fff" />
        ))}
      </svg>
    );
  return (
    <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="ts" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fd0ff" />
          <stop offset="1" stopColor="#dff3ff" />
        </linearGradient>
      </defs>
      <rect width="400" height="200" fill="url(#ts)" />
      <path d="M0 120 L80 60 L150 110 L230 50 L330 115 L400 80 V200 H0Z" fill="#6b8f7a" />
      <path d="M0 150 Q100 105 200 145 T400 130 V200 H0Z" fill="#4c8a3a" />
      <ellipse cx="300" cy="170" rx="70" ry="10" fill="#4aa0c8" />
      <path d="M0 185 Q150 160 400 190 V200 H0Z" fill="#2f6b2a" />
      {[...Array(14)].map((_, i) => (
        <path key={i} d={`M${20 + i * 28} 170 l8 -26 l8 26Z`} fill="#1f4f26" />
      ))}
    </svg>
  );
}

export default function MapSelect({ go, start }: { go: (s: Screen) => void; start: () => void }) {
  const tr = useTr();
  const s = useSettings();
  const car = getCar(s.lastCar);
  return (
    <div className="absolute inset-0 overflow-y-auto bg-[radial-gradient(ellipse_at_50%_0%,#18304a_0%,#070b14_75%)] p-4 md:p-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-center justify-between">
          <Btn variant="ghost" onClick={() => go("menu")}>
            ← {tr("رجوع", "Back")}
          </Btn>
          <div className="text-3xl font-black italic text-white md:text-4xl">{tr("اختر الخريطة", "SELECT MAP")}</div>
          <Btn variant="ghost" onClick={() => go("garage")}>
            🚗 {car.name}
          </Btn>
        </div>
        <div className="grid gap-5 md:grid-cols-3">
          {MAPS.map((m) => {
            const sel = s.lastMap === m.id;
            return (
              <Panel key={m.id} className={"overflow-hidden transition " + (sel ? "ring-2 ring-orange-400" : "hover:ring-1 hover:ring-white/40")}>
                <button className="block w-full text-start" onClick={() => settingsStore.set((st) => void (st.lastMap = m.id))}>
                  <div className="relative h-44 w-full overflow-hidden" style={{ background: m.gradient }}>
                    <Art id={m.id} />
                    <div className="absolute bottom-2 start-3 rounded-full bg-black/60 px-3 py-1 text-xs text-white" dir="ltr">
                      {m.stats.size}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-2xl font-extrabold text-white">{tr(m.name.ar, m.name.en)}</div>
                    <p className="mt-2 min-h-16 text-sm leading-relaxed text-white/75">{tr(m.desc.ar, m.desc.en)}</p>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs text-white/80">
                      <span className="rounded-full bg-white/10 px-3 py-1">⛰ {tr(m.stats.terrain.ar, m.stats.terrain.en)}</span>
                      <span className="rounded-full bg-white/10 px-3 py-1">🛞 {tr(m.stats.grip.ar, m.stats.grip.en)}</span>
                    </div>
                  </div>
                </button>
                <div className="px-5 pb-5">
                  <Btn
                    className="w-full"
                    variant={sel ? "primary" : "ghost"}
                    onClick={() => {
                      settingsStore.set((st) => void (st.lastMap = m.id));
                      start();
                    }}
                  >
                    ▶ {tr("انطلق", "Drive")}
                  </Btn>
                </div>
              </Panel>
            );
          })}
        </div>
      </div>
    </div>
  );
}
