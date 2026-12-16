import { Bar, Btn, Panel, ShowroomView, hex, useTr } from "./common";
import { CARS, getCar } from "../game/data/cars";
import { settingsStore, useSettings } from "../game/settings";
import type { Screen } from "./MainMenu";

export default function Garage({ go }: { go: (s: Screen) => void }) {
  const tr = useTr();
  const s = useSettings();
  const car = getCar(s.lastCar);
  const color = s.carColors[car.id] ?? car.colors[0];
  const topSpeed = Math.round(estimateTop(car));
  const rows: [string, string, number][] = [
    ["السرعة", "Speed", car.rating.speed],
    ["التسارع", "Acceleration", car.rating.accel],
    ["التحكم", "Handling", car.rating.handling],
    ["الطرق الوعرة", "Off-road", car.rating.offroad],
    ["المتانة", "Durability", car.rating.durability],
  ];
  return (
    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,#18304a_0%,#070b14_75%)]">
      <div className="absolute inset-0">
        <ShowroomView carId={car.id} color={color} />
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 md:p-8">
        <div className="flex items-center justify-between">
          <Btn variant="ghost" onClick={() => go("menu")}>
            ← {tr("رجوع", "Back")}
          </Btn>
          <div className="text-3xl font-black italic text-white" dir="ltr">
            {tr("الكراج", "GARAGE")}
          </div>
          <Btn variant="good" onClick={() => go("maps")}>
            {tr("اختيار الخريطة", "Choose map")} →
          </Btn>
        </div>
        <div className="flex flex-col-reverse items-stretch gap-4 md:flex-row md:items-end md:justify-between">
          <Panel className="pointer-events-auto max-h-[38vh] w-full overflow-y-auto p-2 md:max-h-[58vh] md:w-80">
            {CARS.map((c) => (
              <button
                key={c.id}
                onClick={() => settingsStore.set((st) => void (st.lastCar = c.id))}
                className={"mb-1 flex w-full items-center justify-between rounded-xl px-4 py-3 text-start transition " + (c.id === car.id ? "bg-gradient-to-r from-orange-500/80 to-red-600/70 text-white" : "bg-white/5 text-white/80 hover:bg-white/15")}
              >
                <span>
                  <span className="block text-lg font-extrabold" dir="ltr">
                    {c.name}
                  </span>
                  <span className="text-xs opacity-80">{tr(c.cls.ar, c.cls.en)}</span>
                </span>
                <span className="text-sm opacity-80" dir="ltr">
                  {c.hp} hp
                </span>
              </button>
            ))}
          </Panel>
          <Panel className="pointer-events-auto w-full p-5 md:w-96">
            <div className="text-2xl font-black text-white" dir="ltr">
              {car.name}
            </div>
            <div className="mb-3 text-sm text-white/70">{tr(car.tagline.ar, car.tagline.en)}</div>
            <div className="space-y-2">
              {rows.map(([a, e, v]) => (
                <div key={e}>
                  <div className="mb-1 flex justify-between text-xs text-white/80">
                    <span>{tr(a, e)}</span>
                    <span>{v}/10</span>
                  </div>
                  <Bar value={v} />
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2 text-center text-xs text-white/80" dir="ltr">
              <Stat l="HP" v={String(car.hp)} />
              <Stat l="KG" v={String(car.mass)} />
              <Stat l={car.drive} v="" />
              <Stat l="km/h" v={String(topSpeed)} />
            </div>
            <div className="mt-4 text-xs text-white/60">{tr("اللون", "Paint")}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {car.colors.map((c) => (
                <button
                  key={c}
                  onClick={() => settingsStore.set((st) => void (st.carColors[car.id] = c))}
                  className={"h-9 w-9 rounded-full border-2 transition " + (c === color ? "scale-110 border-white" : "border-white/20")}
                  style={{ background: hex(c) }}
                />
              ))}
              <label className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border-2 border-dashed border-white/40 text-white/70">
                +
                <input type="color" className="sr-only" value={hex(color)} onChange={(e) => settingsStore.set((st) => void (st.carColors[car.id] = parseInt(e.target.value.slice(1), 16)))} />
              </label>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Stat({ l, v }: { l: string; v: string }) {
  return (
    <div className="rounded-lg bg-white/10 py-2">
      <div className="text-base font-bold text-white">{v || "—"}</div>
      <div className="text-[10px] tracking-widest opacity-70">{l}</div>
    </div>
  );
}

function estimateTop(c: ReturnType<typeof getCar>) {
  const rpmTop = (c.redline * 2 * Math.PI * c.wheelRadius) / 60 / (c.gears[c.gears.length - 1] * c.finalDrive);
  const pw = c.hp * 745.7 * 0.88;
  const vDrag = Math.cbrt(pw / (0.5 * 1.2 * c.cdA));
  return Math.min(rpmTop, vDrag) * 3.6;
}
