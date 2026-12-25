// Lists exported names in target extension source (non-test) files and
// counts word-boundary references outside the defining file, across the repo
// (extensions/, packages/, tests/, scripts/), excluding node_modules.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2];
const excluded = new Set(["pi-browser", "pi-double-paste", "pi-firefox", "pi-model-profiles", "pi-response-style"]);
const all = [];
function walk(d) {
  for (const n of readdirSync(d)) {
    if (n === "node_modules" || n === "dist" || n.startsWith(".")) continue;
    const p = join(d, n);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(ts|mjs|js|cjs|json|md)$/.test(n)) all.push(p);
  }
}
for (const d of ["extensions", "packages", "tests", "scripts"]) {
  try { walk(join(root, d)); } catch {}
}
const texts = new Map(all.map((p) => [p, readFileSync(p, "utf8")]));
const re = /export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
for (const [p, t] of texts) {
  const rel = relative(root, p);
  const m0 = rel.match(/^extensions\/([^/]+)\//);
  if (!m0 || excluded.has(m0[1])) continue;
  if (!/\.(ts|mjs|js)$/.test(p) || /\/test\/|\.test\.|\.bun\.ts$/.test(rel)) continue;
  for (const m of t.matchAll(re)) {
    const name = m[1];
    const w = new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`);
    const inFile = (t.match(new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`, "g")) || []).length;
    const users = [];
    for (const [q, u] of texts) if (q !== p && /\.(ts|mjs|js|cjs)$/.test(q) && w.test(u)) users.push(relative(root, q));
    const src = users.filter((u) => !/\/test\/|\.test\.|\.bun\.ts$|^tests\//.test(u));
    const line = t.slice(0, m.index).split("\n").length;
    if (src.length === 0) console.log(`${rel}:${line}\t${name}\tinFile=${inFile}\ttestUsers=${users.length}`);
  }
}
