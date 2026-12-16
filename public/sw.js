/* Car World service worker: offline play + resilient background updates.
   __BUILD__ is replaced in CI so that every release produces a byte-different worker (which triggers the update). */
const BUILD = "__BUILD__";
const CACHE = "carworld-" + BUILD;
const CORE = ["./", "./index.html", "./version.json", "./manifest.webmanifest", "./icon-512.png"];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url, init, tries, timeout) {
  let err;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout * (1 + i * 0.6));
    try {
      const r = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
      clearTimeout(t);
      if (r.ok) return r;
      err = new Error("HTTP " + r.status);
    } catch (e) {
      clearTimeout(t);
      err = e;
    }
    await wait(700 * Math.pow(2, i));
  }
  throw err;
}

async function broadcast(msg) {
  const cs = await self.clients.matchAll({ includeUncontrolled: true });
  cs.forEach((c) => c.postMessage(msg));
}

async function precache() {
  const cache = await caches.open(CACHE);
  let list = CORE;
  try {
    const r = await fetchRetry("./asset-manifest.json", { cache: "no-store" }, 3, 8000);
    const j = await r.json();
    if (j && Array.isArray(j.files) && j.files.length) list = j.files.map((f) => (f.startsWith(".") ? f : "./" + f));
  } catch (e) {
    /* fall back to CORE */
  }
  let done = 0;
  const total = list.length;
  for (const url of list) {
    // resumable: files that already landed in this cache (from an interrupted attempt) are skipped
    if (!(await cache.match(url))) {
      const res = await fetchRetry(url, { cache: "reload" }, 7, 25000);
      await cache.put(url, res);
    }
    done++;
    broadcast({ type: "progress", done, total });
  }
}

self.addEventListener("install", (e) => {
  e.waitUntil(precache());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("carworld-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

async function networkFirst(req, timeout) {
  const cache = await caches.open(CACHE);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    const res = await fetch(req, { signal: ctl.signal });
    clearTimeout(t);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = (await cache.match(req)) || (await cache.match("./index.html")) || (await cache.match("./"));
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/version.json") || url.pathname.endsWith("/asset-manifest.json") || url.pathname.endsWith("/sw.js")) return;
  if (req.mode === "navigate") {
    e.respondWith(networkFirst(req, 3500));
    return;
  }
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    }),
  );
});
