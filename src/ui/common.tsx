import { ReactNode, useEffect, useRef } from "react";
import { useSettings } from "../game/settings";
import { Showroom as ShowroomEngine } from "../game/engine/showroom";
import { getCar } from "../game/data/cars";

export function useTr() {
  const lang = useSettings().lang;
  return (ar: string, en: string) => (lang === "ar" ? ar : en);
}

export function Btn({ children, onClick, variant = "primary", className = "", disabled }: { children: ReactNode; onClick?: () => void; variant?: "primary" | "ghost" | "danger" | "good"; className?: string; disabled?: boolean }) {
  const base = "pointer-events-auto select-none rounded-xl px-5 py-3 font-bold tracking-wide transition active:scale-[.97] disabled:opacity-40 ";
  const v =
    variant === "primary"
      ? "bg-gradient-to-br from-orange-400 to-red-600 text-white shadow-[0_8px_30px_-8px_rgba(255,90,20,.8)] hover:brightness-110"
      : variant === "good"
        ? "bg-gradient-to-br from-emerald-400 to-teal-600 text-white hover:brightness-110"
        : variant === "danger"
          ? "bg-red-600/80 text-white hover:bg-red-500"
          : "bg-white/10 text-white hover:bg-white/20 backdrop-blur border border-white/10";
  return (
    <button disabled={disabled} onClick={onClick} className={base + v + " " + className}>
      {children}
    </button>
  );
}

export function Bar({ value, color = "from-orange-400 to-red-500" }: { value: number; color?: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
      <div className={"h-full rounded-full bg-gradient-to-r " + color} style={{ width: Math.max(0, Math.min(100, value * 10)) + "%" }} />
    </div>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={"rounded-2xl border border-white/10 bg-black/45 backdrop-blur-xl shadow-2xl " + className}>{children}</div>;
}

/** 3D studio canvas */
export function ShowroomView({ carId, color, interactive = true, className = "" }: { carId: string; color: number; interactive?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const eng = useRef<ShowroomEngine | null>(null);
  const colorRef = useRef(color);
  colorRef.current = color;
  useEffect(() => {
    const c = ref.current!;
    const s = new ShowroomEngine(c, interactive, /Android|iPhone|iPad/i.test(navigator.userAgent));
    eng.current = s;
    return () => {
      s.dispose();
      eng.current = null;
    };
  }, [interactive]);
  useEffect(() => {
    eng.current?.setCar(getCar(carId), colorRef.current);
  }, [carId, interactive]);
  useEffect(() => {
    eng.current?.setColor(color);
  }, [color]);
  return <canvas ref={ref} className={"h-full w-full touch-none " + className} />;
}

export function hex(c: number) {
  return "#" + c.toString(16).padStart(6, "0");
}
