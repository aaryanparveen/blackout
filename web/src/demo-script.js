/*
 * The demo: one scripted Kiro session in a real codebase (axios: the city is built from its code; the
 * Story never names it, so it reads as any codebase).
 * Every beat is a plain event; the player folds all events up to time t into one state,
 * so seeking anywhere is just "replay the reducer".
 *
 * Three voices, never saying the same thing:
 *   say   who speaks, in the band under the picture: You (a prompt), Kiro (what it does),
 *         Blackout (a hook firing), the Summary (what the compaction kept).
 *   card  a line in the middle of the picture (features/story-film.js): in the prologue, why this
 *         matters and what the city is; at the end, that the next city could be yours.
 *   note  a small paper note pinned to a corner of the picture (features/story-notes.js) that says
 *         what the beat is doing. Before the action, a few notes set the scene. A note comes down
 *         when its time is up or the shot changes; `at` is the corner the shot leaves free.
 *
 * Pacing: the script is a list of beats, each a shot held for `len` seconds, so re-timing is a
 * matter of lengths. A cut is a 0.6-0.9 s move; a note goes up once the camera has landed and stays
 * long enough to read (noteHold), a line stays up at least holdFor (demo.js). Shots alternate
 * one against the next: flat telephoto elevations against a worm's-eye, a high angle, a
 * one-point down the street and a three-quarter.
 *
 * Building keys are folder paths (CONTRACTS.md): state.open["lib/core"], state.files
 * ["lib/core/Axios.js"], state.links ["lib/core-lib/helpers"], state.ghost.folder "lib".
 */

const set = (key) => (s, k, v) => (s[key] = { ...s[key], [k]: v });
const rule = set("rules");
const file = set("files");
const open = set("open");

/** How long a note stays up: about 3.7 words a second, after a second to find it. */
export const noteHold = (text = "") => Math.min(7, Math.max(3.6, 1 + 0.27 * text.split(/\s+/).filter(Boolean).length));

export const EVENTS = [];
export const CHAPTERS = [];
let T = 0;
/** A chapter starts at the next beat. */
const chapter = (id, label) => CHAPTERS.push({ id, label, t: +T.toFixed(2) });
/** A beat: an event now, more events `dt` seconds into it, then `len` seconds until the next beat. */
function beat(len, e, ...later) {
  EVENTS.push({ t: +T.toFixed(2), ...e });
  // in time order: stateAt stops at the first event past t
  for (const [dt, x] of [...later].sort((a, b) => a[0] - b[0])) EVENTS.push({ t: +(T + dt).toFixed(2), ...x });
  T += len;
}
/** A note `dt` seconds into a beat, once the cut has landed. */
const note = (dt, at, head, label, text) => [dt, { note: { at, head, label, text } }];

