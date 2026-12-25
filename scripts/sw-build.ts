import { createHash } from 'node:crypto';
import { posix, resolve } from 'node:path';
import type { Plugin, Rollup } from 'vite';
import { isUnservedBuildFile, offlineTier } from './offline-plan';

/*
 * Service-worker build helpers.
 *
 * The checked-in public/sw.js carries two placeholders, CACHE_VERSION and
 * BUILD_FILES. At build time vite.config.ts fills both in the emitted
 * dist/sw.js: the SHA-256 of every shipped file, and a cache name derived from
 * them. Any change to a deploy therefore changes the worker's bytes, which is
 * what the browser's update algorithm keys on, and two different builds can
 * never share a cache.
 *
 * Kept as pure functions so they are trivially unit-testable and have no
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

const BUILD_FILES_DECL = /^const BUILD_FILES = .*;$/m;

/** What the build tells its worker. `install` and `onDemand` map each served URL to its `integrity` value. */
export interface ServiceWorkerBuildFiles {
  readonly install: Readonly<Record<string, string>>;
  readonly onDemand: Readonly<Record<string, string>>;
  /** Every script and style the page names. A host may edit the page, but a page without all of these is another one. */
  readonly page: readonly string[];
  /** The `onDemand` URLs the worker stores once the page is idle (scripts/offline-plan.ts). Absent before that existed. */
  readonly background?: readonly string[];
}

/**
 * Lists every shipped file's digest, split into the install list and the rest. `files` is keyed by path relative to
 * the output directory.
 */
