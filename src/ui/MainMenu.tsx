import { useEffect, useState } from "react";
import { Btn, ShowroomView, useTr } from "./common";
import { useSettings } from "../game/settings";
import { getCar } from "../game/data/cars";
import { APP_VERSION } from "../game/version";
import { updater, UpdateStatus } from "../game/updater";

export type Screen = "menu" | "garage" | "maps" | "settings" | "layout" | "game";

export default function MainMenu({ go }: { go: (s: Screen) => void }) {
  const tr = useTr();
  const s = useSettings();
  const car = getCar(s.lastCar);
  const color = s.carColors[car.id] ?? car.colors[0];
  const [u, setU] = useState<UpdateStatus>(updater.status);
  useEffect(() => updater.subscribe(setU), []);
  return (
    <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_50%_30%,#16304a_0%,#070b14_70%)]">
      <div className="absolute inset-0">
        <ShowroomView carId={car.id} color={color} interactive={false} />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/40" />
      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-6 md:p-10">
        <div>
          <div className="bg-gradient-to-r from-orange-300 via-orange-500 to-red-600 bg-clip-text text-5xl font-black italic tracking-tight text-transparent drop-shadow md:text-7xl" dir="ltr">
            CAR WORLD
          </div>
          <div className="mt-1 text-sm tracking-[0.35em] text-cyan-200/80 md:text-base" dir="ltr">
            OPEN WORLD • REAL PHYSICS • REAL DAMAGE
          </div>
        </div>
        <div className="text-right text-xs text-white/60" dir="ltr">
          v{APP_VERSION}
          <div className="mt-1">
            {u.state === "uptodate" && <span className="text-emerald-300">✔ {tr("محدّثة", "Up to date")}</span>}
            {u.state === "checking" && <span>⟳ {tr("جارٍ فحص التحديثات", "Checking updates")}</span>}
            {u.state === "downloading" && <span className="text-cyan-300">⬇ {Math.round(u.progress * 100)}%</span>}
            {u.state === "ready" && <span className="text-amber-300">★ {tr("تحديث جاهز", "Update ready")}</span>}
          </div>
        </div>
      </div>
      <div className="absolute bottom-0 start-0 flex w-full flex-col gap-3 p-6 md:w-auto md:p-12">
        <div className="mb-2">
          <div className="text-xs uppercase tracking-[0.3em] text-white/60">{tr("سيارتك الحالية", "Your car")}</div>
          <div className="text-3xl font-extrabold text-white" dir="ltr">
            {car.name}
          </div>
          <div className="text-white/70">{tr(car.cls.ar, car.cls.en)}</div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Btn onClick={() => go("maps")} className="min-w-44 text-xl">
            ▶ {tr("ابدأ اللعب", "Play")}
          </Btn>
          <Btn variant="ghost" onClick={() => go("garage")} className="min-w-36">
            🚗 {tr("الكراج", "Garage")}
          </Btn>
          <Btn variant="ghost" onClick={() => go("settings")} className="min-w-36">
            ⚙ {tr("الإعدادات", "Settings")}
          </Btn>
        </div>
      </div>
      <div className="absolute bottom-6 end-6 hidden text-end text-xs text-white/50 md:block">
        {tr("اسحب لتدوير السيارة في الكراج", "Drag in the garage to rotate the car")}
      </div>
    </div>
  );
}