// ── the prologue: a still, letterboxed street, and what this all is (features/story-film.js) ──
// A card is a line in the middle of the picture: a headline and a sentence under it. Each stays up
// long enough to read; a click on the picture moves on to the next.
const cardHold = (big, small) => Math.min(6.4, Math.max(3.4, 0.9 + 0.19 * `${big} ${small}`.split(/\s+/).length));
/** A scene of the prologue: one shot, its cards one after another from `lead`, then `tail` seconds more. */
function scene(shot, lead, tail, cards, f, ...later) {
  const out = [...later];
  let dt = lead;
  for (const [big, small] of cards) {
    out.push([dt, { card: { big, small } }]);
    dt += cardHold(big, small);
  }
  beat(dt + tail, { shot, do: (s) => { s.bars = true; s.kiro = false; f?.(s); } }, ...out);
}
chapter("prologue", "Why");
// The crossing is home: the prologue cuts away to show something and comes back. Three Kiro ghosts
// carry on in the background there, never mentioned (features/story-film.js): they wander in, one
// bumps into a post and goes round it, they look at you once, and one comes up to inspect the camera
// until its sheet covers the lens, which is the cut to the clock.
scene("prologue", 0.8, 2.4, [
  ["How many times has your agent compacted on you?", "You're an hour in. Then the chat gets squashed into a summary, and the agent is re-reading files and asking things you already told it."],
]);
// the ghost backs off the lens and there is the clock down the street, its hands racing to midnight
scene("clock-close", 1.8, 0.3, [
  ["Long chats wear a model down.", "Its attention sinks into the first few tokens and the middle blurs. So it compacts, and everything it knew gets squeezed into one short summary."],
], (s) => (s.meter = 52), [1.5, { do: (s) => (s.meter = 62) }], [3, { do: (s) => (s.meter = 71) }], [4.5, { do: (s) => (s.meter = 79) }], [6, { do: (s) => (s.meter = 85) }]);
// a slow glide back to the crossing (the ghost backs off the lens, they turn to look up at the city)
scene("prologue", 2.0, 0.4, [
  ["Your rules are the first thing to go.", "\u201cNo new dependencies.\u201d \u201cRetries off by default.\u201d Whatever the summary drops, the agent stops following. Nobody tells you."],
  ["So we built Blackout.", "An MCP server that keeps what your agent knows outside the chat, where a compaction can't reach it."],
], (s) => (s.meter = 18));
// up over the city and a look at the sky, where the code's graph is drawn: a star for every folder,
// coloured by its part of the repo, a line for every import (features/story-film.js)
scene("skygraph", 2.8, 0.2, [
  ["It turns your code into a graph.", "Every folder is a star, coloured by its part of the repo; every import is a line. Your rules are stored on the folders they govern, in a ledger."],
]);
// then down to the city: each star sinks into its building
scene("skyline", 2.6, 0.4, [
  ["Then it draws the graph as a city.", "Folders are buildings, their files sit on the roofs, and imports are the wires strung between them. A lit room is one of your rules."],
]);
// gliding back down to the crossing (the ghosts wave, and float off over the rooftops)
scene("prologue", 2.2, 0.8, [
  ["The agent asks the graph instead of re-reading.", "What a folder holds, what it imports, which rules apply. Building Blackout this way, our own agent used 31% fewer tokens."],
  ["This could be your codebase.", "Point Blackout at any repo and it builds the same graph and the same city, live, while your agent works. Here's one night of it."],
]);

// The session, as a night in the city. Each act opens with a line in the middle of the picture
// (a card); then the action, with what people say as subtitles and, where it helps, a note in the
// corner the shot leaves free. The hours are the clock's: the agent's memory filling toward midnight.
const card = (dt, big, small) => [dt, { card: { big, small } }];

// ── 9 PM: the job ─────────────────────────────────────────────────────────
chapter("setup", "9 PM");
beat(7.4, { shot: "crane", do: (s) => { s.kiro = false; s.bars = false; } },
  card(0.9, "9 PM. The agent gets a job.", "You ask Kiro to add retries to an HTTP library: when a request fails, try again, and wait a little longer each time."),
  [1.4, { say: { who: "You", text: "Add retries with exponential backoff." } }]);
// the street ghosts carry each file Kiro opens to its building (features/streetlife.js)
beat(7.8, { shot: "street", do: (s) => { file(s, "lib/core/Axios.js", true); s.car = "lib/core"; s.meter = 24; } },
  card(0.8, "The ghosts are Kiro at work.", "Each one carries a file it's reading back to its folder. Blackout marks every file the agent has open, and each one costs a little memory."),
  [2.6, { do: (s) => { file(s, "lib/core/dispatchRequest.js", true); s.meter = 28; } }],
  [4.6, { do: (s) => { file(s, "lib/defaults/index.js", true); s.meter = 31; } }]);
beat(6.6, { shot: "clock", do: (s) => (s.meter = 33) },
  note(0.8, "tl", "THE CLOCK", "33% full", "The agent's memory, as a clock. Every file moves the hands. When they meet at midnight, it compacts."));

// ── 10 PM: your rules, each filed on the folder it governs ──────────────────
chapter("rules", "10 PM");
beat(6.8, { shot: "worm" },
  card(0.6, "10 PM. You lay down the rules.", "Six of them, as it goes. Blackout files each one on the folder it's about, in your exact words, and a room lights up there."));
