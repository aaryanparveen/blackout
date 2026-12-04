// blackout hook <event>: the Kiro hook handlers. Each reads the hook event JSON on stdin.
// Exit code is always 0 (a non-zero exit from a Prompt Submit or Pre Tool Use hook blocks the agent,
// and exit 2 from Pre Compaction cancels the compaction; Blackout must never do either).
// On exit 0, Kiro adds a command hook's stdout to the agent's context, so what we print is what Kiro hears.
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { check, confirmSeen, loadCity, readLedger, remember, restore, rulesFor, touch, updateLedger } from "./ledger.mjs";
import { recordRestatements, restated, restateNotice } from "./restate.mjs";
import { groupedLines } from "./trust.mjs";
import { ruleSentences } from "./text.mjs";
import { forecast } from "./forecast.mjs";
import { applyPromotion, planPromotion } from "./promote.mjs";
import { repoRelative } from "./util.mjs";
import { formatStale, markStale, scopeRules } from "./audit.mjs";
import { autoMap } from "./grow.mjs";

const EVENTS = {
  promptsubmit: "prompt-submit", userpromptsubmit: "prompt-submit",
  posttooluse: "post-tool-use",
  precompact: "pre-compaction", precompaction: "pre-compaction",
  postcompact: "post-compaction", postcompaction: "post-compaction",
  stop: "agent-stop", agentstop: "agent-stop",
  sessionstart: "session-start", agentspawn: "session-start",
  // Kiro's File Save / Create / Delete triggers (agent edits): flag the audits of changed folders as stale
  postfilesave: "file-saved", filesave: "file-saved", filesaved: "file-saved", fileedited: "file-saved",
  postfilecreate: "file-saved", filecreate: "file-saved", filecreated: "file-saved",
  postfiledelete: "file-saved", filedelete: "file-saved", filedeleted: "file-saved",
};

/** Flag audited folders whose files changed (each once) and say so. "" when nothing is new or nothing is audited. */
function staleNote(p, files) {
  if (!p.notes || !existsSync(p.notes) || !existsSync(p.city)) return "";
  let city;
  try {
    city = loadCity(p, { write: false });
  } catch {
    return "";
  }
  return formatStale(markStale(p.repo, p.notes, city, files));
}

/** The rules that matter now: every user and agent rule, and audit facts only for the folders in context. */
function inScope(p, l) {
  let city = null;
  try {
    if (existsSync(p.city)) city = loadCity(p, { write: false });
  } catch {}
  return scopeRules(l.rules, city, l.context);
}
export const normEvent = (e) => EVENTS[String(e ?? "").toLowerCase().replace(/[^a-z]/g, "")] ?? null;

function parsePayload(raw) {
  const t = String(raw ?? "").trim();
  if (!t) return {};
  try {
    const j = JSON.parse(t);
    return j && typeof j === "object" ? j : { text: String(j) };
  } catch {
    return { text: t };
  }
}

/** Every string under keys that name files, plus any string that is an existing path in the repo. */
function filesIn(obj, repo, out = new Set(), key = "") {
  if (obj == null) return out;
  if (typeof obj === "string") {
    const looksPath = /(^|_|\b)(path|paths|file|files|filename|filepath|file_path|target|target_file|uri|dir|directory)$/i.test(key);
    const s = obj.trim();
    if (!s || s.length > 400 || s.includes("\n")) return out;
    const abs = isAbsolute(s) || /^[A-Za-z]:[\\/]/.test(s) ? s : join(repo, s);
    let isFile = false;
    try {
      isFile = existsSync(abs) && statSync(abs).isFile();
    } catch {}
    if (isFile || (looksPath && /[\\/]|\.\w{1,6}$/.test(s))) {
      const rel = repoRelative(repo, s);
      if (rel && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel)) out.add(rel);
    }
    return out;
  }
  if (Array.isArray(obj)) for (const v of obj) filesIn(v, repo, out, key);
  else if (typeof obj === "object") for (const [k, v] of Object.entries(obj)) filesIn(v, repo, out, k);
  return out;
}

