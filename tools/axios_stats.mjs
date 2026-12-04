// Summarise axios/lib: files and lines per top-level folder, and imports between folders.
// Usage: node axios_stats.mjs <path-to-axios-repo>
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname, resolve, sep } from "node:path";

const root = resolve(process.argv[2], "lib");
const groupOf = (abs) => {
  const rel = relative(root, abs).split(sep);
  return rel.length === 1 ? "axios" : rel[0];
};
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith(".js") ? [p] : [];
});

const files = walk(root);
const groups = {};
const edges = {};
for (const f of files) {
  const g = groupOf(f);
  const src = readFileSync(f, "utf8");
  const loc = src.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/*")).length;
  (groups[g] ??= { files: [], loc: 0 });
  groups[g].files.push({ name: relative(root, f).replaceAll("\\", "/"), loc });
  groups[g].loc += loc;
  for (const m of src.matchAll(/(?:import[^'"]*from\s*|import\s*\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    let target = resolve(dirname(f), m[1]);
    if (!target.endsWith(".js")) target += target.endsWith("/") ? "index.js" : ".js";
    const tg = groupOf(target);
    if (tg !== g) {
      const k = `${g}>${tg}`;
      edges[k] = (edges[k] ?? 0) + 1;
    }
  }
}
for (const g of Object.values(groups)) g.files.sort((a, b) => b.loc - a.loc);
console.log(JSON.stringify({ groups, edges }, null, 1));