export function describeBuildFiles(files: ReadonlyMap<string, Uint8Array>, installUrls: readonly string[]): ServiceWorkerBuildFiles {
  const page = [...new Set([...new TextDecoder().decode(files.get('index.html')).matchAll(/\b(?:src|href)="\.\/([^"]+\.(?:js|css))"/g)].map((match) => match[1]))];
  if (page.length === 0) throw new Error('describeBuildFiles: index.html names none of the build\'s scripts or styles');
  const build = { install: {} as Record<string, string>, onDemand: {} as Record<string, string>, page, background: [] as string[] };
  // The page is stored once, under the scope root.
  const install = new Set(installUrls.filter((url) => url !== './index.html'));
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (isUnservedBuildFile(path)) continue;
    const url = path === 'index.html' ? './' : `./${path}`;
    const group = install.delete(url) ? 'install' : 'onDemand';
    build[group][url] = integrityOf(bytes);
    if (group === 'onDemand' && offlineTier(path) === 'background') build.background.push(url);
  }
  if (install.size > 0) throw new Error(`describeBuildFiles: install list names files the build did not emit: ${[...install].join(', ')}`);
  return build;
}

/**
 * Writes the build's files into the worker and names its cache after the result. Call it after the last step that
 * changes an emitted file: a digest of earlier bytes stops that build from ever installing.
 */
export function stampServiceWorker(
  source: string,
  version: string,
  files: ReadonlyMap<string, Uint8Array>,
  installUrls: readonly string[],
): string {
  if (!BUILD_FILES_DECL.test(source)) throw new Error('stampServiceWorker: no `const BUILD_FILES = ...;` line in the service worker');
  const stamped = source.replace(BUILD_FILES_DECL, () => `const BUILD_FILES = ${JSON.stringify(describeBuildFiles(files, installUrls))};`);
  return rewriteServiceWorkerVersion(stamped, `${version}-${createHash('sha256').update(stamped).digest('hex').slice(0, 12)}`);
}

/** The `integrity` value of some bytes, as the worker lists it. */
export const integrityOf = (bytes: Uint8Array) => `sha256-${createHash('sha256').update(bytes).digest('base64')}`;

/** The app's root element in a page. public/sw.js holds the same expression; a test keeps the two equal. */
export const PAGE_ROOT = /\bid=["']?root\b/;

/** The worker's rule for a page the host may have edited (`fetchPage` in public/sw.js). */
export const isPageOfBuild = (text: string, build: ServiceWorkerBuildFiles) =>
  build.page.every((name) => text.includes(name)) && PAGE_ROOT.test(text);

/** Reads the build's files back out of a worker; null when it was never stamped. */
export function readStampedBuildFiles(source: string): ServiceWorkerBuildFiles | null {
  const line = BUILD_FILES_DECL.exec(source)?.[0];
  if (!line) return null;
  try {
    const build = JSON.parse(line.slice('const BUILD_FILES = '.length, -1)) as ServiceWorkerBuildFiles;
    return build.page.length > 0 ? build : null;
  } catch {
    // The checked-in placeholder is JavaScript, not JSON.
    return null;
  }
}

/** Compares a finished build with what its worker says it holds. Any difference stops that build from installing. */
export function checkStampedServiceWorker(
  source: string,
  files: ReadonlyMap<string, Uint8Array>,
  installUrls: readonly string[],
): string[] {
  const stamped = readStampedBuildFiles(source);
  if (!stamped) return ['sw.js was never stamped with this build\'s files, so it would store nothing for offline use.'];
  let actual: ServiceWorkerBuildFiles;
  try { actual = describeBuildFiles(files, installUrls); } catch (error) { return [error instanceof Error ? error.message : String(error)]; }
  const errors: string[] = [];
  for (const group of ['install', 'onDemand'] as const) {
    for (const url of new Set([...Object.keys(stamped[group]), ...Object.keys(actual[group])])) {
      if (stamped[group][url] !== actual[group][url]) errors.push(`${url} is not the file sw.js was stamped with (${group}); something changed the build after the stamp.`);
    }
  }
  if (stamped.page.join() !== actual.page.join()) errors.push('index.html names other scripts or styles than sw.js expects.');
  if ((stamped.background ?? []).join() !== (actual.background ?? []).join()) {
    errors.push('sw.js would store other files in the background than scripts/offline-plan.ts decides; something changed the build after the stamp.');
  }
  return errors;
}

/**
 * Build the JSON content of dist/precache-manifest.json — the list of URLs the
 * service worker stores before it installs (stamped into the worker itself by
 * stampServiceWorker; the file is for the bundle checks) so a client that goes
 * offline (or lazy-import()s a route chunk) after a deploy still resolves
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
    if (isInstallPrecachedImageDecodeAssetPath(normalized)) {
      assets.add(`./${normalized}`);
      continue;
    }
    // Each filter below drops one reviewed first-use root from the install
    // manifest; the reason for each is the predicate's own JSDoc below, and the
    // policy they share is the banner above them. A root dropped here is still
    // runtime-cached on first use, so nothing loses offline support after one
    // real visit — an install-time cost becomes a first-use cost.
    if (isOnDemandRawDecoderAssetPath(normalized)) continue;
    if (isOnDemandLocalSegmentationAssetPath(normalized)) continue;
    if (isOnDemandLocalSegmentationJavaScriptAssetPath(normalized)) continue;
    if (isOnDemandAgentRunAssetPath(normalized)) continue;
    if (isOnDemandLutPickerAssetPath(normalized)) continue;
    if (isOnDemandPixelProvenanceAssetPath(normalized)) continue;
    if (isOnDemandPerformanceAssetPath(normalized)) continue;
    if (isOnDemandCullAssetPath(normalized)) continue;
    if (isOnDemandHistoryRecorderAssetPath(normalized)) continue;
    if (isOnDemandCreativeStudioAssetPath(normalized)) continue;
    // AX3 family roots, reserved before the lanes emit anything so a lane's
    // first heavy module cannot reach install precache by default.
    if (isOnDemandAgentBriefAssetPath(normalized)) continue;
    if (isOnDemandAgentReviewAssetPath(normalized)) continue;
    if (isOnDemandAgentProjectAssetPath(normalized)) continue;
    if (isOnDemandAgentLearnAssetPath(normalized)) continue;
    // Designer Team (DT0) reserved family roots. These were on the gate's
    // policy list and in the non-Agent aggregate long before this filter
    // existed, and the exclusion held only because vite.config.ts never
    // enumerated those directories either, so this builder was never handed
    // one — two omissions cancelling, not a boundary. The day anyone enumerates
    // them they would be warmed into every install, so they are filtered here
    // like the AX roots above. Found by scripts/vite.config.chunk-policy.test.ts.
    if (isOnDemandDesignerTeamAssetPath(normalized)) continue;
    if (isOnDemandAgentLookAssetPath(normalized)) continue;
    if (isOnDemandEditorCoachAssetPath(normalized)) continue;
    if (['content-aware-scale-lazy/', 'native-selection-lazy/', 'photo-action-preview-lazy/', 'image-codecs-lazy/', 'export-dialog-lazy/', 'wand-select-host-lazy/', 'desktop-host-lazy/', 'photoshop-lazy/', 'photoshop-vendor-lazy/', 'gpu-paint-lazy/'].some(root => normalized.startsWith(root))) continue;
    if (['automation-panel-lazy/', 'automation-jobs-dialog-lazy/', 'clear-history-lazy/', 'project-photo-conflict-lazy/'].some(root => normalized.startsWith(root))) continue;
    if (isOnDemandTextFormatAssetPath(normalized)) continue;
    if (isOnDemandColorComparisonAssetPath(normalized)) continue;
    if (isOnDemandLibraryOrganizationAssetPath(normalized)) continue;
    if (normalized.startsWith('project-duplicates-lazy/')) continue;
    if (normalized.startsWith('project-deliverables-lazy/')) continue;
    if (normalized.startsWith('project-home-lazy/')) continue;
    if (normalized.startsWith('project-families-lazy/')) continue;
    if (normalized.startsWith('project-overview-lazy/')) continue;
    if (normalized.startsWith('project-products-lazy/')) continue;
    if (isOnDemandSelectionRefinementAssetPath(normalized)) continue;
    if (isOnDemandMaskReuseAssetPath(normalized)) continue;
    if (isOnDemandGradientRampAssetPath(normalized)) continue;
    if (isOnDemandLibrarySourceRecoveryAssetPath(normalized)) continue;
    if (isOnDemandExportComparisonAssetPath(normalized)) continue;
    if (isOnDemandTargetReviewAssetPath(normalized)) continue;
    if (isOnDemandGuideWorkflowAssetPath(normalized)) continue;
    if (isOnDemandLayerClippingAssetPath(normalized)) continue;
    if (isOnDemandBlendIfReviewAssetPath(normalized)) continue;
    if (isOnDemandLibrarySnapshotOpenAssetPath(normalized)) continue;
    if (isOnDemandExportSizeSetAssetPath(normalized)) continue;
    if (isOnDemandJobHistoryAssetPath(normalized)) continue;
    if (isOnDemandSavedSelectionReuseAssetPath(normalized)) continue;
    if (isOnDemandLayerGroupingAssetPath(normalized)) continue;
    if (isOnDemandLayerNamingAssetPath(normalized)) continue;
    if (isOnDemandEffectColorReviewAssetPath(normalized)) continue;
    if (isOnDemandVectorAnchorGeometryAssetPath(normalized)) continue;
    if (isOnDemandShapeSelectionAssetPath(normalized)) continue;
    if (isOnDemandLayerStyleSelectionAssetPath(normalized)) continue;
    if (isOnDemandPaletteExtractionAssetPath(normalized)) continue;
    if (isOnDemandCullPreviewAssetPath(normalized)) continue;
    if (normalized.startsWith('image-size-pack-lazy/')) continue;
    if (isOnDemandMarketplaceBatchAssetPath(normalized)) continue;
    if (isOnDemandDocumentCloseReviewAssetPath(normalized)) continue;
    if (isOnDemandLayerPhotographicMergeAssetPath(normalized)) continue;
    if (isOnDemandEffectSettingsReuseAssetPath(normalized)) continue;
    if (isOnDemandExportDeliveryReviewAssetPath(normalized)) continue;
    if (isOnDemandHistoryReturnAssetPath(normalized)) continue;
    if (isOnDemandLayerAlignmentAssetPath(normalized)) continue;
    if (isOnDemandChannelMixerReviewAssetPath(normalized)) continue;
    if (isOnDemandLibraryVersionReviewAssetPath(normalized)) continue;
    if (isOnDemandSavedSelectionManagementAssetPath(normalized)) continue;
    if (isOnDemandBatchExportReviewAssetPath(normalized)) continue;
    if (isOnDemandProjectMethodsAssetPath(normalized)) continue;
    if (isOnDemandCatalogueCheckAssetPath(normalized)) continue;
    // These three are evictions rather than reservations: each already sat
    // behind an `await import()` and still emitted into `assets/`, because a
    // first-use import with no on-demand route relocates parse time and not
    // install cost, so every install warmed it.
    if (isOnDemandWholeLayerFiltersAssetPath(normalized)) continue;
    if (isOnDemandProjectAutomationAssetPath(normalized)) continue;
    if (normalized.startsWith('project-method-lazy/')) continue;
    if (normalized.startsWith('canvas-extension-lazy/')) continue;
    // u-raredialogs: MenuBar's About, Preferences and editor-handoff fallback load on first open.
    if (normalized.startsWith('menu-rare-lazy/')) continue;
    if (isOnDemandAgentProviderAssetPath(normalized)) continue;
    // The HEIC decoder: about 0.5 MB that most installs never need (ADR 0011, 2026-12-15).
    if (normalized.startsWith('heic-lazy/')) continue;
    // Everything Vite's separate worker build emits. Its output default would
    // have put all of it in `assets/`, because `config.worker.rollupOptions
    // .output` is a second, independent output config that none of the main
    // build's chunk routing reaches.
    if (isOnDemandWorkerAssetPath(normalized)) continue;
    assets.add(`./${normalized}`);
  }
  const list = ['./', './index.html', ...[...assets].sort()];
  return `${JSON.stringify(list, null, 2)}\n`;
}

// Each predicate below matches ONE exact top-level root: a nested lookalike
// (`assets/<root>/…`) stays ordinary install surface. All are runtime-cached by
// the worker's stale-while-revalidate fetch handler on first use, so a root is
// offline-capable once the visitor has asked for it. Only what distinguishes a
// root from that shared policy is written beside it.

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
 * The local segmentation host and LiteRT JavaScript runtime — deliberately a
 * separate root from the model/WASM predicate above.
 */
export function isOnDemandLocalSegmentationJavaScriptAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('segmentation-lazy/');
}

/** Agent Run's shipped, provider-free workspace (ADR 0024). */
export function isOnDemandAgentRunAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-lazy/');
}

