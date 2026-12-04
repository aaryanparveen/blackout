// Drive the Blackout MCP server end to end over stdio, like an agent would.
//   node blackout/scripts/mcp-demo.mjs [--city web/public/data/city.json] [--ledger <file>] [--repo <dir>]
// Default ledger: a fresh temp file (pass --ledger web/public/data/ledger.json to watch it in the viewer).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const city = resolve(arg("city", join(here, "../../web/public/data/city.json")));
const ledger = resolve(arg("ledger", join(mkdtempSync(join(tmpdir(), "blackout-")), "ledger.json")));
const repo = resolve(arg("repo", join(here, "../..")));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, "../mcp/server.mjs")],
  env: { ...process.env, BLACKOUT_REPO: repo, BLACKOUT_CITY: city, BLACKOUT_LEDGER: ledger },
  stderr: "pipe",
});
const client = new Client({ name: "blackout-demo", version: "0.1.0" });
await client.connect(transport);

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join("\n");
  if (r.isError) throw new Error(`${name}: ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
const log = (label, x) => console.log(`\n▸ ${label}\n${typeof x === "string" ? x : JSON.stringify(x, null, 1)}`);

const { tools } = await client.listTools();
log("tools", tools.map((t) => t.name).join(", "));

// the user's rules, as the agent hears them; folders left out where the text names the code
const RULES = [
  { text: "No new runtime dependencies." },
  { text: "axios.create() options stay backward compatible.", folder: "lib/core" },
  { text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", files: ["lib/core/dispatchRequest.js"] },
  { text: "Every failure is an AxiosError with a code." },
  { text: "http, xhr and fetch must retry the same way." },
  { text: "Retries are off by default: retry: 0." },
];
for (const r of RULES) {
  const res = await call("remember", r);
  log(`remember "${r.text}"`, `${res.id} -> ${res.folder} (${res.building}) · ${res.how}`);
}
log("remember again (duplicate)", await call("remember", { text: "No new runtime dependencies." }));
log("touch_files", await call("touch_files", { files: ["lib/core/dispatchRequest.js", "lib/core/Axios.js", "lib/adapters/http.js"] }));

const summary = "Adding retries with backoff to axios. create() stays compatible. Failures are AxiosErrors. Retries default to 0. Keep dependencies minimal.";
const c = await call("check_compaction", { summary });
log("check_compaction", { kept: c.kept, weak: c.weak, lost: c.lost });
for (const x of c.results) console.log(`  ${x.state.padEnd(5)} ${x.id} overlap ${x.overlap}${x.missing.length ? ` missing ${x.missing.join(", ")}` : ""}`);
log("restoreText", c.restoreText);

const r = await call("restore", {});
log("restore", r);
log("report_violation", await call("report_violation", { rule: "R1", note: "p-retry added to dependencies" }));
log("restore R1", (await call("restore", { ids: ["R1"] })).text);
const l = await call("ledger");
log("ledger states", l.rules.map((x) => `${x.id}=${x.state}`).join(" "));
log("compactions", l.compactions.map(({ kept, weak, lost, restored }) => ({ kept, weak, lost, restored })));
const core = await call("city", { folder: "lib/core" });
log("city lib/core", { building: core.building, files: core.files.length, links: core.links.slice(0, 4), rules: core.rules.map((x) => x.id) });
console.log(`\nledger file: ${ledger}`);
await client.close();
