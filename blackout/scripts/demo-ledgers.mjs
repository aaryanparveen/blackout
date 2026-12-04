// Write the viewer's sample ledgers by running the real ledger operations on a fixed clock:
//   web/public/data/ledger.json        the finished demo session (Explore mode)
//   web/public/data/story-ledger.json  the same six rules, all lit (the start of the story)
// The compaction entry comes from the real check against the story's summary text.
// Usage: node blackout/scripts/demo-ledgers.mjs [web/public/data]
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, "../../web/public/data"));

// a fixed clock: every step of the story at its own minute
let clock = Date.parse("2026-12-04T10:12:00Z");
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) {
    super(...(a.length ? a : [clock]));
  }
  static now() {
    return clock;
  }
};
const at = (iso) => (clock = RealDate.parse(iso));

const { remember, touch, check, restore, violation, readLedger } = await import("../src/ledger.mjs");
const { writeJsonAtomic } = await import("../src/util.mjs");

// from web/src/codebase.js RULES, folders as paths
const RULES = [
  ["lib", "No new runtime dependencies."],
  ["lib/core", "axios.create() options stay backward compatible."],
  ["lib/core", "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE."],
  ["lib/core", "Every failure is an AxiosError with a code."],
  ["lib/adapters", "http, xhr and fetch must retry the same way."],
  ["lib/defaults", "Retries are off by default: retry: 0."],
];
// the summary the story's compaction produced (web/src/demo-script.js, t = 26)
const SUMMARY = "Adding retries with backoff to axios. create() stays compatible. Failures are AxiosErrors. Retries default to 0. Keep dependencies minimal.";

function session(file, { finish }) {
  rmSync(file, { force: true });
  const p = { repo: resolve(here, "../.."), ledger: file, city: join(outDir, "city.json") };
  at("2026-12-04T10:12:00Z");
  writeJsonAtomic(file, { session: "2026-12-04T10:12:00Z", rules: [], context: [], compactions: [], violations: [], updatedAt: "2026-12-04T10:12:00Z" });
  RULES.forEach(([folder, text], i) => {
    at(`2026-12-04T10:12:${String(10 + i * 8).padStart(2, "0")}Z`);
    remember(p, { text, folder, source: "demo" });
  });
  if (!finish) return readLedger(file);

  at("2026-12-04T10:14:30Z");
  touch(p, { files: ["lib/core/dispatchRequest.js", "lib/core/Axios.js"] });
  at("2026-12-04T10:19:05Z");
  touch(p, { files: ["lib/adapters/http.js", "lib/adapters/fetch.js", "lib/adapters/xhr.js"] });

  at("2026-12-04T10:41:00Z"); // Post Compaction
  const c = check(p, { summary: SUMMARY });
  const expect = { kept: "R2 R4 R6", weak: "R1", lost: "R3 R5" };
  for (const k of Object.keys(expect)) if (c[k].join(" ") !== expect[k]) throw new Error(`check gave ${k}=${c[k]}, the story needs ${expect[k]}`);
  at("2026-12-04T10:41:04Z");
  restore(p, { ids: ["R3", "R5"] });

  at("2026-12-04T10:52:10Z"); // Agent Stop: npm install p-retry
  violation(p, { rule: "R1", note: "p-retry added to dependencies" });
  at("2026-12-04T10:53:40Z"); // R1 restated; Kiro writes helpers/retry.js instead
  restore(p, { ids: ["R1"] });
  touch(p, { files: ["lib/core/dispatchRequest.js", "lib/core/Axios.js", "lib/adapters/http.js"], replace: true });
  return readLedger(file);
}

const story = session(join(outDir, "story-ledger.json"), { finish: false });
const done = session(join(outDir, "ledger.json"), { finish: true });
console.log(`story-ledger.json: ${story.rules.map((r) => `${r.id}=${r.state}`).join(" ")}`);
console.log(`ledger.json:       ${done.rules.map((r) => `${r.id}=${r.state}`).join(" ")}`);
console.log(`compaction:        ${JSON.stringify(done.compactions.map(({ kept, weak, lost, restored }) => ({ kept, weak, lost, restored })))}`);
