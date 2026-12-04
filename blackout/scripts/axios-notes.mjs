// Write the demo's folder notes for axios (web/public/data/demo/notes.json): the signage that used to be
// hardcoded in web/src/dressing.js (LIB_ROLES), web/src/exterior-paint.js and web/src/district.js (SUB).
// Only the demo hardcodes them (CONTRACTS 2e); the file carries `repo`, and the viewer layers it under the
// live data/notes.json (which describe_folder writes) only for that repo. Runs the real describe(), on a
// fixed clock.
//   tagline  the name board's second line, exactly as painted today
//   signs    the facade's other lettering that names this codebase (not the role's props, which stay painted)
// Usage: node blackout/scripts/axios-notes.mjs [web/public/data]   (writes <dir>/demo/notes.json; reads <dir>/city.json)
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, "../../web/public/data"));

const clock = Date.parse("2026-12-04T10:00:00Z");
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) {
    super(...(a.length ? a : [clock]));
  }
  static now() {
    return clock;
  }
};

const { readJson, writeJsonAtomic } = await import("../src/util.mjs");
const { describe, readNotes } = await import("../src/notes.mjs");

export const AXIOS_NOTES = {
  // the eight Blender buildings (dressing.js LIB_ROLES[…].sub; exterior-paint.js ROLES)
  lib: { tagline: "THE GATEWAY", signs: ["axios"] }, //                                    board "lib/ · THE GATEWAY", the gate's beam
  "lib/core": { tagline: "CIVIC HALL" }, //                                                 board, and the frieze "CIVIC HALL · lib/core"
  "lib/adapters": { tagline: "ADAPTERS STATION · http · xhr · fetch", signs: ["http", "xhr", "fetch"] }, // platform signs, departures board
  "lib/helpers": { tagline: "HELPERS ARCADE" }, //                                          the shops are named by its files
  "lib/defaults": { tagline: "REGISTRY OFFICE" },
  "lib/cancel": { tagline: "SORRY, WE'RE CLOSED", signs: ["CANCELTOKEN & CO.", "ABORTS SINCE 2016 · NO REFUNDS"] }, // the ghost sign
  "lib/platform": { tagline: "NODE WING · BROWSER WING", signs: ["NODE WING", "BROWSER WING"] },
  "lib/env": { tagline: "KIOSK" },
  // the district (district.js SUB)
  "tests/unit/adapters": { tagline: "ADAPTER TEST LAB" },
  "tests/unit/core": { tagline: "CORE TEST LAB" },
  "tests/unit/helpers": { tagline: "HELPER TEST CLINIC" },
  "tests/unit/utils": { tagline: "UTILS TEST LAB" },
  "tests/setup": { tagline: "SETUP · FIXTURES CLINIC" },
  "tests/browser": { tagline: "NET CAFÉ · OPEN ALL NIGHT" },
  "tests/module/cjs": { tagline: "CJS HEIGHTS" },
  "tests/module/esm": { tagline: "ESM HEIGHTS" },
  "tests/smoke/cjs": { tagline: "SMOKE WORKS · CJS" },
  "tests/smoke/esm": { tagline: "SMOKE WORKS · ESM" },
  "tests/smoke/bun": { tagline: "SMOKE WORKS · BUN" },
  "tests/smoke/deno": { tagline: "SMOKE WORKS · DENO" },
  "docs/pages/advanced": { tagline: "LIBRARY · ADVANCED STACKS" },
  "docs/pages/getting-started": { tagline: "BOOKSHOP · FIRST STEPS" },
  "docs/es/pages": { tagline: "BIBLIOTECA · ESPAÑOL" },
  "docs/fr/pages": { tagline: "BIBLIOTHÈQUE · FRANÇAIS" },
  "docs/zh/pages": { tagline: "图书馆 · 中文" },
  "docs/data": { tagline: "ARCHIVE · DATA" },
  examples: { tagline: "SHOWROOM · EXAMPLES" },
  sandbox: { tagline: "SANDBOX TOYS" },
  scripts: { tagline: "PRINT SHOP · SCRIPTS" },
};

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const p = { repo: resolve(here, "../.."), notes: join(outDir, "demo", "notes.json"), city: join(outDir, "city.json"), ledger: join(outDir, "ledger.json") };
  const city = readJson(p.city, null);
  if (!city) throw new Error(`no city.json at ${p.city}`);
  rmSync(p.notes, { force: true });
  for (const [folder, note] of Object.entries(AXIOS_NOTES)) describe(p, city, { folder, ...note, by: "seed" });
  const n = readNotes(p.notes);
  writeJsonAtomic(p.notes, { repo: city.repo?.name ?? null, folders: n.folders, updatedAt: n.updatedAt });
  console.log(`demo notes: ${Object.keys(n.folders).length} folders for ${city.repo?.name} (${p.notes})`);
}
