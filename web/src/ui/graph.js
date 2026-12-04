import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from "d3-force";
import { PanZoom, s } from "./panzoom.js";
import { el, stateTag, injectCSS } from "./band.js";
import { STATES, TONES, fmt, plural, when, graphSel, isAuditRule } from "./data.js";

/*
 * The Graph: a live knowledge graph of the codebase, graphify-style, with the session on top.
 *   folder   circle, sized by weight (city.json, else lines and import degree), tinted by district;
 *            a dashed gold ring when files of it are in the agent's context
 *   file     a page with a folded corner, sized by lines; on "Files and exports", or zoomed in
 *   symbol   a hexagon, one of the folder's top exports (filled for a class); on expand
 *   rule     a square, filled by its retention state; an inset square when the audit set it
 *   summary  a paper card: what the folder is (the audit, a model note, or the analyzer's line)
 * Edges: imports (width and opacity by count, an arrowhead per direction sized by its count),
 * contains (folder › file › symbol), governs (rule › folder), describes (summary › folder).
 *
 * It moves like Obsidian's graph: one d3-force simulation stays live; drag a node and its
 * neighbours follow through their links, then it settles. Drag empty space to pan, wheel or pinch to
 * zoom toward the pointer, hover a node to light its neighbourhood. Click reads a node in the band,
 * double-click flies to its building. Labels are placed by weight where they fit and hidden where
 * they would pile up, so a graph of hundreds of folders stays legible; zooming in shows more.
 * Behind it: the city's own dusk gone to night, a low red moon, fog, and the folders as a skyline.
 */

const MAX_FILES = 16;
const MAX_SYMBOLS = 10;
// a big repo (CONTRACTS §2h): past PRUNE_AT folders the sheet holds the best-connected (k-core, then
// degree), every folder in play, and the selected folder's closest neighbours; the busiest routes
const PRUNE_AT = 300;
const WELL_CONNECTED = 70;
const NEIGHBOURS = 6;
const MAX_IMPORTS = 160; // only the heaviest routes: a big repo stays readable and light
const ROUTES_IN_PLAY = 3; // and the top few routes of each folder in play
const LIVE_MAX = 600; // past this many nodes the layout settles in slices, not live on screen
const DEEP = 2.1; // zoom, relative to the fitted view, past which every folder shows its files
const PAD = { l: 28, r: 28, t: 30, b: 72 }; // the sheet's edges; the bottom keeps the skyline line and the controls clear
const BUDGET = 160; // ms of layout before the first paint; the live simulation finishes the rest

const folderR = (w) => 7 + 24 * Math.sqrt(w);
const fileR = (lines) => Math.max(3.2, Math.min(8.5, 2.4 + Math.sqrt(lines) * 0.16));
const R = { symbol: 5.6, rule: 6.5, summary: 7 };

const NODE_KEYS = [
  ["folder", "Folder", "size: how much code"],
  ["file", "File", "sized by lines"],
  ["symbol", "Export", "filled: a class"],
  ["rule", "Rule", "mark: what compaction did"],
  ["summary", "Note", "what the folder is"],
];
const EDGE_KEYS = [
  ["imports", "Imports", "thicker: more imports"],
  ["contains", "Contains", "folder to its files"],
  ["governs", "Governs", "a rule to its folder"],
  ["describes", "Describes", "a note to its folder"],
];

// a faint paper grain (the Map's, lightened for the dark), drawn once
const GRAIN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.95 0 0 0 0 0.85 0 0 0 0 0.75 0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23n)'/%3E%3C/svg%3E")`;

