// Stamps every build with a unique, increasing version. Used by CI (and runnable locally).
//   node scripts/make-version.mjs            -> build = GITHUB_RUN_NUMBER or unix minutes
//   UPDATE_URL=https://user.github.io/repo/  -> baked in as the default update server
import fs from "node:fs";

const build = Number(process.env.GITHUB_RUN_NUMBER || Math.floor(Date.now() / 60000) - 29000000);
const version = `1.0.${build}`;
let update = process.env.UPDATE_URL || "";
if (!update && process.env.GITHUB_REPOSITORY) {
  const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/");
  update = `https://${owner}.github.io/${repo}/`;
}
fs.writeFileSync("src/game/version.ts", `// Auto-rewritten by scripts/make-version.mjs during CI builds.\nexport const APP_VERSION = "${version}";\nexport const APP_BUILD = ${build};\n`);
fs.writeFileSync("public/version.json", JSON.stringify({ version, build, bundle: "bundle.zip", date: new Date().toISOString() }, null, 2));
if (update) fs.writeFileSync("src/game/config.ts", `export const UPDATE_BASE_URL = "${update}";\n`);
const sw = fs.readFileSync("public/sw.js", "utf8").replace(/const BUILD = "[^"]*";/, `const BUILD = "${build}";`);
fs.writeFileSync("public/sw.js", sw);
console.log("version", version, "update url", update || "(none)");
