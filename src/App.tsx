import { useEffect, useState } from "react";
import MainMenu, { Screen } from "./ui/MainMenu";
import Garage from "./ui/Garage";
import MapSelect from "./ui/MapSelect";
import SettingsScreen from "./ui/SettingsScreen";
import GameScreen from "./ui/GameScreen";
import TouchControls from "./ui/TouchControls";
import UpdateBanner from "./ui/UpdateBanner";
import { useSettings } from "./game/settings";
import { updater } from "./game/updater";

export default function App() {
  const s = useSettings();
  const [screen, setScreen] = useState<Screen>("menu");
  const [sessionKey, setSessionKey] = useState(0);

  useEffect(() => {
    void updater.start();
  }, []);
  useEffect(() => {
    document.documentElement.dir = s.lang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = s.lang;
  }, [s.lang]);

  // keep the screen awake / landscape friendly on mobile when playing
  useEffect(() => {
    if (screen !== "game") return;
    let lock: { release?: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => undefined);
    const so = screen === "game" ? (screen as unknown) : null;
    void so;
    try {
      const o = (window.screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock;
      if (o && /Android|iPhone|iPad/i.test(navigator.userAgent)) void o.call(window.screen.orientation, "landscape").catch(() => undefined);
    } catch {
      /* not supported */
    }
    return () => void lock?.release?.();
  }, [screen]);

  const startGame = () => {
    setSessionKey((k) => k + 1);
    setScreen("game");
  };

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#05080f] text-white" dir={s.lang === "ar" ? "rtl" : "ltr"}>
      {screen === "menu" && <MainMenu go={setScreen} />}
      {screen === "garage" && <Garage go={setScreen} />}
      {screen === "maps" && <MapSelect go={setScreen} start={startGame} />}
      {screen === "settings" && <SettingsScreen onBack={() => setScreen("menu")} onLayout={() => setScreen("layout")} />}
      {screen === "layout" && (
        <div className="absolute inset-0 bg-[linear-gradient(180deg,#27425e_0%,#27425e_45%,#3b4a3a_45%,#222a22_100%)]">
          <div className="absolute inset-x-0 bottom-0 top-[45%] bg-[repeating-linear-gradient(90deg,transparent_0_120px,rgba(255,255,255,.06)_120px_122px)]" />
          <TouchControls editing onDone={() => setScreen("settings")} />
        </div>
      )}
      {screen === "game" && <GameScreen key={sessionKey} mapId={s.lastMap} carId={s.lastCar} onExit={() => setScreen("menu")} onLayout={() => setScreen("layout")} />}
      <UpdateBanner />
    </div>
  );
}
