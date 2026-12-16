// Car World - Windows (Electron) shell with a resilient hot-swap auto updater.
const { app, BrowserWindow, ipcMain, protocol, net, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win = null;
let currentDir = null;
let currentBuild = 0;
let pending = null; // { dir, build, version }
let busy = false;

const cfgPath = path.join(__dirname, "config.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const gameRoot = () => path.join(app.getPath("userData"), "game");
const bundledDir = () => (app.isPackaged ? path.join(process.resourcesPath, "game") : path.join(__dirname, "..", "dist"));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (s) => win && !win.isDestroyed() && win.webContents.send("update", s);

function readBuild(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "version.json"), "utf8"));
  } catch {
    return null;
  }
}

function pickDir() {
  let best = { dir: bundledDir(), build: (readBuild(bundledDir()) || { build: 0 }).build };
  try {
    const cur = JSON.parse(fs.readFileSync(path.join(gameRoot(), "current.json"), "utf8"));
    const v = readBuild(cur.dir);
    if (v && fs.existsSync(path.join(cur.dir, "index.html")) && v.build > best.build) best = { dir: cur.dir, build: v.build };
  } catch {
    /* none */
  }
  currentDir = best.dir;
  currentBuild = best.build;
}

async function fetchRetry(url, tries = 5, timeout = 20000, asBuffer = false) {
  let err;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout * (1 + i * 0.5));
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const out = asBuffer ? Buffer.from(await r.arrayBuffer()) : await r.json();
      clearTimeout(t);
      return out;
    } catch (e) {
      clearTimeout(t);
      err = e;
      await wait(1000 * Math.pow(2, i));
    }
  }
  throw err;
}

async function checkForUpdate() {
  if (busy || pending) return;
  const base = (cfg.updateUrl || "").replace(/\/?$/, "/");
  if (!cfg.updateUrl) return send({ state: "unconfigured" });
  busy = true;
  send({ state: "checking" });
  try {
    const remote = await fetchRetry(base + "version.json?t=" + Date.now(), 3, 8000);
    if (!(remote.build > currentBuild)) {
      send({ state: "uptodate", remote: remote.version });
      return;
    }
    send({ state: "downloading", progress: 0.01, remote: remote.version });
    let files = ["index.html", "version.json"];
    let sizes = {};
    try {
      const man = await fetchRetry(base + "asset-manifest.json?t=" + Date.now(), 3, 8000);
      files = Array.from(new Set([...man.files, "version.json"]));
      sizes = man.sizes || {};
    } catch {
      /* default list */
    }
    const stage = path.join(gameRoot(), "staging-" + remote.build);
    fs.mkdirSync(stage, { recursive: true });
    let done = 0;
    for (const f of files) {
      const dest = path.join(stage, f);
      const have = fs.existsSync(dest) && (!sizes[f] || fs.statSync(dest).size === sizes[f]);
      if (!have && f !== "version.json") {
        const buf = await fetchRetry(base + f + "?t=" + remote.build, 8, 40000, true);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest + ".part", buf);
        fs.renameSync(dest + ".part", dest);
      }
      done++;
      send({ state: "downloading", progress: done / (files.length + 1), remote: remote.version });
    }
    fs.writeFileSync(path.join(stage, "version.json"), JSON.stringify(remote));
    const finalDir = path.join(gameRoot(), "build-" + remote.build);
    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(stage, finalDir);
    pending = { dir: finalDir, build: remote.build, version: remote.version };
    send({ state: "ready", progress: 1, remote: remote.version });
  } catch (e) {
    send({ state: "error", error: String(e && e.message ? e.message : e) });
    setTimeout(() => checkForUpdate(), 45000);
  } finally {
    busy = false;
  }
}

function applyUpdate() {
  if (!pending) return;
  currentDir = pending.dir;
  currentBuild = pending.build;
  fs.writeFileSync(path.join(gameRoot(), "current.json"), JSON.stringify({ dir: pending.dir, build: pending.build }));
  // clean old builds
  try {
    for (const d of fs.readdirSync(gameRoot())) {
      const p = path.join(gameRoot(), d);
      if (p !== pending.dir && (d.startsWith("build-") || d.startsWith("staging-"))) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch {
    /* ignore */
  }
  pending = null;
  if (win) win.loadURL("app://game/index.html");
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: "#05080f",
    title: "Car World",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.loadURL("app://game/index.html");
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && input.key === "F11") win.setFullScreen(!win.isFullScreen());
  });
}

app.whenReady().then(() => {
  fs.mkdirSync(gameRoot(), { recursive: true });
  pickDir();
  protocol.handle("app", (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === "/" || p === "") p = "/index.html";
    const file = path.normalize(path.join(currentDir, p));
    if (!file.startsWith(path.normalize(currentDir))) return new Response("forbidden", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  ipcMain.handle("update:check", () => checkForUpdate());
  ipcMain.handle("update:apply", () => applyUpdate());
  createWindow();
  win.webContents.on("did-finish-load", () => {
    if (pending) send({ state: "ready", progress: 1, remote: pending.version });
    else setTimeout(checkForUpdate, 4000);
  });
  setInterval(checkForUpdate, 10 * 60 * 1000);
  app.on("browser-window-focus", () => checkForUpdate());
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => app.quit());
