// Print the node tree of a GLB: names, positions, mesh materials. Usage: node list_nodes.mjs file.glb
import { readFileSync } from "node:fs";
const b = readFileSync(process.argv[2]);
const len = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + len).toString("utf8"));
const mats = (j.materials || []).map((m) => m.name);
const fmt = (a) => (a ? a.map((v) => +v.toFixed(2)).join(",") : "-");
function walk(i, d) {
  const n = j.nodes[i];
  let line = `${"  ".repeat(d)}${n.name}  t=${fmt(n.translation)} r=${fmt(n.rotation)} s=${fmt(n.scale)}`;
  if (n.mesh !== undefined) {
    const m = j.meshes[n.mesh];
    line += `  mesh[${m.primitives.map((p) => mats[p.material]).join("|")}]`;
  }
  if (n.camera !== undefined) line += `  CAMERA ${JSON.stringify(j.cameras[n.camera])}`;
  if (n.extras) line += `  extras=${JSON.stringify(n.extras)}`;
  console.log(line);
  (n.children || []).forEach((c) => walk(c, d + 1));
}
j.scenes[j.scene || 0].nodes.forEach((i) => walk(i, 0));
console.log("materials with extras:", (j.materials || []).filter((m) => m.extras).map((m) => `${m.name}=${JSON.stringify(m.extras)}`).join(" ; "));
