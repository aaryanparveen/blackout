/*
 * O2, the install card (on How to use, else How it works): the real commands, each with a copy
 * button, and the hooks the Kiro hook file adds. Blackout is not on npm, so everything installs from
 * this repo's blackout/ folder. The hook list is read from blackout/kiro-power/hooks/blackout.json itself, so it stays true
 * when the hook file changes.
 */
import "./install.css";
import hookFile from "../../../blackout/kiro-power/hooks/blackout.json";

const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const code = (s) => el("code", null, s);

/** Kiro's trigger names, as the rest of the page says them. */
const TRIGGER = {
  UserPromptSubmit: "Prompt Submit", PromptSubmit: "Prompt Submit", PostToolUse: "Post Tool Use", PreToolUse: "Pre Tool Use",
  PostFileSave: "File Save", PreCompact: "Pre Compaction", PostCompact: "Post Compaction", Stop: "Agent Stop",
};

/** "Post Compaction: check the summary (…), restore …. Verify …" → "check the summary (…), restore …" */
function what(desc = "") {
  const body = desc.replace(/^[^:]{1,40}:\s*/, "");
  const first = body.match(/^.*?\.(?=\s|$)/)?.[0] ?? body;
  const out = first.replace(/\.$/, "");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

let copyTimer = 0;
function copyBlock(lines, label) {
  const text = lines.join("\n");
  const pre = el("pre", "inst__code", el("code", null, text));
  const btn = el("button", "inst__copy", "Copy");
  btn.type = "button";
  btn.setAttribute("aria-label", `Copy: ${label}`);
  btn.addEventListener("click", async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // no clipboard permission: select the text so Ctrl+C takes it
      const r = document.createRange();
      r.selectNodeContents(pre);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
    btn.textContent = ok ? "Copied" : "Selected";
    btn.dataset.done = "true";
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      btn.textContent = "Copy";
      delete btn.dataset.done;
    }, 1600);
  });
  return el("div", "inst__block", pre, btn);
}

export function create(ctx) {
  // the How to use page (CONTRACTS 2g) when it exists, else How it works
  const use = ctx.page("use");
  const page = use ?? ctx.page("how");
  const inner = page?.querySelector(".page__inner") ?? page;
  if (!inner) return null;

  const hooks = (hookFile?.hooks ?? []).filter((h) => h.enabled !== false && h.action?.command);
  const steps = [
    {
      title: "The CLI and MCP server",
      note: ["Node 20 or later. This puts ", code("blackout"), " on your PATH (or run it with ", code("npx -y blackout-ledger"), ")."],
      blocks: [[["npm install -g blackout-ledger"], "install the CLI"]],
    },
    {
      title: "Any MCP client",
      note: ["A stdio server that runs the package. Its tools describe themselves, and the server tells the agent the workflow."],
      blocks: [[["npx -y blackout-ledger mcp"], "the MCP server's command"]],
    },
    {
      title: "Kiro power",
      note: ["The MCP server and steering from ", code("blackout/kiro-power/"), ". Run in your project's root; ", code("path/to/blackout"), " is this repo's ", code("blackout/"), " folder. ", code("cp -n"), " never overwrites an ", code("mcp.json"), " you already have: merge its ", code("blackout"), " entry instead."],
      blocks: [[[
        "mkdir -p .kiro/settings .kiro/steering",
        "cp -n path/to/blackout/kiro-power/mcp.json .kiro/settings/",
        "cp path/to/blackout/kiro-power/steering/blackout.md .kiro/steering/",
      ], "add the Kiro power's MCP server and steering"]],
    },
    {
      title: "Kiro hooks",
      note: [`The hook file adds ${hooks.length} hooks, each running `, code("blackout hook <event>"), ". Run in your project's root:"],
      blocks: [[["mkdir -p .kiro/hooks", "cp path/to/blackout/kiro-power/hooks/blackout.json .kiro/hooks/"], "add the Kiro hooks"]],
      after: el("dl", "inst__hooks", hooks.map((h) => el("div", null,
        el("dt", null, el("span", null, TRIGGER[h.trigger] ?? h.trigger), " ", code(h.action.command)),
        el("dd", null, what(h.description))))),
    },
  ];

  const section = el("section", "inst",
    el("h3", null, "Install it"),
    el("ol", "inst__steps", steps.map((s, i) => el("li", "inst__step",
      el("div", "inst__what", el("span", "inst__n", String(i + 1)), el("p", "inst__title", s.title)),
      el("div", "inst__how", el("p", "inst__note", s.note), s.blocks.map(([lines, label]) => copyBlock(lines, label)), s.after ?? null)))),
    el("p", "read__note", "Parts of the hook file are assumptions about Kiro's hook format, listed in ", code("blackout/kiro-power/POWER.md"), ". Check them against your Kiro version."));
  section.querySelector("h3").id = "inst-title";
  section.setAttribute("aria-labelledby", "inst-title");

  // How to use: in its install slot if it has one, else before its first section heading, else at the end
  if (use) {
    const slot = use.querySelector("[data-slot='install'], #use-install");
    const first = inner.querySelector(":scope > h3");
    section.querySelector("h3").textContent = "Install and connect";
    if (slot) slot.replaceChildren(section); // the page's stand-in steps make way for the card
    else if (first) inner.insertBefore(section, first);
    else inner.append(section);
    return {};
  }
  // How it works: after "What it is made of" and its note; else before the comparison, else before the footnote
  const made = [...inner.querySelectorAll("h3")].find((h) => /made of/i.test(h.textContent));
  let after = made?.nextElementSibling;
  while (after && after.nextElementSibling && after.nextElementSibling.tagName !== "H3") after = after.nextElementSibling;
  if (made && after) after.after(section);
  else {
    const anchor = [...inner.querySelectorAll("h3")].find((h) => /graphify/i.test(h.textContent)) ?? inner.querySelector(".page__foot");
    anchor ? inner.insertBefore(section, anchor) : inner.append(section);
  }
  return {};
}
