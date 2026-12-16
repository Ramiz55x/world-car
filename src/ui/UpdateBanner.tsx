import { useEffect, useState } from "react";
import { updater, UpdateStatus } from "../game/updater";
import { useTr } from "./common";

export default function UpdateBanner() {
  const tr = useTr();
  const [u, setU] = useState<UpdateStatus>(updater.status);
  const [hide, setHide] = useState(false);
  useEffect(() => updater.subscribe(setU), []);
  useEffect(() => {
    if (u.state === "ready" || u.state === "downloading") setHide(false);
  }, [u.state]);
  if (hide || !(u.state === "downloading" || u.state === "ready")) return null;
  return (
    <div className="pop pointer-events-auto fixed start-1/2 top-3 z-[100] w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl border border-white/20 bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur-xl rtl:translate-x-1/2">
      {u.state === "downloading" ? (
        <div>
          <div className="mb-2 flex items-center justify-between text-sm">
            <span>⬇ {tr("جارٍ تحميل تحديث جديد", "Downloading update")} {u.remote ? "v" + u.remote : ""}</span>
            <span dir="ltr">{Math.round(u.progress * 100)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/15">
            <div className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all" style={{ width: Math.max(4, u.progress * 100) + "%" }} />
          </div>
          <div className="mt-1 text-[11px] text-white/60">{tr("يمكنك اللعب أثناء التحميل — يعيد المحاولة تلقائياً عند ضعف الإنترنت", "Keep playing — retries automatically on weak connections")}</div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm">
            ★ {tr("تحديث جديد جاهز", "New update ready")} {u.remote ? "v" + u.remote : ""}
          </div>
          <div className="flex gap-2">
            <button className="rounded-lg bg-white/15 px-3 py-2 text-xs" onClick={() => setHide(true)}>
              {tr("لاحقاً", "Later")}
            </button>
            <button className="rounded-lg bg-gradient-to-r from-orange-400 to-red-500 px-4 py-2 text-xs font-bold" onClick={() => void updater.apply()}>
              {tr("تحديث الآن", "Update now")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
