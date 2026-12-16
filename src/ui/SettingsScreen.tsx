import { ReactNode, useEffect, useState } from "react";
import { ACTIONS, Action, DEFAULT_KEYS, Settings, settingsStore, useSettings } from "../game/settings";
import { PRESETS, QualityName } from "../game/quality";
import { Btn, useTr } from "./common";
import { updater, UpdateStatus, updateBase } from "../game/updater";
import { APP_BUILD, APP_VERSION } from "../game/version";

type Tab = "gfx" | "controls" | "touch" | "audio" | "game" | "update";

const ACTION_NAMES: Record<Action, [string, string]> = {
  accelerate: ["تسارع", "Accelerate"],
  brake: ["فرامل / رجوع", "Brake / Reverse"],
  left: ["يسار", "Left"],
  right: ["يمين", "Right"],
  handbrake: ["فرامل اليد", "Handbrake"],
  camera: ["تبديل الكاميرا", "Change camera"],
  repair: ["إصلاح السيارة", "Repair car"],
  reset: ["قلب السيارة", "Flip upright"],
  horn: ["بوق", "Horn"],
  lights: ["الإضاءة", "Lights"],
  map: ["الخريطة", "Map"],
  pause: ["إيقاف مؤقت", "Pause"],
  lookBack: ["النظر للخلف", "Look back"],
};

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-2 border-b border-white/10 py-3 md:flex-row md:items-center md:justify-between">
      <div className="md:w-1/2">
        <div className="text-white">{label}</div>
        {hint && <div className="text-xs text-white/50">{hint}</div>}
      </div>
      <div className="md:w-1/2">{children}</div>
    </div>
  );
}

function Slider({ value, min, max, step, onChange, fmt }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <div className="flex items-center gap-3" dir="ltr">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
      <span className="w-14 text-right text-sm text-white/80">{fmt ? fmt(value) : value}</span>
    </div>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} className={"relative h-7 w-14 rounded-full transition " + (value ? "bg-emerald-500" : "bg-white/20")} dir="ltr">
      <span className={"absolute top-1 h-5 w-5 rounded-full bg-white transition-all " + (value ? "left-8" : "left-1")} />
    </button>
  );
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map(([v, l]) => (
        <button key={String(v)} onClick={() => onChange(v)} className={"rounded-lg px-3 py-2 text-sm transition " + (v === value ? "bg-orange-500 text-white" : "bg-white/10 text-white/80 hover:bg-white/20")}>
          {l}
        </button>
      ))}
    </div>
  );
}