/** The local `.cube` parser, behind a human file-picker gesture. */
export function isOnDemandLutPickerAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('lut-lazy/');
}

/** The Pixel Provenance inspector and evaluator. */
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
/** The recorded-history replay UI, when it is emitted at all. */
export function isOnDemandHistoryRecorderAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('history-recorder-lazy/');
}
/** Creative Studio's workspace — reserved by name, never by a hash heuristic. */
export function isOnDemandCreativeStudioAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('creative-studio-lazy/');
}
/** AX intake family: brief, queue, attachments. */
export function isOnDemandAgentBriefAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-brief-lazy/');
}
/** AX decision family: review surfaces and inbox. */
export function isOnDemandAgentReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-review-lazy/');
}
/** AX project-scale family: fan-out and segments. */
export function isOnDemandAgentProjectAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-project-lazy/');
}
/** AX learning family: taste and demonstration. */
export function isOnDemandAgentLearnAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-learn-lazy/');
}
/**
 * The five Designer Team (DT0) family roots, matched from one exact list rather
 * than five near-identical predicates: they were reserved together as one
 * program's roots and are added or removed together.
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
 * The Look surface: fetched by a human Look gesture inside an already-open Agent
 * Run workspace, so it is charged to the Agent family's fence.
 */
export function isOnDemandAgentLookAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-look-lazy/');
}
/** The editor Guard coach: reached from an editor commit, never from boot. */
export function isOnDemandEditorCoachAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('editor-coach-lazy/');
}

