// For each target extension: list source files no other file references by
// basename-without-extension in an import/require/path string, and list
// package.json dependencies with no import in the package.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, basename } from "node:path";

const root = process.argv[2];
const excluded = new Set(["pi-browser", "pi-double-paste", "pi-firefox", "pi-model-profiles", "pi-response-style"]);
function walk(d, out) {
  for (const n of readdirSync(d)) {
    if (n === "node_modules" || n === "dist" || n.startsWith(".")) continue;
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const repoFiles = walk(join(root, "extensions"), []).concat(walk(join(root, "tests"), []), existsSync(join(root, "scripts")) ? walk(join(root, "scripts"), []) : []);
const repoText = repoFiles.filter((p) => /\.(ts|mjs|js|json|cjs|toml|yml|yaml)$/.test(p) || basename(p) === "Makefile").map((p) => [p, readFileSync(p, "utf8")]);
for (const pkg of readdirSync(join(root, "extensions"))) {
  if (excluded.has(pkg)) continue;
  const dir = join(root, "extensions", pkg);
  const files = walk(dir, []).filter((p) => /\.(ts|mjs|js)$/.test(p));
  for (const f of files) {
    const stem = basename(f).replace(/\.(ts|mjs|js)$/, "");
    if (stem === "index") continue;
    const rel = relative(root, f);
    const pat = new RegExp(`["'\`/]${stem.replace(/[.]/g, "\\.")}(\\.(ts|mjs|js))?["'\`]|${basename(f).replace(/[.]/g, "\\.")}`);
    const hit = repoText.some(([q, t]) => q !== f && pat.test(t));
    if (!hit) console.log(`FILE\t${rel}`);
  }
  const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const text = files.map((f) => readFileSync(f, "utf8")).join("\n") + readFileSync(join(dir, "package.json"), "utf8").replace(/"(dependencies|devDependencies|peerDependencies)"[\s\S]*?\}/g, "");
  for (const kind of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const dep of Object.keys(pj[kind] || {})) {
      if (!text.includes(`"${dep}`) && !text.includes(`'${dep}`) && !text.includes(dep.replace(/^@types\//, ""))) console.log(`DEP\t${pkg}\t${kind}\t${dep}`);
    }
  }
}
