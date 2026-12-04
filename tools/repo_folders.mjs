// Summarise a repo's top-level folders outside lib/: files and non-blank lines per folder,
// with the largest files. Usage: node tools/repo_folders.mjs <repo>
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";

const root = process.argv[2];
const TEXT = new Set([".js", ".mjs", ".cjs", ".ts", ".json", ".md", ".html", ".yml", ".yaml"]);
const skip = new Set([".git", "node_modules", "lib", "dist"]);
const walk = (d) => readdirSync(d).flatMap((n) => {
  if (skip.has(n)) return [];
  const p = join(d, n);
  const st = statSync(p);
  return st.isDirectory() ? walk(p) : TEXT.has(extname(n)) ? [p] : [];
});
const out = {};
for (const n of readdirSync(root)) {
  const p = join(root, n);
  if (skip.has(n) || !statSync(p).isDirectory() || n.startsWith(".")) continue;
  const files = walk(p).map((f) => ({
    name: relative(p, f).replaceAll("\\", "/"),
    loc: readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).length,
  }));
  if (!files.length) continue;
  files.sort((a, b) => b.loc - a.loc);
  out[n] = { files: files.length, loc: files.reduce((a, f) => a + f.loc, 0), top: files.slice(0, 8).map((f) => [f.name, f.loc]) };
}
console.log(JSON.stringify(out, null, 1));
