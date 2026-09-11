/*
 * Service-worker build helpers.
 *
 * The checked-in public/sw.js carries a placeholder CACHE_VERSION literal
 * (`gimpshop-dev`). At build time vite.config.ts rewrites that literal in the
 * emitted dist/sw.js to a build-derived value so every deploy ships a
 * byte-different worker — which is what the browser's SW update algorithm keys
 * on. Without this, a deploy that reuses the same worker bytes leaves clients
 * pinned to the old cache indefinitely (the classic stale-shell bug).
 *
 * Kept as pure string functions so they are trivially unit-testable and have no
 * filesystem or git dependency of their own.
 */

// Matches the single CACHE_VERSION declaration. The value is any run of
// characters that is not the closing quote, so an empty or arbitrary literal is
// still replaced. Anchored to `const CACHE_VERSION =` to avoid touching any
// other single-quoted string in the file.
const CACHE_VERSION_DECL = /(const CACHE_VERSION = ')[^']*(';)/;

/**
 * Replace the CACHE_VERSION literal in a service-worker source string with
 * `version`, leaving every other byte untouched. Throws if the declaration is
 * absent so a refactor that renames the constant fails the build loudly rather
 * than silently shipping an un-bumped worker.
 */
export function rewriteServiceWorkerVersion(source: string, version: string): string {
  if (!CACHE_VERSION_DECL.test(source)) {
    throw new Error(
      'rewriteServiceWorkerVersion: no `const CACHE_VERSION = \'...\';` declaration found in service-worker source',
    );
  }
  return source.replace(CACHE_VERSION_DECL, `$1${version}$2`);
}

/**
 * Derive the cache version stamped into the deployed worker. Prefers the git
 * sha so the value is stable and traceable to a commit. When the sha is
 * unavailable ('dev' — tarball builds, git-less CI), falls back to a
 * per-build token so repeated builds still differ and clients still update.
 */
export function deriveCacheVersion(buildSha: string, seed: number = Date.now()): string {
  if (buildSha && buildSha !== 'dev') return `gimpshop-${buildSha}`;
  // A short base-36 token from the build timestamp: non-secret, only needs to
  // change per build so the worker bytes change.
  return `gimpshop-dev-${seed.toString(36)}`;
}

/**
 * Build the JSON content of dist/precache-manifest.json — the list of URLs the
 * service worker's install handler warms into Cache Storage so a client that
 * goes offline (or lazy-import()s a route chunk) after a deploy still resolves
 * every hashed asset instead of 503-ing.
 *
 * Always includes the two shell entries `./` (the scope-root navigation key)
 * and `./index.html`; appends every emitted asset as a scope-relative `./…`
 * URL. Inputs are normalised (leading `./` or `/` stripped), de-duplicated, and
 * the asset tail is sorted so the output is deterministic and diff-friendly.
 * The shell entries are kept first regardless of sort order.
 *
 * Kept pure (no fs/git) so it is trivially unit-testable; the caller supplies
 * the emitted-asset paths.
 */
export function buildPrecacheManifest(assetPaths: readonly string[]): string {
  const assets = new Set<string>();
  for (const raw of assetPaths) {
    const normalized = raw.replace(/^\.?\/+/, '');
    // The shell entries are added explicitly below; skip any stray copies so
    // they are never duplicated or double-sorted into the asset tail.
    if (!normalized || normalized === 'index.html') continue;
    // ADR 0011 reserves raw-wasm/ for a specialist decoder fetched only when
    // a person opens RAW. Do not charge every offline install for it. The
    // service worker's existing same-origin GET path runtime-caches it after
    // first use. The dedicated segment keeps the policy stable across hashes.
    if (isOnDemandRawDecoderAssetPath(normalized)) continue;
    // Same policy, same reason, far more bytes: the LiteRT local-segmentation
    // runtime and its model live behind Local Region Treatment and are what
    // the shipped docs already describe as "downloaded on first use".
    if (isOnDemandLocalSegmentationAssetPath(normalized)) continue;
    if (isOnDemandLocalSegmentationJavaScriptAssetPath(normalized)) continue;
    // ADR 0024 ships Agent Run's provider-free local planner in a stable,
    // lazy segment. Do not charge every offline install for a workspace the
    // visitor may never open: the worker's same-origin GET handler caches it
    // after its first real use, and the segment keeps this rule hash-stable.
    if (isOnDemandAgentRunAssetPath(normalized)) continue;
    if (isOnDemandLutPickerAssetPath(normalized)) continue;
    if (isOnDemandPixelProvenanceAssetPath(normalized)) continue;
    if (isOnDemandPerformanceAssetPath(normalized)) continue;
    if (isOnDemandCullAssetPath(normalized)) continue;
    if (isOnDemandHistoryRecorderAssetPath(normalized)) continue;
    if (isOnDemandCreativeStudioAssetPath(normalized)) continue;
    if (isOnDemandProjectMissionAssetPath(normalized)) continue;
    // Agent Experience (AX3) family roots, reserved before the lanes emit
    // anything so a lane's first heavy module cannot reach install precache
    // by default. Same policy as agent-lazy/: runtime-cached on first use.
    if (isOnDemandAgentBriefAssetPath(normalized)) continue;
    if (isOnDemandAgentReviewAssetPath(normalized)) continue;
    if (isOnDemandAgentProjectAssetPath(normalized)) continue;
    if (isOnDemandAgentLearnAssetPath(normalized)) continue;
    // Designer Team (DT0) reserved family roots. Reserved in the gate's policy
    // list and in the non-Agent budget aggregate since DT0, but never filtered
    // here — the exclusion held only because vite.config.ts also never
    // enumerated those directories, so the builder was never handed one. Two
    // omissions cancelling is not a boundary; the day someone enumerates them
    // (the standard the AX comment above states) they would have been warmed
    // into every install. Found by scripts/vite.config.chunk-policy.test.ts.
    if (isOnDemandDesignerTeamAssetPath(normalized)) continue;
    // Canvas Reply (north star §11 item 8) reserved roots. Same policy again:
    // runtime-cached on first use, never warmed for a visitor who never asks.
    if (isOnDemandAgentLookAssetPath(normalized)) continue;
    if (isOnDemandEditorCoachAssetPath(normalized)) continue;
    // The 22 whole-layer CPU filters. Unlike every root above this one, the
    // code it holds already shipped: it was install-precached under `assets/`
    // because a first-use `await import()` with no on-demand route relocates
    // parse time, not install cost. Runtime-cached on the same gesture that
    // already loads the module.
    if (isOnDemandWholeLayerFiltersAssetPath(normalized)) continue;
    // The project automation workspace and the provider seat, evicted
    // 2026-09-05. Both are the whole-layer-filters shape again: code that was
    // already behind an `await import()` but emitted into `assets/` for want of
    // a route, so every install warmed it. Runtime-cached on first use.
    if (isOnDemandProjectAutomationAssetPath(normalized)) continue;
    if (isOnDemandAgentProviderAssetPath(normalized)) continue;
    // Everything Vite's separate worker build emits. A Worker is by
    // definition the heavy, optional, off-main-thread half of a feature, and
    // Vite's own worker output default would have put it in `assets/` —
    // install-precached — because `config.worker.rollupOptions.output` is a
    // second, independent output config that none of the main build's chunk
    // routing reaches. Runtime-cached on the gesture that first constructs the
    // worker, like every root above.
    if (isOnDemandWorkerAssetPath(normalized)) continue;
    assets.add(`./${normalized}`);
  }
  const list = ['./', './index.html', ...[...assets].sort()];
  return `${JSON.stringify(list, null, 2)}\n`;
}

export function isOnDemandRawDecoderAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('raw-wasm/');
}