export function isOnDemandTextFormatAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('text-format-lazy/');
}

export function isOnDemandColorComparisonAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('color-comparison-lazy/');
}

/** Library subset creation loads on explicit use and joins the non-Agent byte aggregate. */
export function isOnDemandLibraryOrganizationAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('library-organization-lazy/');
}

/** The optional refinement panel loads on explicit use; its compact fallback stays installed. */
export function isOnDemandSelectionRefinementAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('selection-refinement-lazy/');
}

export function isOnDemandMaskReuseAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('mask-reuse-lazy/');
}

export function isOnDemandGradientRampAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('gradient-ramp-lazy/');
}

export function isOnDemandLibrarySourceRecoveryAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('library-source-recovery-lazy/');
}

export function isOnDemandExportComparisonAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('export-comparison-lazy/');
}

export function isOnDemandGuideWorkflowAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('guide-workflow-lazy/');
}

export function isOnDemandLayerClippingAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-clipping-lazy/');
}

export function isOnDemandBlendIfReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('blend-if-review-lazy/');
}

export function isOnDemandLibrarySnapshotOpenAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('library-snapshot-open-lazy/');
}

export function isOnDemandExportSizeSetAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('export-size-set-lazy/');
}

export function isOnDemandJobHistoryAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('job-history-lazy/');
}

export function isOnDemandSavedSelectionReuseAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('saved-selection-reuse-lazy/');
}

export function isOnDemandTargetReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('target-review-lazy/');
}
/**
 * The whole-layer CPU filter registry: fetched when a person picks one of the 22
 * filters from Image > Filters, with no Agent Run workspace involved. Because
 * only the exact root matches, `assets/whole-layer-pixel-ops-*.js` — which still
 * carries the Layer > Merge float-pyramid trio — stays install-cached.
 */
export function isOnDemandWholeLayerFiltersAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('whole-layer-filters-lazy/');
}
/** The project recipe runner loads when a person chooses Options → Run Recipe…. */
export function isOnDemandProjectAutomationAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('project-automation-lazy/');
}
/**
 * The OpenAI-shaped provider seat: the Responses protocol and the mock harness
 * built on it, reached from the Automation panel's and the bridge's own
 * asynchronous call sites — and also from an opened Agent Run, which is why it
 * is charged to the non-Agent aggregate rather than the Agent family.
 */
export function isOnDemandAgentProviderAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('agent-provider-lazy/');
}
/**
 * Output from Vite's separate worker build, routed to its own root by
 * `workerOutputFileName` in `scripts/chunk-policy.ts`. The root covers the worker
 * entry, any chunk that build splits out, and any asset it references — Vite
 * takes all three names from one output config.
 */
export function isOnDemandWorkerAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('worker-lazy/');
}

/**
 * First Open File needs the decode worker and the exact PNG decoder in image-codecs.
 * The selection fills' worker (9 kB gzip) is here too: both fills must work offline the first time they are used.
 * So is every other file under an on-demand root that scripts/offline-plan.ts decides to install with the app:
 * recovery, autosave, export and the everyday tools. The bundle gate reads this one predicate for all of them.
 */
