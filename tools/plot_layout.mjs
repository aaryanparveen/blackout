#!/usr/bin/env node
/*
 * Draws the district plan (web/src/layout.js) as an SVG map: lib buildings, planned buildings
 * labelled by path with their front edge marked, streets, blocks, adjacency links, camera eyes.
 * Map orientation: the camera's view down the street (-z) points up; the plaza is at the bottom.
 *
 *   node tools/plot_layout.mjs [out.svg]      (default: tools/layout-plan.svg)
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { planDistrict, LIB_BOXES } from "../web/src/layout.js";
import { DISTRICT } from "../web/src/district-data.js";
import { FOLDERS } from "../web/src/codebase.js";

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "layout-plan.svg"));
const plan = planDistrict({ libBoxes: LIB_BOXES, folders: DISTRICT.map((d) => ({ path: d.path, files: d.files, loc: d.lines })) });

// shot eyes from director.js (target - forward * distance), for checking nothing stands on them
const EYES = { "title-open": [10, 39], crane: [-32, 17], diag: [-25, 11], worm: [-7, 2], overhead: [0, 27], street: [0, -37] };

const V = { x0: -192, x1: 192, z0: -300, z1: 64 };
const PX = 3; // px per metre
const C = {
  bg: "#15101d", lot: "#211a2b", street: "#3b3349", streetLine: "#6a6080", block: "#7d7294",
  lib: "#5b3f86", libStroke: "#c9b3ff", front: "#ffe2a8", tests: "#2f8a83", docs: "#b8862c", gate: "#d4571c",
  far: "#6c6a86", text: "#f3e7d3", dim: "#a99fc0", link: "#ffcf6e", eye: "#ff4d6d", keep: "#ff9a3c",
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const f1 = (v) => Math.round(v * 10) / 10;
const parts = [];
const add = (s) => parts.push(s);

/** The front edge of a rect facing `faces`, as a line. */
function frontLine(r, faces) {
  if (faces === "+z") return [r.x0, r.z1, r.x1, r.z1];
  if (faces === "-z") return [r.x0, r.z0, r.x1, r.z0];
  if (faces === "+x") return [r.x1, r.z0, r.x1, r.z1];
  return [r.x0, r.z0, r.x0, r.z1];
}
const nearest = (r, x, z) => [Math.max(r.x0, Math.min(r.x1, x)), Math.max(r.z0, Math.min(r.z1, z))];
const libRect = (b) => ({ x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z });

// ── ground, keep-outs ──
add(`<rect x="${V.x0}" y="${V.z0}" width="${V.x1 - V.x0}" height="${V.z1 - V.z0}" fill="${C.bg}"/>`);
add(`<rect x="-160" y="-278" width="320" height="353" fill="${C.lot}"/>`);
add(`<defs><pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="3" stroke="${C.keep}" stroke-width="0.5" opacity="0.5"/></pattern></defs>`);
for (const k of plan.reserved.filter((k) => !k.name.startsWith("lib/"))) {
  const r = k.rect, z0 = Math.max(r.z0, V.z0);
  add(`<rect x="${r.x0}" y="${z0}" width="${r.x1 - r.x0}" height="${r.z1 - z0}" fill="url(#hatch)" stroke="${C.keep}" stroke-width="0.4" stroke-dasharray="2 1.5" opacity="0.7"/>`);
}

// ── streets ──
for (const s of plan.streets) {
  const [ax, az] = s.from, [bx, bz] = s.to, w = s.width;
  const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
  const x = alongX ? Math.min(ax, bx) : ax - w / 2, z = alongX ? az - w / 2 : Math.min(az, bz);
  const W = alongX ? Math.abs(bx - ax) : w, H = alongX ? w : Math.abs(bz - az);
  add(`<rect x="${x}" y="${z}" width="${W}" height="${H}" fill="${s.kind === "main" ? "#4a3f5c" : C.street}"/>`);
  add(`<line x1="${ax}" y1="${az}" x2="${bx}" y2="${bz}" stroke="${C.streetLine}" stroke-width="0.25" stroke-dasharray="3 3"/>`);
}