/**
 * The local-segmentation payload: LiteRT's browser-selected WASM runtimes under
 * the stable `litert-wasm/` root, plus the hashed `.tflite` model Vite emits
 * into `assets/`.
 *
 * These are on-demand for the same reason `raw-wasm/` is, only much larger.
 * The shipped static set is ~35.6 MB raw — including the ~16.4 MB model and
 * two runtime pairs of which a device selects exactly one — behind a feature
 * that only loads through Local Region Treatment. Because `CACHE_VERSION` is
 * per-deploy and the install handler requests every manifest URL with
 * `{cache:'reload'}`, precaching them re-downloaded the whole set for every
 * client on every deploy, whether or not that client ever ran segmentation.
 *
 * Dropping them from the install manifest makes behaviour match the shipped
 * documentation (`docs/manual/ai-and-automation.md` and
 * `docs/AUTOMATION.md` both promise "on first use"); the worker's stale-while-revalidate
 * fetch handler still caches
 * them on that first use, so segmentation keeps working offline afterwards.
 * Matching on the path segment and the extension — never on a hash — keeps the
 * policy stable across builds.
 */
export function isOnDemandLocalSegmentationAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return (
    normalized.startsWith('litert-wasm/') ||
    normalized.toLowerCase().endsWith('.tflite')
  );
}

