#!/usr/bin/env node
/*
 * A full run of Blackout on a repo, through the real MCP server over stdio, scripted.
 *
 *   node blackout/scripts/full-run.mjs --repo <dir> --plan <plan.json> [--out <transcript.jsonl>] [--log <log.txt>]
 *
 * It starts `blackout mcp --repo <dir>` the way an MCP client does, then calls the tools the plan lists,
 * in order, and writes every request and response as one JSON line (the transcript) and a short
 * readable log. The plan is { "steps": [{ "tool": "remember", "args": { ... }, "note": "why" }, ...] }.
 * A record_audit step without a `hash` takes the folder's hash from the last audit_plan reply.
 * The repo is only read (and its .blackout/ written); nothing in it is run.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const repo = arg("repo");
const planFile = arg("plan");
if (!repo || !planFile) {
  console.error("usage: full-run.mjs --repo <dir> --plan <plan.json> [--out transcript.jsonl] [--log log.txt]");
  process.exit(2);
}
const out = resolve(arg("out", "transcript.jsonl"));
const log = resolve(arg("log", "run.log"));
writeFileSync(out, "");
writeFileSync(log, "");
const plan = JSON.parse(readFileSync(planFile, "utf8"));
const say = (s) => {
  appendFileSync(log, s + "\n");
  process.stdout.write(s + "\n");
};

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, "..", "bin", "blackout.mjs"), "mcp", "--repo", resolve(repo)],
  stderr: "pipe",
});
const client = new Client({ name: "blackout-full-run", version: "0.1.0" });
await client.connect(transport);
const info = client.getServerVersion();
say(`connected: ${info?.name} ${info?.version}`);
const { tools } = await client.listTools();
say(`tools: ${tools.length} (${tools.map((t) => t.name).join(", ")})`);
appendFileSync(out, JSON.stringify({ t: new Date().toISOString(), kind: "tools/list", tools: tools.map((t) => t.name) }) + "\n");

const hashes = new Map();
const short = (v, n = 220) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + "…" : s;
};
for (const [i, step] of plan.steps.entries()) {
  const args = { ...(step.args ?? {}) };
  if (step.tool === "record_audit" && !args.hash && hashes.has(args.folder)) args.hash = hashes.get(args.folder);
  const t0 = Date.now();
  const res = await client.callTool({ name: step.tool, arguments: args });
  const ms = Date.now() - t0;
  const text = res.content?.map((c) => c.text ?? "").join("\n") ?? "";
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {}
  if (step.tool === "audit_plan" && body) for (const f of body.batch ?? body.folders ?? []) if (f.hash) hashes.set(f.folder ?? f.path, f.hash);
  appendFileSync(out, JSON.stringify({ t: new Date().toISOString(), step: i + 1, tool: step.tool, note: step.note, args, ms, isError: !!res.isError, result: body }) + "\n");
  say(`${String(i + 1).padStart(2)}. ${step.tool}${step.note ? ` (${step.note})` : ""} ${res.isError ? "ERROR " : ""}${ms} ms\n    ${short(body)}`);
}
await client.close();
say("done");
