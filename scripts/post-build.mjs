// Runs after `vite build`: writes dist/asset-manifest.json (used by the service worker / desktop updater).
import fs from "node:fs";
import path from "node:path";

const dist = "dist";
const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else {
      const rel = path.relative(dist, p).split(path.sep).join("/");
      if (!["asset-manifest.json", "bundle.zip", "sw.js"].includes(rel)) files.push(rel);
    }
  }
})(dist);
const sizes = Object.fromEntries(files.map((f) => [f, fs.statSync(path.join(dist, f)).size]));
fs.writeFileSync(path.join(dist, "asset-manifest.json"), JSON.stringify({ files, sizes }, null, 2));
console.log("asset-manifest:", files.length, "files");