export function isInstallPrecachedImageDecodeAssetPath(path: string): boolean {
  return /^(?:worker-lazy\/(?:codec-worker-decode|selectionFill\.worker)|image-codecs-lazy\/image-codecs)-[\w-]{8}\.js$/u.test(path)
    || (!isUnservedBuildFile(path) && offlineTier(path) === 'install');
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
  optionalRoots: Readonly<{ headScripts?: readonly string[]; contentAwareScale?: readonly string[]; nativeSelection?: readonly string[]; photoActionPreview?: readonly string[]; imageCodecs?: readonly string[]; exportDialog?: readonly string[]; wandSelectHost?: readonly string[]; desktopHost?: readonly string[]; photoshop?: readonly string[]; photoshopVendor?: readonly string[]; gpuPaint?: readonly string[]; projectPhotoConflict?: readonly string[]; clearHistory?: readonly string[]; automationPanel?: readonly string[]; automationJobsDialog?: readonly string[]; lut?: readonly string[]; provenance?: readonly string[]; performance?: readonly string[]; cull?: readonly string[]; historyRecorder?: readonly string[]; creativeStudio?: readonly string[]; segmentation?: readonly string[]; agentBrief?: readonly string[]; agentReview?: readonly string[]; agentProject?: readonly string[]; agentLearn?: readonly string[]; agentLook?: readonly string[]; editorCoach?: readonly string[]; textFormat?: readonly string[]; colorComparison?: readonly string[]; libraryOrganization?: readonly string[]; projectDuplicates?: readonly string[]; projectDeliverables?: readonly string[]; projectFamilies?: readonly string[]; projectHome?: readonly string[]; projectOverview?: readonly string[]; projectProducts?: readonly string[]; selectionRefinement?: readonly string[]; maskReuse?: readonly string[]; gradientRamp?: readonly string[]; librarySourceRecovery?: readonly string[]; exportComparison?: readonly string[]; targetReview?: readonly string[]; guideWorkflow?: readonly string[]; layerClipping?: readonly string[]; blendIfReview?: readonly string[]; librarySnapshotOpen?: readonly string[]; exportSizeSet?: readonly string[]; jobHistory?: readonly string[]; savedSelectionReuse?: readonly string[]; layerGrouping?: readonly string[]; layerNaming?: readonly string[]; effectColorReview?: readonly string[]; vectorAnchorGeometry?: readonly string[]; shapeSelection?: readonly string[]; layerStyleSelection?: readonly string[]; paletteExtraction?: readonly string[]; cullPreview?: readonly string[]; imageSizePack?: readonly string[]; marketplaceBatch?: readonly string[]; documentCloseReview?: readonly string[]; layerPhotographicMerge?: readonly string[]; effectSettingsReuse?: readonly string[]; exportDeliveryReview?: readonly string[]; historyReturn?: readonly string[]; layerAlignment?: readonly string[]; channelMixerReview?: readonly string[]; libraryVersionReview?: readonly string[]; savedSelectionManagement?: readonly string[]; batchExportReview?: readonly string[]; projectMethods?: readonly string[]; catalogueCheck?: readonly string[]; wholeLayerFilters?: readonly string[]; projectAutomation?: readonly string[]; projectMethod?: readonly string[]; canvasExtension?: readonly string[]; agentProvider?: readonly string[]; heicDecoder?: readonly string[]; worker?: readonly string[] }> = {},
): string {
  return buildPrecacheManifest([
    ...(optionalRoots.headScripts ?? []),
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
    ...(optionalRoots.agentBrief ?? []).map((path) => `agent-brief-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentReview ?? []).map((path) => `agent-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentProject ?? []).map((path) => `agent-project-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentLearn ?? []).map((path) => `agent-learn-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentLook ?? []).map((path) => `agent-look-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.editorCoach ?? []).map((path) => `editor-coach-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.contentAwareScale ?? []).map((path) => `content-aware-scale-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.nativeSelection ?? []).map((path) => `native-selection-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.photoActionPreview ?? []).map((path) => `photo-action-preview-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.imageCodecs ?? []).map((path) => `image-codecs-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.exportDialog ?? []).map((path) => `export-dialog-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.wandSelectHost ?? []).map((path) => `wand-select-host-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.desktopHost ?? []).map((path) => `desktop-host-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.photoshop ?? []).map((path) => `photoshop-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.photoshopVendor ?? []).map((path) => `photoshop-vendor-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.gpuPaint ?? []).map((path) => `gpu-paint-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectPhotoConflict ?? []).map((path) => `project-photo-conflict-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.clearHistory ?? []).map((path) => `clear-history-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.automationPanel ?? []).map((path) => `automation-panel-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.automationJobsDialog ?? []).map((path) => `automation-jobs-dialog-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.textFormat ?? []).map((path) => `text-format-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.colorComparison ?? []).map((path) => `color-comparison-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.libraryOrganization ?? []).map((path) => `library-organization-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectDuplicates ?? []).map((path) => `project-duplicates-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectDeliverables ?? []).map((path) => `project-deliverables-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectHome ?? []).map((path) => `project-home-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectFamilies ?? []).map((path) => `project-families-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectOverview ?? []).map((path) => `project-overview-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectProducts ?? []).map((path) => `project-products-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.selectionRefinement ?? []).map((path) => `selection-refinement-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.maskReuse ?? []).map((path) => `mask-reuse-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.gradientRamp ?? []).map((path) => `gradient-ramp-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.librarySourceRecovery ?? []).map((path) => `library-source-recovery-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.exportComparison ?? []).map((path) => `export-comparison-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.targetReview ?? []).map((path) => `target-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.guideWorkflow ?? []).map((path) => `guide-workflow-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerClipping ?? []).map((path) => `layer-clipping-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.blendIfReview ?? []).map((path) => `blend-if-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.librarySnapshotOpen ?? []).map((path) => `library-snapshot-open-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.exportSizeSet ?? []).map((path) => `export-size-set-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.jobHistory ?? []).map((path) => `job-history-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.savedSelectionReuse ?? []).map((path) => `saved-selection-reuse-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerGrouping ?? []).map((path) => `layer-grouping-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerNaming ?? []).map((path) => `layer-naming-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.effectColorReview ?? []).map((path) => `effect-color-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.vectorAnchorGeometry ?? []).map((path) => `vector-anchor-geometry-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.shapeSelection ?? []).map((path) => `shape-selection-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerStyleSelection ?? []).map((path) => `layer-style-selection-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.paletteExtraction ?? []).map((path) => `palette-extraction-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.cullPreview ?? []).map((path) => `cull-preview-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.imageSizePack ?? []).map((path) => `image-size-pack-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.marketplaceBatch ?? []).map((path) => `marketplace-batch-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.documentCloseReview ?? []).map((path) => `document-close-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerPhotographicMerge ?? []).map((path) => `layer-photographic-merge-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.effectSettingsReuse ?? []).map((path) => `effect-settings-reuse-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.exportDeliveryReview ?? []).map((path) => `export-delivery-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.historyReturn ?? []).map((path) => `history-return-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.layerAlignment ?? []).map((path) => `layer-alignment-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.channelMixerReview ?? []).map((path) => `channel-mixer-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.libraryVersionReview ?? []).map((path) => `library-version-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.savedSelectionManagement ?? []).map((path) => `saved-selection-management-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.batchExportReview ?? []).map((path) => `batch-export-review-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectMethods ?? []).map((path) => `project-methods-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.catalogueCheck ?? []).map((path) => `catalogue-check-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.wholeLayerFilters ?? []).map((path) => `whole-layer-filters-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectMethod ?? []).map((path) => `project-method-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.canvasExtension ?? []).map((path) => `canvas-extension-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.projectAutomation ?? []).map((path) => `project-automation-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.agentProvider ?? []).map((path) => `agent-provider-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.heicDecoder ?? []).map((path) => `heic-lazy/${path.replace(/^\.?\/+/, '')}`),
    ...(optionalRoots.worker ?? []).map((path) => `worker-lazy/${path.replace(/^\.?\/+/, '')}`),
  ]);
}

export function isOnDemandLayerGroupingAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-grouping-lazy/');
}

export function isOnDemandVectorAnchorGeometryAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('vector-anchor-geometry-lazy/');
}
export function isOnDemandShapeSelectionAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('shape-selection-lazy/');
}
export function isOnDemandLayerStyleSelectionAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-style-selection-lazy/');
}
export function isOnDemandPaletteExtractionAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('palette-extraction-lazy/');
}
export function isOnDemandDocumentCloseReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('document-close-review-lazy/');
}

export function isOnDemandLayerPhotographicMergeAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-photographic-merge-lazy/');
}

export function isOnDemandEffectSettingsReuseAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('effect-settings-reuse-lazy/');
}

export function isOnDemandExportDeliveryReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('export-delivery-review-lazy/');
}

export function isOnDemandHistoryReturnAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('history-return-lazy/');
}

export function isOnDemandCullPreviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('cull-preview-lazy/');
}
export function isOnDemandMarketplaceBatchAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('marketplace-batch-lazy/');
}

export function isOnDemandLayerAlignmentAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-alignment-lazy/');
}

export function isOnDemandChannelMixerReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('channel-mixer-review-lazy/');
}

export function isOnDemandEffectColorReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('effect-color-review-lazy/');
}

export function isOnDemandLayerNamingAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('layer-naming-lazy/');
}

export function isOnDemandLibraryVersionReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('library-version-review-lazy/');
}

export function isOnDemandSavedSelectionManagementAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('saved-selection-management-lazy/');
}

export function isOnDemandBatchExportReviewAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('batch-export-review-lazy/');
}

export function isOnDemandProjectMethodsAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('project-methods-lazy/');
}

function isOnDemandCatalogueCheckAssetPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
  return normalized.startsWith('catalogue-check-lazy/');
}

/** Finds what an emitted file imports. The worker half of `src/lib/platform/swPreload.ts` reads files with it. */
const IMPORT_LINE = /\b(?:from|import)\s*"(\.{1,2}\/[^"]+\.js)"/gu;

type ChunkGraph = readonly Pick<Rollup.OutputChunk, 'fileName' | 'imports' | 'dynamicImports' | 'isEntry' | 'facadeModuleId'>[];

/** A file and everything the given edges lead to from it. */
function filesFrom(chunks: ChunkGraph, start: string, edges: (chunk: ChunkGraph[number]) => readonly string[]): Set<string> {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const reached = new Set([start]);
  for (const name of reached) for (const next of byName.has(name) ? edges(byName.get(name)!) : []) reached.add(next);
  return reached;
}
const staticFiles = (chunks: ChunkGraph, start: string) => filesFrom(chunks, start, (chunk) => chunk.imports);
const allFiles = (chunks: ChunkGraph, start: string) => filesFrom(chunks, start, (chunk) => [...chunk.imports, ...chunk.dynamicImports]);
const isPage = (chunk: ChunkGraph[number]) => chunk.isEntry && Boolean(chunk.facadeModuleId?.endsWith('.html'));

/**
 * Which file imports which, for every lazy part of a page: `name,1,4;name;…`, where a number is a place in the list and
 * a name has no `.js`. What the page's start-up holds is left out, and so is a file with no imports that nothing here
 * imports. Read by `src/lib/platform/swPreload.ts`. Written once in the page's own file: as a list in every lazy part
 * the same names cost the offline install 51 kB. A worker has no table and reads the imports in the files instead.
 */
export function lazyFileTable(chunks: ChunkGraph, page: string): string {
  const held = staticFiles(chunks, page);
  const reached = allFiles(chunks, page);
  const edges = new Map(chunks.filter(({ fileName }) => reached.has(fileName) && !held.has(fileName))
    .map(({ fileName, imports }) => [fileName, imports.filter((name) => !held.has(name))]));
  const imported = new Set([...edges.values()].flat());
  const names = [...edges.keys()].filter((name) => imported.has(name) || edges.get(name)!.length > 0).sort();
  const place = new Map(names.map((name, index) => [name, index]));
  const below = new Map(names.map((name) => [name, filesFrom(chunks, name, (chunk) => edges.get(chunk.fileName) ?? [])]));
  // An import that another import of the same file brings along is not written.
  const needed = (name: string) => edges.get(name)!.filter((next) =>
    !edges.get(name)!.some((other) => other !== next && below.get(other)!.has(next) && !(below.get(next)!.has(other) && other > next)));
  return names.map((name) => [name.replace(/\.js$/u, ''), ...needed(name).map((next) => place.get(next)!)].join(',')).join(';');
}

/** Keep Vite's preload implementation, but admit everything a lazy part needs before any request. */
export function offlinePreloadPlugin(): Plugin {
  let emittedChunks = new Set<string>();
  return {
    name: 'gimpshop-offline-preload',
    apply: 'build',
    enforce: 'post',
    config() {
      return { build: { modulePreload: { resolveDependencies(filename, dependencies, context) {
        if (context.hostType !== 'js' || !emittedChunks.has(filename)) return dependencies;
        // The part alone: what it imports is in the page's table. A pure-CSS JavaScript chunk Vite removed never gets here.
        return [filename];
      } } } };
    },
    // Runs before Vite writes the lists into the chunks.
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((entry) => entry.type === 'chunk');
      emittedChunks = new Set(chunks.map((entry) => entry.fileName));
      for (const { code, fileName, imports } of chunks) {
        const read = new Set([...code.matchAll(IMPORT_LINE)].map(([, url]) => posix.join(posix.dirname(fileName), url)));
        if (read.size !== new Set(imports).size || imports.some((name) => !read.has(name))) throw new Error(`A worker would misread what ${fileName} imports (IMPORT_LINE)`);
      }
      for (const page of chunks.filter(isPage)) {
        const root = '../'.repeat(page.fileName.split('/').length - 1) || './';
        page.code = `globalThis.gimpshopLazyFiles(${JSON.stringify(lazyFileTable(chunks, page.fileName))},new URL(${JSON.stringify(root)},import.meta.url).href);\n${page.code}`;
        // One line more above everything the map describes.
        if (page.map) page.map.mappings = `;${page.map.mappings}`;
      }
    },
    transform(source, id) {
      if (id !== '\0vite/preload-helper.js') return;
      const declaration = 'export const __vitePreload =';
      if (!source.includes(declaration)) throw new Error('Vite preload helper changed');
      return {
        code: `import { loadWithCachedPreload } from ${JSON.stringify(resolve(import.meta.dirname, '../src/lib/platform/swPreload.ts'))};\n`
          + source.replace(declaration, 'const vitePreload =')
          + `;export const __vitePreload = (load, deps, importer) => {
  return loadWithCachedPreload((files) => typeof document === 'undefined' ? load() : vitePreload(load, files, importer),
    (deps || []).map(dep => new URL(assetsURL(dep, importer), typeof document === 'undefined' ? importer : document.baseURI).href),
    error => typeof document === 'undefined' ? Promise.reject(error) : vitePreload(() => Promise.reject(error), [], importer), ${IMPORT_LINE.toString()});
};`,
        map: null,
      };
    },
  };
}