/**
 * The compaction summary an agent wrote into the session's transcript (a JSONL file): the last message
 * marked isCompactSummary. Only the file's tail is read. "" when there is none.
 */
export function compactSummaryFrom(file) {
  if (!file || typeof file !== "string" || !existsSync(file)) return "";
  let text;
  try {
    const size = statSync(file).size, cap = 8 << 20;
    const buf = readFileSync(file);
    text = (size > cap ? buf.subarray(size - cap) : buf).toString("utf8");
  } catch {
    return "";
  }
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes("isCompactSummary")) continue;
    try {
      const e = JSON.parse(lines[i]);
      if (!e?.isCompactSummary) continue;
      const c = e.message?.content;
      const s = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (typeof x === "string" ? x : x?.text ?? "")).join("\n") : "";
      if (s.trim()) return s;
    } catch {}
  }
  return "";
}

/** Handle one hook event. Resolves to the text to print on stdout. */
export async function handleHook(p, event, raw, env = process.env) {
  const j = parsePayload(raw);
  // the event from the command line, else the one the payload names (hook_event_name in the JSON)
  let kind = normEvent(event) ?? (event ? null : normEvent(j.hook_event_name ?? j.hookEventName));
  if (!kind) throw new Error(`unknown hook event "${event ?? j.hook_event_name ?? ""}" (prompt-submit, post-tool-use, pre-compaction, post-compaction, agent-stop, session-start, file-saved)`);
  // some agents start a new session after compacting one, with the summary in the transcript: check it
  if (kind === "session-start" && j.source === "compact") {
    const summary = compactSummaryFrom(j.transcript_path ?? j.transcriptPath);
    if (summary) {
      j.summary = summary;
      kind = "post-compaction";
    }
  }

  if (kind === "prompt-submit") {
    // Kiro gives the prompt as USER_PROMPT for command actions; CLI payloads may carry it in JSON
    const prompt = j.prompt ?? j.user_prompt ?? j.userPrompt ?? env.USER_PROMPT ?? j.text ?? "";
    // rules a model filed become the user's once the user says them
    const seen = confirmSeen(p, prompt);
    const out = [];
    if (seen.length) out.push(`Blackout: the user's message confirms ${seen.join(", ")}, filed earlier by the agent; ${seen.length === 1 ? "it is now the user's rule" : "they are now the user's rules"}.`);
    // the user saying an earlier rule again: a loss no compaction check recorded (restate.mjs)
    if (env.BLACKOUT_RESTATE !== "0") {
      const again = restated(prompt, readLedger(p.ledger), { exclude: seen });
      if (again.restated.length) {
        updateLedger(p.ledger, (l) => recordRestatements(l, again));
        out.push(restateNotice(again, readLedger(p.ledger)));
      }
    }
    if (env.BLACKOUT_CAPTURE === "0") return out.join("\n");
    const filed = [];
    for (const s of ruleSentences(prompt)) {
      const r = remember(p, { text: s, source: "hook:prompt-submit" });
      if (!r.duplicate) filed.push(r);
    }
    if (filed.length) out.push(
      `Blackout filed ${filed.length === 1 ? "this rule" : "these rules"} from your message (no need to call remember for ${filed.length === 1 ? "it" : "them"}):`,
      ...filed.map((r) => `- ${r.id} (${r.folder}): ${r.text}`),
    );
    return out.join("\n");
  }

  if (kind === "post-tool-use") {
    const files = [...filesIn(j.tool_input ?? j.toolInput ?? {}, p.repo), ...filesIn(j.tool_response ?? j.toolResponse ?? {}, p.repo)];
    if (!files.length) return "";
    touch(p, { files });
    // a file in a folder the map does not have yet (created since, below a building): map it, and say so
    const grown = (await autoMap(p, files)).text;
    // a tool that may have changed files: say once when a folder's audit went stale (reads hash nothing)
    const tool = String(j.tool_name ?? j.toolName ?? "");
    if (/read|list|search|grep|glob|view|fetch/i.test(tool)) return grown;
    return [grown, staleNote(p, files)].filter(Boolean).join("\n");
  }

  if (kind === "file-saved") {
    const files = [...filesIn(j, p.repo)];
    return staleNote(p, files.length ? files : null);
  }

  if (kind === "pre-compaction") {
    const l = readLedger(p.ledger);
    const live = inScope(p, l).filter((r) => r.state !== "lost");
    if (!live.length) return "";
    // the rules summaries most often drop or paraphrase go first
    const risky = new Set(forecast(l).atRisk);
    const ordered = [...live].sort((a, b) => (risky.has(b.id) ? 1 : 0) - (risky.has(a.id) ? 1 : 0));
    const head = "Blackout: the conversation is about to be compacted. Keep these rules word for word in the summary" +
      (risky.size ? " (in each group, the kind summaries most often drop or paraphrase come first)" : "") + ":";
    const lines = groupedLines(ordered, head);
    // no rule from the user: still say what to keep, without calling any of it the user's
    return (lines[0] === head ? lines : ["Blackout: the conversation is about to be compacted. Keep these word for word in the summary, with their labels:", ...lines]).join("\n");
  }

  if (kind === "post-compaction") {
    let summary = "";
    const sp = j.summary_path ?? j.summaryPath;
    if (sp && existsSync(sp)) summary = readFileSync(sp, "utf8");
    else summary = j.summary ?? j.text ?? "";
    if (!summary.trim()) return "";
    const l = readLedger(p.ledger);
    if (!l.rules.length) return "";
    const c = check(p, { summary });
    if (!c.weak.length && !c.lost.length) return `Blackout: compaction kept all ${c.kept.length} rules.`;
    const r = restore(p, { ids: [...c.weak, ...c.lost] });
    // opt-in: writing steering mid-session is the developer's call (BLACKOUT_PROMOTE=1)
    if (env.BLACKOUT_PROMOTE === "1") {
      // only rules the user gave or confirmed, only folders in the city
      let city = null;
      try {
        city = loadCity(p, { write: false });
      } catch {}
      const res = applyPromotion(planPromotion(readLedger(p.ledger), { city }), p.repo, { write: true });
      if (res.written.length) return `${r.text}\nBlackout promoted ${Object.keys(res.promoted).join(", ")} to Kiro steering (${res.written.join(", ")}).`;
    }
    return r.text;
  }

  if (kind === "agent-stop") {
    const l = readLedger(p.ledger);
    if (!l.rules.length) return "";
    let city;
    try {
      city = loadCity(p);
    } catch {}
    const scope = city && l.context.length ? rulesFor(l, city, l.context) : l.rules;
    const list = (scope.length ? scope : l.rules).filter((r) => r.state !== "broken");
    if (!list.length) return "";
    const head = "Blackout: before you finish, check your changes against these rules. If one is broken, call report_violation (or `blackout violation <id> \"<what happened>\"`) and fix it:";
    const lines = groupedLines(list, head);
    return (lines[0] === head ? lines : ["Blackout: before you finish, check your changes against these notes (none of them is a rule the user gave):", ...lines]).join("\n");
  }

  if (kind === "session-start") {
    const l = readLedger(p.ledger);
    const live = inScope(p, l).filter((r) => r.state !== "lost");
    if (!live.length) return "";
    const head = "Blackout ledger: the user's rules in force for this repo:";
    const lines = groupedLines(live, head);
    return (lines[0] === head ? lines : ["Blackout ledger: no rule from the user yet. Notes on file:", ...lines]).join("\n");
  }
  return "";
}
