# Tasks: Blackout

Status of the work described in requirements.md and design.md.

- [x] 1. Folder map
  - [x] 1.1 Analyzer: walk, split, count, imports, stable plots (`src/analyze.mjs`) — Req 1.1–1.4
  - [x] 1.2 Map, unmap, auto-map on touch (`src/grow.mjs`) — Req 1.5, 1.6
  - [x] 1.3 Fold candidates, fold, unfold, auto-unfold on work (`src/grow.mjs`) — Req 1.7, 1.8
- [x] 2. Audit
  - [x] 2.1 Plan by content hash, subagent prompt, batches (`src/audit.mjs`) — Req 2.1, 2.4
  - [x] 2.2 Record with limits and sanitising; audit rules labelled (`src/audit.mjs`, `src/trust.mjs`) — Req 2.2, 2.3
  - [x] 2.3 No links, no reads outside the repo — Req 2.5
- [x] 3. Ledger
  - [x] 3.1 File, confirm, history (`src/ledger.mjs`, `src/provenance.mjs`) — Req 3.1, 3.2, 3.5
  - [x] 3.2 Prompt capture hook with `BLACKOUT_CAPTURE` — Req 3.3
  - [x] 3.3 Conflicts (`src/conflicts.mjs`) — Req 3.4
- [x] 4. Compaction
  - [x] 4.1 Kept / weak / lost check with key terms (`src/text.mjs`) — Req 4.1, 4.2
  - [x] 4.2 Restore with labels, only what was lost (`src/restate.mjs`) — Req 4.3
  - [x] 4.3 Pre and Post Compaction hooks (`src/hook.mjs`) — Req 4.4, 4.5
  - [x] 4.4 Forecast (`src/forecast.mjs`) — Req 4.6
- [x] 5. During work
  - [x] 5.1 touch_files and the Post Tool Use hook — Req 5.1
  - [x] 5.2 folder_info — Req 5.2
  - [x] 5.3 Agent Stop checklist, violations, receipt — Req 5.3–5.5
- [x] 6. Trust: labels, dry-run promote over MCP, data not instructions — Req 6.1–6.4
- [x] 7. Storage paths and env overrides; snapshot and history — Req 7.1, 7.2
- [x] 8. MCP server with the 22 tools (`mcp/server.mjs`)
- [x] 9. Kiro power (both layouts), hooks template, data shapes reference
- [x] 10. Viewer: city, Explore, Map, Graph, History, the Story — Req 8.1–8.3
- [x] 11. Tests (`node --test`), including seeded property tests for the compaction check
- [ ] 12. Publish `blackout-ledger` to npm
- [ ] 13. Publish the power from a public repository
