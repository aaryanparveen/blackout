import { setPaleMoons, PALE_MAX } from "../sky.js";

/*
 * C8 moon phases: one small pale moon in the sky per compaction so far, in an arc high to the left of
 * the red moon (sky.js paints them, a quarter of its size, outside the moon shot's frame). The newest
 * leads the arc; older ones step along it. They fade out while the FORGOTTEN lettering is up.
 *
 * Each moon's phase is what its compaction kept: the share of the checked rules the summary kept
 * (a weakened rule counts half). A full moon kept everything; a thin crescent lost most of it.
 *
 * Explore: the live ledger's compactions. Story: hidden, unless the script's state carries
 * `compactions` (the ledger's array), so the moons follow its beats. History: hidden.
 */

/** The share of a compaction's checked rules that its summary kept (0..1); nothing checked is full. */
export function keptShare(c) {
  const kept = c?.kept?.length ?? 0, weak = c?.weak?.length ?? 0, lost = c?.lost?.length ?? 0;
  const n = kept + weak + lost;
  return n ? (kept + 0.5 * weak) / n : 1;
}

export function create(ctx) {
  const sky = ctx.city?.sky;
  if (!sky?.material?.uniforms?.uPale) return null; // a sky without the pale moons: nothing to do
  // one record per compaction, keyed by its index: where it stands on the arc, and its fade
  const moons = [];
  let live = [];

  const want = (state) => {
    if (ctx.tab === "explore") return live;
    if (ctx.tab === "story" && Array.isArray(state?.compactions)) return state.compactions;
    return [];
  };

  return {
    onLedger(l) {
      live = Array.isArray(l?.compactions) ? l.compactions : [];
    },
    update(state, dt) {
      const list = want(state);
      const n = list.length;
      const k = 1 - Math.exp(-dt * 2.2);
      // the red word has the sky to itself
      const quiet = state?.forgotten ? 0 : 1;
      for (let i = 0; i < Math.max(n, moons.length); i++) {
        const m = (moons[i] ??= { slot: Math.max(0, n - 1 - i) - 0.6, a: 0, lit: 1 });
        const on = i < n;
        if (on) m.lit = keptShare(list[i]);
        // newest (the last) at slot 0, leading the arc
        const slot = on ? n - 1 - i : m.slot;
        m.slot += (slot - m.slot) * k;
        m.a += ((on && slot < PALE_MAX ? quiet : 0) - m.a) * (quiet ? k : 1 - Math.exp(-dt * 6));
      }
      while (moons.length > n && moons.at(-1).a < 0.002) moons.pop();
      // the newest first, so the oldest are the ones left out past PALE_MAX
      const shown = [];
      for (let i = moons.length - 1; i >= 0 && shown.length < PALE_MAX; i--) if (moons[i].a > 0.002) shown.push(moons[i]);
      setPaleMoons(sky, shown);
    },
  };
}