// ── blocks ──
for (const b of plan.blocks) {
  const r = b.rect;
  add(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="none" stroke="${C.block}" stroke-width="0.35" stroke-dasharray="1.5 1.5" opacity="0.8"/>`);
  add(`<text x="${r.x0 + 1.2}" y="${r.z0 + 3.4}" font-size="2.6" font-style="italic" fill="${b.members.length ? C.dim : "#6f6684"}">${esc(b.name)}</text>`);
}

// ── street names, on top of the block outlines ──
for (const s of plan.streets) {
  const [ax, az] = s.from, [bx, bz] = s.to;
  const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
  const len = Math.hypot(bx - ax, bz - az);
  const fs = 2.6;
  if (alongX) {
    const x = s.name === "far street" ? 0 : s.kind === "cross" && ax < 0 ? bx - 8 : ax + 8;
    add(`<text x="${x}" y="${az + fs * 0.36}" font-size="${fs}" fill="${C.text}" opacity="0.85" text-anchor="${s.name === "far street" ? "middle" : ax < 0 && s.kind === "cross" ? "end" : "start"}" font-weight="600" letter-spacing="0.3">${esc(s.name)}</text>`);
  } else {
    const cz = s.kind === "main" ? -120 : s.name.includes("road") ? Math.min(az, bz) + len * 0.12 : Math.max(az, bz) - len * 0.5;
    add(`<text transform="translate(${ax + fs * 0.36} ${cz}) rotate(-90)" font-size="${fs}" fill="${C.text}" opacity="0.85" text-anchor="middle" font-weight="600" letter-spacing="0.3">${esc(s.name)}</text>`);
  }
}

// ── lib buildings ──
for (const [k, b] of Object.entries(LIB_BOXES)) {
  const r = libRect(b);
  add(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="${C.lib}" stroke="${C.libStroke}" stroke-width="0.5"/>`);
  const [x1, y1, x2, y2] = frontLine(r, b.faces);
  add(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.front}" stroke-width="1.1"/>`);
  const label = FOLDERS[k]?.label ?? `lib/${k}`;
  const loc = (FOLDERS[k]?.files ?? []).reduce((a, [, l]) => a + l, 0);
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const tall = r.z1 - r.z0 > 2.5 * (r.x1 - r.x0);
  const t = tall ? `transform="translate(${cx} ${cz}) rotate(-90)" x="0" y="0"` : `x="${cx}" y="${cz}"`;
  add(`<text ${t} font-size="4" font-weight="700" fill="#fff" text-anchor="middle">${esc(label)}</text>`);
  add(`<text ${tall ? `transform="translate(${cx + 4} ${cz}) rotate(-90)" x="0" y="0"` : `x="${cx}" y="${cz + 4.2}"`} font-size="2.6" fill="${C.libStroke}" text-anchor="middle">${loc} lines · ${b.height} m</text>`);
}

// ── adjacency links ──
for (const [p, b] of Object.entries(plan.buildings)) {
  if (!b.near) continue;
  const [nx, nz] = nearest(libRect(LIB_BOXES[b.near]), b.x, b.z);
  add(`<line x1="${b.x}" y1="${b.z}" x2="${nx}" y2="${nz}" stroke="${C.link}" stroke-width="0.45" stroke-dasharray="1.6 1" opacity="0.9"/>`);
  add(`<circle cx="${nx}" cy="${nz}" r="0.9" fill="${C.link}"/>`);
}

// ── unnamed infill ──
for (const b of plan.fillers ?? []) {
  const r = b.rect;
  add(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="#8d84a3" fill-opacity="${f1(10 + 45 * (b.height / 28)) / 100}" stroke="#8d84a3" stroke-width="0.2"/>`);
  const [x1, y1, x2, y2] = frontLine(r, b.faces);
  add(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.front}" stroke-width="0.45" opacity="0.55"/>`);
}

// ── planned buildings ──
const maxH = Math.max(...Object.values(plan.buildings).map((b) => b.height));
for (const [p, b] of Object.entries(plan.buildings)) {
  const r = b.rect;
  const fill = C[b.quarter] ?? C.far;
  const op = 0.35 + 0.6 * (b.height / maxH);
  add(`<rect x="${r.x0}" y="${r.z0}" width="${r.x1 - r.x0}" height="${r.z1 - r.z0}" fill="${fill}" fill-opacity="${f1(op * 100) / 100}" stroke="${C.text}" stroke-width="0.3"/>`);
  const [x1, y1, x2, y2] = frontLine(r, b.faces);
  add(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.front}" stroke-width="1.1"/>`);
  // label: the path split at its last slash when the lot is narrow
  const w = r.x1 - r.x0;
  const segs = p.length * 1.45 > w ? [p.slice(0, p.lastIndexOf("/") + 1) || p, p.slice(p.lastIndexOf("/") + 1)].filter(Boolean) : [p];
  const fs = Math.min(2.8, Math.max(1.2, (w - 1) / (Math.max(...segs.map((s) => s.length)) * 0.62)));
  const ty = b.z - segs.length * fs * 0.55;
  segs.forEach((s, i) => add(`<text x="${b.x}" y="${ty + i * fs * 1.1}" font-size="${f1(fs)}" font-weight="700" fill="#fff" text-anchor="middle">${esc(s)}</text>`));
  const st = Math.min(2.2, Math.max(1.1, (w - 1) / 9));
  add(`<text x="${b.x}" y="${ty + segs.length * fs * 1.1 + 0.6}" font-size="${f1(st)}" fill="${C.text}" text-anchor="middle">${b.height} m</text>`);
  add(`<text x="${b.x}" y="${ty + segs.length * fs * 1.1 + 0.8 + st * 1.1}" font-size="${f1(st * 0.85)}" fill="${C.text}" text-anchor="middle" opacity="0.85">${b.files} f · ${b.loc} l</text>`);
}

// ── camera eyes ──
for (const [name, [x, z]] of Object.entries(EYES)) {
  add(`<circle cx="${x}" cy="${z}" r="1.3" fill="${C.eye}" stroke="#fff" stroke-width="0.3"/>`);
  add(`<text x="${x + 2}" y="${z + 1}" font-size="2.4" fill="${C.eye}">${name}</text>`);
}

// ── legend ──
const lx = V.x0 + 4, ly = 4;
add(`<g font-size="3">
  <text x="${lx}" y="${ly + 2}" font-size="5" font-weight="700" fill="${C.text}">axios @ 6ab4e94 · district plan</text>
  <text x="${lx}" y="${ly + 7}" fill="${C.dim}" font-size="2.6">↑ −z: the camera's view down the street · 1 grid cell = 1 block</text>
  ${[["lib/ (Blender, fixed)", C.lib], ["tests/", C.tests], ["docs/", C.docs], ["gate: examples, sandbox, scripts", C.gate]]
    .map(([t, c], i) => `<rect x="${lx}" y="${ly + 10 + i * 4.4}" width="5" height="3" fill="${c}"/><text x="${lx + 7}" y="${ly + 12.5 + i * 4.4}" fill="${C.text}">${esc(t)}</text>`).join("\n  ")}
  <line x1="${lx}" y1="${ly + 29.6}" x2="${lx + 5}" y2="${ly + 29.6}" stroke="${C.front}" stroke-width="1.1"/><text x="${lx + 7}" y="${ly + 30.6}" fill="${C.text}">front (faces its street)</text>
  <line x1="${lx}" y1="${ly + 34}" x2="${lx + 5}" y2="${ly + 34}" stroke="${C.link}" stroke-width="0.6" stroke-dasharray="1.6 1"/><text x="${lx + 7}" y="${ly + 35}" fill="${C.text}">stands by the lib folder it tests / documents</text>
  <circle cx="${lx + 2.5}" cy="${ly + 38.6}" r="1.3" fill="${C.eye}"/><text x="${lx + 7}" y="${ly + 39.6}" fill="${C.text}">camera eye of a shot</text>
  <rect x="${lx}" y="${ly + 42}" width="5" height="3" fill="url(#hatch)" stroke="${C.keep}" stroke-width="0.3"/><text x="${lx + 7}" y="${ly + 44.5}" fill="${C.text}">keep-out: plaza, main street corridor</text>
  <text x="${lx}" y="${ly + 50}" fill="${C.dim}" font-size="2.4">shade = height · label: height · files · lines</text>
</g>`);
if (plan.issues.length) add(`<text x="${V.x1 - 4}" y="${V.z1 - 4}" font-size="3" fill="${C.eye}" text-anchor="end">${plan.issues.length} issues: ${esc(plan.issues.join(" | "))}</text>`);

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${V.x0} ${V.z0} ${V.x1 - V.x0} ${V.z1 - V.z0}" width="${(V.x1 - V.x0) * PX}" height="${(V.z1 - V.z0) * PX}" font-family="IBM Plex Mono, Consolas, monospace">
${parts.join("\n")}
</svg>
`;
writeFileSync(out, svg);
// the same map inline in a page, for viewers that show HTML but not bare SVG (the app's Browser pane)
const page = out.replace(/\.svg$/i, "") + ".html";
writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>district plan</title><body style="margin:0;background:${C.bg}">\n${svg.replace(/^<\?xml[^>]*>\n/, "")}</body>\n`);
console.log(`${Object.keys(plan.buildings).length} buildings, ${plan.streets.length} streets, ${plan.issues.length} issues -> ${out} (+ ${page})`);
for (const i of plan.issues) console.log("  !", i);
