// The MCP server over stdio, driven by the SDK's client as an agent would.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CITY, tmp } from "./helpers.mjs";

const SERVER = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));

test("MCP: remember, touch, check a summary that drops R3 and R5 and paraphrases R1, restore", async () => {
  const repo = tmp();
  writeFileSync(join(repo, "city.json"), JSON.stringify(CITY));
  const ledgerFile = join(repo, "web", "public", "data", "ledger.json");
  const client = new Client({ name: "blackout-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, BLACKOUT_REPO: repo, BLACKOUT_CITY: join(repo, "city.json"), BLACKOUT_LEDGER: ledgerFile },
    stderr: "pipe",
  }));
  try {
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content?.[0]?.text);
      return JSON.parse(r.content[0].text);
    };
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["audit_plan", "check_compaction", "city", "conflicts", "describe_folder", "fold_candidates", "fold_folder", "folder_info", "forecast", "history", "ledger", "map_folder", "promote", "provenance", "receipt", "record_audit", "remember", "report_violation", "restore", "touch_files", "unfold_folder", "unmap_folder"]);
    for (const t of tools) assert.ok(t.description.length > 60, `${t.name} has a real description`);

    const filed = [];
    for (const args of [
      { text: "No new runtime dependencies." },
      { text: "axios.create() options stay backward compatible.", folder: "lib/core" },
      { text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.", files: ["lib/core/dispatchRequest.js"] },
      { text: "Every failure is an AxiosError with a code." },
      { text: "http, xhr and fetch must retry the same way." },
      { text: "Retries are off by default: retry: 0." },
    ]) filed.push(await call("remember", args));
    assert.deepEqual(filed.map((f) => [f.id, f.folder, f.building]), [
      ["R1", "lib", "building 1"], ["R2", "lib/core", "building 2"], ["R3", "lib/core", "building 2"],
      ["R4", "lib/core", "building 2"], ["R5", "lib/adapters", "building 4"], ["R6", "lib/defaults", "building 3"],
    ]);
    // every write lands in the ledger file the viewer polls
    assert.equal(JSON.parse(readFileSync(ledgerFile, "utf8")).rules.length, 6);

    assert.deepEqual((await call("touch_files", { files: ["lib/core/Axios.js", "lib/adapters/http.js"] })).context, ["lib/core/Axios.js", "lib/adapters/http.js"]);

    const c = await call("check_compaction", { summary: "Adding retries with backoff to axios. create() stays compatible. Failures are AxiosErrors. Retries default to 0. Keep dependencies minimal." });
    assert.deepEqual([c.kept, c.weak, c.lost], [["R2", "R4", "R6"], ["R1"], ["R3", "R5"]]);
    assert.ok(c.restoreText.includes("R5 (lib/adapters): http, xhr and fetch must retry the same way. [filed by the agent, not confirmed by the user]"));
    assert.ok(!c.restoreText.includes("still apply"), "rules the model filed are never called the user's instructions");

    const r = await call("restore", {});
    assert.deepEqual(r.restored, ["R1", "R3", "R5"]);
    const v = await call("report_violation", { rule: "R1", note: "p-retry added to dependencies" });
    assert.equal(v.state, "broken");

    const l = await call("ledger");
    assert.deepEqual(l.rules.map((x) => x.state), ["broken", "lit", "restored", "lit", "restored", "lit"]);
    assert.deepEqual(l.compactions[0].restored, ["R1", "R3", "R5"]);
    const onDisk = JSON.parse(readFileSync(ledgerFile, "utf8"));
    assert.deepEqual(onDisk.violations.map((x) => x.rule), ["R1"]);

    const city = await call("city", {});
    assert.equal(city.buildings.find((b) => b.folder === "lib/core").rules.length, 3);
    const core = await call("city", { folder: "core" });
    assert.equal(core.folder, "lib/core");
    assert.deepEqual(core.links, [{ to: "lib/adapters", imports: 16 }]);

    const bad = await client.callTool({ name: "report_violation", arguments: { rule: "R42", note: "x" } });
    assert.ok(bad.isError);
  } finally {
    await client.close();
  }
});