const CSS = `
/* the night behind the graph: sky.js's dusk gone dark (#2a0a1f over #04030b, #a3301a at the horizon) */
.graph.kg-night { background: #04030b; overflow: hidden; }
.kg-bg { position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background:
    radial-gradient(ellipse 70% 38% at 74% 100%, rgba(163, 48, 26, 0.34), transparent 70%),
    radial-gradient(ellipse 90% 60% at 30% 0%, rgba(58, 14, 40, 0.55), transparent 70%),
    linear-gradient(180deg, #2a0a1f 0%, #1a0717 38%, #0b0410 72%, #04030b 100%); }
.kg-moon { position: absolute; right: 31%; bottom: 14px; width: 86px; height: 86px; border-radius: 50%;
  background:
    radial-gradient(circle at 36% 34%, rgba(255, 170, 140, 0.35), transparent 42%),
    radial-gradient(circle at 62% 64%, rgba(120, 16, 20, 0.45), transparent 46%),
    radial-gradient(circle at 50% 50%, #ff4a35 0%, #e2301f 58%, #a71d18 100%);
  box-shadow: 0 0 46px 10px rgba(255, 59, 47, 0.22), 0 0 160px 60px rgba(163, 48, 26, 0.16);
  opacity: 0.5; filter: saturate(0.85); }
.kg-fog { position: absolute; left: -30%; width: 160%; height: 46%; opacity: 0.5; filter: blur(18px);
  background:
    radial-gradient(ellipse 22% 38% at 18% 60%, rgba(214, 180, 214, 0.09), transparent 70%),
    radial-gradient(ellipse 26% 30% at 52% 50%, rgba(214, 180, 214, 0.07), transparent 70%),
    radial-gradient(ellipse 20% 34% at 84% 62%, rgba(214, 180, 214, 0.08), transparent 70%);
  animation: kg-drift 90s ease-in-out infinite alternate; }
.kg-fog--low { bottom: -8%; }
.kg-fog--high { top: 18%; height: 34%; opacity: 0.32; animation-duration: 130s; animation-direction: alternate-reverse; }
@keyframes kg-drift { from { transform: translate3d(-6%, 0, 0); } to { transform: translate3d(6%, 0, 0); } }
.kg-skyline { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 132px; }
.kg-skyline__far { fill: #12060f; }
.kg-skyline__near { fill: #07040b; }
.kg-skyline__rim { fill: none; stroke: #a3301a; stroke-opacity: 0.32; stroke-width: 1; }
.kg-skyline__win { fill: var(--st-lit); opacity: 0.7; }
.kg-grain { position: absolute; inset: 0; background-image: ${GRAIN}; opacity: 0.06; mix-blend-mode: soft-light; }
@media (prefers-reduced-motion: reduce) { .kg-fog { animation: none; } }

.kg-sheet { position: relative; }
.kg-sheet.is-dragging, .kg-sheet.is-dragging .kg-node { cursor: grabbing; }
.kg-world { --k: 1; --ls: 1; }
.kg-hull { opacity: 0.085; stroke-width: 46px; stroke-linejoin: round; stroke-linecap: round; }
/* each district in its tone (ui/data.js planDistricts) */
${Array.from({ length: TONES + 1 }, (_, i) => `.kg-hull--t${i} { fill: var(--tone-${i}); stroke: var(--tone-${i}); } .kg-cluster--t${i} { fill: var(--tone-${i}); } .kg-node--folder.t-${i} .kg-shape { fill: var(--tone-${i}); }`).join(" ")}
.kg-cluster { font: 400 calc(13px * var(--k) * var(--ls)) var(--display); letter-spacing: 0.14em; text-anchor: middle; pointer-events: none; paint-order: stroke; stroke: #12060f; stroke-width: calc(4px * var(--k)); stroke-linejoin: round; }

.kg-edge { fill: none; stroke-linecap: round; transition: opacity 0.18s; }
.kg-edge--imports { stroke: #b6a3dc; }
.kg-edge--contains { stroke: #a08dc4; stroke-width: 0.9; stroke-opacity: 0.8; }
.kg-edge--contains.to-symbol { stroke: var(--kiro); stroke-opacity: 0.6; stroke-dasharray: 1.5 2.5; }
.kg-edge--governs { stroke-width: 1.3; stroke-opacity: 0.9; }
.kg-edge--describes { stroke: var(--paper); stroke-width: 0.9; stroke-opacity: 0.5; stroke-dasharray: 2.5 3; }
.st-lit { stroke: var(--st-lit); }
.st-weak { stroke: var(--st-weak); }
.st-lost { stroke: var(--st-lost); stroke-dasharray: 3 3; }
.st-restored { stroke: var(--st-restored); }
.st-broken { stroke: var(--st-broken); }
.kg-arrowhead { fill: #cdbdf0; stroke: none; }

.kg-node { cursor: pointer; transition: opacity 0.18s; }
.kg-node:focus { outline: none; }
.kg-shape { stroke: #12060f; stroke-width: 1.5; transition: filter 0.15s; }
.kg-node:hover .kg-shape, .kg-node.is-hover .kg-shape { filter: brightness(1.2); }
.kg-halo { fill: none; stroke: var(--sky-2); stroke-width: 2; opacity: 0; }
.kg-node:focus-visible .kg-halo { opacity: 1; }
.kg-node.is-focus .kg-shape { stroke: var(--cream); stroke-width: 2.4; }
.kg-ring { fill: none; stroke: var(--st-lit); stroke-width: 1.6; stroke-dasharray: 3.5 2.5; }
.kg-node--file .kg-shape { fill: #9a88bd; stroke-width: 1; }
.kg-node--file .kg-fold { fill: none; stroke: #12060f; stroke-width: 1; }
.kg-node--file.is-ctx .kg-shape { fill: var(--st-lit); }
.kg-node--symbol .kg-shape { fill: var(--night-2); stroke: var(--kiro); stroke-width: 1.5; }
.kg-node--symbol.is-class .kg-shape { fill: var(--kiro); stroke: #12060f; }
.kg-node--rule .kg-inset { fill: none; stroke: #12060f; stroke-width: 1.2; }
.kg-node--lit .kg-shape { fill: var(--st-lit); }
.kg-node--weak .kg-shape { fill: var(--night); stroke: var(--st-weak); stroke-width: 1.8; }
.kg-node--weak .kg-half { fill: var(--st-weak); }
.kg-node--weak .kg-inset, .kg-node--lost .kg-inset { stroke: var(--cream); stroke-opacity: 0.6; }
.kg-node--lost .kg-shape { fill: var(--night); stroke: var(--st-lost); stroke-width: 1.6; stroke-dasharray: 3 2; }
.kg-node--restored .kg-shape { fill: var(--st-restored); }
.kg-node--broken .kg-shape { fill: var(--st-broken); }
.kg-node--summary .kg-shape { fill: var(--paper); stroke-width: 1.2; }
.kg-node--summary .kg-lines { fill: none; stroke: var(--paper-ink); stroke-width: 1.1; stroke-linecap: round; stroke-opacity: 0.6; }
.kg-node--summary.is-code .kg-shape, .kg-node--summary.is-files .kg-shape { fill: #1d0c1c; stroke: var(--paper); stroke-opacity: 0.8; }
.kg-node--summary.is-code .kg-lines, .kg-node--summary.is-files .kg-lines { stroke: var(--paper); }
.kg-node--summary.is-stale .kg-shape { stroke: var(--st-weak); stroke-width: 1.6; stroke-dasharray: 2.5 2; }
.kg-node--summary .kg-tab { fill: var(--sky); }

.kg-label { font: 500 calc(12px * var(--k) * var(--ls)) var(--body); fill: #efe4f4; pointer-events: none; paint-order: stroke; stroke: #12060f; stroke-width: calc(3.4px * var(--k) * var(--ls)); stroke-linejoin: round; transition: opacity 0.18s; }
.kg-label__dim { fill: #c4b6d4; font-weight: 400; }
.kg-label--rule { font: 400 calc(11px * var(--k) * var(--ls)) var(--code); fill: var(--cream); }
.kg-label--file { font: 400 calc(10.5px * var(--k) * var(--ls)) var(--code); fill: #e2d8ee; }
.kg-label--symbol { font: 400 calc(11px * var(--k) * var(--ls)) var(--code); fill: var(--kiro); }

/* the summary cards (what each folder is) wait until you come close, or light up with their folder:
   at a first look the sheet is only folders, imports and rules */
.kg-sheet:not(.is-close) .kg-node--summary:not(.is-near), .kg-sheet:not(.is-close) .kg-edge--describes:not(.is-near) { display: none; }
.kg-deep { display: none; }
.kg-sheet.is-deep .kg-deep { display: inline; }
.kg-deep .kg-edge { stroke-width: 0.6; stroke-opacity: 0.55; }
.kg-sheet.off-file .kg-deep, .kg-sheet.off-contains .kg-deep .kg-edge, .kg-sheet.off-imports .kg-counts { display: none; }

.kg-sheet.has-lit .kg-node:not(.is-near), .kg-sheet.has-lit .kg-label:not(.is-near) { opacity: 0.14; }
.kg-sheet.has-lit .kg-edge:not(.is-near) { opacity: 0.06; }
.kg-sheet.has-lit .kg-deep > :not(.is-near) { opacity: 0.1; }

/* the controls: one quiet row at the bottom right, over the skyline; the legend and the search open from it */
.kg-ctls { position: absolute; right: 18px; bottom: 16px; z-index: 3; display: flex; align-items: flex-end; gap: 6px; }
.kg-ctl {
  height: 34px; min-width: 34px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 0 11px 0 9px;
  border: 1px solid #43264a; border-radius: 8px; background: rgba(18, 7, 20, 0.84); color: var(--cream); font: 500 13px var(--body); cursor: pointer;
  transition: background-color 0.15s var(--ease-out), border-color 0.15s var(--ease-out);
}
.kg-ctl:hover { background: #2a1430; border-color: #6a3f6e; }
.kg-ctl[aria-expanded="true"] { border-color: var(--cream); background: #2a1430; }
.kg-ctl svg { width: 15px; height: 15px; flex: none; }
.kg-ctl--sq { width: 34px; padding: 0; }
.kg-sep { align-self: center; width: 1px; height: 20px; margin: 0 2px; background: #43264a; }
.kg-pop {
  position: absolute; right: 18px; bottom: 58px; z-index: 4; width: 344px; max-width: calc(100% - 36px); max-height: calc(100% - 70px); overflow-y: auto;
  padding: 8px 8px 6px; background: rgba(18, 7, 20, 0.95); border: 1px solid #43264a; border-radius: 10px;
  box-shadow: 0 14px 40px rgba(2, 1, 6, 0.5); font-size: 13.5px; transform-origin: 100% 100%;
}
.kg-pop:not([hidden]), .kg-find:not([hidden]) { animation: kg-open 0.18s var(--ease-out); }
@keyframes kg-open { from { opacity: 0; transform: translateY(4px); } }
.kg-find { position: relative; width: 264px; }
.kg-find__icon { position: absolute; left: 10px; top: 10px; width: 14px; height: 14px; color: var(--muted); pointer-events: none; }
.kg-find__input {
  width: 100%; height: 34px; padding: 0 10px 0 31px; border: 1px solid #6a3f6e; border-radius: 8px;
  background: rgba(18, 7, 20, 0.95); color: var(--cream); font: 400 13.5px var(--body); caret-color: var(--sky-2);
}
.kg-find__input::placeholder { color: var(--muted); opacity: 1; }
.kg-find__input::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }
.kg-find__input:focus-visible { outline: 2px solid var(--sky-2); outline-offset: 1px; border-color: transparent; border-radius: 8px; }
.kg-results {
  position: absolute; left: 0; right: 0; bottom: calc(100% + 6px); z-index: 5; margin: 0; padding: 4px; list-style: none;
  background: var(--night-2); border: 1px solid #5a4775; border-radius: 8px; box-shadow: 0 -10px 28px rgba(5, 2, 10, 0.5);
}
.kg-results li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 0 8px; align-items: center; padding: 5px 7px; border-radius: 6px; cursor: pointer; }
.kg-results li[aria-selected="true"] { background: rgba(243, 231, 211, 0.11); }
.kg-results li:hover { background: rgba(243, 231, 211, 0.07); }
.kg-results svg { width: 18px; height: 16px; overflow: visible; }
.kg-results__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 12.5px var(--code); color: var(--cream); }
.kg-results__name--text { font: 500 13px var(--body); }
.kg-results__name mark { background: none; color: var(--sky-2); }
.kg-results__sub { grid-column: 2; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--muted); }
.kg-results__none { display: block !important; color: var(--muted); cursor: default !important; }
.kg-tools__h { display: flex; justify-content: space-between; align-items: baseline; margin: 6px 6px 3px; font-size: 12.5px; font-weight: 700; color: var(--muted); }
.kg-tools__h + .kg-keys + .kg-tools__h { margin-top: 10px; }
.kg-reset { border: 0; background: none; padding: 0; font: 500 12.5px var(--body); color: var(--muted); text-decoration: underline; text-decoration-color: #5a4775; text-underline-offset: 0.2em; cursor: pointer; }
.kg-reset:hover { color: var(--cream); text-decoration-color: var(--sky-2); }
.kg-keys { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; }
.kg-key {
  width: 100%; display: grid; grid-template-columns: 22px 66px minmax(0, 1fr) auto; gap: 0 8px; align-items: center;
  padding: 4px 6px; border: 0; border-radius: 6px; background: none; color: var(--cream); text-align: left; cursor: pointer;
  transition: background-color 0.15s var(--ease-out);
}
.kg-key:hover { background: rgba(243, 231, 211, 0.07); }
.kg-key:focus-visible { outline-offset: 0; border-radius: 6px; }
.kg-key svg { width: 22px; height: 18px; overflow: visible; transition: opacity 0.15s; }
.kg-key__label { font-weight: 500; line-height: 1.25; }
.kg-key__n { grid-column: 4; grid-row: 1; min-width: 2ch; text-align: right; font: 400 12px var(--code); color: var(--muted); font-variant-numeric: tabular-nums; }
.kg-key__hint { grid-column: 3; grid-row: 1; font-size: 12px; line-height: 1.25; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kg-key[aria-pressed="false"] svg { opacity: 0.28; }
.kg-key[aria-pressed="false"] .kg-key__label { color: var(--muted); text-decoration: line-through; text-decoration-color: rgba(185, 173, 203, 0.7); }

/* the import counts written on the lit routes */
.kg-count { font: 500 calc(10.5px * var(--k) * var(--ls)) var(--code); fill: var(--cream); text-anchor: middle; dominant-baseline: central; pointer-events: none;
  paint-order: stroke; stroke: #12060f; stroke-width: calc(3.6px * var(--k) * var(--ls)); stroke-linejoin: round; }

/* how to read it, in the band: the graph's own marks beside plain sentences */
.kg-howto { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 26px; }
@media (max-width: 1100px) { .kg-howto { grid-template-columns: minmax(0, 1fr); gap: 7px; } }
.kg-howto > li { display: grid; grid-template-columns: 46px minmax(0, 1fr); gap: 0 12px; align-items: start; }
.kg-howto p { margin: 0; font-size: 13.5px; line-height: 1.42; color: var(--muted); text-wrap: pretty; }
@media (max-height: 780px) { .kg-howto p { font-size: 12.5px; line-height: 1.36; } .kg-howto { gap: 6px 22px; } }
.kg-howto b { font-weight: 500; color: var(--cream); }
.kg-howto__pic { width: 46px; height: 22px; overflow: visible; }
.kg-howto .kg-node { cursor: default; }
.kg-howto__states { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 4px; color: var(--cream); }
.kg-howto__st { display: inline-flex; align-items: center; gap: 4px; }
.kg-howto__st svg { width: 16px; height: 14px; overflow: visible; }

/* a pruned graph: how many folders are left out, and the switch, one quiet line at the top left */
.kg-prune { position: absolute; left: 22px; top: 16px; z-index: 2; margin: 0; font-size: 12.5px; color: var(--muted); text-shadow: 0 1px 3px #07040b; }
.kg-prune__btn { border: 0; background: none; padding: 0; font: inherit; color: var(--cream); text-decoration: underline; text-decoration-color: #5a4775; text-underline-offset: 0.22em; cursor: pointer; }
.kg-prune__btn:hover { text-decoration-color: var(--sky-2); }

/* what the agent retains, one line painted along the skyline */
.kg-strip {
  position: absolute; left: 22px; bottom: 24px; z-index: 2; margin: 0; display: flex; align-items: center; gap: 6px 16px;
  max-width: calc(100% - 360px); overflow: hidden; white-space: nowrap; pointer-events: none;
  font-size: 12.5px; color: var(--muted); text-shadow: 0 1px 3px #07040b, 0 0 8px #07040b;
}
/* each state: its ink mark, the plain word, the rules; no tags */
.kg-strip__i { display: inline-flex; align-items: center; gap: 6px; }
.kg-strip__k { color: var(--muted); }
.kg-strip code { font-size: 12px; color: var(--cream); }
@media (max-width: 900px) {
  .kg-ctls { right: 10px; bottom: 10px; }
  .kg-strip { display: none; }
  .kg-find { width: min(264px, calc(100vw - 200px)); }
  .kg-moon { width: 72px; height: 72px; }
}
`;

// ───────────── shapes, drawn about (0, 0) ─────────────

