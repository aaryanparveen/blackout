import * as THREE from "three";
import { FontLoader } from "three/addons/loaders/FontLoader.js";
import { TextGeometry } from "three/addons/geometries/TextGeometry.js";
import { INK } from "./materials.js";

/*
 * Real extruded type for the city. Each piece of text is a toon or glowing face with a
 * black, slightly larger bevelled copy just behind it, so letters carry the same ink line
 * as the Blender buildings.
 */

const fonts = {};
export async function loadFonts(base) {
  const loader = new FontLoader();
  const [display, gothic] = await Promise.all([
    loader.loadAsync(`${base}fonts/dela-gothic.typeface.json`),
    loader.loadAsync(`${base}fonts/zen-kaku-700.typeface.json`),
  ]);
  fonts.display = display;
  fonts.gothic = gothic;
}

const inkMat = new THREE.MeshBasicMaterial({ color: INK });

/**
 * @param {string} text
 * @param {{ size:number, depth?:number, font?:'display'|'gothic', material:THREE.Material, outline?:number, align?:'left'|'center' }} o
 * @returns {THREE.Group} origin at the left (or centre) of the baseline, facing +Z
 */
export function text3d(text, { size, depth = size * 0.18, font = "display", material, outline = size * 0.07, align = "center" }) {
  const f = fonts[font];
  const face = new TextGeometry(text, { font: f, size, depth, curveSegments: 4, bevelEnabled: false });
  face.computeBoundingBox();
  const bb = face.boundingBox;
  const dx = align === "center" ? -(bb.max.x + bb.min.x) / 2 : -bb.min.x;
  face.translate(dx, 0, 0);
  const g = new THREE.Group();
  const m = new THREE.Mesh(face, material);
  g.add(m);
  if (outline > 0) {
    const rim = new TextGeometry(text, {
      font: f, size, depth: depth * 0.6, curveSegments: 4,
      bevelEnabled: true, bevelThickness: 0.001, bevelSize: outline, bevelSegments: 1,
    });
    rim.translate(dx, 0, -depth * 0.25);
    const r = new THREE.Mesh(rim, inkMat);
    g.add(r);
  }
  g.userData.width = bb.max.x - bb.min.x;
  g.userData.height = size;
  g.userData.face = m;
  return g;
}

/** Break text into lines that fit `maxWidth` metres at `size`, measured with the real glyphs. */
export function wrapLines(text, size, maxWidth, font = "gothic") {
  const f = fonts[font];
  const scale = size / f.data.resolution;
  const adv = (s) => [...s].reduce((w, ch) => w + ((f.data.glyphs[ch] ?? f.data.glyphs["?"]).ha * scale), 0);
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const t = line ? `${line} ${word}` : word;
    if (adv(t) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = t;
  }
  if (line) lines.push(line);
  return { lines, adv };
}
