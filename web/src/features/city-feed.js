/*
 * The city grows (CONTRACTS 2e): data/city.json is polled like the ledger. When it changes (its
 * `rev`, or its folders and links when it has no rev), city.applyCityData places the new folders'
 * buildings on their plots (they rise) and takes the gone ones down (they sink). Then picking,
 * the shared codebase model (the band reads it), the Map and the Graph are refreshed to see them.
 *
 * While History shows an old version nothing is applied; the change waits until the tab is left.
 * Rooms follow the ledger: city.applyLedger raises a generated building a storey when a rule is
 * filed and its rooms are full (CONTRACTS 2f), so nothing here is needed for that.
 */
import { CityData } from "../ui/data.js";

const EVERY = 2500; // ms between polls
const SLOW = 15000; // ms between full reads when the server gives no validators (no ETag / Last-Modified)
const stampOf = (json) => (json?.rev != null ? `rev:${json.rev}` : `${JSON.stringify(json?.folders ?? null)}|${JSON.stringify(json?.links ?? null)}`);

/**
 * What a HEAD request says about the file without downloading it. city.json can be several MB (n8n:
 * 5–6.5 MB); fetching and parsing it every 2.5 s cost n8n most of its frame rate.
 */
const versionOf = (res) => {
  const tag = res.headers.get("etag"), mod = res.headers.get("last-modified"), len = res.headers.get("content-length");
  return tag || mod ? `${tag ?? ""}|${mod ?? ""}|${len ?? ""}` : null;
};

export function create(ctx) {
  const { city } = ctx;
  if (typeof city?.applyCityData !== "function") return null;
  const url = `${ctx.base}data/city.json`; // ?data=<name> is redirected by dataset.js
  let stamp = ctx.data?.json ? stampOf(ctx.data.json) : null; // the city as it was loaded
  let waiting = null, busy = false, stale = { map: false, graph: false };
  let version = undefined; // the file's last seen validators; null when the server gives none
  let lastFull = 0;

  /** True when the file may have changed since the last full read (a cheap HEAD, no body). */
  async function changed() {
    try {
      const head = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (head.ok) {
        const v = versionOf(head);
        if (v !== null) {
          if (v === version) return false;
          version = v;
          return true;
        }
      }
    } catch {
      // no HEAD support: fall through to a slow full read
    }
    version = null;
    if (performance.now() - lastFull < SLOW) return false;
    return true;
  }

  async function poll() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      if (!(await changed())) return;
      lastFull = performance.now();
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return;
      const json = await res.json();
      if (!Array.isArray(json?.folders) || !json.folders.length) return;
      const s = stampOf(json);
      if (stamp === null) stamp = s; // no city.json at load: this first read is the baseline
      if (s === stamp) return;
      stamp = s;
      waiting = json;
      apply();
    } catch (e) {
      console.warn("[city-feed]", e);
    } finally {
      busy = false;
    }
  }

  function apply() {
    if (!waiting || ctx.tab === "history") return;
    const json = waiting;
    waiting = null;
    const out = city.applyCityData(json);
    refreshData(json);
    if (!out.added.length && !out.removed.length && !out.updated.length) return; // a new rev, the same city
    ctx.world?.refresh?.();
    // a rising building's meshes settle into its block a moment later
    setTimeout(() => ctx.world?.refresh?.(), 1600);
    stale = { map: true, graph: true };
    refreshViews();
    if (out.added.length || out.removed.length || out.pending.length) {
      console.info(`[city-feed] added ${out.added.join(", ") || "none"}; removed ${out.removed.join(", ") || "none"}${out.pending.length ? `; waiting: ${out.pending.join(", ")}` : ""}`);
    }
  }

  /** the codebase model the band, Map and Graph read: ui/data.js setCity() when it has one */
  function refreshData(json) {
    const d = ctx.data;
    if (!d) return;
    if (typeof d.setCity === "function") return d.setCity(json);
    // until then: the same object, read again from the new city.json, its notes and listeners kept
    const next = new CityData(json, { generated: true, base: d.base });
    for (const k of ["generated", "json", "repo", "folders", "directed", "links", "byLength"]) d[k] = next[k];
    if (d.notes instanceof Map) d.notes = new Map([...d.notes].filter(([p]) => d.folders.has(p)));
  }

  /** the Map and the Graph are drawn from the model: draw them again (now if on show, else when shown) */
  function refreshViews() {
    const { map, graph, tab } = ctx;
    if (stale.map && map) {
      if (typeof map.refresh === "function") map.refresh();
      else if (map.built && tab === "map") map.build();
      else if (map.built) map.built = false; // CityMap.show() builds it afresh
      stale.map = false;
    }
    if (stale.graph && graph) {
      if (typeof graph.refresh === "function") (graph.refresh(), (stale.graph = false));
      else if (!graph.built) stale.graph = false; // built from the new model when first shown
      else if (tab === "graph") (graph.rebuild(), (stale.graph = false));
    }
  }

  setInterval(poll, EVERY);
  poll();
  return {
    onTab(name) {
      if (name !== "history") apply();
      refreshViews();
    },
  };
}