export default function SettingsScreen({ onBack, onLayout, overlay = false }: { onBack: () => void; onLayout?: () => void; overlay?: boolean }) {
  const tr = useTr();
  const s = useSettings();
  const [tab, setTab] = useState<Tab>("gfx");
  const [listen, setListen] = useState<Action | null>(null);
  const [u, setU] = useState<UpdateStatus>(updater.status);
  useEffect(() => updater.subscribe(setU), []);
  useEffect(() => {
    if (!listen) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== "Escape") settingsStore.set((st) => void (st.controls.keys[listen] = [e.code, ...st.controls.keys[listen].slice(1).filter((k) => k !== e.code)]));
      setListen(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [listen]);

  const set = (fn: (st: Settings) => void) => settingsStore.set(fn);
  const gfx = (fn: (g: Settings["gfx"]) => void) =>
    set((st) => {
      fn(st.gfx);
      st.quality = "custom";
    });
  const tabs: [Tab, string, string][] = [
    ["gfx", "🖼", tr("الرسوميات", "Graphics")],
    ["controls", "⌨", tr("التحكم", "Controls")],
    ["touch", "📱", tr("اللمس", "Touch")],
    ["audio", "🔊", tr("الصوت", "Audio")],
    ["game", "🎮", tr("اللعب", "Gameplay")],
    ["update", "⬇", tr("التحديثات", "Updates")],
  ];
  const q: [QualityName, string][] = [
    ["potato", tr("ضعيف جداً", "Potato")],
    ["low", tr("منخفض", "Low")],
    ["medium", tr("متوسط", "Medium")],
    ["high", tr("عالٍ", "High")],
    ["ultra", tr("فائق", "Ultra")],
  ];
  const stateLabel: Record<string, [string, string]> = {
    idle: ["—", "—"],
    checking: ["جارٍ الفحص...", "Checking..."],
    downloading: ["جارٍ التحميل", "Downloading"],
    ready: ["جاهز للتثبيت", "Ready to install"],
    uptodate: ["لعبتك محدّثة ✔", "You're up to date ✔"],
    error: ["خطأ بالاتصال - سيُعاد المحاولة", "Connection error - will retry"],
    offline: ["لا يوجد إنترنت", "Offline"],
    unconfigured: ["لم يُضبط خادم التحديثات", "No update server configured"],
  };

  return (
    <div className={(overlay ? "fixed" : "absolute") + " inset-0 z-50 flex flex-col bg-[radial-gradient(ellipse_at_50%_0%,#16304a_0%,#070b14_80%)] text-white"}>
      <div className="flex items-center justify-between p-4 md:px-8">
        <Btn variant="ghost" onClick={onBack}>
          ← {tr("رجوع", "Back")}
        </Btn>
        <div className="text-2xl font-black italic md:text-3xl">{tr("الإعدادات", "SETTINGS")}</div>
        <div className="flex gap-2">
          <Btn variant="ghost" onClick={() => set((st) => void (st.lang = st.lang === "ar" ? "en" : "ar"))}>
            🌐 {s.lang === "ar" ? "EN" : "ع"}
          </Btn>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 md:flex-row md:px-8">
        <div className="flex gap-2 overflow-x-auto md:w-56 md:flex-col md:overflow-visible">
          {tabs.map(([id, ic, l]) => (
            <button key={id} onClick={() => setTab(id)} className={"flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-start transition " + (tab === id ? "bg-gradient-to-r from-orange-500 to-red-600" : "bg-white/10 hover:bg-white/20")}>
              <span>{ic}</span>
              <span className="font-bold">{l}</span>
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-white/10 bg-black/40 p-4 backdrop-blur md:p-6">
          {tab === "gfx" && (
            <div>
              <Row label={tr("مستوى الجودة", "Quality preset")} hint={tr("اختر الأنسب لجهازك — الأجهزة الضعيفة: ضعيف/منخفض", "Pick what fits your device — weak devices: Potato/Low")}>
                <Seg value={s.quality as string} options={q as [string, string][]} onChange={(v) => settingsStore.applyQuality(v as QualityName)} />
              </Row>
              <Row label={tr("دقة العرض", "Render resolution")}>
                <Slider value={s.gfx.renderScale} min={0.4} max={1.5} step={0.05} onChange={(v) => gfx((g) => void (g.renderScale = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("مدى الرؤية (الخريطة)", "View distance")} hint={tr("كل خطوة = 256 متر", "Each step = 256 m")}>
                <Slider value={s.gfx.viewChunks} min={2} max={7} step={1} onChange={(v) => gfx((g) => void ((g.viewChunks = v), (g.propChunks = Math.min(v, Math.max(1, v - 1)))))} fmt={(v) => v * 256 + "m"} />
              </Row>
              <Row label={tr("الظلال", "Shadows")}>
                <Seg value={s.gfx.shadows} options={[[0, tr("إيقاف", "Off")], [1, tr("منخفض", "Low")], [2, tr("متوسط", "Med")], [3, tr("عالٍ", "High")]]} onChange={(v) => gfx((g) => void (g.shadows = v as 0 | 1 | 2 | 3))} />
              </Row>
              <Row label={tr("كثافة الأشجار والصخور", "Trees & rocks density")}>
                <Slider value={s.gfx.treeDensity} min={0.1} max={1.5} step={0.05} onChange={(v) => gfx((g) => void (g.treeDensity = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("العشب القريب", "Grass")}>
                <Slider value={s.gfx.grass} min={0} max={1.5} step={0.1} onChange={(v) => gfx((g) => void (g.grass = v))} fmt={(v) => (v === 0 ? tr("إيقاف", "Off") : Math.round(v * 100) + "%")} />
              </Row>
              <Row label={tr("تفاصيل التضاريس", "Terrain detail")}>
                <Slider value={s.gfx.terrainDetail} min={0.5} max={1.5} step={0.125} onChange={(v) => gfx((g) => void (g.terrainDetail = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("الجسيمات (غبار/دخان)", "Particles")}>
                <Slider value={s.gfx.particles} min={0} max={2} step={0.1} onChange={(v) => gfx((g) => void (g.particles = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("آثار الإطارات", "Tyre tracks")}>
                <Toggle value={s.gfx.tracks} onChange={(v) => gfx((g) => void (g.tracks = v))} />
              </Row>
              <Row label={tr("الانعكاسات", "Reflections")}>
                <Toggle value={s.gfx.reflections} onChange={(v) => gfx((g) => void (g.reflections = v))} />
              </Row>
              <Row label={tr("الغيوم", "Clouds")}>
                <Toggle value={s.gfx.clouds} onChange={(v) => gfx((g) => void (g.clouds = v))} />
              </Row>
              <Row label={tr("تنعيم الحواف (يُطبَّق عند بدء لعبة جديدة)", "Anti-aliasing (applies on next start)")}>
                <Toggle value={s.gfx.antialias} onChange={(v) => gfx((g) => void (g.antialias = v))} />
              </Row>
              <Row label={tr("دقة تلقائية ذكية", "Adaptive resolution")} hint={tr("تخفض الدقة مؤقتاً عند هبوط الإطارات", "Lowers resolution automatically when FPS drops")}>
                <Toggle value={s.gfx.adaptive} onChange={(v) => gfx((g) => void (g.adaptive = v))} />
              </Row>
              <Row label={tr("حد الإطارات (FPS)", "FPS limit")}>
                <Seg value={s.gfx.fpsCap} options={[[0, tr("مفتوح", "Unlimited")], [30, "30"], [60, "60"], [90, "90"]]} onChange={(v) => gfx((g) => void (g.fpsCap = v))} />
              </Row>
            </div>
          )}
          {tab === "controls" && (
            <div>
              <Row label={tr("حساسية التوجيه", "Steering sensitivity")}>
                <Slider value={s.controls.steerSens} min={0.4} max={1.8} step={0.05} onChange={(v) => set((st) => void (st.controls.steerSens = v))} fmt={(v) => v.toFixed(2)} />
              </Row>
              <Row label={tr("منطقة ميتة ليد التحكم", "Gamepad deadzone")}>
                <Slider value={s.controls.gamepadDead} min={0.02} max={0.4} step={0.01} onChange={(v) => set((st) => void (st.controls.gamepadDead = v))} fmt={(v) => v.toFixed(2)} />
              </Row>
              <div className="mt-4 mb-2 flex items-center justify-between">
                <div className="font-bold">{tr("مفاتيح الكيبورد (اضغط على الزر ثم المفتاح الجديد)", "Keyboard bindings (click, then press a key)")}</div>
                <Btn variant="ghost" onClick={() => set((st) => void (st.controls.keys = JSON.parse(JSON.stringify(DEFAULT_KEYS))))}>
                  {tr("افتراضي", "Defaults")}
                </Btn>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {ACTIONS.map((a) => (
                  <div key={a} className="flex items-center justify-between rounded-xl bg-white/5 px-4 py-2">
                    <span>{tr(...ACTION_NAMES[a])}</span>
                    <button onClick={() => setListen(a)} className={"min-w-28 rounded-lg px-3 py-2 text-sm " + (listen === a ? "blink bg-orange-500" : "bg-white/15")} dir="ltr">
                      {listen === a ? tr("اضغط مفتاحاً...", "Press a key...") : s.controls.keys[a].map((k) => k.replace("Key", "").replace("Arrow", "↕")).join(" / ")}
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-4 text-sm text-white/60">{tr("يد التحكم: عصا يسار للتوجيه، RT/LT، A فرامل يد، Y كاميرا، X إصلاح، B بوق.", "Gamepad: left stick steer, RT/LT, A handbrake, Y camera, X repair, B horn.")}</div>
            </div>
          )}
          {tab === "touch" && (
            <div>
              <Row label={tr("نمط التوجيه", "Steering mode")}>
                <Seg value={s.touch.steerMode} options={[["buttons", tr("أزرار", "Buttons")], ["wheel", tr("عجلة", "Wheel")], ["tilt", tr("ميل الهاتف", "Tilt")]]} onChange={(v) => set((st) => void (st.touch.steerMode = v))} />
              </Row>
              <Row label={tr("حجم الأزرار", "Button size")}>
                <Slider value={s.touch.scale} min={0.6} max={1.6} step={0.05} onChange={(v) => set((st) => void (st.touch.scale = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("الشفافية", "Opacity")}>
                <Slider value={s.touch.opacity} min={0.25} max={1} step={0.05} onChange={(v) => set((st) => void (st.touch.opacity = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("اهتزاز اللمس والتصادم", "Haptics")}>
                <Toggle value={s.touch.haptics} onChange={(v) => set((st) => void (st.touch.haptics = v))} />
              </Row>
              <div className="mt-4">
                <Btn onClick={() => onLayout?.()}>🖐 {tr("تعديل أماكن وأحجام الأزرار", "Edit button layout & sizes")}</Btn>
              </div>
            </div>
          )}
          {tab === "audio" && (
            <div>
              <Row label={tr("الصوت العام", "Master volume")}>
                <Slider value={s.audio.master} min={0} max={1} step={0.05} onChange={(v) => set((st) => void (st.audio.master = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("صوت المحرك", "Engine")}>
                <Slider value={s.audio.engine} min={0} max={1} step={0.05} onChange={(v) => set((st) => void (st.audio.engine = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("المؤثرات (إطارات، تصادم)", "Effects (tyres, crashes)")}>
                <Slider value={s.audio.sfx} min={0} max={1} step={0.05} onChange={(v) => set((st) => void (st.audio.sfx = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
            </div>
          )}
          {tab === "game" && (
            <div>
              <Row label={tr("وحدة السرعة", "Speed unit")}>
                <Seg value={s.game.units} options={[["kmh", "km/h"], ["mph", "mph"]]} onChange={(v) => set((st) => void (st.game.units = v))} />
              </Row>
              <Row label={tr("نظام التحطم", "Damage")}>
                <Seg value={s.game.damage} options={[["off", tr("إيقاف", "Off")], ["arcade", tr("خفيف", "Arcade")], ["realistic", tr("واقعي", "Realistic")]]} onChange={(v) => set((st) => void (st.game.damage = v))} />
              </Row>
              <Row label="ABS" hint={tr("منع انغلاق العجلات عند الكبح", "Prevents wheel lock under braking")}>
                <Toggle value={s.game.abs} onChange={(v) => set((st) => void (st.game.abs = v))} />
              </Row>
              <Row label="TCS" hint={tr("التحكم بالجر (يمنع دوران العجلات)", "Traction control")}>
                <Toggle value={s.game.tcs} onChange={(v) => set((st) => void (st.game.tcs = v))} />
              </Row>
              <Row label={tr("الثبات الإلكتروني ESC", "Stability control ESC")} hint={tr("0 = قيادة خام بدون مساعدة", "0 = raw physics, no help")}>
                <Slider value={s.game.esc} min={0} max={1} step={0.05} onChange={(v) => set((st) => void (st.game.esc = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("دورة الليل والنهار", "Day / night cycle")}>
                <Toggle value={s.game.timeAuto} onChange={(v) => set((st) => void (st.game.timeAuto = v))} />
              </Row>
              {!s.game.timeAuto && (
                <Row label={tr("الساعة", "Time of day")}>
                  <Slider value={s.game.hour} min={0} max={23.5} step={0.5} onChange={(v) => set((st) => void (st.game.hour = v))} fmt={(v) => Math.floor(v) + ":" + (v % 1 ? "30" : "00")} />
                </Row>
              )}
              <Row label={tr("اهتزاز الكاميرا", "Camera shake")}>
                <Slider value={s.game.camShake} min={0} max={2} step={0.1} onChange={(v) => set((st) => void (st.game.camShake = v))} fmt={(v) => Math.round(v * 100) + "%"} />
              </Row>
              <Row label={tr("زاوية الرؤية FOV", "Field of view")}>
                <Slider value={s.game.fov} min={50} max={100} step={1} onChange={(v) => set((st) => void (st.game.fov = v))} />
              </Row>
              <Row label={tr("الخريطة المصغّرة", "Minimap")}>
                <Toggle value={s.game.hudMinimap} onChange={(v) => set((st) => void (st.game.hudMinimap = v))} />
              </Row>
              <Row label={tr("عرض الإطارات FPS", "Show FPS")}>
                <Toggle value={s.game.showFps} onChange={(v) => set((st) => void (st.game.showFps = v))} />
              </Row>
              <div className="mt-6">
                <Btn variant="danger" onClick={() => confirm(tr("استعادة كل الإعدادات؟", "Reset all settings?")) && settingsStore.reset()}>
                  {tr("استعادة كل الإعدادات", "Reset everything")}
                </Btn>
              </div>
            </div>
          )}
          {tab === "update" && (
            <div>
              <Row label={tr("النسخة الحالية", "Current version")}>
                <div dir="ltr" className="text-lg font-bold">
                  v{APP_VERSION} <span className="text-sm text-white/50">(build {APP_BUILD})</span>
                </div>
              </Row>
              <Row label={tr("الحالة", "Status")}>
                <div className="flex items-center gap-3">
                  <span>{tr(...(stateLabel[u.state] ?? stateLabel.idle))}</span>
                  {u.state === "downloading" && <span dir="ltr">{Math.round(u.progress * 100)}%</span>}
                  {u.remote && <span dir="ltr" className="text-white/50">→ v{u.remote}</span>}
                </div>
              </Row>
              <Row label={tr("تحديث تلقائي", "Automatic updates")} hint={tr("يفحص عند التشغيل وكل 10 دقائق وعند عودة الإنترنت", "Checks at launch, every 10 min and when back online")}>
                <Toggle value={s.update.auto} onChange={(v) => set((st) => void (st.update.auto = v))} />
              </Row>
              <Row label={tr("رابط خادم التحديثات (اختياري)", "Update server URL (optional)")} hint={tr("افتراضياً: GitHub Pages لمستودعك", "Default: your GitHub Pages")}>
                <input
                  dir="ltr"
                  value={s.update.url}
                  placeholder={updateBase() || "https://user.github.io/repo/"}
                  onChange={(e) => set((st) => void (st.update.url = e.target.value))}
                  className="w-full rounded-lg border border-white/20 bg-black/50 px-3 py-2 text-sm text-white outline-none focus:border-orange-400"
                />
              </Row>
              <div className="mt-4 flex gap-3">
                <Btn onClick={() => void updater.check(true)} disabled={u.state === "checking" || u.state === "downloading"}>
                  ⟳ {tr("فحص التحديثات الآن", "Check now")}
                </Btn>
                {u.state === "ready" && (
                  <Btn variant="good" onClick={() => void updater.apply()}>
                    {tr("تثبيت وإعادة التشغيل", "Install & restart")}
                  </Btn>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { PRESETS };