/**
 * The local segmentation host and LiteRT JavaScript runtime. This exact
 * top-level root is deliberately separate from the model/WASM predicate:
 * nested `assets/segmentation-lazy/...` lookalikes remain install-cached.
 */
export function isOnDemandLocalSegmentationJavaScriptAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('segmentation-lazy/');
}

/** Agent Run's shipped, provider-free workspace is runtime-cached on first use. */
export function isOnDemandAgentRunAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-lazy/');
}

/** The local LUT parser is fetched only after the user opens the file picker. */
export function isOnDemandLutPickerAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('lut-lazy/');
}

/** Pixel provenance is runtime-cached after the explicit inspector opens. */
export function isOnDemandPixelProvenanceAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('provenance-lazy/');
}
export function isOnDemandPerformanceAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('performance-lazy/');
}
export function isOnDemandCullAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('cull-lazy/');
}
/** Recorded-history replay UI is a reviewed first-use root when it is emitted. */
export function isOnDemandHistoryRecorderAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('history-recorder-lazy/');
}
/** Creative Studio is an explicit future first-use workspace, never a hash heuristic. */
export function isOnDemandCreativeStudioAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('creative-studio-lazy/');
}
/** The explicit Batch Treatment matcher is runtime-cached after first use. */
export function isOnDemandProjectMissionAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('project-mission-lazy/');
}
/** AX intake family (brief/queue/attachments): runtime-cached on first use. */
export function isOnDemandAgentBriefAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-brief-lazy/');
}
/** AX decision family (review surfaces/inbox): runtime-cached on first use. */
export function isOnDemandAgentReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-review-lazy/');
}
/** AX project-scale family (fan-out/segments): runtime-cached on first use. */
export function isOnDemandAgentProjectAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-project-lazy/');
}
/** AX learning family (taste/demonstration): runtime-cached on first use. */
export function isOnDemandAgentLearnAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-learn-lazy/');
}
/**
 * The five Designer Team (DT0) family roots, matched from one exact list
 * rather than five near-identical predicates: they were reserved together as
 * one program's roots and are added or removed together. Exact top-level roots
 * only, like every predicate above — a nested `assets/design-grammar-lazy/...`
 * lookalike stays ordinary install surface.
 */
const DESIGNER_TEAM_ON_DEMAND_ROOTS = [
  'design-grammar-lazy/',
  'design-council-lazy/',
  'design-evaluators-lazy/',
  'design-substrate-lazy/',
  'design-delivery-lazy/',
] as const;
export function isOnDemandDesignerTeamAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return DESIGNER_TEAM_ON_DEMAND_ROOTS.some((root) => normalized.startsWith(root));
}
/**
 * CR6's Look surface: fetched by a human Look gesture inside an already-open
 * Agent Run workspace, so it is runtime-cached on first use like the rest of
 * the Agent family. The exact top-level root is what is matched — a nested
 * `assets/agent-look-lazy/...` lookalike stays install-cached.
 */
export function isOnDemandAgentLookAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-look-lazy/');
}
/** CR8's Guard coach: reached from an editor commit, never from boot. */
export function isOnDemandEditorCoachAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('editor-coach-lazy/');
}
/**
 * The whole-layer CPU filter registry: fetched when a person picks one of the
 * 22 filters from Image > Filters, with no Agent Run workspace involved.
 *
 * The exact top-level root is matched, so `assets/whole-layer-pixel-ops-*.js`
 * — which still carries the Layer > Merge float-pyramid trio — stays
 * install-cached, as does any nested `assets/whole-layer-filters-lazy/…`
 * lookalike.
 */
export function isOnDemandWholeLayerFiltersAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('whole-layer-filters-lazy/');
}
/**
 * The project automation workspace and the three treatment surfaces it hosts.
 * Unlike every reservation above it, this root arrives carrying weight that
 * already shipped: the graph sat behind `AutomationWorkspaceHost`'s
 * `await import()` but still emitted into `assets/`, so it was warmed into
 * every install. Runtime-cached on the same gesture that already fetches it.
 *
 * The exact top-level root is matched, so `project-mission-lazy/` — the
 * separately reserved Batch Treatment matcher one level down — is untouched,
 * as is any nested `assets/project-automation-lazy/…` lookalike.
 */
export function isOnDemandProjectAutomationAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('project-automation-lazy/');
}
/**
 * The OpenAI-shaped provider seat: the Responses protocol and the mock harness
 * built on it, reached from the Automation panel's and the bridge's own
 * asynchronous call sites (and, honestly, from an opened Agent Run). It shipped
 * inside an install-precached `assets/` chunk until 2026-09-05.
 */
export function isOnDemandAgentProviderAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-provider-lazy/');
}
/**
 * Output from Vite's separate worker build, routed to its own root by
 * `workerOutputFileName` in `scripts/chunk-policy.ts`.
 *
 * The exact top-level root is matched, like every predicate above, so a nested
 * `assets/worker-lazy/…` lookalike stays ordinary install surface. The root
 * covers the worker entry, any chunk the worker build splits out, and any
 * asset it references — Vite takes all three names from one output config.
 */
export function isOnDemandWorkerAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('worker-lazy/');
}
/**
 * Return a deterministic precache manifest source list for the standalone
 * worker. Vite emits hashed imports (including the local .tflite model) under
 * `assets/`; LiteRT's browser-selected WASM runtime is deliberately copied to
 * the stable same-origin `litert-wasm/` directory. Keeping both roots explicit
 * prevents an unrelated public file from silently becoming install-time cache
 * surface — the caller still enumerates them so the on-demand classification
 * happens in one place rather than at each call site.
 *
 * `buildPrecacheManifest` then filters every explicitly reviewed first-use root
 * back out, including future `raw-wasm/` decoders (ADR 0011), LiteRT assets,
 * and the local Batch Treatment matcher. Everything else in `assets/` remains
 * install-time cache surface.
 */
export function standalonePrecachePaths(
  assetPaths: readonly string[],
  liteRtWasmPaths: readonly string[],
  agentRunPaths: readonly string[] = [],
  optionalRoots: Readonly<{ lut?: readonly string[]; provenance?: readonly string[]; performance?: readonly string[]; cull?: readonly string[]; historyRecorder?: readonly string[]; creativeStudio?: readonly string[]; segmentation?: readonly string[]; projectMission?: readonly string[]; agentBrief?: readonly string[]; agentReview?: readonly string[]; agentProject?: readonly string[]; agentLearn?: readonly string[]; agentLook?: readonly string[]; editorCoach?: readonly string[]; wholeLayerFilters?: readonly string[]; projectAutomation?: readonly string[]; agentProvider?: readonly string[]; worker?: readonly string[] }> = {},
): string {
  return buildPrecacheManifest([
    ...assetPaths.map((path) => `assets/${path.replace(/^\.?\/+/, '')}`),
    ...liteRtWasmPaths.map((path) => `litert-wasm/${path.replace(/^\.?\/+/, '')}`),
    ...agentRunPaths.map((path) => `agent-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.lut ?? []).map((path) => `lut-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.provenance ?? []).map((path) => `provenance-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.performance ?? []).map((path) => `performance-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.cull ?? []).map((path) => `cull-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.historyRecorder ?? []).map((path) => `history-recorder-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.creativeStudio ?? []).map((path) => `creative-studio-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.segmentation ?? []).map((path) => `segmentation-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectMission ?? []).map((path) => `project-mission-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentBrief ?? []).map((path) => `agent-brief-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentReview ?? []).map((path) => `agent-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentProject ?? []).map((path) => `agent-project-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentLearn ?? []).map((path) => `agent-learn-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentLook ?? []).map((path) => `agent-look-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.editorCoach ?? []).map((path) => `editor-coach-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.wholeLayerFilters ?? []).map((path) => `whole-layer-filters-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectAutomation ?? []).map((path) => `project-automation-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentProvider ?? []).map((path) => `agent-provider-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.worker ?? []).map((path) => `worker-lazy/${path.replace(/^\.?\/+/, '')}`),
  ]);
}
