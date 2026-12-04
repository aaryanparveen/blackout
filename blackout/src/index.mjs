// Library entry: everything the CLI and the MCP server use.
export { analyze, analyzeAsync, chooseFolders, assignSlots, assignPlots, importLinks, importGraph, makeResolver, findPackages, roleOf, scanRepo, scanRepoAsync, listRepo, parseSlots, SLOTS, exportsOf, readmeSummary, describeFolder, folderWeights, saveCity, stampCity } from "./analyze.mjs";
export { paths, readLedger, updateLedger, loadCity, remember, touch, check, restore, violation, inferFolder, resolveFolder, restoreBlock, buildingFor, rootBuilding, cityNames, confirm, confirmSeen } from "./ledger.mjs";
export { describe, folderInfo, formatInfo, readNotes, updateNotes, NOTE_FIELDS } from "./notes.mjs";
export { isConfirmed, trustLabel, ruleLine, groupedLines } from "./trust.mjs";
export { classify, ruleSentences, similarity, stem, tokens, sentences } from "./text.mjs";
export { handleHook, normEvent } from "./hook.mjs";
export { receipt, mdText, mdCode } from "./receipt.mjs";
export { restated, restateScore, recordRestatements, restateNotice } from "./restate.mjs";
export { conflicts, claims, formatConflicts } from "./conflicts.mjs";
export { provenance, ruleProvenance, provenanceLine } from "./provenance.mjs";
export { scanKiro, writeup } from "./writeup.mjs";
export { auditPlan, auditPrompt, recordAudit, validateAudit, hashFolder, folderFiles, fingerprint, markStale, formatStale, scopeRules } from "./audit.mjs";
export { mapFolder, unmapFolder, autoMap, newFolderFor, foldFolder, unfoldFolder, foldCandidates, foldedChildFor, unfoldFor } from "./grow.mjs";
