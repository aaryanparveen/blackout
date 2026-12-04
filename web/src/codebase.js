/*
 * The city is modelled on a real codebase: axios/lib at commit 6ab4e94 (2026-12-03).
 * Counts come from tools/axios_stats.mjs: non-blank, non-comment lines per .js file, and
 * relative imports that cross a top-level folder. The demo session on top of it is scripted.
 */

export const SOURCE = { repo: "axios/axios", path: "lib", commit: "6ab4e94", date: "2026-12-03" };

/** One folder per building. `files` lists every .js file with its line count, largest first. */
export const FOLDERS = {
  root: {
    building: "building 1",
    label: "lib/",
    files: [["utils.js", 610], ["axios.js", 49]],
  },
  core: {
    building: "building 2",
    label: "lib/core",
    files: [["AxiosHeaders.js", 362], ["Axios.js", 278], ["mergeConfig.js", 183], ["AxiosError.js", 175], ["InterceptorManager.js", 117], ["dispatchRequest.js", 72], ["buildFullPath.js", 49], ["assertParamsAcyclic.js", 43], ["createMultipartBody.js", 33], ["assertValidRequestUrl.js", 26], ["settle.js", 16], ["methodList.js", 15], ["transformData.js", 15], ["setFormDataHeaders.js", 13]],
  },
  defaults: {
    building: "building 3",
    label: "lib/defaults",
    files: [["index.js", 134], ["transitional.js", 10]],
  },
  adapters: {
    building: "building 4",
    label: "lib/adapters",
    files: [["http.js", 1299], ["fetch.js", 620], ["xhr.js", 291], ["adapters.js", 76]],
  },
  cancel: {
    building: "building 5",
    label: "lib/cancel",
    files: [["CancelToken.js", 85], ["CanceledError.js", 10], ["isCancel.js", 4]],
  },
  platform: {
    building: "building 6",
    label: "lib/platform",
    files: [["node/index.js", 31], ["common/utils.js", 20], ["browser/index.js", 12], ["node/classes/Buffer.js", 9], ["index.js", 6], ["browser/classes/URLSearchParams.js", 3], ["node/classes/URLSearchParams.js", 3], ["browser/classes/Blob.js", 2], ["browser/classes/FormData.js", 2], ["node/classes/FormData.js", 2]],
  },
  helpers: {
    building: "building 7",
    label: "lib/helpers",
    files: [["shouldBypassProxy.js", 353], ["toFormData.js", 162], ["AxiosTransformStream.js", 134], ["estimateDataURLDecodedBytes.js", 133], ["formDataToBlob.js", 98], ["formDataToJSON.js", 93], ["formDataToStream.js", 91], ["Http2Sessions.js", 91], ["resolveConfig.js", 83], ["HttpStatusCode.js", 80], ["trackStream.js", 79], ["validator.js", 76], ["proxyFromEnv.js", 74], ["cookies.js", 72], ["composeSignals.js", 57], ["parseHeaders.js", 47], ["progressEventReducer.js", 46], ["fromDataURI.js", 44], ["sanitizeHeaderValue.js", 40], ["buildURL.js", 39], ["speedometer.js", 35], ["AxiosURLSearchParams.js", 34], ["throttle.js", 34], ["ZlibHeaderTransformStream.js", 21], ["callbackify.js", 16], ["deprecatedMethod.js", 16], ["toURLEncodedForm.js", 16], ["combineURLs.js", 14], ["readBlob.js", 13], ["normalizeURLForProtocolCheck.js", 12], ["isURLSameOrigin.js", 9], ["isAbsoluteURL.js", 7], ["bind.js", 6], ["spread.js", 6], ["isAxiosError.js", 5], ["parseProtocol.js", 5], ["null.js", 1]],
  },
  env: {
    building: "building 8",
    label: "lib/env",
    files: [["classes/FormData.js", 2], ["data.js", 1]],
  },
};

/** Imports between folders, both directions summed. Routes with 3+ imports become wires. */
export const LINKS = [
  ["adapters", "helpers", 26],
  ["helpers", "root", 22],
  ["core", "helpers", 18],
  ["adapters", "core", 16],
  ["core", "root", 14],
  ["helpers", "platform", 9],
  ["core", "defaults", 6],
  ["adapters", "root", 4],
  ["defaults", "helpers", 3],
  ["adapters", "platform", 3],
  ["root", "cancel", 3],
  ["core", "cancel", 3],
];

/**
 * The session's ledger: what the developer told the agent, each pinned to the folder it governs.
 * The task in the demo: add retries with exponential backoff to axios.
 * `folder` is the old short key (kept for code that still indexes by it); `path` is the folder path.
 */
export const RULES = [
  { id: "R1", folder: "root", text: "No new runtime dependencies." },
  { id: "R2", folder: "core", text: "axios.create() options stay backward compatible." },
  { id: "R3", folder: "core", text: "Only retry idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE." },
  { id: "R4", folder: "core", text: "Every failure is an AxiosError with a code." },
  { id: "R5", folder: "adapters", text: "http, xhr and fetch must retry the same way." },
  { id: "R6", folder: "defaults", text: "Retries are off by default: retry: 0." },
];

/** The old short building keys → folder paths (CONTRACTS §1). */
export const LEGACY = {
  root: "lib", core: "lib/core", defaults: "lib/defaults", adapters: "lib/adapters",
  cancel: "lib/cancel", platform: "lib/platform", helpers: "lib/helpers", env: "lib/env",
};
for (const r of RULES) r.path = LEGACY[r.folder];

/**
 * The 8 hand-modelled Blender buildings. The environment is fixed: each slot keeps its own
 * painted style, rooftop language and cutaway, whatever folder the data puts in it.
 */
export const SLOTS = {
  "building 1": "root", "building 2": "core", "building 3": "defaults", "building 4": "adapters",
  "building 5": "cancel", "building 6": "platform", "building 7": "helpers", "building 8": "env",
};

/**
 * The Story: the scripted session as a ledger (CONTRACTS §1 schema, folders as paths). Rule
 * states come from the demo state each frame, so they are left out here. `fresh` lists files the
 * agent writes during the story: hidden structures that grow out of their roof.
 */
export const STORY = {
  story: true,
  rules: RULES.map(({ id, path, text }) => ({ id, folder: path, text })),
  context: [],
  fresh: { "lib/helpers": [["retry.js", 64]] },
};

/** city.json (CONTRACTS §1) built from the tables above: the fallback when data/city.json is missing. */
export function builtinCity(district = []) {
  const ROLE = { root: "entry", core: "core", defaults: "config", adapters: "adapters", cancel: "core", platform: "platform", helpers: "helpers", env: "config" };
  const roleOf = (p) => (p.startsWith("tests") ? "tests" : p.startsWith("docs") ? "docs" : p === "examples" || p === "sandbox" ? "examples" : "scripts");
  return {
    repo: { name: SOURCE.repo, commit: SOURCE.commit, date: SOURCE.date },
    folders: [
      ...Object.entries(FOLDERS).map(([k, f]) => ({ path: LEGACY[k], files: f.files, role: ROLE[k], slot: f.building })),
      ...district.map((d) => ({ path: d.path, files: d.files, role: roleOf(d.path) })),
    ],
    links: LINKS.map(([a, b, n]) => [LEGACY[a], LEGACY[b], n]),
  };
}
