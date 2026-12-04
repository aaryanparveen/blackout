---
inclusion: fileMatch
globs: "README.md,design/**"
---

# Blackout – product

Blackout maps a coding agent's session over a codebase, makes compaction loss visible as a city-wide blackout, and surgically restores only the rules the summary dropped.

## Core problem

Long agent sessions get compacted. Exact rules ("no new runtime dependencies", "only retry idempotent methods") get paraphrased or dropped. Nothing tells you which. The agent then breaks a rule it once knew.

## What it does

1. **Maps the codebase.** Folders → buildings sized by code. Import routes → wires.
2. **Audits each folder.** A read-only subagent writes a 2–3 sentence summary and up to 5 compaction rules (facts that must survive a summary). Re-audited only on file change.
3. **Keeps a ledger.** Rules, constraints, and decisions filed under the folders they govern.
4. **Checks every compaction.** Marks each rule *kept*, *weak* (paraphrase), or *lost*.
5. **Restores surgically.** Only lost/weak rules come back, word for word, with the right label.
6. **Catches breakage.** Checks changes against the ledger after each turn; names the broken rule.
7. **Promotes fragile rules.** Rules lost/broken can be written to Kiro steering with the user's confirmation.

## Principles

1. Show the loss in the world, not in a log.
2. Restore only what was lost, never the whole history.
3. Scripted demos are labelled; no invented metrics.
4. Meaning lives in buildings, rooms, wires, and sky — not in overlays.

## Hackathon / brand

- **Kiroween 2026, Costume Contest.** Repo must be public, open-source licensed, `/.kiro` committed.
- Site demo is a scripted session on `night-market`; labelled as such.
- Visual: toon shading, ink outlines, orange dusk → midnight with red moon for compaction.
- Camera: dolly-zoom flat-image trick; anamorphic **KIRO** and **FORGOTTEN** lettering.
- The city model is `blender/kiroween-city.blend` (a third-party BlenderKit car is left out: its Royalty Free licence doesn't allow redistributing the model). The site loads its export, `web/public/models/city.glb`.