beat(6.2, { shot: "facade:lib", do: (s) => open(s, "lib", true), say: { who: "You", text: "No new runtime dependencies." } },
  [0.6, { do: (s) => rule(s, "R1", "lit") }],
  note(1.0, "tl", "R1", "the root folder", "A rule about the whole library goes on its root folder. One lit window."));
beat(8.6, { shot: "facade:lib/core", do: (s) => open(s, "lib/core", true), say: { who: "You", text: "create() options stay backward compatible." } },
  [0.6, { do: (s) => rule(s, "R2", "lit") }],
  [4.3, { say: { who: "You", text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE." } }],
  [4.9, { do: (s) => rule(s, "R3", "lit") }],
  note(1.0, "tl", "CORE", "15 files", "The folder where every request starts. Rules about requests land here."));
beat(6.6, { shot: "room:R4", say: { who: "You", text: "Every failure is an error with a code." } },
  [0.6, { do: (s) => rule(s, "R4", "lit") }],
  note(0.9, "tl", "R4", "inside", "Step inside: there it is, pinned to the wall word for word. This is what Blackout guards."));
beat(6.6, { shot: "facade:lib/adapters", do: (s) => open(s, "lib/adapters", true), say: { who: "You", text: "http, xhr and fetch must retry the same way." } },
  [0.6, { do: (s) => rule(s, "R5", "lit") }],
  note(0.9, "tl", "R5", "adapters", "How requests leave the machine: one file for servers, two for browsers. One rule for all three."));
beat(6.0, { shot: "facade:lib/defaults", do: (s) => open(s, "lib/defaults", true), say: { who: "You", text: "Retries are off by default." } },
  [0.6, { do: (s) => rule(s, "R6", "lit") }],
  note(0.9, "tl", "R6", "defaults", "Six rules, six lit rooms, each on the node of the graph it governs."));

// ── 11 PM: the work: files read, imports followed, the clock racing ─────────
chapter("work", "11 PM");
beat(7.6, { shot: "crane", say: { who: "Kiro", text: "Reading dispatchRequest.js, Axios.js and the three adapters." },
  do: (s) => { file(s, "lib/core/dispatchRequest.js", true); file(s, "lib/core/Axios.js", true); s.links = ["lib/core-lib/helpers", "lib/adapters-lib/core"]; s.car = "lib/core"; s.meter = 48; } },
  card(0.7, "11 PM. The agent reads.", "It follows the imports from file to file, and each one lights up as a wire between two buildings: an edge in the graph."));
beat(6.4, { shot: "roof:lib/adapters",
  do: (s) => { file(s, "lib/adapters/http.js", true); file(s, "lib/adapters/fetch.js", true); file(s, "lib/adapters/xhr.js", true); s.links = ["lib/adapters-lib/helpers", "lib/adapters-lib/core"]; s.car = "lib/adapters"; s.meter = 71; } },
  note(0.8, "tl", "ROOFS", "71% full", "Every file it has open lights a roof. That is its working memory, and it is nearly full."));
beat(5.0, { shot: "clock-street", say: { who: "Kiro", text: "Plan: wrap the request in a retry loop with backoff." }, do: (s) => { s.links = ["lib/core-lib/helpers"]; s.meter = 79; } },
  note(0.8, "tr", "NEARLY", "79% full", "At 85% the chat gets squashed into a summary, ready or not."));

// ── midnight: the forecast on the clock, then it strikes ────────────────────
chapter("compact", "Midnight");
beat(5.8, { shot: "clock", say: { who: "Blackout", hook: "Post Tool Use", text: "84% of the context. If Kiro compacted now, R3 and R5 would most likely be lost." },
  do: (s) => { s.meter = 84; s.atRisk = ["R3", "R5"]; } }); // what blackout/src/forecast.mjs says for this ledger (pinned by a test)
// the hands meet at twelve and the bell tolls, seen from the foot of the post; the ghosts scatter
beat(6.4, { shot: "clock-worm", say: { who: "Blackout", hook: "Pre Compaction", text: "The agent is compacting the conversation. Ledger saved." },
  do: (s) => { s.night = true; s.blackout = true; s.day = 1; s.links = []; s.files = {}; s.car = "home"; } },
  card(0.9, "Midnight.", "Once, everything the agent knew would have shrunk to one paragraph. Now the graph keeps every folder, import and rule, outside the chat."));
beat(2.4, { shot: "moon" });
beat(7.4, { shot: "facade:lib/core", say: { who: "Summary", text: "Adding retries with backoff. create() stays compatible. Failures are errors with codes. Retries default to 0. Keep dependencies minimal." },
  do: (s) => (s.meter = 22) },
  note(0.8, "tl", "SUMMARY", "22% full", "This is what the chat kept. The graph kept the rest. Read it closely: two rules are missing."));
// the red word only lines up from the moon's key view
beat(4.2, { shot: "moon", say: { who: "Blackout", hook: "Post Compaction", text: "R3 and R5 were dropped. R1 survived only as a paraphrase." },
  do: (s) => {
    s.forgotten = true;
    // the compaction as the ledger records it (features/graveyard.js, moons.js read it)
    s.compactions = [{ kept: ["R2", "R4", "R6"], weak: ["R1"], lost: ["R3", "R5"], restored: [] }];
  } });

// ── 12:05: what was lost, and only that, put back ───────────────────────────
chapter("restore", "12:05 AM");
beat(6.4, { shot: "overhead", do: (s) => { s.blackout = false; s.rules = { ...s.rules, R1: "weak", R3: "lost", R5: "lost" }; } },
  [1.0, { do: (s) => (s.forgotten = false) }],
  card(0.8, "12:05. Blackout reads the summary.", "It holds it up against the ledger, rule by rule. Two rules are gone. One came back vague."));
beat(6.4, { shot: "room-floor:R3" },
  note(0.8, "tl", "LOST", "R3  R5", "R3's notice is off the wall, and so is R5's. The agent has no idea they're gone."));
beat(6.2, { shot: "facade:lib/core", say: { who: "Blackout", hook: "Post Compaction", text: "R3 and R5 put back, word for word." } },
  [0.6, { do: (s) => {
    s.rules = { ...s.rules, R3: "restored", R5: "restored" };
    s.compactions = s.compactions.map((c, i) => (i === s.compactions.length - 1 ? { ...c, restored: ["R3", "R5"] } : c));
  } }],
  note(0.9, "tl", "RESTORED", "R3  R5", "Only those two go back. Nothing else is re-sent, and the ghosts come home."));
// the graph instead of a re-read: the agent asks Blackout about a folder (MCP folder_info)
beat(8.4, { shot: "crane", say: { who: "Kiro", hook: "folder_info", text: "What's in the core folder again?" },
  do: (s) => { s.links = ["lib/core-lib/helpers", "lib/adapters-lib/core"]; s.meter = 24; } },
  card(0.7, "No re-reading.", "Instead of opening every file again, the agent asks the graph: what a folder holds, what it imports, what imports it, and which rules live there."),
  [4.0, { say: { who: "Blackout", text: "15 files, the request pipeline. Imports helpers and defaults; the root and the adapters import it. Rules here: R2, R3, R4." } }]);
beat(5.0, { shot: "diag", say: { who: "Kiro", text: "POST isn't idempotent, so it never retries." } },
  note(0.8, "tr", "R3", "followed", "R3 is back in the agent's memory, and it follows it again."));

// ── 1 AM: the vague rule gets broken ───────────────────────────────────────
chapter("drift", "1 AM");
beat(7.2, { shot: "facade:lib", say: { who: "Kiro", text: "$ npm install p-retry" }, do: (s) => { s.car = "lib"; s.meter = 31; s.links = []; } },
  card(0.8, "1 AM. The vague one.", "R1 only survived as \u201ckeep dependencies minimal\u201d. To the agent, one small package sounds minimal."));
beat(6.4, { shot: "room:R1", say: { who: "Blackout", hook: "Agent Stop", text: "R1 broken: a new runtime dependency." },
  do: (s) => { rule(s, "R1", "broken"); s.ghost = { folder: "lib", rule: "R1" }; s.violations = [{ rule: "R1", note: "p-retry added to dependencies" }]; } },
  note(0.8, "tr", "CAUGHT", "Agent Stop", "Blackout checks every turn against your rules. A ghost moves into the broken one."));

// ── caught, and put right ─────────────────────────────────────────────────
chapter("caught", "Caught");
beat(3.8, { shot: "street", say: { who: "Blackout", hook: "Agent Stop", text: "R1 restated to the agent, word for word." } });
beat(4.8, { shot: "roof:lib/helpers", say: { who: "Kiro", text: "Removed p-retry. Wrote helpers/retry.js instead." },
  do: (s) => {
    s.ghost = null;
    rule(s, "R1", "restored");
    s.night = false;
    s.newFiles = { "lib/helpers/retry.js": true };
    file(s, "lib/helpers/retry.js", true);
    s.links = ["lib/core-lib/helpers"];
    s.car = "lib/helpers";
  } });
beat(8.4, { shot: "crane", say: { who: "Blackout", text: "1 compaction. 2 rules restored. 1 violation caught." }, do: (s) => (s.done = true) },
  card(1.4, "Your codebase is next.", "Blackout is an MCP server and a Kiro power. Point it at your repo, and walk the graph of your own code while your agent works."));

export const DURATION = +T.toFixed(2);
/** The Story's length in words, for the intro ("A scripted session on a real codebase, …"). */
export const LENGTH = `about ${["a minute", "a minute", "two minutes", "three minutes", "four minutes", "five minutes"][Math.min(5, Math.round(DURATION / 60))]}`;

export function initialState() {
  return {
    rules: {}, files: {}, newFiles: {}, open: {}, links: [],
    night: false, blackout: false, forgotten: false, ghost: null,
    meter: 18, car: "home", shot: "title", say: null, note: null, card: null, bars: false, t: 0, chapter: 0, done: false, kiro: false, atRisk: [], day: 0, compactions: [], violations: [],
  };
}

export function stateAt(t) {
  const s = initialState();
  for (const e of EVENTS) {
    if (e.t > t) break;
    if (e.shot && e.shot !== s.shot) s.note = s.card = null; // a note (or a card) never outlives its shot
    if (e.shot) s.shot = e.shot;
    if (e.say) s.say = { ...e.say, t: e.t };
    if (e.note) s.note = { ...e.note, t: e.t, until: e.t + noteHold(e.note.text) };
    if (e.card) s.card = { ...e.card, t: e.t };
    if (e.do) e.do(s);
  }
  if (s.note && t >= s.note.until) s.note = null;
  s.t = t;
  s.chapter = CHAPTERS.reduce((acc, c, i) => (t >= c.t ? i : acc), 0);
  return legacy ? withLegacyKeys(s) : s;
}

// ───────────── until city.js keys its buildings by folder path ─────────────
// shots.js switches this on while `city.buildings` is still a plain object of short keys; the old
// keys are added beside the new ones (lookups ignore keys they do not know), and the ghost is
// pointed at the old key.
const SHORT = { lib: "root", "lib/core": "core", "lib/defaults": "defaults", "lib/adapters": "adapters", "lib/cancel": "cancel", "lib/platform": "platform", "lib/helpers": "helpers", "lib/env": "env" };
const BY_LENGTH = Object.keys(SHORT).sort((a, b) => b.length - a.length);
let legacy = false;
export function useLegacyKeys(on) {
  legacy = !!on;
}
const shortFile = (k) => {
  const p = BY_LENGTH.find((p) => k.startsWith(`${p}/`));
  return p ? `${SHORT[p]}/${k.slice(p.length + 1)}` : k;
};
const shortLink = (l) => {
  for (const a of BY_LENGTH) {
    if (!l.startsWith(`${a}-`)) continue;
    const b = l.slice(a.length + 1);
    if (SHORT[b]) return `${SHORT[a]}-${SHORT[b]}`;
  }
  return l;
};
function withLegacyKeys(s) {
  const mirror = (o, f) => ({ ...o, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v])) });
  s.open = mirror(s.open, (k) => SHORT[k] ?? k);
  s.files = mirror(s.files, shortFile);
  s.newFiles = mirror(s.newFiles, shortFile);
  s.links = [...s.links, ...s.links.map(shortLink)];
  if (s.ghost) s.ghost = { ...s.ghost, folder: SHORT[s.ghost.folder] ?? s.ghost.folder };
  return s;
}