const hexPoints = (r) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 3) * i + Math.PI / 6;
  return `${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
}).join(" ");

function doc(r) {
  const x = r * 0.75, y = r, c = r * 0.72;
  return [s("path", { class: "kg-shape", d: `M${-x} ${-y}H${x - c}L${x} ${-y + c}V${y}H${-x}Z` }), s("path", { class: "kg-fold", d: `M${x - c} ${-y}V${-y + c}H${x}` })];
}

function card(r, tab) {
  const w = r * 1.3, h = r * 0.95;
  return [
    s("rect", { class: "kg-shape", x: -w, y: -h, width: w * 2, height: h * 2, rx: 1.5 }),
    s("path", { class: "kg-lines", d: `M${-w * 0.6} ${-h * 0.28}H${w * 0.6}M${-w * 0.6} ${h * 0.32}H${w * 0.22}` }),
    tab ? s("path", { class: "kg-tab", d: `M${w * 0.35} ${-h}H${w}V${-h + w * 0.65}Z` }) : null,
  ];
}

/** The mark of a node kind (and its variant), shared by the sheet, the key and the search list. */
function shapeOf(n) {
  switch (n.kind) {
    case "folder": return [n.ctx ? s("circle", { class: "kg-ring", r: n.r + 3.5 }) : null, s("circle", { class: "kg-shape", r: n.r })];
    case "file": return doc(n.r);
    case "symbol": return [s("polygon", { class: "kg-shape", points: hexPoints(n.r) })];
    case "rule": {
      const r = n.r;
      const rot = n.state === "broken" ? "rotate(45)" : null;
      return [
        s("rect", { class: "kg-shape", x: -r, y: -r, width: r * 2, height: r * 2, rx: 1.5, transform: rot }),
        n.state === "weak" ? s("rect", { class: "kg-half", x: -r, y: -r, width: r, height: r * 2 }) : null,
        n.audit ? s("rect", { class: "kg-inset", x: -r * 0.45, y: -r * 0.45, width: r * 0.9, height: r * 0.9, transform: rot }) : null,
      ];
    }
    case "summary": return card(n.r, n.source === "note");
    default: return [s("circle", { class: "kg-shape", r: n.r })];
  }
}

const nodeClass = (n) => [
  "kg-node", `kg-node--${n.kind}`,
  n.kind === "folder" ? `t-${n.tone ?? 0}` : "",
  n.kind === "rule" ? `kg-node--${n.state}` : "",
  n.ctx && n.kind === "file" ? "is-ctx" : "",
  n.kind === "symbol" && n.symKind === "class" ? "is-class" : "",
  n.kind === "summary" ? `is-${n.source}${n.stale ? " is-stale" : ""}` : "",
].filter(Boolean).join(" ");

/** A small swatch of a node kind or an edge kind, for the key and the search results. */
function swatch(kind, variant = {}) {
  const svg = s("svg", { viewBox: "-11 -9 22 18", "aria-hidden": "true" });
  if (["imports", "contains", "governs", "describes"].includes(kind)) {
    const cls = { imports: "kg-edge kg-edge--imports", contains: "kg-edge kg-edge--contains", governs: "kg-edge kg-edge--governs st-lit", describes: "kg-edge kg-edge--describes" }[kind];
    svg.append(s("line", { x1: -10, y1: 0, x2: kind === "imports" ? 4 : 10, y2: 0, class: cls, "stroke-width": kind === "imports" ? 2.6 : null, "stroke-opacity": kind === "imports" ? 0.85 : null }));
    if (kind === "imports") svg.append(s("path", { class: "kg-arrowhead", d: "M10.5 0L3 -4.2L3 4.2Z" }));
    return svg;
  }
  const n = { kind, tone: 0, state: "lit", r: { folder: 7.5, file: 6.5, symbol: 6.5, rule: 6, summary: 7.6 }[kind], source: "audit", ...variant };
  svg.append(s("g", { class: nodeClass(n) }, shapeOf(n)));
  return svg;
}

/**
 * How to read the graph, for the band (ui/band.js idle): each row is the graph's own mark beside one
 * plain sentence, so a first look explains the sheet without a panel over it.
 */
export function readingKey({ arrows = true } = {}) {
  const pic = (vb, ...kids) => s("svg", { class: "kg-howto__pic", viewBox: vb, "aria-hidden": "true" }, ...kids);
  const dot = (x, y, r, tone, ring = false) => s("g", { class: `kg-node kg-node--folder t-${tone}`, transform: `translate(${x} ${y})` },
    ring ? s("circle", { class: "kg-ring", r: r + 3.5 }) : null, s("circle", { class: "kg-shape", r }));
  const line = (x1, x2, w) => s("line", { class: "kg-edge kg-edge--imports", x1, y1: 0, x2, y2: 0, "stroke-width": w, "stroke-opacity": 0.9 });
  const row = (picture, ...text) => el("li", null, picture, el("p", null, ...text));
  const states = [["lit", "kept"], ["weak", "weak"], ["lost", "lost"], ["restored", "restored"], ["broken", "broken"]];
  return el("ul.kg-howto", null,
    row(pic("0 -11 46 22", dot(5, 4, 3.6, 1), dot(17, 2, 5.6, 2), dot(35, 0, 9, 0)),
      el("b", null, "A dot is a folder."), " Its colour is its part of the repo; the bigger it is, the more code it holds."),
    row(pic("0 -11 46 22", dot(5, 0, 4.4, 2), line(10.5, arrows ? 29 : 35, 3.4), arrows ? s("path", { class: "kg-arrowhead", d: "M35 0L27.5 -4.6L27.5 4.6Z" }) : null, dot(40.5, 0, 5, 0)),
      el("b", null, "A line is an import."), " Thicker means more of them", arrows ? "; the arrow points at the folder being used." : "."),
    row(pic("0 -11 46 22", dot(23, 0, 6, 0, true)),
      el("b", null, "A dashed ring:"), " Kiro has files from that folder in its context."),
    row(pic("0 -11 46 22", s("g", { class: "kg-node kg-node--rule kg-node--lit", transform: "translate(23 0)" }, s("rect", { class: "kg-shape", x: -6, y: -6, width: 12, height: 12, rx: 1.5 }))),
      el("b", null, "A square is one of your rules,"), " marked by what compaction did to it:",
      el("span.kg-howto__states", null, states.map(([st, word]) => el("span.kg-howto__st", null, swatch("rule", { state: st }), word)))));
}

/** Andrew's monotone chain. */
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop();
    lo.push(q);
  }
  for (const q of p.reverse()) {
    while (hi.length >= 2 && cross(hi.at(-2), hi.at(-1), q) <= 0) hi.pop();
    hi.push(q);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/**
 * Core numbers (Batagelj and Zaversnik): for each folder, the largest k such that it sits in the
 * k-core of the import graph, every member linked to at least k others. And each folder's degree.
 */
function coreNumbers(paths, links) {
  const id = new Map(paths.map((p, i) => [p, i]));
  const sets = paths.map(() => new Set());
  for (const [a, b] of links) {
    const i = id.get(a), j = id.get(b);
    if (i == null || j == null || i === j) continue;
    sets[i].add(j);
    sets[j].add(i);
  }
  const adj = sets.map((x) => [...x]);
  const n = paths.length, deg = adj.map((x) => x.length);
  const md = deg.reduce((m, d) => Math.max(m, d), 0);
  const bin = new Array(md + 1).fill(0);
  for (const d of deg) bin[d]++;
  for (let d = 0, start = 0; d <= md; d++) {
    const c = bin[d];
    bin[d] = start;
    start += c;
  }
  const pos = new Array(n), vert = new Array(n);
  for (let v = 0; v < n; v++) {
    pos[v] = bin[deg[v]];
    vert[pos[v]] = v;
    bin[deg[v]]++;
  }
  for (let d = md; d > 0; d--) bin[d] = bin[d - 1];
  bin[0] = 0;
  for (let i = 0; i < n; i++) {
    const v = vert[i];
    for (const u of adj[v]) {
      if (deg[u] <= deg[v]) continue;
      const du = deg[u], pu = pos[u], pw = bin[du], w = vert[pw];
      if (u !== w) {
        pos[u] = pw;
        vert[pu] = w;
        pos[w] = pu;
        vert[pw] = u;
      }
      bin[du]++;
      deg[u]--;
    }
  }
  return { core: new Map(paths.map((p, i) => [p, deg[i]])), degree: new Map(paths.map((p, i) => [p, adj[i].length])) };
}

/** Is a point inside a convex polygon (a hull, in either winding)? */
function inside([x, y], poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c === 0) continue;
    if (!sign) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return poly.length > 2;
}

/** An arrowhead with its tip at (x, y), pointing along (ux, uy); the lesser direction gets a smaller head. */
function head(x, y, ux, uy, L, share) {
  const len = L * (0.55 + 0.45 * Math.min(1, share * 2));
  const W = len * 0.6, bx = x - ux * len, by = y - uy * len;
  return `M${x.toFixed(1)} ${y.toFixed(1)}L${(bx - uy * W).toFixed(1)} ${(by + ux * W).toFixed(1)}L${(bx + uy * W).toFixed(1)} ${(by - ux * W).toFixed(1)}Z`;
}

/**
 * Clusters: the folders' districts (ui/data.js: a top folder, or packages/cli under a generic parent).
 * Clusters of one folder on the sheet join a shared cluster of the loose folders.
 */
function clustersOf(folders) {
  const by = new Map();
  for (const f of folders) {
    const k = f.district;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(f);
  }
  const out = new Map(), loose = [];
  for (const [k, list] of by) {
    if (list.length > 1) out.set(k, list);
    else loose.push(...list);
  }
  if (loose.length) out.set("·", loose);
  return out;
}

const ANGLES = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, -Math.PI / 4];

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Graph {
  constructor(root, { data, onSelect, onFocus }) {
    this.root = root;
    this.data = data;
    this.onSelect = onSelect; // (node | null)
    this.onFocus = onFocus; //   (path) fly there
    this.ledger = null;
    this.ix = null;
    this.expanded = new Set();
    this.want = new Set(); // files and symbols asked for by name, shown even past the top few
    this.wantFolders = new Set(); // folders asked for by name, on the sheet even when the graph is pruned
    this.off = new Set(); //  node and edge kinds filtered out
    this.focus = null; // selected node id
    this.hover = null; // node id under the pointer
    this.built = false;
    this.deep = false;
    this.nodes = [];
    this.links = [];
    this.byId = new Map();
    this.pos = new Map(); // node id → { x, y }, kept across rebuilds so the layout stays put
    graphSel.select = (id) => this.reveal(id);
    graphSel.expanded = this.expanded;
    graphSel.key = () => readingKey({ arrows: this.data.hasDirection });
  }

  setLedger(ledger, ix, risk = null) {
    this.ledger = ledger;
    this.ix = ix;
    this.risk = risk;
    if (this.built) this.rebuild();
  }

  build() {
    this.built = true;
    injectCSS("kg-graph", CSS);
    this.root.classList.add("kg-night");
    this.svg = s("svg", { class: "graph__sheet kg-sheet", role: "group", "aria-label": "Knowledge graph: folders, files, symbols, rules and summaries" });
    this.world = s("g", { class: "kg-world" });
    this.gHull = s("g", { class: "kg-hulls", "aria-hidden": "true" });
    this.gEdges = s("g", { class: "kg-edges" });
    this.gCounts = s("g", { class: "kg-counts", "aria-hidden": "true" });
    this.gDeep = s("g", { class: "kg-deep" });
    this.gNodes = s("g", { class: "kg-nodes" });
    this.gLabels = s("g", { class: "kg-labels", "aria-hidden": "true" });
    this.world.append(this.gHull, this.gEdges, this.gDeep, this.gNodes, this.gCounts, this.gLabels);
    this.svg.append(this.world);
    this.svg.addEventListener("click", (e) => {
      if (e.target === this.svg) this.select(null);
    });
    this.bg = el("div.kg-bg", { "aria-hidden": "true" });
    this.strip = el("p.kg-strip", { "aria-label": "What the agent retains" });
    this.prune = el("p.kg-prune", { hidden: true });
    // the controls come first in the tab order, before the nodes
    this.root.replaceChildren(this.bg, ...this.controls(), this.svg, this.strip, this.prune);
    // labels keep their screen size at any zoom: their font size is divided by the zoom
    this.pz = new PanZoom(this.svg, { min: 0.08, max: 7, onChange: (v) => this.onView(v) });
    this.pinch();
    for (const ev of ["pointerdown", "wheel"]) this.svg.addEventListener(ev, () => cancelAnimationFrame(this.glide), { passive: true });
    this.sim = forceSimulation().alphaDecay(0.035).velocityDecay(0.42).stop()
      .on("tick", () => this.tick())
      .on("end", () => this.settled());
    // "/" finds a node, wherever the focus is, while the Graph is showing
    addEventListener("keydown", (e) => {
      if (e.key !== "/" || this.root.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      this.openFind();
    });
    // a press anywhere else closes the legend
    addEventListener("pointerdown", (e) => {
      if (!this.legend.hidden && !this.legend.contains(e.target) && !this.legendBtn.contains(e.target)) this.toggleLegend(false);
    });
    // what the model writes about a folder shows up without a reload
    this.data.watchNotes?.(() => {
      this.rebuild();
      if (this.focus && !this.root.hidden) this.onSelect(this.byId.get(this.focus) ?? null); // the band rereads it
    });
    this.rebuild();
  }

  /** Two fingers zoom about their midpoint (one finger pans, as PanZoom does). */
  pinch() {
    const pts = new Map();
    let last = 0;
    const spread = () => {
      const [a, b] = [...pts.values()];
      return [Math.hypot(a.x - b.x, a.y - b.y), (a.x + b.x) / 2, (a.y + b.y) / 2];
    };
    this.svg.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch") return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) last = spread()[0];
    });
    this.svg.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size !== 2 || !last) return;
      const [d, mx, my] = spread();
      const r = this.svg.getBoundingClientRect();
      this.pz.zoomAt(d / last, mx - r.left, my - r.top);
      last = d;
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) last = 0;
    };
    this.svg.addEventListener("pointerup", up);
    this.svg.addEventListener("pointercancel", up);
  }

  /** One quiet row at the bottom right: find, legend, zoom. The field and the legend open from it. */
  controls() {
    const btn = (cls, label, onclick, d, text = null) => {
      const b = el(`button.kg-ctl${cls}`, { type: "button", "aria-label": label, title: label, onclick }, text);
      b.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
      return b;
    };
    this.findBtn = btn(".kg-ctl--sq", "Find a node (/)", () => this.openFind(), "M10.4 10.4 14 14M7 11.4A4.4 4.4 0 1 0 7 2.6a4.4 4.4 0 0 0 0 8.8Z");
    this.findBtn.setAttribute("aria-keyshortcuts", "/");
    this.legendBtn = btn("", "Legend and filters", () => this.toggleLegend(), "M2.5 4h1.5M6.5 4h7M2.5 8h1.5M6.5 8h7M2.5 12h1.5M6.5 12h7", "Legend");
    this.legendBtn.setAttribute("aria-expanded", "false");
    this.legendBtn.setAttribute("aria-controls", "kg-legend");
    this.legend = this.legendPop();
    return [
      el("div.kg-ctls", null, this.finder(), this.findBtn, this.legendBtn, el("span.kg-sep", { "aria-hidden": "true" }),
        btn(".kg-ctl--sq", "Zoom in", () => this.pz.zoomBy(1.4), "M8 3v10M3 8h10"),
        btn(".kg-ctl--sq", "Zoom out", () => this.pz.zoomBy(1 / 1.4), "M3 8h10"),
        btn(".kg-ctl--sq", "Fit the whole graph", () => this.fit(true), "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10")),
      this.legend,
    ];
  }

  toggleLegend(open = this.legend.hidden) {
    this.legend.hidden = !open;
    this.legendBtn.setAttribute("aria-expanded", String(open));
    if (open) this.closeFind();
  }

  openFind() {
    this.toggleLegend(false);
    this.find.hidden = false;
    this.findBtn.hidden = true;
    this.input.focus();
  }

  /** The field folds away when it is empty; `back` returns the focus to the magnifier. */
  closeFind(back = false) {
    this.closeResults();
    if (this.input.value) return;
    this.find.hidden = true;
    this.findBtn.hidden = false;
    if (back) this.findBtn.focus();
  }

  /** The night: sky, a low red moon, two banks of fog, the folders as a distant ink skyline, grain. */
  backdrop() {
    const W = 1440, H = 132;
    const far = [], near = [], wins = [];
    const folders = [...this.data.folders.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
    const lit = new Set((this.ledger?.rules ?? []).map((r) => r.folder));
    // a seeded jitter, so the skyline is the same on every visit
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const row = (list, scale, out, lights) => {
      let x = -10;
      while (x < W + 10 && list.length) {
        for (const f of list) {
          if (x > W + 10) break;
          const w = Math.round((14 + 34 * f.weight + rnd() * 10) * scale);
          const h = Math.round((18 + 92 * f.weight + rnd() * 16) * scale);
          const top = H - h;
          const roof = rnd();
          // flat, stepped or pointed: an ink silhouette, not a drawing
          if (roof < 0.55) out.push(`M${x} ${H}V${top}H${x + w}V${H}Z`);
          else if (roof < 0.8) out.push(`M${x} ${H}V${top + 8}H${x + w * 0.3}V${top}H${x + w * 0.7}V${top + 8}H${x + w}V${H}Z`);
          else out.push(`M${x} ${H}V${top + 10}L${x + w / 2} ${top - 8}L${x + w} ${top + 10}V${H}Z`);
          // a folder with rules filed in it keeps a light on
          if (lights && lit.has(f.path)) wins.push(`M${x + w * 0.3} ${top + 14}h3v4h-3Z`, `M${x + w * 0.6} ${top + 26}h3v4h-3Z`);
          x += w + Math.round(rnd() * 6 * scale);
        }
      }
    };
    row(folders.slice().reverse(), 0.7, far, false);
    row(folders, 0.52, near, true);
    const sky = s("svg", { class: "kg-skyline", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMax slice" },
      s("path", { class: "kg-skyline__far", d: far.join("") }),
      s("path", { class: "kg-skyline__rim", d: far.join("") }),
      s("path", { class: "kg-skyline__near", d: near.join("") }),
      s("path", { class: "kg-skyline__win", d: wins.join("") }));
    this.bg.replaceChildren(el("div.kg-moon"), el("div.kg-fog.kg-fog--high"), sky, el("div.kg-fog.kg-fog--low"), el("div.kg-grain"));
    this.skyKey = [...lit].sort().join(",");
  }

  // ───────────── the card: find a node, filter by type ─────────────

  /** The search field, hidden until `/` or the magnifier; results open upward. */
  finder() {
    this.input = el("input.kg-find__input", {
      id: "kg-q", type: "search", role: "combobox", placeholder: "Find a node by name", autocomplete: "off", spellcheck: "false",
      "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": "kg-results", "aria-label": "Find a folder, file, symbol, rule or summary",
    });
    this.results = el("ul.kg-results", { id: "kg-results", role: "listbox", "aria-label": "Matching nodes", hidden: true });
    this.hits = [];
    this.active = -1;
    const icon = s("svg", { class: "kg-find__icon", viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("circle", { cx: 7, cy: 7, r: 4.4, fill: "none", stroke: "currentColor", "stroke-width": 1.6 }),
      s("path", { d: "M10.4 10.4 14 14", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round" }));
    this.input.addEventListener("input", () => this.search(this.input.value));
    this.input.addEventListener("focus", () => this.input.value && this.search(this.input.value));
    this.input.addEventListener("blur", () => this.closeFind());
    this.input.addEventListener("keydown", (e) => {
      const k = e.key;
      if (k === "ArrowDown" || k === "ArrowUp") {
        e.preventDefault();
        if (this.results.hidden) this.search(this.input.value);
        if (this.hits.length) this.activate((this.active + (k === "ArrowDown" ? 1 : -1) + this.hits.length) % this.hits.length);
      } else if (k === "Enter") {
        e.preventDefault();
        const hit = this.hits[Math.max(0, this.active)];
        if (hit) this.choose(hit);
      } else if (k === "Escape") {
        e.stopPropagation(); // main.js would also clear the selection
        this.input.value = "";
        this.closeFind(true);
      }
    });
    this.find = el("div.kg-find", { role: "search", hidden: true }, icon, this.input, this.results);
    return this.find;
  }

  /** The legend, closed by default: each row is the key to a type and its filter. */
  legendPop() {
    const row = ([kind, label, hint]) => {
      const n = el("span.kg-key__n");
      const h = el("span.kg-key__hint", null, hint);
      const b = el("button.kg-key", { type: "button", "aria-pressed": "true", onclick: () => this.setOff(kind, !this.off.has(kind)) },
        swatch(kind, { ctx: kind === "folder" ? 1 : 0 }), el("span.kg-key__label", null, label), n, h);
      this.keys.set(kind, { b, n, h, hint });
      return el("li", null, b);
    };
    this.keys = new Map();
    this.reset = el("button.kg-reset", { type: "button", hidden: true, onclick: () => (this.off.clear(), this.applyFilters()) }, "Show all");
    const pop = el("div.kg-pop", { id: "kg-legend", role: "group", "aria-label": "Legend and filters", hidden: true },
      el("h2.kg-tools__h", null, "Nodes", this.reset),
      el("ul.kg-keys", { "aria-label": "Show node types" }, NODE_KEYS.map(row)),
      el("h2.kg-tools__h", null, "Edges"),
      el("ul.kg-keys", { "aria-label": "Show edge types" }, EDGE_KEYS.map(row)));
    pop.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      this.toggleLegend(false);
      this.legendBtn.focus();
    });
    return pop;
  }

  /** Every node that could be shown, by id, with what finding it needs (its folder opened). */
  entries() {
    const out = new Map();
    for (const f of this.data.folders.values()) {
      const info = this.data.info(f.path);
      out.set(f.path, { id: f.path, kind: "folder", name: f.path, sub: `folder, ${plural(f.fileCount, "file")}`, folder: f.path, tone: f.tone });
      for (const [name] of f.files) out.set(`file:${f.path}/${name}`, { id: `file:${f.path}/${name}`, kind: "file", name, sub: `file in ${f.path}`, folder: f.path });
      for (const x of info.exports) out.set(`symbol:${f.path}#${x.name}`, { id: `symbol:${f.path}#${x.name}`, kind: "symbol", name: x.name, sub: `${x.kind || "export"} in ${x.file ? `${f.path}/${x.file}` : f.path}`, folder: f.path, symKind: x.kind });
      if (!info.what.derived) out.set(`summary:${f.path}`, { id: `summary:${f.path}`, kind: "summary", name: `What ${f.path} is`, text: info.what.text, sub: info.what.text, folder: f.path, source: info.what.source });
    }
    for (const r of this.ledger?.rules ?? []) {
      if (!this.data.folders.has(r.folder)) continue;
      out.set(`rule:${r.id}`, { id: `rule:${r.id}`, kind: "rule", name: r.id, text: r.text, sub: r.text, folder: r.folder, state: r.state, audit: isAuditRule(r) });
    }
    return out;
  }

  search(q) {
    const t = q.trim().toLowerCase();
    if (!t) return this.closeResults();
    const order = { folder: 0, rule: 1, symbol: 2, file: 3, summary: 4 };
    const scored = [];
    for (const e of this.index.values()) {
      const name = e.name.toLowerCase();
      const i = name.indexOf(t);
      let score = i === 0 ? 0 : i > 0 && /[/._\-\s#]/.test(name[i - 1]) ? 1 : i > 0 ? 2 : e.text?.toLowerCase().includes(t) ? 3 : -1;
      if (e.kind === "folder" && name.split("/").pop().startsWith(t)) score = 0; // a folder by its own name comes first
      if (score >= 0) scored.push([score, order[e.kind], e.name.length, e, i]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    this.hits = scored.slice(0, 8).map((x) => ({ ...x[3], at: x[4], len: t.length }));
    this.active = this.hits.length ? 0 : -1;
    this.results.replaceChildren(...(this.hits.length ? this.hits.map((h, i) => {
      const name = h.at >= 0 ? [h.name.slice(0, h.at), el("mark", null, h.name.slice(h.at, h.at + h.len)), h.name.slice(h.at + h.len)] : [h.name];
      return el("li", {
        id: `kg-opt-${i}`, role: "option", "aria-selected": String(i === this.active),
        onpointerdown: (e) => e.preventDefault(), // keep the focus in the field
        onclick: () => this.choose(h),
      }, swatch(h.kind, { tone: h.tone ?? 0, state: h.state ?? "lit", audit: h.audit, symKind: h.symKind, source: h.source ?? "audit" }),
      el(`span.kg-results__name${h.kind === "summary" ? ".kg-results__name--text" : ""}`, null, name),
      el("span.kg-results__sub", null, h.sub));
    }) : [el("li.kg-results__none", { role: "option", "aria-disabled": "true" }, `Nothing named “${q.trim()}”.`)]));
    this.results.hidden = false;
    this.input.setAttribute("aria-expanded", "true");
    this.input.setAttribute("aria-activedescendant", this.hits.length ? "kg-opt-0" : "");
  }

  activate(i) {
    this.active = i;
    [...this.results.children].forEach((li, j) => li.setAttribute("aria-selected", String(j === i)));
    this.input.setAttribute("aria-activedescendant", `kg-opt-${i}`);
    this.results.children[i]?.scrollIntoView({ block: "nearest" });
  }

  closeResults() {
    this.results.hidden = true;
    this.hits = [];
    this.active = -1;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }

  choose(hit) {
    this.input.value = "";
    this.closeFind();
    this.reveal(hit.id);
  }

  setOff(kind, off) {
    if (off) this.off.add(kind);
    else this.off.delete(kind);
    this.applyFilters();
  }

  applyFilters() {
    const offN = (n) => this.off.has(n.kind);
    for (const n of this.nodes) {
      n.hidden = offN(n);
      n.node.style.display = n.hidden ? "none" : "";
      if (n.label && n.hidden) n.label.style.display = "none";
    }
    for (const l of this.links) l.node.style.display = this.off.has(l.kind) || offN(l.source) || offN(l.target) ? "none" : "";
    for (const k of ["file", "contains", "imports"]) this.svg.classList.toggle(`off-${k}`, this.off.has(k));
    for (const [kind, { b }] of this.keys) b.setAttribute("aria-pressed", String(!this.off.has(kind)));
    this.reset.hidden = !this.off.size;
    if (this.focus && this.byId.get(this.focus)?.hidden) this.select(null);
    this.count();
    this.hulls();
    this.placeLabels();
  }

  /** How many of each kind are on the sheet, and what to do when there are none. */
  count() {
    const c = {};
    for (const n of this.nodes) c[n.kind] = (c[n.kind] ?? 0) + 1;
    for (const l of this.links) c[l.kind] = (c[l.kind] ?? 0) + 1;
    const none = {
      file: this.deep ? null : "zoom in, or open a folder",
      symbol: [...this.data.folders.values()].some((f) => f.exports.length) ? "open a folder to see its exports" : "none listed in city.json yet",
      summary: "none written yet",
      rule: "none filed yet",
      contains: "open a folder",
    };
    for (const [kind, k] of this.keys) {
      const n = c[kind] ?? 0;
      k.n.textContent = n ? String(n) : "";
      k.h.textContent = !n && none[kind] ? none[kind] : k.hint;
    }
  }

  // ───────────── the model ─────────────

  model() {
    const nodes = [], links = [], byId = new Map();
    const old = this.byId;
    const add = (n) => {
      const o = old.get(n.id);
      const p = o ?? this.pos.get(n.id);
      if (p) Object.assign(n, { x: p.x, y: p.y, vx: o?.vx ?? 0, vy: o?.vy ?? 0 });
      nodes.push(n);
      byId.set(n.id, n);
      return n;
    };
    const near = (p, i, d) => ({ x: p.x + d * Math.cos(i * 2.39996 + 0.7), y: p.y + d * Math.sin(i * 2.39996 + 0.7) });
    const folders = this.shownFolders();
    const N = folders.length;
    const on = new Set(folders.map((f) => f.path));
    this.many = N > 80;
    // cluster wells: the heaviest cluster in the middle, the others on rings about it
    // ranked by the sum of squared weights, so a few heavy folders outrank many light ones
    const clusters = [...clustersOf(folders)].map(([key, list]) => ({ key, list, w: list.reduce((a, f) => a + f.weight * f.weight, 0) }))
      .sort((a, b) => b.w - a.w);
    const unit = 80 * Math.min(1.6, Math.max(0.7, Math.sqrt(N / 30)));
    const wellOf = new Map();
    // the sheet's shape (wide on a laptop): clusters spread along it, so the fit fills the sheet
    const box = this.svg?.getBoundingClientRect();
    const asp = box?.width > 0 && box?.height > 120 ? Math.min(3.2, Math.max(1, (box.width - 56) / (box.height - 102))) : 2.2;
    clusters.forEach((c, i) => {
      const ring = i === 0 ? 0 : Math.ceil(i / ANGLES.length);
      const a = i === 0 ? 0 : ANGLES[(i - 1) % ANGLES.length] + (ring - 1) * 0.35;
      const d = i === 0 ? 0 : (Math.sqrt(clusters[0].list.length) + Math.sqrt(c.list.length)) * unit * (0.6 + 0.4 * ring);
      // its colour: its district's tone (the loose folders share the last one)
      c.tone = c.key === "·" ? TONES : c.list[0].tone;
      const loose = [...new Set(c.list.map((f) => (f.district === "." ? "the root" : f.district)))];
      c.name = c.key !== "·" ? `${c.key}/` : loose.length > 3 ? `${loose.slice(0, 3).join(" · ")} · ${loose.length - 3} more` : loose.join(" · ");
      c.well = [Math.cos(a) * d * Math.sqrt(asp) * 0.85, Math.sin(a) * d * 1.15 / Math.sqrt(asp)];
      for (const f of c.list) wellOf.set(f.path, c);
    });
    this.clusters = clusters;

    const rulesBy = new Map();
    for (const r of this.ledger?.rules ?? []) {
      if (!this.data.folders.has(r.folder)) continue;
      if (!rulesBy.has(r.folder)) rulesBy.set(r.folder, []);
      rulesBy.get(r.folder).push(r);
    }
    const seen = new Map();
    // folder first, then what hangs off it: its summary, its rules, its files and symbols (the tab order too)
    for (const f0 of folders) {
      const path = f0.path;
      const info = this.data.info(path);
      const c = wellOf.get(path);
      const [wx, wy] = c.well;
      const i = seen.get(c) ?? 0;
      seen.set(c, i + 1);
      const ctx = this.ix?.context.get(path)?.length ?? 0;
      const f = add({ id: path, kind: "folder", path, folder: path, tone: info.tone, cluster: c.key, info, w: info.weight, r: folderR(info.weight), ctx, wx, wy, ...near({ x: wx, y: wy }, i, 30 * Math.sqrt(i + 0.5)) });
      let k = 0;
      const w = info.what;
      // with hundreds of folders, only notes the audit or the model wrote get a card of their own
      if (!w.derived && (!this.many || w.source !== "code")) {
        add({ id: `summary:${path}`, kind: "summary", folder: path, tone: info.tone, cluster: c.key, source: w.source, stale: !!w.stale, r: R.summary, wx, wy, ...near(f, k++, f.r + 18) });
        links.push({ source: `summary:${path}`, target: path, kind: "describes", code: w.source === "code" });
      }
      for (const r of rulesBy.get(path) ?? []) {
        add({ id: `rule:${r.id}`, kind: "rule", rule: r.id, state: r.state, audit: isAuditRule(r), folder: path, tone: info.tone, cluster: c.key, r: R.rule, wx, wy, ...near(f, k++, f.r + 22) });
        links.push({ source: `rule:${r.id}`, target: path, kind: "governs", state: r.state });
      }
      if (!this.expanded.has(path)) continue;
      const ctxSet = new Set(this.ix?.context.get(path) ?? []);
      const files = info.files.filter(([name], j) => j < MAX_FILES || this.want.has(`file:${path}/${name}`));
      for (const [name, lines] of files) {
        const id = `file:${path}/${name}`;
        add({ id, kind: "file", name, folder: path, tone: info.tone, cluster: c.key, lines, ctx: ctxSet.has(`${path}/${name}`), r: fileR(lines), wx, wy, ...near(f, k++, f.r + 26) });
        links.push({ source: path, target: id, kind: "contains" });
      }
      const syms = info.exports.filter((x, j) => j < MAX_SYMBOLS || this.want.has(`symbol:${path}#${x.name}`));
      for (const x of syms) {
        const id = `symbol:${path}#${x.name}`;
        const parent = x.file && byId.has(`file:${path}/${x.file}`) ? `file:${path}/${x.file}` : path;
        add({ id, kind: "symbol", name: x.name, symKind: x.kind, file: x.file, folder: path, tone: info.tone, cluster: c.key, r: R.symbol, wx, wy, ...near(byId.get(parent), k++, 30) });
        links.push({ source: parent, target: id, kind: "contains", toSymbol: true });
      }
    }
    // routes between folders on the sheet; in a big repo only the busiest, plus every route of a folder in play
    let routes = this.data.links.filter(([a, b]) => on.has(a) && on.has(b));
    if (routes.length > MAX_IMPORTS) {
      const keep = this.inPlay ?? new Set();
      const extra = new Map(); // folder in play -> routes of its own kept beyond the top MAX_IMPORTS
      routes = routes.slice().sort((x, y) => y[2] - x[2]).filter((l, i) => {
        if (i < MAX_IMPORTS) return true;
        const f = keep.has(l[0]) ? l[0] : keep.has(l[1]) ? l[1] : null;
        if (!f || (extra.get(f) ?? 0) >= ROUTES_IN_PLAY) return false;
        extra.set(f, (extra.get(f) ?? 0) + 1);
        return true;
      });
    }
    const maxN = routes.reduce((m, l) => Math.max(m, l[2]), 1);
    for (const [a, b, n] of routes) {
      const ab = this.data.directed.get(`${a}>${b}`) ?? 0, ba = this.data.directed.get(`${b}>${a}`) ?? 0;
      links.push({ source: a, target: b, kind: "imports", n, t: Math.log2(1 + n) / Math.log2(1 + maxN), cross: wellOf.get(a) !== wellOf.get(b), ab, ba });
    }
    return { nodes, links, byId };
  }

  /**
   * The folders on the sheet. A repo of up to PRUNE_AT folders shows them all. A bigger one shows
   * the best-connected (WELL_CONNECTED of them, by k-core, then degree, then weight) and every folder
   * in play: rules filed in it, audited, files in context, opened, asked for by name, or selected
   * (with its closest neighbours). The rest are counted on the sheet, a search away, and "show all"
   * brings them in. graphSel.partial tells the band.
   */
  shownFolders() {
    const all = [...this.data.folders.values()];
    if (all.length <= PRUNE_AT || this.showAll) {
      this.inPlay = null;
      graphSel.partial = all.length > PRUNE_AT ? { shown: all.length, total: all.length, hidden: 0, all: true } : null;
      return all;
    }
    const keep = new Set();
    for (const r of this.ledger?.rules ?? []) keep.add(r.folder);
    for (const [p, note] of this.data.notes ?? []) if (note?.audit?.contains) keep.add(p);
    for (const p of this.ix?.context.keys() ?? []) keep.add(p);
    for (const p of this.expanded) keep.add(p);
    for (const p of this.wantFolders) keep.add(p);
    const f = this.focus && (this.byId.get(this.focus) ?? this.index?.get(this.focus));
    if (f?.folder ?? f?.path) {
      const p = f.folder ?? f.path;
      keep.add(p);
      for (const l of this.data.linksOf(p).slice(0, NEIGHBOURS)) keep.add(l.path);
    }
    for (const p of [...keep]) if (!this.data.folders.has(p)) keep.delete(p);
    this.inPlay = new Set(keep);
    const { core, degree } = coreNumbers(all.map((x) => x.path), this.data.links);
    const ranked = all.slice().sort((a, b) => core.get(b.path) - core.get(a.path) || degree.get(b.path) - degree.get(a.path) || b.weight - a.weight);
    for (const x of ranked.slice(0, WELL_CONNECTED)) keep.add(x.path);
    graphSel.partial = { shown: keep.size, total: all.length, hidden: all.length - keep.size, all: false };
    return all.filter((x) => keep.has(x.path));
  }

  /** The quiet line for a pruned graph: how many folders are left out, and the switch. */
  drawPrune() {
    const p = graphSel.partial;
    this.prune.hidden = !p;
    if (!p) return;
    const flip = () => {
      this.showAll = !this.showAll;
      this.pz.touched = false; // a different sheet: frame it again
      this.rebuild();
    };
    this.prune.replaceChildren(...(p.all
      ? [`All ${fmt(p.total)} folders · `, el("button.kg-prune__btn", { type: "button", onclick: flip }, "show only the well-connected")]
      : [`Showing ${fmt(p.shown)} of ${fmt(p.total)} folders: the best-connected, and every one with rules or in context · `, el("button.kg-prune__btn", { type: "button", onclick: flip }, "show all")]));
  }

  /**
   * Forces with weights, scaled to the graph's size: heavy folders push harder, sit nearer their
   * cluster's centre and pull their neighbours in; busy import routes are shorter and stiffer;
   * routes across clusters are loose, so lib, tests and docs read as groups.
   */
  forces(N) {
    const scale = Math.min(1.2, Math.max(0.5, Math.sqrt(40 / Math.max(1, N))));
    const w = (n) => n.w ?? 0.2;
    this.sim
      .force("link", forceLink().id((d) => d.id)
        .distance((l) => {
          const gap = l.source.r + l.target.r;
          if (l.kind === "imports") return gap + (92 + 90 * (1 - l.t)) * scale + (l.cross ? 70 * scale : 0);
          if (l.kind === "contains") return gap + (l.toSymbol ? 16 : 24);
          return gap + (l.kind === "describes" ? 6 : 16);
        })
        .strength((l) => {
          if (l.kind !== "imports") return 0.9;
          const pull = (0.08 + 0.38 * l.t) * (0.6 + 0.8 * Math.max(w(l.source), w(l.target)));
          return Math.min(0.5, l.cross ? pull * 0.14 : pull);
        }))
      .force("charge", forceManyBody().theta(0.9)
        .strength((d) => (d.kind === "folder" ? -(150 + 600 * w(d)) * (0.55 + 0.45 * scale) : d.kind === "file" ? -46 : d.kind === "symbol" ? -40 : -55))
        .distanceMax(360 * Math.max(0.8, scale)))
      .force("collide", forceCollide((d) => d.r + (d.kind === "folder" ? 18 + 12 * scale : d.kind === "rule" ? 8 : d.kind === "summary" ? 3 : 5)).iterations(2))
      .force("x", forceX((d) => d.wx).strength((d) => (d.kind === "folder" ? 0.035 + 0.06 * w(d) : 0.006)))
      .force("y", forceY((d) => d.wy).strength((d) => (d.kind === "folder" ? 0.035 + 0.06 * w(d) : 0.006)));
  }

  // ───────────── drawing ─────────────

  rebuild() {
    const fresh = !this.pos.size && !this.nodes.length;
    this.sim.stop();
    const { nodes, links, byId } = this.model();
    this.nodes = nodes;
    this.links = links;
    this.byId = byId;
    this.forces(this.nodes.filter((n) => n.kind === "folder").length);
    this.sim.nodes(nodes);
    this.sim.force("link").links(links);
    // a first layout within a time budget, then the live simulation settles the rest on screen
    this.sim.alpha(fresh ? 1 : 0.3);
    const t0 = performance.now();
    for (let i = 0; i < (fresh ? 420 : 60) && performance.now() - t0 < BUDGET; i++) this.sim.tick();
    this.adj = new Map(nodes.map((n) => [n.id, new Set()]));
    for (const l of links) {
      this.adj.get(l.source.id).add(l.target.id);
      this.adj.get(l.target.id).add(l.source.id);
    }
    this.index = this.entries();
    if (this.focus && !byId.has(this.focus)) {
      this.focus = null;
      graphSel.node = null;
    } else if (this.focus) graphSel.node = byId.get(this.focus);
    if (this.hover && !byId.has(this.hover)) this.hover = null;
    const lit = (this.ledger?.rules ?? []).map((r) => r.folder).sort().join(",");
    if (!this.bg.childElementCount || lit !== this.skyKey) this.backdrop();
    this.draw();
    this.paint(true);
    this.drawStrip();
    this.drawPrune();
    if (!this.pz.touched) this.fit();
    this.applyFilters();
    this.mark();
    this.refit = this.refit || fresh;
    this.run(fresh ? 0.12 : 0.3);
  }

  /** Let the simulation move on screen (only while the Graph is showing). */
  run(alpha) {
    if (this.root.hidden || reduced()) return this.sim.stop();
    if (this.nodes.length > LIVE_MAX) return this.settleInSlices(alpha);
    this.sim.alpha(Math.max(this.sim.alpha(), alpha)).restart();
  }

  /**
   * A sheet of thousands ("show all" on a huge repo): the layout settles in short slices between
   * frames instead of moving live, so the page stays responsive; names are placed once it rests.
   */
  settleInSlices(alpha) {
    this.sim.stop();
    this.sim.alpha(Math.max(this.sim.alpha(), alpha));
    clearTimeout(this.slice);
    const step = () => {
      if (this.root.hidden) return;
      const t0 = performance.now();
      while (performance.now() - t0 < 24 && (this.sim.alpha() > this.sim.alphaMin() || this.dragging)) this.sim.tick();
      this.paint();
      if (this.sim.alpha() > this.sim.alphaMin() || this.dragging) this.slice = setTimeout(step, 16);
      else this.settled();
    };
    this.slice = setTimeout(step, 0);
  }

  tick() {
    if (this.root.hidden) return this.sim.stop();
    this.paint();
    if (performance.now() - (this.placedAt ?? 0) > 450) this.placeLabels();
  }

  settled() {
    for (const n of this.nodes) this.pos.set(n.id, { x: n.x, y: n.y });
    this.paint(true);
    // a folder found by name moved while the layout settled: bring it back to the middle
    const follow = this.follow && this.byId.get(this.follow);
    this.follow = null;
    if (follow) return this.centerOn(follow);
    // the layout kept moving after the first fit: frame it again, unless the view is the visitor's now
    if (this.refit && !this.pz.touched) this.fit(true);
    else this.placeLabels();
    this.refit = false;
  }

  draw() {
    this.gEdges.replaceChildren();
    this.gNodes.replaceChildren();
    this.gLabels.replaceChildren();
    this.gDeep.replaceChildren();
    this.deepBuilt = false;
    const arrows = this.data.hasDirection;
    for (const l of this.links) {
      const cls = ["kg-edge", `kg-edge--${l.kind}`, l.toSymbol ? "to-symbol" : "", l.code ? "is-code" : "", l.kind === "governs" ? `st-${l.state}` : ""].filter(Boolean).join(" ");
      // imports: width and opacity follow the count; the others stay thin and distinct
      const attrs = l.kind === "imports" ? { "stroke-width": (0.7 + 4.6 * l.t).toFixed(2), "stroke-opacity": ((l.cross ? 0.16 : 0.24) + 0.56 * l.t).toFixed(2) } : null;
      const op = l.kind === "imports" ? (0.45 + 0.5 * l.t).toFixed(2) : null;
      l.line = s("line", attrs);
      l.heads = [arrows && l.ab ? s("path", { class: "kg-arrowhead", "fill-opacity": op }) : null, arrows && l.ba ? s("path", { class: "kg-arrowhead", "fill-opacity": op }) : null];
      l.node = s("g", { class: cls }, l.line, l.heads);
      this.gEdges.append(l.node);
    }
    for (const n of this.nodes) {
      const g = s("g", {
        class: nodeClass(n), tabindex: 0, role: "button", "aria-label": this.describe(n),
        onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), this.select(n.id)),
      }, s("circle", { class: "kg-halo", r: n.r + (n.kind === "folder" && n.ctx ? 8 : 5) }), shapeOf(n));
      if (n.kind !== "folder") g.append(s("title", null, this.describe(n)));
      this.grab(g, n);
      n.node = g;
      this.gNodes.append(g);
      n.label = this.labelOf(n);
      if (n.label) this.gLabels.append(n.label);
    }
  }

  /**
   * Press, drag, release: the node follows the pointer and pulls its neighbours through their
   * links; released, it lets go and the graph settles. A press that does not move is a click.
   */
  grab(g, n) {
    let d = null;
    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.stopPropagation(); // the sheet would pan
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    });
    g.addEventListener("pointermove", (e) => {
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
        d.moved = true;
        g.setPointerCapture(e.pointerId);
        this.svg.classList.add("is-dragging");
        this.dragging = n;
        this.sim.alphaTarget(0.22);
        this.run(0.3);
      }
      const r = this.svg.getBoundingClientRect(), v = this.pz.view;
      n.fx = (e.clientX - r.left - v.x) / v.k;
      n.fy = (e.clientY - r.top - v.y) / v.k;
      // with the simulation paused (reduced motion, a hidden page) the node still follows
      if (reduced() || document.hidden) {
        n.x = n.fx;
        n.y = n.fy;
        this.paint();
      }
    });
    const end = (e) => {
      if (!d || d.id !== e.pointerId) return;
      const moved = d.moved;
      d = null;
      if (!moved) return;
      if (!reduced()) n.fx = n.fy = null; // let go, as Obsidian does; with reduced motion it stays put
      this.dragging = null;
      this.svg.classList.remove("is-dragging");
      this.sim.alphaTarget(0);
      g.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    };
    g.addEventListener("pointerup", end);
    g.addEventListener("pointercancel", end);
    g.addEventListener("click", (e) => {
      e.stopPropagation();
      this.select(n.id);
    });
    g.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      this.onFocus(n.folder ?? n.path); // fly to the building
    });
    g.addEventListener("pointerenter", () => !this.dragging && this.setHover(n.id));
    g.addEventListener("pointerleave", () => !this.dragging && this.setHover(null));
  }

  setHover(id) {
    if (id === this.hover) return;
    this.hover = id;
    this.mark();
    // the band reads whatever is pointed at, as Explore does for buildings; a short wait keeps a
    // pointer crossing the sheet from flicking it through every node on the way
    clearTimeout(this.hoverT);
    this.hoverT = setTimeout(() => this.tellBand(), id ? 90 : 160);
  }

  /** The band shows the node pointed at, else the selected one, else how to read the graph. */
  tellBand() {
    if (this.root.hidden) return;
    const n = this.hover ? this.byId.get(this.hover) : null;
    if (n) {
      this.told = n.id;
      return this.onSelect(n);
    }
    if (!this.told) return;
    this.told = null;
    const f = this.focus ? this.byId.get(this.focus) ?? null : null;
    graphSel.node = f;
    this.onSelect(f);
  }

  /** Positions on screen, every tick: nodes, their labels, edges and arrowheads; hulls now and then. */
  paint(all = false) {
    const f = (v) => v.toFixed(1);
    for (const n of this.nodes) {
      n.node.setAttribute("transform", `translate(${f(n.x)} ${f(n.y)})`);
      if (n.label && n.lab) {
        n.label.setAttribute("x", f(n.x + n.lab.dx));
        n.label.setAttribute("y", f(n.y + n.lab.dy));
      }
    }
    for (const l of this.links) {
      const a = l.source, b = l.target;
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const pad = l.kind === "imports" ? 2.5 : 1;
      const ax = a.x + ux * (a.r + pad), ay = a.y + uy * (a.r + pad), bx = b.x - ux * (b.r + pad), by = b.y - uy * (b.r + pad);
      const L = l.kind === "imports" ? 5 + 7 * l.t : 0;
      // the line stops short of an arrowhead, so a thick edge does not hide its tip
      l.line.setAttribute("x1", f(l.heads[1] ? ax + ux * L * 0.8 : ax));
      l.line.setAttribute("y1", f(l.heads[1] ? ay + uy * L * 0.8 : ay));
      l.line.setAttribute("x2", f(l.heads[0] ? bx - ux * L * 0.8 : bx));
      l.line.setAttribute("y2", f(l.heads[0] ? by - uy * L * 0.8 : by));
      if (l.heads[0]) l.heads[0].setAttribute("d", head(bx, by, ux, uy, L, l.ab / (l.ab + l.ba)));
      if (l.heads[1]) l.heads[1].setAttribute("d", head(ax, ay, -ux, -uy, L, l.ba / (l.ab + l.ba)));
    }
    if (this.deepBuilt) {
      for (const [path, g] of this.deepGroups) {
        const n = this.byId.get(path);
        if (n) g.setAttribute("transform", `translate(${f(n.x)} ${f(n.y)})`);
      }
    }
    for (const c of this.counts ?? []) {
      const p = this.countAt(c);
      c.t.style.display = p.show ? "" : "none";
      c.t.setAttribute("x", f(p.x));
      c.t.setAttribute("y", f(p.y));
    }
    this.frame = (this.frame ?? 0) + 1;
    if (all || this.frame % 6 === 0) this.hulls();
  }

  labelOf(n) {
    const t = (cls, ...kids) => s("text", { class: `kg-label kg-label--${cls}` }, ...kids);
    if (n.kind === "folder") {
      // its last two parts (the cluster names the rest); the whole path when pointed at, and in the band
      const parts = n.path.split("/");
      const leaf = parts.pop();
      return t("folder", parts.length ? s("tspan", { class: "kg-label__dim" }, `${parts.at(-1)}/`) : null, leaf);
    }
    if (n.kind === "rule") return t("rule", n.rule);
    if (n.kind === "file") return t("file", n.name);
    if (n.kind === "symbol") return t("symbol", n.symKind === "function" ? `${n.name}()` : n.name);
    return null;
  }

  describe(n) {
    switch (n.kind) {
      case "folder": return `${n.path}: folder, weight ${n.w.toFixed(2)}, ${plural(n.info.fileCount, "file")}${n.ctx ? `, ${plural(n.ctx, "file")} in context` : ""}`;
      case "file": return `${n.folder}/${n.name}: file, ${plural(n.lines, "line")}${n.ctx ? ", in context" : ""}`;
      case "symbol": return `${n.name}: ${n.symKind || "export"} exported from ${n.file ? `${n.folder}/${n.file}` : n.folder}`;
      case "rule": return `Rule ${n.rule}${n.audit ? ", set by the audit" : ""}: ${STATES[n.state]?.label ?? n.state}`;
      case "summary": return `What ${n.folder} is: ${{ audit: "the audit's line", note: "a model note", code: "the analyzer's line" }[n.source] ?? "summary"}${n.stale ? ", stale" : ""}`;
      default: return n.id;
    }
  }

  /** A soft field behind each cluster (lib, tests, docs, the loose folders), named above it. */
  hulls() {
    if (!this.clusters) return;
    const by = new Map();
    for (const n of this.nodes) {
      if (!n.cluster || n.hidden) continue;
      if (!by.has(n.cluster)) by.set(n.cluster, []);
      by.get(n.cluster).push(n);
    }
    const out = [];
    this.clusterBoxes = [];
    this.clusterLabels = [];
    this.clusterPlace ??= new Map();
    const k = this.pz?.view.k ?? 1, ls = this.ls ?? 1;
    for (const c of this.clusters) {
      const list = by.get(c.key);
      if (!list?.length) continue;
      const pts = [];
      for (const n of list) for (let k = 0; k < 6; k++) pts.push([n.x + (n.r + 8) * Math.cos((k * Math.PI) / 3), n.y + (n.r + 8) * Math.sin((k * Math.PI) / 3)]);
      const h = hull(pts);
      out.push(s("path", { class: `kg-hull kg-hull--t${c.tone}`, d: `M${h.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L")}Z` }));
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of h) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const label = { key: c.key, name: c.name.toUpperCase(), poly: h, x0, x1, y0, y1, t: null };
      label.t = s("text", { class: `kg-cluster kg-cluster--t${c.tone}` }, label.name);
      // the side placeLabels chose last time, drawn from the hull as it is now; hidden if none fitted
      const side = this.clusterPlace.get(c.key);
      if (side) this.spot(label, side, k, ls, true);
      else label.t.style.display = "none";
      out.push(label.t);
      this.clusterLabels.push(label);
      // room for a title above or below, so the fitted view keeps it on the sheet
      this.clusterBoxes.push({ x0, x1, y0: y0 - 24 / k, y1: y1 + 6 / k });
    }
    this.gHull.replaceChildren(...out);
  }

  /**
   * Where a cluster's title goes for one side of its hull: above or below it, centred or flush with
   * an edge. Returns its box in sheet units; `apply` moves the text there.
   */
  spot(c, side, k, ls, apply = false) {
    const w = (c.name.length * 11.5 * ls) / k, h = (15 * ls) / k, gap = 7 / k;
    const above = side.startsWith("top");
    const yTop = above ? c.y0 - gap - h : c.y1 + gap;
    const x = side.endsWith("left") ? c.x0 : side.endsWith("right") ? c.x1 : (c.x0 + c.x1) / 2;
    const anchor = side.endsWith("left") ? "start" : side.endsWith("right") ? "end" : "middle";
    const bx0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    if (apply) {
      c.t.style.display = "";
      c.t.style.textAnchor = anchor;
      c.t.style.dominantBaseline = "hanging";
      c.t.setAttribute("x", x.toFixed(1));
      c.t.setAttribute("y", yTop.toFixed(1));
    }
    return [bx0, yTop, bx0 + w, yTop + h];
  }

  /** Zoomed in: every folder's files as a ring of pages about it (no layout; a click opens them). */
  drawDeep() {
    this.deepBuilt = true;
    this.deepGroups = new Map();
    this.gDeep.replaceChildren();
    for (const n of this.nodes) {
      if (n.kind !== "folder" || this.expanded.has(n.path)) continue;
      const ctx = new Set(this.ix?.context.get(n.path) ?? []);
      const grp = s("g", { "data-folder": n.path });
      n.info.files.forEach(([name, lines], i) => {
        const a = i * 2.39996 + 0.4, d = n.r + 9 + 5.4 * Math.sqrt(i);
        const x = d * Math.cos(a), y = d * Math.sin(a);
        const r = Math.max(1.8, Math.min(4.2, 1.3 + Math.sqrt(lines) * 0.1));
        grp.append(s("line", { class: "kg-edge kg-edge--contains", x1: (Math.cos(a) * n.r).toFixed(1), y1: (Math.sin(a) * n.r).toFixed(1), x2: x.toFixed(1), y2: y.toFixed(1) }));
        const f = { kind: "file", r, ctx: ctx.has(`${n.path}/${name}`) };
        grp.append(s("g", {
          class: nodeClass(f), transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`,
          onclick: (e) => (e.stopPropagation(), this.reveal(`file:${n.path}/${name}`)),
          onpointerdown: (e) => e.stopPropagation(),
        }, s("title", null, `${n.path}/${name}, ${plural(lines, "line")}. Click to open the folder.`), doc(r)));
      });
      this.deepGroups.set(n.path, grp);
      this.gDeep.append(grp);
    }
    this.paint();
    this.markDeep();
  }

  onView(v) {
    this.world.setAttribute("transform", `translate(${v.x} ${v.y}) scale(${v.k})`);
    this.world.style.setProperty("--k", String(1 / v.k));
    this.ls = Math.min(1.32, Math.max(0.92, 0.8 + 0.36 * Math.sqrt(v.k)));
    this.world.style.setProperty("--ls", this.ls.toFixed(3));
    if (this.placedK && Math.abs(Math.log(v.k / this.placedK)) > 0.12) this.placeLabels();
    this.svg.classList.toggle("is-close", !!this.fitK && v.k / this.fitK >= 1.45);
    const deep = !!this.fitK && v.k / this.fitK >= DEEP;
    if (deep === this.deep) return;
    this.deep = deep;
    this.svg.classList.toggle("is-deep", deep);
    if (deep && !this.deepBuilt) this.drawDeep();
    this.count();
  }

  /**
   * Labels go where they fit, by priority: the lit neighbourhood, then folders by weight, then
   * rules, symbols and files. One that fits nowhere is hidden until the zoom makes room for it,
   * so labels never pile up, at any size of graph.
   */
  placeLabels() {
    if (!this.pz || !this.nodes.length) return;
    const k = this.pz.view.k, ls = this.ls ?? 1;
    this.placedK = k;
    this.placedAt = performance.now();
    const lit = this.lit ?? new Set();
    const shown = this.nodes.filter((n) => !n.hidden);
    // taken space in a coarse grid, so a sheet of thousands of names places as fast as one of thirty
    const CELL = 80 / k, grid = new Map();
    const cellsOf = (b, fn) => {
      for (let gx = Math.floor(b[0] / CELL); gx <= Math.floor(b[2] / CELL); gx++) {
        for (let gy = Math.floor(b[1] / CELL); gy <= Math.floor(b[3] / CELL); gy++) if (fn(gx * 131071 + gy)) return true;
      }
      return false;
    };
    const boxes = { push: (b) => cellsOf(b, (c) => void (grid.get(c) ?? grid.set(c, []).get(c)).push(b)) };
    for (const n of shown) boxes.push([n.x - n.r, n.y - n.r, n.x + n.r, n.y + n.r, n]);
    for (const c of this.counts ?? []) {
      const p = this.countAt(c);
      if (!p.show) continue;
      const w = (fmt(c.l.n).length * 6.6 + 6) / k / 2, h = 8 / k;
      boxes.push([p.x - w, p.y - h, p.x + w, p.y + h, "count"]);
    }
    // the sheet as it shows now, in sheet units: no name may run past it (nor under the controls)
    const rect = this.svg.getBoundingClientRect(), v = this.pz.view, pad = this.pad();
    const sheet = [(8 - v.x) / k, (8 - v.y) / k, (rect.width - 8 - v.x) / k, (rect.height - pad.b + 8 - v.y) / k];
    const onSheet = (b) => b[0] >= sheet[0] && b[1] >= sheet[1] && b[2] <= sheet[2] && b[3] <= sheet[3];
    // the quiet line at the top left is on the sheet too: no title or name goes under it
    if (this.prune && !this.prune.hidden) {
      const b = this.prune.getBoundingClientRect();
      if (b.width) boxes.push([(b.left - rect.left - 6 - v.x) / k, (b.top - rect.top - 6 - v.y) / k, (b.right - rect.left + 6 - v.x) / k, (b.bottom - rect.top + 6 - v.y) / k, "chrome"]);
    }
    const hit = (b, self) => !onSheet(b) || cellsOf(b, (c) => grid.get(c)?.some((o) => o[4] !== self && b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]));
    // heavy folders, then rules (the session), then the rest by weight, then symbols and files
    const rank = (n) => (n.kind === "folder" ? (n.w >= 0.6 ? 0 : 2) : n.kind === "rule" ? (n.audit ? 3 : 1) : { symbol: 4, file: 5 }[n.kind]);
    let items = shown.filter((n) => n.label).sort((a, b) => (lit.has(b.id) - lit.has(a.id)) || rank(a) - rank(b) || (b.w ?? 0) - (a.w ?? 0));
    // a sheet of thousands: only the first few hundred names are tried (the lit ones always); the rest
    // wait for a closer look, so hovering stays quick
    if (shown.length > LIVE_MAX) {
      const cut = new Set(items.filter((n, i) => i < 360 || lit.has(n.id) || n.id === this.focus));
      for (const n of items) if (!cut.has(n) && n.label.style.display !== "none") (n.label.style.display = "none"), (n.lab = n.labBox = null);
      items = [...cut];
    }
    // cluster titles first, heaviest cluster first: outside every hull, clear of nodes and of each
    // other, above or below their own hull. One with no such place is left out until there is room
    const hulls = this.clusterLabels ?? [];
    const inHull = (b) => {
      const pts = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]], [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]];
      return hulls.some((c) => pts.some((p) => inside(p, c.poly)));
    };
    this.clusterPlace = new Map();
    for (const c of hulls) {
      const sides = ["top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"];
      const side = sides.find((sd) => {
        const b = this.spot(c, sd, k, ls);
        return !hit(b, null) && !inHull(b);
      });
      if (!side) {
        c.t.style.display = "none";
        continue;
      }
      this.clusterPlace.set(c.key, side);
      boxes.push([...this.spot(c, side, k, ls, true), "cluster"]);
    }
    // measure every new name in one pass (one layout, not one per label)
    const fresh = items.filter((n) => !n.lw);
    for (const n of fresh) n.label.style.display = "";
    const lens = fresh.map((n) => n.label.getComputedTextLength?.() ?? 0);
    // widths in screen pixels at a label scale of 1
    fresh.forEach((n, i) => (n.lw = lens[i] ? (lens[i] * k) / ls : n.kind === "folder" ? n.path.length * 6.2 : (n.rule ?? n.name).length * 6.7));
    for (const n of items) {
      const t = n.label;
      const h = ((n.kind === "folder" ? 15 : 13) * ls) / k, gap = (n.kind === "folder" && n.ctx ? 6 : 3) / Math.max(k, 0.6) + 2 / k;
      const below = n.r + gap, side = n.r + gap + 1 / k, diag = n.r * 0.72 + gap;
      const cands = (w) => {
        const all = [
          { dx: 0, dy: below, a: "middle", b: "hanging", box: [-w / 2, below, w / 2, below + h] },
          { dx: 0, dy: -below, a: "middle", b: "text-after-edge", box: [-w / 2, -below - h, w / 2, -below] },
          { dx: side, dy: 0, a: "start", b: "central", box: [side, -h / 2, side + w, h / 2] },
          { dx: -side, dy: 0, a: "end", b: "central", box: [-side - w, -h / 2, -side, h / 2] },
          { dx: diag, dy: diag, a: "start", b: "hanging", box: [diag, diag, diag + w, diag + h] },
          { dx: -diag, dy: diag, a: "end", b: "hanging", box: [-diag - w, diag, -diag, diag + h] },
          { dx: diag, dy: -diag, a: "start", b: "text-after-edge", box: [diag, -diag - h, diag + w, -diag] },
          { dx: -diag, dy: -diag, a: "end", b: "text-after-edge", box: [-diag - w, -diag - h, -diag, -diag] },
        ];
        return n.kind === "folder" ? all : [all[2], all[3], all[0]];
      };
      const abs = (c) => [n.x + c.box[0], n.y + c.box[1], n.x + c.box[2], n.y + c.box[3]];
      // a folder is named by its last two parts (zh/pages), else its last (pages); the one pointed at
      // or selected by its whole path. The width scales from the measured two-part name
      const W = (n.lw * ls) / k;
      const own = n.id === this.hover || n.id === this.focus;
      let pick = null, dimText = null;
      if (n.kind === "folder") {
        const parts = n.path.split("/"), leaf = parts.at(-1);
        const two = parts.length > 1 ? `${parts.at(-2)}/` : "";
        const variants = own && parts.length > 2 ? [`${parts.slice(0, -1).join("/")}/`] : [two, ...(two && !own ? [""] : [])];
        for (const dimV of variants) {
          const ratio = (dimV.length + leaf.length) / (two.length + leaf.length);
          pick = cands(W * ratio).find((c) => !hit(abs(c), n));
          if (pick) {
            dimText = dimV;
            break;
          }
        }
        // the one pointed at always shows, whole: over its dimmed neighbours if it must, never off the sheet
        if (!pick && own) {
          dimText = variants[0];
          const ratio = (dimText.length + leaf.length) / (two.length + leaf.length);
          pick = cands(W * ratio).find((c) => onSheet(abs(c))) ?? cands(W * ratio)[0];
        }
        if (t.firstChild?.nodeName === "tspan" && dimText != null) t.firstChild.textContent = dimText;
      } else {
        pick = cands(W).find((c) => !hit(abs(c), n));
        if (!pick && own) pick = cands(W)[0];
      }
      if (!pick) {
        t.style.display = "none";
        n.lab = n.labBox = null;
        continue;
      }
      n.labBox = abs(pick);
      boxes.push([...n.labBox, n]);
      n.lab = pick;
      t.style.display = "";
      t.setAttribute("text-anchor", pick.a);
      t.setAttribute("dominant-baseline", pick.b);
      t.setAttribute("x", (n.x + pick.dx).toFixed(1));
      t.setAttribute("y", (n.y + pick.dy).toFixed(1));
    }
  }

  /** The latest compaction as one line along the skyline: what the agent keeps. The band has the rest. */
  drawStrip() {
    const last = this.ix?.last;
    const broken = (this.ledger?.rules ?? []).filter((r) => r.state === "broken").map((r) => r.id);
    const item = (state, label, ids) => (ids?.length
      ? el("span.kg-strip__i", { data: { state } }, el(`span.mark.mark--${state === "kept" ? "lit" : state}`, { "aria-hidden": "true" }), el("span.kg-strip__k", null, label), el("code", null, ids.join(" ")))
      : null);
    this.strip.replaceChildren(...(last
      ? [el("span", null, `Last compaction${last.at ? `, ${when(last.at)}` : ""}`), item("kept", "kept", last.kept), item("weak", "weak", last.weak),
        item("lost", "lost", last.lost), item("restored", "restored", last.restored), item("broken", "broken since", broken)]
      : [el("span", null, "No compaction yet: every rule is as filed.")]).filter(Boolean));
  }

  pad() {
    return this.svg.getBoundingClientRect().width < 760 ? { l: 12, r: 12, t: 24, b: 60 } : PAD;
  }

  fit(glide = false) {
    if (!this.nodes?.length) return;
    cancelAnimationFrame(this.glide); // a glide still under way would undo this
    const from = { ...this.pz.view };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of this.nodes) {
      if (n.hidden) continue;
      x0 = Math.min(x0, n.x - n.r); x1 = Math.max(x1, n.x + n.r);
      y0 = Math.min(y0, n.y - n.r); y1 = Math.max(y1, n.y + n.r + 18);
    }
    for (const b of this.clusterBoxes ?? []) {
      x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1);
      y0 = Math.min(y0, b.y0); y1 = Math.max(y1, b.y1);
    }
    if (!Number.isFinite(x0)) return;
    this.pz.fit({ x0: x0 - 20, x1: x1 + 20, y0, y1 }, this.pad());
    this.fitK = this.pz.view.k;
    this.onView(this.pz.view);
    this.placeLabels();
    // and once more with the names placed, so none hangs off the sheet or under a panel
    for (const n of this.nodes) {
      if (!n.labBox || n.hidden) continue;
      x0 = Math.min(x0, n.labBox[0]); x1 = Math.max(x1, n.labBox[2]);
      y0 = Math.min(y0, n.labBox[1]); y1 = Math.max(y1, n.labBox[3]);
    }
    this.pz.fit({ x0: x0 - 12, x1: x1 + 12, y0, y1 }, this.pad());
    this.fitK = this.pz.view.k;
    if (glide && !reduced() && !document.hidden) {
      const to = { ...this.pz.view };
      this.pz.set(from);
      return this.glideTo(to, false);
    }
    this.onView(this.pz.view);
    this.placeLabels();
  }

  /** Ease the view to `to` (an exponential ease-out); a press or a wheel on the sheet stops it. */
  glideTo(to, user = true) {
    const from = { ...this.pz.view };
    cancelAnimationFrame(this.glide);
    if (reduced() || document.hidden) return this.pz.set(to, user);
    const t0 = performance.now(), dur = 520;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(2, -10 * t);
      this.pz.set({ k: from.k + (to.k - from.k) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }, user);
      if (t < 1) this.glide = requestAnimationFrame(step);
      else this.placeLabels();
    };
    this.glide = requestAnimationFrame(step);
  }

  resize() {
    if (this.built && !this.pz.touched) this.fit();
  }

  /** The codebase changed (a new city.json): the model and the skyline built again, positions kept. */
  refresh() {
    if (!this.built) return; // show() builds from the current data
    for (const p of [...this.expanded]) if (!this.data.folders.has(p)) this.expanded.delete(p);
    for (const p of [...this.wantFolders]) if (!this.data.folders.has(p)) this.wantFolders.delete(p);
    this.skyKey = null; // the skyline is drawn from the folders
    this.rebuild();
    if (this.focus && !this.root.hidden) this.onSelect(this.byId.get(this.focus) ?? null);
  }

  show() {
    if (!this.built) this.build();
    else {
      this.resize();
      this.run(0.05);
    }
  }

  // ───────────── selection ─────────────

  select(id) {
    this.focus = id;
    let n = id ? this.byId.get(id) ?? null : null;
    // a pruned graph: a selected folder brings its closest neighbours (and the links to them) onto the sheet
    if (n && graphSel.partial && !this.showAll) {
      const p = n.folder ?? n.path;
      if (this.data.linksOf(p).slice(0, NEIGHBOURS).some((l) => !this.byId.has(l.path))) {
        const touched = this.pz.touched;
        this.pz.touched = true;
        this.rebuild();
        this.pz.touched = touched;
        n = this.byId.get(id) ?? null;
      }
    }
    graphSel.node = n;
    this.mark();
    this.onSelect(n);
  }

  /**
   * Select any node by id, from the search, the band or a page zoomed in: open its folder when it
   * is a file or symbol, show its type if filtered out, select it, bring it to the middle, focus it.
   */
  reveal(id) {
    let n = this.byId.get(id);
    if (!n) {
      const e = this.index.get(id);
      if (!e) return;
      if (e.folder) this.wantFolders.add(e.folder); // in a big repo it may not be on the sheet yet
      if (e.kind === "file" || e.kind === "symbol") {
        this.expanded.add(e.folder);
        this.want.add(id);
        for (const k of ["file", "symbol", "contains"]) this.off.delete(k);
      }
      const touched = this.pz.touched;
      this.pz.touched = true; // keep the view where it is; centring follows
      this.rebuild();
      this.pz.touched = touched;
      n = this.byId.get(id);
      if (!n) return;
    }
    if (this.off.has(n.kind)) this.setOff(n.kind, false);
    this.select(n.id);
    this.centerOn(n);
    this.follow = n.id; // and again once the layout rests
    n.node.focus({ preventScroll: true });
  }

  /** Glide the view so a node sits in the middle of the free sheet, closer in for small nodes. */
  centerOn(n, close = n.kind === "file" || n.kind === "symbol" ? 2.4 : 1.25, out = false) {
    const r = this.svg.getBoundingClientRect();
    const p = this.pad();
    const want = (this.fitK ?? 1) * close;
    const k = Math.min(this.pz.max, out ? Math.min(this.pz.view.k, want) : Math.max(this.pz.view.k, want));
    const to = { k, x: p.l + (r.width - p.l - p.r) / 2 - n.x * k, y: p.t + (r.height - p.t - p.b) / 2 - n.y * k };
    this.glideTo(to);
  }

  /** The hovered node (else the selected one) and its neighbours stay; everything else steps back. */
  mark() {
    const id = this.hover ?? this.focus;
    const near = new Set(id ? [id, ...(this.adj?.get(id) ?? [])] : []);
    this.lit = near;
    this.svg.classList.toggle("has-lit", !!id);
    for (const n of this.nodes) {
      n.node.classList.toggle("is-near", near.has(n.id));
      n.node.classList.toggle("is-focus", n.id === this.focus);
      n.node.classList.toggle("is-hover", n.id === this.hover);
      n.node.setAttribute("aria-pressed", String(n.id === this.focus));
      n.label?.classList.toggle("is-near", near.has(n.id));
    }
    for (const l of this.links) l.node.classList.toggle("is-near", !!id && (l.source.id === id || l.target.id === id));
    this.drawCounts(id);
    this.markDeep();
    this.placeLabels(); // the lit neighbourhood's names come first
  }

  /**
   * Where a route's count goes: just off the neighbour's circle, on its line, so it reads as that
   * neighbour's; none where the line is too short on screen to hold one.
   */
  countAt(c) {
    const me = c.l.source.id === c.id ? c.l.source : c.l.target, nb = me === c.l.source ? c.l.target : c.l.source;
    const dx = me.x - nb.x, dy = me.y - nb.y, len = Math.hypot(dx, dy) || 1, k = this.pz?.view.k ?? 1;
    const off = nb.r + 12 / k;
    return { x: nb.x + (dx / len) * off, y: nb.y + (dy / len) * off, show: (len - me.r - nb.r) * k >= 34, k };
  }

  /** How many imports each lit route carries, written on the line: thicker reads as a number. */
  drawCounts(id) {
    const n = id && this.byId.get(id);
    const routes = n?.kind === "folder" ? this.links.filter((l) => l.kind === "imports" && (l.source.id === id || l.target.id === id) && !l.source.hidden && !l.target.hidden) : [];
    this.counts = routes.sort((a, b) => b.n - a.n).slice(0, 16).map((l) => ({ l, id, t: s("text", { class: "kg-count" }, fmt(l.n)) }));
    this.gCounts.replaceChildren(...this.counts.map((c) => c.t));
    if (this.counts.length) this.paint();
  }

  markDeep() {
    if (!this.deepBuilt || !this.lit) return;
    for (const [path, g] of this.deepGroups) g.classList.toggle("is-near", this.lit.has(path));
  }

  toggleFiles(path) {
    const open = !this.expanded.has(path);
    if (open) {
      this.expanded.add(path);
      for (const k of ["file", "symbol", "contains"]) this.off.delete(k);
    } else this.expanded.delete(path);
    const touched = this.pz.touched;
    this.pz.touched = true; // the view moves to the folder instead of refitting
    this.rebuild();
    this.pz.touched = touched;
    // opened: come close enough to read its files; closed: step back
    const n = this.byId.get(path);
    if (n && open) this.centerOn(n, 2.2);
    else if (n) this.centerOn(n, 1.1, true);
    return open;
  }

  get selectedPath() {
    const n = this.nodes?.find((x) => x.id === this.focus);
    return n?.kind === "folder" ? n.path : n?.folder ?? null;
  }
}

