/*
 * Which mapped codebase the viewer shows.
 *
 * By default the viewer reads data/city.json, data/notes.json, data/ledger.json and data/history.json
 * (axios, and the scripted Story). `?data=<name>` shows another codebase instead: its files live in
 * data/<name>/, written there by `blackout analyze --out`, the MCP server (BLACKOUT_CITY, BLACKOUT_NOTES,
 * BLACKOUT_LEDGER) and `blackout history --out`. The demo's own files (data/demo/, data/story-ledger.json)
 * are never redirected; they only apply to the demo's repo anyway.
 *
 * Every module builds its URLs as `${base}data/<file>`, so the redirect lives here, in one place, rather
 * than in each loader.
 */

const name = new URLSearchParams(location.search).get("data");

/** The dataset's name, or null for the default (the axios demo). Plain names only. */
export const DATASET = name && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) && !name.includes("..") ? name : null;

if (DATASET) {
  const fetch0 = window.fetch.bind(window);
  const own = `${DATASET.replace(/[.]/g, "\\.")}/`;
  const skip = new RegExp(`(^|/)data/(?!demo/|story-ledger\\.json|${own})`);
  const redirect = (url) => url.replace(skip, `$1data/${DATASET}/`);
  window.fetch = (input, init) => fetch0(typeof input === "string" ? redirect(input) : input instanceof URL ? new URL(redirect(input.href)) : input, init);
}
