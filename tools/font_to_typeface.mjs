// Convert a font file to three.js typeface JSON (the format FontLoader reads), keeping only
// the characters the city needs. Mirrors three/examples/jsm/loaders/TTFLoader.js `convert`.
// Usage: node tools/font_to_typeface.mjs <font.woff|ttf> <out.json>
import { readFileSync, writeFileSync } from "node:fs";
import * as opentype from "../web/node_modules/opentype.js/dist/opentype.mjs";

const [src, out] = process.argv.slice(2);
const buf = readFileSync(src);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const keep = new Set([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;!?'\"()/-_=+*#&%<>[]{}@"]);

const round = Math.round;
const scale = 100000 / ((font.unitsPerEm || 2048) * 72);
const glyphs = {};
for (const ch of keep) {
  const glyph = font.charToGlyph(ch);
  if (!glyph) continue;
  const token = { ha: round(glyph.advanceWidth * scale), x_min: round((glyph.xMin ?? 0) * scale), x_max: round((glyph.xMax ?? 0) * scale), o: "" };
  for (const c of glyph.path.commands) {
    const type = c.type.toLowerCase() === "c" ? "b" : c.type.toLowerCase();
    token.o += type + " ";
    if (c.x !== undefined) token.o += round(c.x * scale) + " " + round(c.y * scale) + " ";
    if (c.x1 !== undefined) token.o += round(c.x1 * scale) + " " + round(c.y1 * scale) + " ";
    if (c.x2 !== undefined) token.o += round(c.x2 * scale) + " " + round(c.y2 * scale) + " ";
  }
  glyphs[ch] = token;
}
const json = {
  glyphs,
  familyName: font.getEnglishName("fullName"),
  ascender: round(font.ascender * scale),
  descender: round(font.descender * scale),
  underlinePosition: font.tables.post.underlinePosition,
  underlineThickness: font.tables.post.underlineThickness,
  boundingBox: { xMin: font.tables.head.xMin, xMax: font.tables.head.xMax, yMin: font.tables.head.yMin, yMax: font.tables.head.yMax },
  resolution: 1000,
};
writeFileSync(out, JSON.stringify(json));
console.log(`${Object.keys(glyphs).length} glyphs -> ${out}`);
