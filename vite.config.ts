import { sharedCodecWorkers, sharedCodecWorkersInWorkerPass, isSharedCodecWorkerEntry, sharedPhotoWorkerOutputRoot } from './scripts/shared-codec-workers';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { argv as nodeArgv, env as nodeEnv } from 'node:process';
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import { HEAD_SCRIPTS, offlineTier } from './scripts/offline-plan';
import { deriveCacheVersion, offlinePreloadPlugin, stampServiceWorker, standalonePrecachePaths } from './scripts/sw-build';
import {
  isAgentRunOnDemandChunkName,
  EDITOR_BOOT_COLOCATION_SOURCE_PATHS,
  EDITOR_FIRST_USE_SOURCE_PATHS,
  FORM_CONTROLS_SOURCE_PATHS,
  IMAGE_FILE_HEADER_SOURCE_PATHS,
  SHORTCUT_SHEET_SOURCE_PATHS,
  RENDERER_FIRST_USE_SOURCE_PATHS,
  AUTOMATION_RUNTIME_AND_BACKGROUND_FEATURE_PINS,
  hasLoadTimeEffects,
  EDITOR_FEATURE_ON_DEMAND_CHUNK_NAMES,
  IMAGE_ENGINE_COLLECTION_SOURCE_PATHS,
  IMAGE_ENGINE_CORE_SOURCE_PATHS,
  IMAGE_ENGINE_PROGRAM_SOURCE_PATHS,
  EXPORT_DIALOG_ON_DEMAND_SOURCE_PATHS,
  DESKTOP_HOST_ON_DEMAND_SOURCE_PATHS,
  AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS,
  RECORDED_RUN_ON_DEMAND_SOURCE_PATHS,
  WAND_SELECT_HOST_ON_DEMAND_SOURCE_PATHS,
  AGENT_LEAF_SOURCE_PATHS,
  AGENT_PROJECT_CONTRACT_SOURCE_PATHS,
  AGENT_RUN_REPLAY_COMMON_SOURCE_PATHS,
  AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS,
  isEagerReachable,
  createIconChunkRule,
  isLutPickerOnDemandChunkName,
  isPixelProvenanceOnDemandChunkName,
  isPerformanceOnDemandChunkName,
  isCullOnDemandChunkName,
  isCreativeStudioOnDemandChunkName,
  isLocalSegmentationOnDemandChunkName,
  designerTeamOnDemandChunkRoot,
  agentExperienceOnDemandChunkRoot,
  agentLookOnDemandChunkRoot,
  editorCoachOnDemandChunkRoot,
  textFormatOnDemandChunkRoot,
  colorComparisonOnDemandChunkRoot,
  libraryOrganizationOnDemandChunkRoot,
  projectDuplicatesOnDemandChunkRoot,
  projectDeliverablesOnDemandChunkRoot,
  projectHomeOnDemandChunkRoot,
  projectFamiliesOnDemandChunkRoot,
  projectOverviewOnDemandChunkRoot,
  projectProductsOnDemandChunkRoot,
  selectionRefinementOnDemandChunkRoot,
  maskReuseOnDemandChunkRoot,
  gradientRampOnDemandChunkRoot,
  librarySourceRecoveryOnDemandChunkRoot,
  exportComparisonOnDemandChunkRoot,
  targetReviewOnDemandChunkRoot,
  guideWorkflowOnDemandChunkRoot,
  layerClippingOnDemandChunkRoot,
  blendIfReviewOnDemandChunkRoot,
  librarySnapshotOpenOnDemandChunkRoot,
  exportSizeSetOnDemandChunkRoot,
  jobHistoryOnDemandChunkRoot,
  savedSelectionReuseOnDemandChunkRoot,
  layerGroupingOnDemandChunkRoot,
  layerNamingOnDemandChunkRoot,
  effectColorReviewOnDemandChunkRoot,
  vectorAnchorGeometryOnDemandChunkRoot,
  shapeSelectionOnDemandChunkRoot,
  layerStyleSelectionOnDemandChunkRoot,
  paletteExtractionOnDemandChunkRoot,
  cullPreviewOnDemandChunkRoot,
  marketplaceBatchOnDemandChunkRoot,
  documentCloseReviewOnDemandChunkRoot,
  layerPhotographicMergeOnDemandChunkRoot,
  effectSettingsReuseOnDemandChunkRoot,
  exportDeliveryReviewOnDemandChunkRoot,
  historyReturnOnDemandChunkRoot,
  channelMixerReviewOnDemandChunkRoot,
  libraryVersionReviewOnDemandChunkRoot,
  savedSelectionManagementOnDemandChunkRoot,
  batchExportReviewOnDemandChunkRoot,
  projectMethodsOnDemandChunkRoot,
  catalogueCheckOnDemandChunkRoot,
  wholeLayerFiltersOnDemandChunkRoot,
  projectAutomationOnDemandChunkRoot,
  projectMethodOnDemandChunkRoot,
  agentProviderOnDemandChunkRoot,
  workerOutputFileName,
  workerEntryFileName,
} from './scripts/chunk-policy';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from './src/lib/security/cspPolicy';
import { RETIRED_OFFLINE_CACHE_NAME } from './src/lib/hosted/retiredOfflineCaches';
import { localAiCompanionPlugin } from './scripts/local-ai-companion-plugin';
import { resolveAgentRunBuildFlags } from './scripts/agent-run-build-flags';
import { AG_PSD_SOURCE_ALIAS, PAKO_CODEC_ALIAS } from './scripts/psd-package-aliases';
import { parseHeaderRules } from './scripts/check-isolation-headers';
import { buildCache } from './scripts/build-cache';
import { minifyLiteRtRuntime, withoutIsolation } from './scripts/minify-litert-runtime';
import { stripShaderComments } from './scripts/strip-shader-comments';
import { isSharedLazyWasmSource, JSQUASH_IMPORT_META_URL_POLYFILL } from './scripts/shared-lazy-wasm-sources';
import { workerBuildGate } from './scripts/worker-build-gate';
import { compositorPageOnlyInWorkerPass } from './scripts/compositor-page-only';
import {
  exportJpegEncoderPath,
  exportJpegEncoderPlugin,
  exportJpegEncoderSpecifier,
  HEIC_DECODER_ROOT,
  LIBHEIF_GLUE_SOURCE,
  LIBHEIF_GLUE_SPECIFIER,
  LIBHEIF_LOADER_SOURCE,
  libheifFromPageChunk,
  libheifGluePlugin,
  libheifPageChunkFileName,
  pageAssetFileName,
} from './scripts/vite-decoder-plugins';

export { libheifFromPageChunk, libheifGluePlugin, libheifPageChunkFileName, pageAssetFileName };

// Vite evaluates this config in Node, where `process` is defined. Declared
// locally so we can read an env override without depending on @types/node.
declare const process: { env: Record<string, string | undefined> };

// Build identity stamped into the bundle so a bug reporter can name the exact
// build they are running — critical for a client-cached PWA where old shells
// persist. The version tracks package.json; the sha comes from git and falls
// back to 'dev' when git is unavailable (tarball builds, shallow CI checkouts).
const appVersion = process.env.npm_package_version ?? '0.0.0';
let buildSha = 'dev';
try {
  buildSha = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() || 'dev';
} catch {
  buildSha = 'dev';
}

const hostedBuild = process.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true';
// This opt-in is intentionally evaluated by Vite's Node config, not exposed
// through import.meta.env. A production build never installs the local route.
const localAiCompanionEnabled = process.env.GIMPSHOP_LOCAL_AI === '1';
// Same posture for the MCP external-command inbox: a Node-only switch that
// gates the browser-side poll, so the inbox client tree-shakes out of builds.
const localMcpInboxEnabled = localAiCompanionEnabled && process.env.GIMPSHOP_MCP === '1';
// ADR 0046. The agentic artifact is the only build whose CSP permits a direct
// browser->provider request, using a key the user supplies. It is a distinct
// artifact rather than a runtime setting because a CSP is baked in at build
// time: no per-user consent gesture can widen one. Mutually exclusive with the
// hosted control plane — those are different products with different trust
// anchors, and silently picking one would ship the wrong network boundary.
const agenticBuild = process.env.VITE_AGENTIC_BUILD?.trim().toLowerCase() === 'true';
if (agenticBuild && hostedBuild) {
  throw new Error(
    'VITE_AGENTIC_BUILD and VITE_HOSTED_ACCESS_ENABLED are mutually exclusive artifacts (ADR 0046).',
  );
}
const cspBuildMode: CspBuildMode = hostedBuild ? 'hosted' : agenticBuild ? 'agentic' : 'standalone';
// Verification may direct a build to an isolated artifact directory. Keep all
// post-build rewriting on that same directory instead of silently inspecting
// or modifying the default dist output.
const buildOutDir = process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist';

/** GIMPSHOP_TERSER_WORKERS (integer 1-16) sets Terser's worker count; anything else keeps 2. Output bytes do not depend on it. */
export function terserWorkerCount(value: string | undefined): number {
  const trimmed = value?.trim() ?? '';
  if (!/^\d{1,2}$/u.test(trimmed)) return 2;
  const parsed = Number(trimmed);
  return parsed >= 1 && parsed <= 16 ? parsed : 2;
}

export const hostedServiceWorkerKillSwitch = `/* GIMPSHOP_HOSTED_KILL_SWITCH
 * This production artifact replaces any historical offline worker. It owns no
 * fetches: activation clears the offline shell caches (never downloaded models),
 * unregisters, and reloads clients
 * onto the network-only hosted admission boundary.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => ${RETIRED_OFFLINE_CACHE_NAME.toString()}.test(key)).map((key) => caches.delete(key)));
    await self.registration.unregister();
    await self.clients.claim();
    const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
    await Promise.all(clients.map((client) => client.navigate(client.url)));
  })());
});
`;

function hostedArtifactBoundary() {
  return {
    name: 'gimpshop-hosted-artifact-boundary',
    transformIndexHtml(html: string) {
      if (!hostedBuild) return html;
      return html
        .replace(/\s*<link\s+rel=["']manifest["'][^>]*>/gi, '')
        .replace(/\s*<meta\s+name=["']apple-mobile-web-app-(?:capable|title|status-bar-style)["'][^>]*>/gi, '')
        .replace(
          '</head>',
          '    <meta http-equiv="Cache-Control" content="no-store">\n'
            + '    <meta name="gimpshop-hosted-build" content="true">\n'
            + '  </head>',
        );
    },
  };
}

/** The page's `Cross-Origin-*` headers as the host sends them; a hosted build drops the embedder one (see `withoutIsolation`). */
export function localIsolationHeaders(hosted: boolean): [name: string, value: string][] {
  const text = readFileSync(resolve(import.meta.dirname, 'public/_headers'), 'utf8');
  return (parseHeaderRules(hosted ? withoutIsolation(text) : text).get('/*') ?? [])
    .map((line): [string, string] => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()])
    .filter(([name]) => name.startsWith('Cross-Origin-'));
}

/**
 * Isolates the page under `npm run dev` and `npm run preview`, so on-device models use several threads there too.
 * Middleware, not `server.headers`: Vite leaves those off its 304 answers, and a worker script a browser stored before
 * this existed would then stay without the policy and not start.
 */
export function localIsolation(hosted: boolean): Plugin {
  const send = (server: Pick<ViteDevServer | PreviewServer, 'middlewares'>) => {
    const headers = localIsolationHeaders(hosted);
    server.middlewares.use((_request, response, next) => {
      for (const [name, value] of headers) response.setHeader(name, value);
      next();
    });
  };
  return { name: 'gimpshop-local-isolation', configureServer: send, configurePreviewServer: send };
}

// The WRITE half of the artifact boundary: everything that mutates the emitted
// directory once a bundle exists. `apply: 'build'` is load-bearing, not
// cosmetic. Vite's plugin container fires `closeBundle` when a DEV SERVER
// closes too — `EnvironmentPluginContainer.close()` calls `buildEnd` and then
// `closeBundle` on every registered plugin, unconditionally — so an
// unrestricted version of this plugin rewrote `<buildOutDir>/_headers` with the
// *current process's* CSP mode on the shutdown of any `vite-node` script or
// Playwright dev server that loads this config, and in hosted mode
// additionally deleted `manifest.webmanifest` and replaced `sw.js` with the
// kill switch. GR2 reproduced that 3/3 and contained it by passing
// `GIMPSHOP_BUILD_OUT_DIR` at one CI call site; this restriction is the root
// fix, and leaves that containment working exactly as it does today.
// `transformIndexHtml` above deliberately stays unrestricted: the hosted dev
// server (`playwright.agent.servers.mjs`, port 4187) must keep serving the
// hosted document, and a transform writes nothing to disk.
function hostedArtifactPostBuild() {
  let resolvedDist = null as string | null;
  return {
    name: 'gimpshop-hosted-artifact-post-build',
    apply: 'build' as const,
    // Follow the outDir Vite resolved, so `vite build --outDir <dir>` works too.
    configResolved(config: { root: string; build: { outDir: string } }) {
      resolvedDist = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const dist = resolvedDist ?? resolve(import.meta.dirname, buildOutDir);
      // public/_headers is copied before plugins run. Rewrite its CSP from the
      // same mode-aware policy used by index.html so Cloudflare's HTTP header
      // cannot retain permissions from the other build mode.
      const headersPath = resolve(dist, '_headers');
      const headers = readFileSync(headersPath, 'utf8');
      writeFileSync(
        headersPath,
        headers.replace(
          /^(\s*Content-Security-Policy:)\s*.*$/m,
          `$1 ${buildCspHeaderValue(cspBuildMode)}`,
        ),
        'utf8',
      );
      if (hostedBuild) {
        rmSync(resolve(dist, 'manifest.webmanifest'), { force: true });
        writeFileSync(resolve(dist, 'sw.js'), hostedServiceWorkerKillSwitch, 'utf8');
        return;
      }
      // Non-hosted (standalone/PWA) build: list what the offline worker stores at install. Sourcemaps are 'hidden'
      // (never fetched at runtime), so the list leaves them out.
      const emittedFiles = (directory: string): string[] => {
        try {
          return (readdirSync(directory, { recursive: true, encoding: 'utf8' }) as string[])
            .map((entry) => entry.split(sep).join('/'))
            .filter((entry) => !entry.endsWith('.map'))
            // readdirSync(recursive) includes directory entries. All runtime
            // payloads have a basename extension; directory names do not.
            .filter((entry) => entry.slice(entry.lastIndexOf('/') + 1).includes('.'));
        } catch {
          return [];
        }
      };
      const assetPaths = emittedFiles(resolve(dist, 'assets'));
      const liteRtWasmPaths = emittedFiles(resolve(dist, 'litert-wasm'));
      // ADR 0024 puts Agent Run's lazy graph under its own stable root. Pass
      // that root through the same pure manifest builder as every other
      // emitted path so its deliberate on-demand exclusion is testable.
      const agentRunPaths = emittedFiles(resolve(dist, 'agent-lazy'));
      const optionalRoots = {
        headScripts: HEAD_SCRIPTS,
        lut: emittedFiles(resolve(dist, 'lut-lazy')),
        provenance: emittedFiles(resolve(dist, 'provenance-lazy')),
        performance: emittedFiles(resolve(dist, 'performance-lazy')),
        cull: emittedFiles(resolve(dist, 'cull-lazy')),
        historyRecorder: emittedFiles(resolve(dist, 'history-recorder-lazy')),
        creativeStudio: emittedFiles(resolve(dist, 'creative-studio-lazy')),
        segmentation: emittedFiles(resolve(dist, 'segmentation-lazy')),
        // Agent Experience (AX3) reserved family roots. Enumerated even while
        // empty so their on-demand exclusion is PROVEN by the pure manifest
        // builder's own tests rather than accidental-by-omission (the standard
        // the agent-lazy comment above states).
        agentBrief: emittedFiles(resolve(dist, 'agent-brief-lazy')),
        agentReview: emittedFiles(resolve(dist, 'agent-review-lazy')),
        agentProject: emittedFiles(resolve(dist, 'agent-project-lazy')),
        agentLearn: emittedFiles(resolve(dist, 'agent-learn-lazy')),
        // Canvas Reply (north star §11 item 8) reserved roots. Enumerated
        // while still empty for the reason the AX comment above gives: the
        // exclusion is then PROVEN by the pure manifest builder's own tests
        // rather than accidental-by-omission.
        agentLook: emittedFiles(resolve(dist, 'agent-look-lazy')),
        editorCoach: emittedFiles(resolve(dist, 'editor-coach-lazy')),
        contentAwareScale: emittedFiles(resolve(dist, 'content-aware-scale-lazy')),
        nativeSelection: emittedFiles(resolve(dist, 'native-selection-lazy')),
        photoActionPreview: emittedFiles(resolve(dist, 'photo-action-preview-lazy')),
        canvasExtension: emittedFiles(resolve(dist, 'canvas-extension-lazy')),
        imageCodecs: emittedFiles(resolve(dist, 'image-codecs-lazy')),
        exportDialog: emittedFiles(resolve(dist, 'export-dialog-lazy')),
        wandSelectHost: emittedFiles(resolve(dist, 'wand-select-host-lazy')),
        desktopHost: emittedFiles(resolve(dist, 'desktop-host-lazy')),
        automationJobsDialog: emittedFiles(resolve(dist, 'automation-jobs-dialog-lazy')),
        photoshop: emittedFiles(resolve(dist, 'photoshop-lazy')),
        photoshopVendor: emittedFiles(resolve(dist, 'photoshop-vendor-lazy')),
        gpuPaint: emittedFiles(resolve(dist, 'gpu-paint-lazy')),
        automationPanel: emittedFiles(resolve(dist, 'automation-panel-lazy')),
        clearHistory: emittedFiles(resolve(dist, 'clear-history-lazy')),
        projectPhotoConflict: emittedFiles(resolve(dist, 'project-photo-conflict-lazy')),
        blobAiMark: emittedFiles(resolve(dist, 'blob-ai-mark-lazy')),
        textFormat: emittedFiles(resolve(dist, 'text-format-lazy')),
        colorComparison: emittedFiles(resolve(dist, 'color-comparison-lazy')),
        libraryOrganization: emittedFiles(resolve(dist, 'library-organization-lazy')),
        projectDuplicates: emittedFiles(resolve(dist, 'project-duplicates-lazy')),
        projectDeliverables: emittedFiles(resolve(dist, 'project-deliverables-lazy')),
        projectHome: emittedFiles(resolve(dist, 'project-home-lazy')),
        projectFamilies: emittedFiles(resolve(dist, 'project-families-lazy')),
        projectOverview: emittedFiles(resolve(dist, 'project-overview-lazy')),
        projectProducts: emittedFiles(resolve(dist, 'project-products-lazy')),
        selectionRefinement: emittedFiles(resolve(dist, 'selection-refinement-lazy')),
        maskReuse: emittedFiles(resolve(dist, 'mask-reuse-lazy')),
        gradientRamp: emittedFiles(resolve(dist, 'gradient-ramp-lazy')),
        librarySourceRecovery: emittedFiles(resolve(dist, 'library-source-recovery-lazy')),
        exportComparison: emittedFiles(resolve(dist, 'export-comparison-lazy')),
        targetReview: emittedFiles(resolve(dist, 'target-review-lazy')),
        guideWorkflow: emittedFiles(resolve(dist, 'guide-workflow-lazy')),
        layerClipping: emittedFiles(resolve(dist, 'layer-clipping-lazy')),
        blendIfReview: emittedFiles(resolve(dist, 'blend-if-review-lazy')),
        librarySnapshotOpen: emittedFiles(resolve(dist, 'library-snapshot-open-lazy')),
        exportSizeSet: emittedFiles(resolve(dist, 'export-size-set-lazy')),
        jobHistory: emittedFiles(resolve(dist, 'job-history-lazy')),
        savedSelectionReuse: emittedFiles(resolve(dist, 'saved-selection-reuse-lazy')),
        layerGrouping: emittedFiles(resolve(dist, 'layer-grouping-lazy')),
        layerNaming: emittedFiles(resolve(dist, 'layer-naming-lazy')),
        effectColorReview: emittedFiles(resolve(dist, 'effect-color-review-lazy')),
        vectorAnchorGeometry: emittedFiles(resolve(dist, 'vector-anchor-geometry-lazy')),
        shapeSelection: emittedFiles(resolve(dist, 'shape-selection-lazy')),
        layerStyleSelection: emittedFiles(resolve(dist, 'layer-style-selection-lazy')),
        paletteExtraction: emittedFiles(resolve(dist, 'palette-extraction-lazy')),
        cullPreview: emittedFiles(resolve(dist, 'cull-preview-lazy')),
        imageSizePack: emittedFiles(resolve(dist, 'image-size-pack-lazy')),
        marketplaceBatch: emittedFiles(resolve(dist, 'marketplace-batch-lazy')),
        documentCloseReview: emittedFiles(resolve(dist, 'document-close-review-lazy')),
        layerPhotographicMerge: emittedFiles(resolve(dist, 'layer-photographic-merge-lazy')),
        effectSettingsReuse: emittedFiles(resolve(dist, 'effect-settings-reuse-lazy')),
        exportDeliveryReview: emittedFiles(resolve(dist, 'export-delivery-review-lazy')),
        historyReturn: emittedFiles(resolve(dist, 'history-return-lazy')),
        channelMixerReview: emittedFiles(resolve(dist, 'channel-mixer-review-lazy')),
        libraryVersionReview: emittedFiles(resolve(dist, 'library-version-review-lazy')),
        savedSelectionManagement: emittedFiles(resolve(dist, 'saved-selection-management-lazy')),
        batchExportReview: emittedFiles(resolve(dist, 'batch-export-review-lazy')),
        projectMethods: emittedFiles(resolve(dist, 'project-methods-lazy')),
        catalogueCheck: emittedFiles(resolve(dist, 'catalogue-check-lazy')),
        // The 22 whole-layer CPU filters. Enumerated for the same reason, and
        // with more at stake than the reservations above: this directory is
        // non-empty from the day it is created, so an un-enumerated root would
        // be a silent behaviour question rather than a dormant one.
        wholeLayerFilters: emittedFiles(resolve(dist, 'whole-layer-filters-lazy')),
        // cr-precache-evict (2026-09-05). Like the filters root above, both of
        // these are non-empty from the day they are created, so an
        // un-enumerated root would be a silent behaviour question rather than a
        // dormant one.
        projectAutomation: emittedFiles(resolve(dist, 'project-automation-lazy')),
        projectMethod: emittedFiles(resolve(dist, 'project-method-lazy')),
        agentProvider: emittedFiles(resolve(dist, 'agent-provider-lazy')),
        heicDecoder: emittedFiles(resolve(dist, HEIC_DECODER_ROOT)),
        // Everything Vite's SEPARATE worker build emits (see the `worker`
        // block at the bottom of this file). Enumerated for the reason the AX
        // comment above gives, and with the most at stake of any root here: a
        // worker is by definition the heavy, optional, off-main-thread half of
        // a feature, and Vite's own default would have put it in `assets/`.
        // Enumerating it makes the exclusion PROVEN by the pure manifest
        // builder's tests rather than accidental-by-omission.
        worker: emittedFiles(resolve(dist, 'worker-lazy')),
      };
      const precacheManifest = standalonePrecachePaths(assetPaths, liteRtWasmPaths, agentRunPaths, optionalRoots);
      writeFileSync(resolve(dist, 'precache-manifest.json'), precacheManifest, 'utf8');
      // Last, because it digests the files as they ship. public/sw.js was copied verbatim, so stamp the emitted copy.
      const swPath = resolve(dist, 'sw.js');
      const shipped = new Map(emittedFiles(dist).filter((path) => !path.startsWith('.vite'))
        .map((path) => [path, readFileSync(resolve(dist, path))] as const));
      const worker = stampServiceWorker(
        readFileSync(swPath, 'utf8'), deriveCacheVersion(buildSha), shipped, JSON.parse(precacheManifest) as string[],
      );
      writeFileSync(swPath, worker, 'utf8');
    },
  };
}

// Inject the Content-Security-Policy as a <meta http-equiv> tag into the built
// index.html for BOTH hosted and standalone builds. This is the only CSP the
// default `npm run build` artifact carries on a header-less static host (GitHub
// Pages, an object bucket, `vite preview`), where public/_headers is inert.
// Build-only (apply: 'build'): the dev server's React fast-refresh preamble is
// an inline <script> that a `script-src 'self'` policy would block, and dev
// never ships to users, so it gets no meta CSP. The <meta> value omits
// frame-ancestors (spec-invalid in a meta policy); header hosts still enforce
// framing via X-Frame-Options + the full CSP in _headers.
function cspMetaInjection() {
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(cspBuildMode)}" />`;
  return {
    name: 'gimpshop-csp-meta',
    apply: 'build' as const,
    transformIndexHtml(html: string) {
      const anchor = '<meta charset="UTF-8" />';
      if (html.includes(anchor)) {
        // Place the policy immediately after the charset declaration so it
        // governs every subsequent resource-loading tag in the document.
        return html.replace(anchor, `${anchor}\n    ${metaTag}`);
      }
      return html.replace('</head>', `    ${metaTag}\n  </head>`);
    },
  };
}

export interface ManualChunkSourcePin {
  readonly chunk: string;
  readonly match: 'exact' | 'prefix';
  /** Omitted means every production artifact; listed modes are exact. */
  readonly modes?: readonly CspBuildMode[];
  readonly path: `src/${string}`;
}

// Single source of truth for every production-source path that manualChunks
// binds. The bundle-budget check imports this registry and proves each pin is
// still live, so a move cannot silently void a chunk assignment.
export const MANUAL_CHUNK_SOURCE_PINS = [
  // The parts of installed modules that only these first-use chunks call. Each was cut from a file whose other half runs
  // offline; without a pin Rollup gives it an `assets/` chunk of its own, which every install then stores for nothing.
  // First, because folder prefixes below would claim some of them.
  ...([
    ['automation-jobs-dialog', 'src/ui/automation/jobs/activityDialogModel.ts'],
    ['automation-jobs-dialog', 'src/ui/automation/jobs/activityDialogCopy.ts'],
    ['automation-jobs-dialog', 'src/ui/automation/jobs/automationJobsHealthCopy.ts'],
    ['automation-jobs-dialog', 'src/ui/automation/jobs/automationJobControlOutcomeCopy.ts'],
    ['automation-jobs-dialog', 'src/lib/automation/project/jobs/planningReceipt.ts'],
    ['automation-panel', 'src/lib/automation/recipe/automationBridgeHealth.ts'],
    ['menu-rare-desktop-runs', 'src/lib/automation/project/hotFolder/hotFolderRun.ts'],
    ['menu-rare-desktop-runs', 'src/lib/automation/project/hotFolder/hotFolderLedger.ts'],
    ['menu-rare-desktop-runs', 'src/ui/projects/away/keptFileRecords.ts'],
    ['menu-rare-desktop-runs', 'src/ui/projects/away/reshotPorts.ts'],
    ['menu-rare-schedule-start', 'src/ui/projects/away/unattendedRun.ts'],
    ['mask-reuse', 'src/ui/dialogs/layerMaskReviewConfirm.ts'],
    ['recorded-leaf', 'src/ui/projects/recorded-lazy/projectRunAutomationCopy.ts'],
    ['agent-preparation-shared', 'src/lib/automation/agent/creativePartner/lightBackgroundProduct.ts'],
    ['agent-ask-rules', 'src/lib/automation/agent/creativePartner/photoCorrection.ts'],
    ['agent-run', 'src/lib/shell/askKeys.ts'],
    ['agent-run', 'src/lib/shell/askEngineEntry.ts'],
    ['agent-leaf', 'src/ui/projects/projectMethodFixRecords.ts'],
    ['agent-ask-surfaces', 'src/ui/projects/projectBriefDraftWrites.ts'],
    ['agent-review', 'src/lib/automation/agent/agentImageInspectionProtocol.ts'],
    ['library-version-review', 'src/ui/primitives/compareSplitControls.tsx'],
    ['cull-mode', 'src/lib/shell/cullKeys.ts'],
    ['batch-export-review', 'src/lib/library/exportRecord/multiPresetExportRecord.ts'],
    ['batch-export-review', 'src/ui/projects/projectBatchExportRecords.ts'],
    ['channel-mixer-review', 'src/ui/panels/adjust/channelMixerEditorCopy.ts'],
    ['automation-memory-maintenance', 'src/lib/automation/spatial/spatialMaskStore.ts'],
    ['automation-memory-maintenance', 'src/lib/automation/spatial/spatialMaskReferences.ts'],
  ] as const).map(([chunk, path]): ManualChunkSourcePin => ({ chunk, match: 'exact', path })),
  // Ahead of every `agent-run` pin: the first match wins, and the folder prefixes below would take these back.
  ...AGENT_LEAF_SOURCE_PATHS.map((path) => ({ chunk: 'agent-leaf' as const, match: 'exact' as const, path })),
  { chunk: 'agent-leaf', match: 'exact', modes: ['standalone', 'agentic'], path: 'src/lib/library/providerKeyStore.ts' },
  // Small leaves that Project Methods, recorded runs and the image engine read. In `agent-run` each one put all of Ask
  // (about 470 kB) in the static closure of code that never opens Ask.
  ...([
    'src/lib/automation/generalImage/glassContentsIntent.ts',
    'src/ui/automation/agentRun/creative/partner/askSetProjectLookCopy.ts',
    'src/ui/automation/agentRun/creative/partner/askSetToProjectLook.ts',
    'src/ui/automation/agentRun/generalImage/generalImageConnectionCopy.ts',
    'src/ui/automation/agentRun/generalImage/generalImageSetupCopy.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-leaf', match: 'exact', path })),
  { chunk: 'agent-image-kernels', match: 'exact', path: 'src/lib/automation/generalImage/logoPlacementCopy.ts' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/regions/reviewedAreasCopy.ts' },
  ...AGENT_PROJECT_CONTRACT_SOURCE_PATHS.map((path) => ({ chunk: 'agent-project' as const, match: 'exact' as const, path })),
  // The provider request and its transports sit with the provider stage that calls them; in `agent-run` they closed an
  // import cycle. The Node transports exist only in the agentic artifact.
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/agentBrowserProviderTurn.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/boundedJsonResponse.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/hostedAgentTurnLimits.ts' },
  // The planner's tool schemas. Recipe validation, which starts with the app, reads only `toolCallNames.ts`.
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/recipe/toolCalls.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/recipe/toolCatalog.ts' },
  { chunk: 'agent-provider', match: 'exact', modes: ['agentic'], path: 'src/lib/automation/provider/geminiNodeTransport.ts' },
  { chunk: 'agent-provider', match: 'exact', modes: ['agentic'], path: 'src/lib/automation/provider/openaiNodeTransport.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/image/colorProfile.ts' },
  // Worker entries stay separate from UI barrels; a shared entry would install and execute the whole workspace.
  { chunk: 'askPreparation.worker', match: 'exact', path: 'src/ui/canvas/agent/partner/askPreparation.worker.ts' },
  { chunk: 'pixelPreparation.worker', match: 'exact', path: 'src/lib/automation/generalImage/pixelPreparation.worker.ts' },
  { chunk: 'subjectCutout.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/subjectCutout.worker.ts' },
  { chunk: 'projectThumbnail.worker', match: 'exact', path: 'src/lib/library/projectThumbnail.worker.ts' },
  { chunk: 'projectThumbnail.worker', match: 'exact', path: 'src/lib/library/projectThumbnailRender.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/library/thumbnailBudget.ts' },
  { chunk: 'tile-store', match: 'exact', path: 'src/lib/platform/tileStore.ts' },
  { chunk: 'recovery-worker-client', match: 'exact', path: 'src/lib/platform/recoveryResourceClient.ts' },
  { chunk: 'project-thumbnail-shared', match: 'exact', path: 'src/lib/image/fastHeaderProbe.ts' },
  { chunk: 'project-thumbnail-shared', match: 'exact', path: 'src/lib/image/downsamplePixelBuffer.ts' },
  { chunk: 'project-thumbnail-shared', match: 'exact', path: 'src/lib/library/projectGridDerivativeStore.ts' },
  { chunk: 'project-snapshot-read', match: 'exact', path: 'src/lib/library/projectSnapshotCompositeRead.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/platform/indexedDb.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/agent/trust/agentAuthorityProfile.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/index.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/exactData.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/canonicalJson.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/budgets.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/idb.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/engine/ops/layerEffectCacheBudget.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/LutAsset.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/adjustmentAreaRecords.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/ui/canvas/agent/partner/askSetWorkerOps.ts' },
  ...(['methodLocalCastShadow', 'methodLocalContactShadow', 'methodLocalFraming', 'methodLocalOperations', 'methodLocalPixels', 'methodLocalSourceAlpha'] as const)
    .map((name): ManualChunkSourcePin => ({ chunk: 'agent-set-pixels', match: 'exact', path: `src/lib/automation/generalImage/${name}.ts` })),
  // Set preparation and method review share the backdrop math without importing the marketplace UI.
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/marketplace/pointProductBackdrop.ts' },
  // Framing layout and copy are read by the set-pixels worker; prefix rules would place them in agent-run (UI).
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/automation/agent/creativePartner/setFramingCopy.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/ui/canvas/agent/partner/askSetFraming.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/ui/canvas/agent/partner/askSetFrame.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/ui/canvas/agent/partner/carryBackdropOn.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/ui/canvas/agent/partner/redrawForSet.ts' },
  // The set-pixels worker reads the crop math too, so it cannot sit in agent-run (UI); in look-photo-analysis every install carried it.
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/automation/agent/creativePartner/cropOperationRect.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/automation/agent/creativePartner/setPhotoGeometry.ts' },
  // A photo of a set is measured in the worker with all that Ask reads from the open one.
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/automation/agent/creativePartner/photoStatisticsExposure.ts' },
  // The set preview worker gives backdrop back (Ask's rules would bring the page along); the edge fit loads on first use, not with every segmentation worker.
  ...(['automation/agent/creativePartner/regions/replacementSubjectMatte', 'automation/agent/creativePartner/regions/cutoutLastLook', 'automation/agent/creativePartner/regions/replacementBackdropSurface', 'automation/agent/creativePartner/regions/paperOfPhoto', 'automation/agent/creativePartner/regions/productShare', 'automation/agent/creativePartner/regions/relightPaper', 'automation/agent/creativePartner/regions/replacementFloorShadow', 'selection/objectEdgeFit', 'selection/objectMark', 'selection/hardCutoutEdge', 'selection/subjectFinish', 'selection/thingFromCloseLook', 'selection/paleOnPaper', 'selection/subjectByHue', 'selection/darkOutline', 'selection/thingUnderClick', 'selection/thingCloser', 'selection/finderHoles', 'selection/openingsByGround', 'selection/subjectAcrossSurfaces', 'selection/subjectOpenings', 'selection/subjectOutline', 'selection/subjectEdge', 'selection/subjectPieces', 'selection/subjectByOutline', 'selection/subjectPerson', 'selection/personEdge', 'selection/hairBand'] as const)
    .map((name): ManualChunkSourcePin => ({ chunk: 'agent-set-pixels', match: 'exact', path: `src/lib/${name}.ts` as const })),
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/plainBackgroundCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/contrastSubjectCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/busySceneCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/litBackdropCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/pointObjectParts.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/morphology.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/cutoutDetails.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/maskSanity.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/subjectMattePreparation.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/contactShadowRoi.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/subjectMask.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/strandEdge.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts' },
  // Ask Point picks run in the subject-cutout worker; prefix rules would place these in marketplace-batch / agent-run (UI).
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/pointObjectCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/pointObjectWorkerJob.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/areaMaskFeather.ts' },
  // The finder's own code calls it, so it may not sit in `agent-preparation-shared`, which loads this chunk first.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/areaMaskWorkerClient.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/generalImage/perceptualBracket.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/selection/hairMap.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts' },
  { chunk: 'menu-rare-approved-mask', match: 'exact', path: 'src/lib/automation/spatial/spatialMaskLimits.ts' },
  { chunk: 'menu-rare-approved-mask', match: 'exact', path: 'src/lib/automation/spatial/localSegmentationAcceptedStore.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/spatial/localSegmentation.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer.ts' },
  // The on-device object model for saved methods: reached only by a dynamic import when a photo the classical routes
  // refused could use it. Its model file is fetched on that first use and never ships in the build.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/objectSegmentationClient.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/createLiteRtWorker.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/objectSegmentationPort.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/salientObjectModel.ts' },
  { chunk: 'objectSegmentation.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/objectSegmentation.worker.ts' },
  // Ask's promptable object selector (Point and Brush marks): its own worker, reached only from the Ask mark path.
  // Its three model files are fetched on the first mark and never ship in the build.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/promptSegmentationClient.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/promptSegmentationRuntime.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/promptSegmentationMath.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/askObjectSelector.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/promptObjectModel.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/sam2PromptEncode.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/sam2MaskSelection.ts' },
  // Read by the page beside the finder and by the cutout worker.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/sam2ZoomSelection.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/sam2EdgeRefine.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/sam2ClickNudge.ts' },
  { chunk: 'promptSegmentation.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/promptSegmentation.worker.ts' },
  { chunk: 'promptSegmentation.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/photoThingsLook.ts' },
  { chunk: 'promptSegmentation.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/photoPeople.ts' },
  { chunk: 'promptSegmentation.worker', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/sameThingLook.ts' },
  { chunk: 'promptSegmentation.worker', match: 'exact', path: 'src/lib/segmentation/sameThing.ts' },
  // Its outlines are read on the page too, beside the client.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/segmentation/photoThings.ts' },
  // Shared by three on-demand features; in `look-photo-analysis` every install carried it for the hash compare alone.
  { chunk: 'menu-rare-photo-measurements', match: 'exact', path: 'src/lib/library/photoMeasurements.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/library/photoHashDistance.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/library/photoMeasurementWorker.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneMatch.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/subject.ts' },
  // The Method engine cuts smooth backdrops out with it. On the marketplace/ prefix it put the batch dialog, and through
  // it all of Ask, in the static closure of Make These Consistent.
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/smoothBackdropCutout.ts' },
  // The batch dialog and Ask's Compare view both sum a set up with it. In the Compare view's chunk it put all of Ask in the
  // static closure of the batch dialog and of Make Shop-Ready for a project.
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/setSummary.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/qualification.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/layout.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneSampling.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneAnchorEvidence.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneAnchors.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneCompactHardware.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/selection/backdropPatchShapes.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/selection/softOpening.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/selection/subjectBackgroundFill.ts' },
  // Import-free. Ask, the image engine and the project screens read it, all on demand, and all load this chunk already.
  { chunk: 'set-photo-math', match: 'exact', path: 'src/tools/autoStraighten.ts' },
  // Import-free. Crop's Auto and Ask share it, so neither may carry it: Auto would load all of Ask.
  { chunk: 'menu-rare-sure-straighten', match: 'exact', path: 'src/tools/sureStraighten.ts' },
  // Module workers share pure leaves; no worker may import a DOM-owning editor or Ask barrel.
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/Layer.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/EmbeddedSource.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/Selection.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/model/selectionBlockSummary.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/retainedBufferBytes.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/image/documentColorSettings.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/bytes.ts' },
  // Before `image-open`, which also names `srgbSource.ts`.
  ...IMAGE_FILE_HEADER_SOURCE_PATHS.map(path => ({ chunk: 'image-file-headers' as const, match: 'exact' as const, path })),
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/layer/layerTransform.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/layer/layerQuad.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/tools/cropOutput.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/homography.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/core/digest.ts' },
  { chunk: 'menu-rare-request-words', match: 'exact', path: 'src/lib/command/requestNormalizer.ts' },
  { chunk: 'menu-rare-request-words', match: 'exact', path: 'src/lib/command/spokenNumbers.ts' },
  // Ask's set and the consistency check both load this chunk already.
  { chunk: 'menu-rare-request-words', match: 'exact', path: 'src/ui/projects/photoNameList.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/automation/guards.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/document/documentTabs.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/project/projectFileKinds.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/ui/canvas/agent/partner/askPreparationWorkerProtocol.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/automation/agent/creativePartner/resources/nativeSourceDigest.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/automation/agent/creativePartner/resources/resourceAdmission.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/automation/agent/creativePartner/resources/tileCoverage.ts' },
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/automation/agent/creative/regions/regionalPreservationBudget.ts' },
  // Ask's area-mask worker client. Unpinned, Rollup merged it into an install-precached chunk that then statically
  // imported never-warmed segmentation-lazy/; every importer of this chunk already reaches that chunk, and agent-run
  // itself sits at its 425 kB ceiling.
  { chunk: 'agent-preparation-shared', match: 'exact', path: 'src/lib/selection/areaMaskOffMain.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/shell/askIdleScheduler.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/types.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/generalImageLimits.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/base64Shape.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/detailRetention.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/pixels.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/partialApplicationDiagnostics.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/areaEdit.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/wholePhotoScale.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/pixelLock.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/pixelLockCopy.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/binaryTransport.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/pixelPreparation.ts' },
  // Pure helpers the pixel worker reaches; left on the generalImage/ prefix they join agent-image-task and its UI graph.
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/pixelStringCache.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/candidateChangeRects.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/criticCoverageKernel.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/collateralFacts.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/overlayStrokeFootprint.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/recolorResidue.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/compositeProductProtection.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/markCollarRepair.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/matteWriteScope.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/matteExpr.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/overlayBridgeClosure.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/replyAtFullSize.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/structuralRemovalFill.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/framing.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/operationRemoval.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/groundingConfirmation.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/layerProgramCopy.ts' },
  { chunk: 'agent-pixel-math', match: 'exact', path: 'src/lib/automation/generalImage/perspectiveStraightenRequest.ts' },
  // Pure, UI-free image kernels split out of agent-image-task so both chunks stay well under the 425 kB per-chunk ceiling without cycles.
  ...([
    'src/lib/automation/generalImage/compositeGenerativeGrounding.ts',
    // logoPlacement's cylinder wrap; unpinned it lands in agent-image-task and the kernels import the task back.
    'src/lib/automation/generalImage/cylinderSurface.ts',
    // The kernels' operation list, also read by the recorded compiler; unpinned it lands in agent-image-task and forms a cycle.
    'src/lib/automation/generalImage/cpuAdjustmentOps.ts',
    'src/lib/automation/generalImage/damageDetectors.ts',
    'src/lib/automation/generalImage/detailTransfer.ts',
    'src/lib/automation/generalImage/framingRaster.ts',
    'src/lib/automation/generalImage/generativeHallucination.ts',
    'src/lib/automation/generalImage/layerProgramAdjustments.ts',
    'src/lib/automation/generalImage/logoPlacement.ts',
    'src/lib/automation/generalImage/matteEdge.ts',
    'src/lib/automation/generalImage/nativeMarkGrounding.ts',
    'src/lib/automation/generalImage/nativeMaskReplay.ts',
    'src/lib/automation/generalImage/nativeRoiExecution.ts',
    'src/lib/automation/generalImage/neutralOverlayGrounding.ts',
    'src/lib/automation/generalImage/paidPatchPrompt.ts',
    'src/lib/automation/generalImage/perspectiveStraighten.ts',
    'src/lib/automation/generalImage/photoPhysicsProfile.ts',
    'src/lib/automation/generalImage/recolorNamedSwatches.ts',
    // paidPatchPrompt's name shortener; unpinned it lands in agent-image-task and the kernels import the task back.
    'src/lib/automation/generalImage/removalTargetWords.ts',
    'src/lib/automation/generalImage/roleProgramTypes.ts',
    'src/lib/automation/generalImage/sceneModelTypes.ts',
    'src/lib/automation/generalImage/screenedPoissonBlend.ts',
    'src/lib/automation/generalImage/seamContourColour.ts',
    'src/lib/automation/generalImage/selectiveCropBackdrop.ts',
    'src/lib/marketplace/backdropSampler.ts',
    'src/lib/automation/generalImage/sources/fillSource.ts',
    'src/lib/automation/generalImage/sources/railExtrusion.ts',
    'src/lib/automation/generalImage/sources/removalDraftSignals.ts',
    'src/lib/automation/generalImage/sources/seamContinuation.ts',
    'src/lib/automation/generalImage/sources/silhouetteFacetPartition.ts',
    'src/lib/automation/generalImage/sources/types.ts',
    'src/lib/automation/generalImage/structuralLineProtection.ts',
    'src/lib/automation/generalImage/surfaceQuadDetect.ts',
    'src/lib/automation/generalImage/surgicalRepair.ts',
    'src/lib/automation/generalImage/targetColorResolver.ts',
    'src/lib/automation/generalImage/throughInkHardware.ts',
    // Ask's sets rebind a Keep through the two receipts here; on the generalImage/ prefix it would tie them to agent-image-task.
    'src/lib/automation/generalImage/keepAgain.ts',
    // The on-device upscaler tiles through these with Ask closed; beside Ask or the image task its first use would download both.
    'src/lib/automation/generalImage/upscale.ts',
    'src/lib/automation/generalImage/upscaleRaster.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-image-kernels', match: 'exact', path })),
  // Project review reads this copy at module scope. A separate chunk orders it after the kernel constants.
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/lib/automation/generalImage/logoPlacementCopy.ts' },
  // Engine-connection copy names the look planners; a leaf here keeps agent-run from statically pulling agent-image-task.
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/lib/automation/generalImage/methodAuthoringLimits.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/askMarkedSpotCanvas.ts' },
  // The saved project-method library and its proof/version models load with Make These Consistent; on the generalImage/
  // prefix they would join agent-image-task and charge the Agent Run budget for a flow that runs without it. The four
  // the image task reads statically sit in project-method-engine, not project-method: project-method would pull the
  // Project Methods jobs layer, the batch dialog and photo prep into the image task's first-use closure (w-bundlereds2:
  // that closure was 1507 kB gzip against the 1500 kB ceiling). They left project-method-contracts for their own chunk
  // when they pushed its own size past the 150 kB warn line (w-methodchunk).
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLibrary.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLibrarySidecar.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodQualification.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodUnavailable.ts' },
  // Set review's Compare view and the set measurements behind it download on the first switch to Compare.
  { chunk: 'ask-set-compare', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetCompareView.tsx' },
  { chunk: 'ask-set-compare', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetCompare.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetRuntime.tsx' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetController.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetScope.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetTiles.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetEngine.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetPreparation.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetReviewLeave.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetKeepUndo.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetKeepStep.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetKeepStepCopy.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetInspection.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetFollowUps.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/useAskSetSession.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetTypes.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetTilePure.ts' },
  // Read only by the set's hooks; in agent-run they closed a cycle that ran this chunk before Ask's words were set.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetInstructions.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetDiscardDialog.tsx' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askMeasuredFixBlocked.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetReviewSurface.tsx' },
  // Drawn only by the review above; on the agentRun/ prefix agent-run read the set's words back from this chunk (a cycle).
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetEnginePhotoChoice.tsx' },
  // A stopped spending limit and the calls behind it: read only by the review and the set's engine hook, in the set's words.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetEngineBlocked.tsx' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetEngineAllowance.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetEngineOutcomes.ts' },
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetProjectLookCopy.ts' },
  // Activity (agent-run) and Series review (agent-project) both read these status words at module scope. In agent-run
  // the agent-run <-> agent-project cycle read them before initialization; this leaf chunk loads before both.
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/activity/askStatusCopy.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetProgress.ts' },
  // The review's own words; Ask's thread reads only ASK_SET_REVIEW_THREAD_COPY, which stays in askSetCopy.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetReviewCopy.ts' },
  // Ask's side of the set on the grid: read only by the set controller, and it reads the set's keep rules.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetGridResults.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetStorage.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetSourceRevision.ts' },
  // The set controller imports these only when it sends a set to the engine or checks a set's areas.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetEngineCanvas.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetInspectionRegions.ts' },
  // The group engine's rule (approval, first pick, run order) runs only inside Ask's set; on its own it became an
  // install-precached chunk that nothing precached reaches.
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/project/groupEngine/groupApproval.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/project/groupEngine/groupFirstPick.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/project/groupEngine/groupRun.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetProjectRevert.ts' },
  // The image-engine group in Ask: its driver, card and their words load with the set.
  ...['GroupEngineCard.tsx', 'groupEngineCopy.ts', 'groupEngineFacts.ts', 'groupEngineSetPort.ts', 'useGroupEngineRun.ts']
    .map(file => ({ chunk: 'agent-ask-set' as const, match: 'exact' as const, path: `src/ui/automation/agentRun/creative/partner/group-engine/${file}` as const })),
  // The set can offer a Look without loading its sample-review dialog or recipe builder, and the Look
  // dialog can read the mapping without loading set review.
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetToProjectLook.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetProjectLookSave.tsx' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/agent/creativePartner/setPhotoOperations.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/agent/creativePartner/referenceLookDerivation.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/lib/automation/agent/creativePartner/setFollowUpResolver.ts' },
  { chunk: 'agent-ask-set', match: 'exact', path: 'src/ui/canvas/agent/partner/askSetFullSizeKeep.ts' },
  ...AUTOMATION_RUNTIME_AND_BACKGROUND_FEATURE_PINS,
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/platform/swPreload.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/platform/recoveryResourceHash.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/library/projectSnapshotLimits.ts' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/FilterDialog.tsx' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/ownFilterValues.ts' },
  { chunk: 'native-selection', match: 'exact', path: 'src/lib/automation/agent/selection/agentColorRangeSelection.ts' },
  { chunk: 'menu-rare-color-range', match: 'exact', path: 'src/ui/dialogs/ColorRangeDialogHost.tsx' },
  { chunk: 'menu-rare-color-range', match: 'exact', path: 'src/ui/dialogs/ColorRangeDialog.tsx' },
  { chunk: 'menu-rare-color-range', match: 'exact', path: 'src/ui/dialogs/colorRangeSelection.ts' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/FilterPreviewHost.tsx' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/activeLayerSample.ts' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/filterDialogPreviewParams.ts' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/FilterLoupe.tsx' },
  { chunk: 'photo-action-preview', match: 'exact', path: 'src/ui/dialogs/filterDialogLoupePlan.ts' },
  // Construction waits for a document gesture; stroke, render and Undo keep their synchronous dependencies.
  { chunk: 'renderer', match: 'exact', path: 'src/engine/Compositor.ts' },
  ...RENDERER_FIRST_USE_SOURCE_PATHS.map(path => ({ chunk: 'renderer' as const, match: 'exact' as const, path })),
  // Only Compositor imports these at run time; left unpinned, Rollup merged them into a preloaded shared chunk whose
  // static imports of program/framebuffer/ResourceManager then pulled the whole renderer chunk into the boot set.
  { chunk: 'renderer', match: 'exact', path: 'src/engine/gl/drawableDifference.ts' },
  { chunk: 'renderer', match: 'exact', path: 'src/engine/gl/gradientFill.ts' },
  { chunk: 'renderer', match: 'exact', path: 'src/engine/incrementalResourceCheckpoint.ts' },
  { chunk: 'renderer', match: 'exact', path: 'src/lib/effect/effectComparisonCapture.ts' },
  // Worker-shared leaves must never pull the DOM-owning editor chunk into a worker.
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/shell/copyFormat.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/dimensions.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/mathUtils.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/color/color.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/export/resolution.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/export/exportFormats.ts' },
  { chunk: 'worker-codec-core', match: 'exact', path: 'src/lib/guards.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/resize.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/previewEstimate.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/image/pngDecoder.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/exportEncoders.ts' },
  // High-compression JPEG: its own chunk, reached only by the export worker's dynamic import when a mozjpeg encode is
  // requested. It lives in the background `heic-lazy/` root beside its WASM, so it is never install-precached.
  { chunk: 'export-mozjpeg', match: 'exact', path: 'src/lib/export/mozjpegEncode.ts' },
  { chunk: 'export-mozjpeg', match: 'exact', path: 'src/lib/export/mozjpegRegister.ts' },
  // WebP for a browser whose canvas cannot write it (Safari): the same root, but fetched only when it is needed there.
  { chunk: 'export-webp', match: 'exact', path: 'src/lib/export/webpEncode.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/exportOptions.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/pngWriter.ts' },
  { chunk: 'export-webp-lossless', match: 'exact', path: 'src/lib/export/webpLossless.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/srgbProfile.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/tiff.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/pdfProduction.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/pdf.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/bmp.ts' },
  { chunk: 'image-codecs', match: 'exact', path: 'src/lib/export/tiff16.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/sizePack.worker.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/contract.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/workerProtocol.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/process.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/admission.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/jpegTables.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/baselineJpeg.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/jpegDecode.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/plan.ts' },
  // Alone: beside the packer, one color sum loaded every export codec with it (45 kB) into the workers that find a subject.
  { chunk: 'lab-color', match: 'exact', path: 'src/lib/marketplace/color.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/marketplace/resample.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/marketplace/types.ts' },

  // Only the closed Agent execution modules consume completed-command witnesses.
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/execution/agentCommitWitness.ts' },
  // These shared leaves are reached only after their owning workspace opens.
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/provider/localPlanningFailure.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/project/memory/procedureSkillRetrieval.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/agent/local/agentLocalRegionHandoff.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/regionSuggestionText.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/shared/BatchTreatmentJourney.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/project/projectVisualAnalysis.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/applyRecordedSteps/projectAutomationWorkspaceCopy.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/jobs/automationCurrentRunCopy.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerSelectionContext.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/agentProviderDeclarationBudget.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/shell/projectContextHandoff.ts' },
  // The product-cleanup recipe reaches Ask's matte preparation only through `await import()` at run time.
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/pixelOps/recipeSubjectCutout.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/pixelOps/recipeSubjectCutoutCopy.ts' },
  ...EDITOR_FIRST_USE_SOURCE_PATHS.map(path => ({ chunk: 'editor-first-use' as const, match: 'exact' as const, path })),
  ...FORM_CONTROLS_SOURCE_PATHS.map(path => ({ chunk: 'form-controls' as const, match: 'exact' as const, path })),
  ...SHORTCUT_SHEET_SOURCE_PATHS.map(path => ({ chunk: 'menu-rare-shortcut-sheet' as const, match: 'exact' as const, path })),
  ...EDITOR_BOOT_COLOCATION_SOURCE_PATHS.map((path) => ({
    chunk: 'editor-core' as const,
    match: 'exact' as const,
    path,
  })),
  // These helpers call back into editor-core's effect registry and editor store.
  // Leaving them in the shared shell chunk makes it and editor-core import each
  // other, so keymap can read the Ask shortcuts before they initialize.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/effect/effectHistoryCopy.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/library/libraryDbLazyReads.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/effect/untouchedEffect.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/effect/patternSize.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/model/AdjustmentArea.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/layerDuplicateRequest.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/lutEffect.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/repairLayerNames.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/repairLayers.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/shell/toneAdjustmentEntry.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/shell/repeatLastFilter.ts' },
  // Quota feedback uses documentStats and errorLog. A shared shell chunk would import back into editor-core.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/platform/storageFullCopy.ts' },
  // Keymap's Shift+Plus/Minus reads the blend list; in a shared shell chunk it would import engine/blendModes back from editor-core.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/shell/blendModeOptions.ts' },
  // The store's own draft slice, and copy that names the Option/Alt key: both import editor-core modules statically.
  { chunk: 'editor-core', match: 'exact', path: 'src/state/slices/layerPropertyDraftSlice.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/selection/subjectSelectionCopy.ts' },
  // Measures lines with text.ts for the store's text edits; a shared shell chunk would import text.ts back from editor-core.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/text/textLinePlace.ts' },
  // Times canvas drafts against the store's History; a shared shell chunk would import the store back from editor-core.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/shell/canvasDraftUndo.ts' },
  // One frame around several layers: the store's edit and the geometry it reads, beside the layer and text code they call.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/layerSetTransform.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/state/layerSetTransform.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/state/sharpLayerScale.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/state/textUniformScale.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/vector/rectCorners.ts' },
  // A shape's own box, for the store's edits and the options row; it measures shapes with editor-core's vector code.
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/vector/shapeSourcePlan.ts' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/layer/layerOnPixelRect.ts' },
  ...(['src/state/vectorTileChange.ts', 'src/state/vectorSourceHistory.ts', 'src/state/maskRoom.ts'] as const).map(path => ({ chunk: 'editor-core' as const, match: 'exact' as const, path })),
  // Subscribes to the document tabs store; a shared shell chunk would import that store back from editor-core.
  { chunk: 'editor-core', match: 'exact', path: 'src/state/twoUpStore.ts' },
  ...EXPORT_DIALOG_ON_DEMAND_SOURCE_PATHS.map(path => ({ chunk: 'export-dialog' as const, match: 'exact' as const, path })),
  { chunk: 'content-aware-scale', match: 'exact', path: 'src/lib/seamCarving.ts' },
  { chunk: 'content-aware-scale', match: 'exact', path: 'src/ui/canvas/pixelOps/contentAwareScaleCooperative.ts' },
  ...WAND_SELECT_HOST_ON_DEMAND_SOURCE_PATHS.map(path => ({ chunk: 'wand-select-host' as const, match: 'exact' as const, path })),
  ...DESKTOP_HOST_ON_DEMAND_SOURCE_PATHS.map(path => ({ chunk: 'desktop-host' as const, match: 'exact' as const, path })),
  { chunk: 'brand-kits', match: 'exact', path: 'src/ui/hub/BrandKitsDialog.tsx' },
  { chunk: 'brand-kits', match: 'exact', path: 'src/ui/hub/BrandKitLogo.tsx' },
  // Read by Brand Kits and Project Methods, which loads brand-kits; in a shared chunk every install would fetch it unused.
  { chunk: 'brand-kits', match: 'exact', path: 'src/ui/projects/SavedLookThumbnail.tsx' },
  // Recorded leaves that project methods (ProjectRoleMethods) import statically: the hold-reason words and the
  // Run Automation refusal. In recorded-automation / the Jobs dialog they pulled both chunks (and the image task)
  // into the methods chunk's first-use closure (1,876 of 1,500 kB on main df0c82061). Neither has a runtime import
  // outside installed shared chunks, so this chunk imports no other lazy chunk. Before both lists below: first pin wins.
  { chunk: 'recorded-leaf', match: 'exact', path: 'src/lib/automation/recorded/recordedAutomationCopy.ts' },
  { chunk: 'recorded-leaf', match: 'exact', path: 'src/ui/projects/recorded-lazy/ProjectRunAutomationPicker.tsx' },
  // Recorded-automation modules shared by the try-on and project-run halves (recorded-run) and History's Automation
  // sheet (both below). They are reached only through `import()` and statically import never-warmed lazy roots, so
  // precaching them bought nothing offline. Their own chunk keeps each side's static closure free of the other's code.
  ...([
    'src/ui/panels/recorded-lazy/recordedPictureCopy.ts',
    'src/lib/automation/recorded/recordedBatch.ts',
    'src/lib/automation/recorded/recordedStepContext.ts',
    'src/lib/automation/recorded/recordedShape.ts',
    'src/lib/automation/recorded/recordedCompile.ts',
    'src/lib/automation/recorded/recordedCrop.ts',
    // Replay planning over the compiler; History's sheet and the project Run Automation reader both reach it.
    'src/lib/automation/recorded/recordedReplayPlan.ts',
    'src/lib/automation/recorded/recordedDocumentRender.ts',
    'src/lib/automation/recorded/recordedGeneralize.ts',
    'src/lib/automation/recorded/recordedAutomationTypes.ts',
    'src/lib/automation/recorded/recordedAutomationStorage.ts',
    'src/lib/automation/recorded/recordedAutomationValidation.ts',
    'src/lib/automation/recorded/recordedAnnotatedImage.ts',
    'src/lib/automation/recorded/recordedDigitFont.ts',
    // recordedBatch.ts above imports it, and its only runtime import (recordedCompile) is here: in recorded-run it
    // would give this chunk a static edge to recorded-run, which imports this chunk back.
    'src/lib/automation/recorded/recordedReplay.ts',
    // recordedProjectRun.ts is pinned to recorded-run with the try-on renderer it calls (chunk-policy.ts): here that
    // edge closed a recorded-automation <-> renderer-chunk cycle (TDZ, df0c82061).
  ] as const).map(path => ({ chunk: 'recorded-automation' as const, match: 'exact' as const, path })),
  // The try-on and project-run halves (chunk-policy.ts): loaded through `import()` only when a try-on or project run
  // starts. In the Jobs dialog chunk they put recorded-automation in its first-use closure though no Jobs module uses
  // them. This chunk imports recorded-automation and recorded-leaf; neither imports it back.
  ...RECORDED_RUN_ON_DEMAND_SOURCE_PATHS.map(path => ({ chunk: 'recorded-run' as const, match: 'exact' as const, path })),
  ...AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS.map(path => ({ chunk: 'automation-jobs-dialog' as const, match: 'exact' as const, path })),
  // History's Automation sheet, its Ask cards and the model compile path: opened only through `import()` from
  // History (or a project's role methods), never from the Jobs dialog, so they get their own first-use chunk and
  // stay out of the Jobs dialog's static closure.
  ...([
    'src/ui/panels/recorded-lazy/RecordedAutomationHost.tsx',
    'src/ui/panels/recorded-lazy/RecordedAutomationSheet.tsx',
    'src/ui/panels/recorded-lazy/RecordedAskModelCard.tsx',
    'src/ui/panels/recorded-lazy/RecordedSteerAskCard.tsx',
    'src/ui/panels/recorded-lazy/recordedContextCapture.ts',
    'src/ui/panels/recorded-lazy/recordedHandWork.ts',
    'src/ui/panels/recorded-lazy/recordedLooksLeft.ts',
    'src/ui/panels/recorded-lazy/recordedPictures.ts',
    'src/ui/panels/recorded-lazy/recordedHeldBox.ts',
    'src/ui/panels/recorded-lazy/endedRecording.ts',
    'src/ui/panels/recorded-lazy/recordedSheetModel.ts',
    'src/ui/panels/recorded-lazy/useRecordedAskSources.ts',
    'src/ui/projects/recorded-lazy/projectRunAutomationPrograms.ts',
    'src/lib/automation/recorded/recordedFromHistory.ts',
    'src/lib/automation/recorded/recordedSteer.ts',
    'src/lib/automation/recorded/recordedContextPacket.ts',
    'src/lib/automation/recorded/recordedModelCompile.ts',
    'src/lib/automation/provider/recordedBrowserProviderTurn.ts',
    'src/lib/automation/provider/desktopCliProviderTurn.ts',
    'src/ui/panels/history-recorder-lazy/useApplySavedSteps.ts',
  ] as const).map(path => ({ chunk: 'history-recipe-recorder' as const, match: 'exact' as const, path })),
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/colorProfile.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/open.ts' },
  { chunk: 'file-ai-mark', match: 'exact', path: 'src/lib/export/fileAiMark.ts' },
  { chunk: 'blob-ai-mark', match: 'exact', path: 'src/lib/export/blobAiMark.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/density.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/srgbSource.ts' },
  { chunk: 'composite-export', match: 'exact', path: 'src/ui/canvas/hooks/compositeExportActions.ts' },
  { chunk: 'composite-export', match: 'exact', path: 'src/ui/canvas/snapshot/exportRegions16.ts' },
  // Copy, facts and small controls that several project, hub and dialog chunks share. Each was a file of a few hundred
  // bytes; they import start-up code only, so holding them together loads no other chunk.
  ...([
    'src/lib/automation/project/jobs/jobOutcomeCopy.ts',
    'src/lib/automation/project/keepJoin/keepJoinPick.ts',
    'src/lib/library/batchExportCopy.ts',
    'src/lib/library/batchExportNames.ts',
    'src/lib/library/exportRecord/exportAccount.ts',
    'src/lib/library/exportRecord/exportRecordWriter.ts',
    'src/lib/library/exportRecord/exportTee.ts',
    'src/lib/library/projectDeliveryLedger.ts',
    'src/lib/library/projectPhotoNames.ts',
    'src/lib/library/projectPhotoTabCopy.ts',
    'src/lib/library/projectThumbnailCache.ts',
    'src/lib/library/transparentLookBackground.ts',
    'src/lib/library/brandKitColors.ts',
    'src/lib/project/warningSummaryLine.ts',
    'src/lib/shell/askDocumentPaging.ts',
    'src/lib/shell/askEnergyChrome.ts',
    'src/lib/shell/gridRoving.ts',
    'src/lib/shell/paidImageGenerationPreference.ts',
    'src/ui/dialogs/projectSaveDetailsCopy.ts',
    'src/ui/dialogs/selectionPreviewInk.ts',
    'src/ui/hooks/useBeforePress.ts',
    'src/ui/hooks/useThrottledLiveAnnouncement.ts',
    'src/ui/hub/brandKitsCopy.ts',
    'src/ui/primitives/Checkbox.tsx',
    'src/ui/primitives/ProgressFill.tsx',
    'src/ui/primitives/TextField.tsx',
    'src/ui/primitives/busyRefusal.ts',
    'src/ui/primitives/clampNotice.tsx',
    'src/ui/primitives/layoutMotion.tsx',
    'src/ui/primitives/useDraftSubmitGuard.ts',
    'src/ui/projects/ProgressStatus.tsx',
    'src/ui/projects/ProjectFlagBadge.tsx',
    'src/ui/projects/ProjectUndoButton.tsx',
    'src/ui/projects/askProjectStanding.ts',
    'src/ui/projects/catalogue-flow/exportHeldUnderPointer.ts',
    'src/ui/projects/catalogue-flow/runPaceCopy.ts',
    'src/ui/projects/projectArchiveReceiptCopy.ts',
    'src/ui/projects/projectBatchExportCopy.ts',
    'src/ui/projects/projectBatchExportPace.ts',
    'src/ui/projects/projectCollectionAppendCopy.ts',
    'src/ui/projects/projectCollectionSaveStatus.ts',
    'src/ui/projects/projectDeleteCopy.ts',
    'src/ui/projects/projectDetailCopy.ts',
    'src/ui/projects/projectDocumentBatch.ts',
    'src/ui/projects/projectDocumentSelectionInspectorCopy.ts',
    'src/ui/projects/projectGridUndo.ts',
    'src/ui/projects/projectHoldGlyphs.tsx',
    'src/ui/projects/projectImportResult.ts',
    'src/ui/projects/projectOpenSessionCopy.ts',
    'src/ui/projects/projectSourceRecoveryCopy.ts',
    'src/ui/projects/projectSubsetCopy.ts',
    'src/ui/projects/projectVersionInspectionRequest.ts',
    'src/ui/projects/refusedProjectControlCopy.ts',
    'src/lib/shell/runProgressTitle.ts',
    'src/ui/projects/runningProjectExports.ts',
    'src/ui/projects/useProjectSavedLookLabel.ts',
  ] as const).map((path) => ({ chunk: 'project-shared-parts' as const, match: 'exact' as const, path })),
  // The project grid's view, query and card models.
  ...([
    'src/ui/projects/browserModel.ts',
    'src/ui/projects/detailModel.ts',
    'src/ui/projects/projectGridViewState.ts',
    'src/ui/projects/projectPhotoCardMeta.ts',
    'src/ui/projects/projectPhotoQueryCopy.ts',
    'src/ui/projects/projectPhotoQueryModel.ts',
    'src/ui/projects/projectSourceDiscoveryModel.ts',
  ] as const).map((path) => ({ chunk: 'project-grid-model' as const, match: 'exact' as const, path })),
  // Number, slider and colour controls: every panel or dialog that uses one uses most of them.
  ...([
    'src/lib/color/hsl.ts',
    'src/lib/platform/eyeDropper.ts',
    'src/lib/shell/numberMath.ts',
    'src/ui/canvas/SelectionRefinementNumberInput.tsx',
    'src/ui/canvas/overlay/CropGeometryInput.tsx',
    'src/ui/panels/adjust/ParameterSliderControls.tsx',
    'src/ui/panels/adjust/adjustmentControlCopy.ts',
    'src/ui/panels/adjust/custom/RadiusGlyph.tsx',
    'src/ui/primitives/ColorChannelInputs.tsx',
    'src/ui/primitives/ColorPickerPopover.tsx',
    'src/ui/primitives/ColorPickerSwatches.tsx',
    'src/ui/primitives/ColorSwatch.tsx',
    'src/ui/primitives/DraftNumberInput.tsx',
    'src/ui/primitives/Slider.tsx',
    'src/ui/primitives/sliderMeta.ts',
    'src/ui/primitives/useBrandKitColors.ts',
  ] as const).map((path) => ({ chunk: 'value-controls' as const, match: 'exact' as const, path })),
  // What the editor's bars and panels show once the editor opens; the start-up halves of these modules stay in entry.
  ...([
    'src/lib/color/colorContrastReadout.ts',
    'src/lib/document/documentStatusCopy.ts',
    'src/lib/effect/effectSoloControlMeta.ts',
    'src/lib/history/historyPanelView.ts',
    'src/lib/layer/layerPanelMeta.ts',
    'src/lib/layer/layerSearch.ts',
    'src/lib/layer/layerStackStatus.ts',
    'src/lib/layer/layerStylePicker.ts',
    'src/lib/platform/autosaveProtection.ts',
    'src/lib/recent/recentColorsCopy.ts',
    'src/lib/shell/brushTipImages.ts',
    'src/lib/shell/panelDockView.ts',
    'src/lib/shell/adjustPanelNotes.ts',
    'src/lib/shell/savedPaletteCopy.ts',
    'src/lib/shell/statusHintText.ts',
    'src/lib/shell/toolbarColorLabels.ts',
    'src/lib/text/textStylePicker.ts',
    'src/tools/paint/gradientPresets.ts',
  ] as const).map((path) => ({ chunk: 'editor-panel-parts' as const, match: 'exact' as const, path })),
  // The admitted halves of the canvas edits, loaded when one starts. One chunk: they repeat the same fence and commit
  // code, which compresses to about half beside its copies.
  ...([
    'src/ui/canvas/hooks/layerMergeRun.ts',
    'src/ui/canvas/manualGeometryTransaction.ts',
  ] as const).map((path) => ({ chunk: 'canvas-edit-runs' as const, match: 'exact' as const, path })),
  { chunk: 'crop-controls', match: 'exact', path: 'src/ui/canvas/overlay/CropActionStrip.tsx' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/SelectedTextFormatEditor.tsx' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/textFormatModel.ts' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/textFormatCopy.ts' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/CapturedColorComparison.tsx' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/capturedColorComparisonModel.ts' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/capturedColorComparisonCopy.ts' },
  // Only PSD read/write gestures reach this codec and its exclusive helpers.
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshop.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopEmbeddedSourceEnvelope.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopEmbeddedSources.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAiMark.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAdjustmentImport.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAdjustments.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopSpecialLayers.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopTextImportFidelity.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopTextExport.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopShownLayers.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopFillLayer.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopMixing.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopReadingLoss.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopUnpacking.ts' },
  // ag-psd source imports this encoder while its retained Pako inflater lives
  // in photoshop-vendor. Co-locate both to avoid an emitted static cycle.
  { chunk: 'photoshop-vendor', match: 'exact', path: 'src/lib/project/psdCompressionAdapter.ts' },
  // GPU brush and Clone dab evaluation: the Compositor fetches it when a paint tool is
  // first chosen, and strokes use CPU coverage until it arrives (`Compositor.loadGpuPaint`).
  { chunk: 'gpu-paint', match: 'exact', path: 'src/engine/gpuPaint.ts' },
  // Core Library maintenance remains install-precached for first-use offline
  // save/delete/reconciliation. Its async boundary defers parsing on empty Hub
  // boot; this is not an on-demand network family or a precache byte eviction.
  { chunk: 'library-maintenance', match: 'exact', path: 'src/lib/library/libraryMaintenance.ts' },
  { chunk: 'library-maintenance', match: 'exact', path: 'src/lib/automation/generalImage/programMemoryStorage.ts' },
  // It needs the storage key above and only maintenance needs it: apart, the two chunks import each other.
  { chunk: 'library-maintenance', match: 'exact', path: 'src/lib/library/projectLeftovers.ts' },
  // Cloud-sync sidecars load through Library's fixed first-use import. Keep
  // their named chunk install-precached for offline availability while the
  // boot guard below prevents parsing it on an ordinary empty Hub open.
  // Only hosted accounts sync; the other builds drop the module, and a pin there would emit an empty chunk.
  { chunk: 'library-project-sync-sidecars', match: 'exact', modes: ['hosted'], path: 'src/lib/library/projectSyncSidecars.ts' },
  // RF1: Rollup split the source-map-derived Replay set from `agent-run` and
  // introduced an emitted two-chunk static cycle. Both chunks were already
  // fetched together, so bind the 129 sources shared by every artifact to the
  // existing Agent root. This is intentionally not an Agent/Library prefix:
  // adjacent modules retain their separately reviewed residency.
  // Hub-reachable recipe contracts stay in the installed automation host. The one
  // provider-key source stays eager in hosted builds because Hosted Privacy
  // owns it there; agentic-only provider retry/transports join only agentic.
  ...AGENT_RUN_REPLAY_COMMON_SOURCE_PATHS.map((path) => ({
    chunk: path === 'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts' ? 'agent-preparation-shared' as const : 'agent-run' as const,
    match: 'exact' as const,
    path,
  })),
  ...AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS.map((path) => ({
    chunk: 'agent-run' as const,
    match: 'exact' as const,
    modes: ['agentic'] as const,
    path,
  })),
  // The compare art and its reduced-motion hook ride with the precached motion primitives. Their readers (Ask's leaf,
  // Jobs target review, version review) share no first-use chunk, and once the energy edge stopped importing them
  // they were an install-precached chunk that no precached code reached.
  { chunk: 'ui-motion', match: 'exact', path: 'src/ui/primitives/motion.ts' },
  { chunk: 'ui-motion', match: 'exact', path: 'src/ui/primitives/compareSplit.tsx' },
  // The approved-mask authority graph. Only Ask and the subject finder make an approved mask, and both are stored in the
  // background, so this is too. `check-segmentation-lazy-boundary.ts` refuses an `assets/` chunk named after segmentation.
  { chunk: 'menu-rare-approved-mask', match: 'exact', path: 'src/lib/automation/spatial/approvedMaskAuthority.ts' },
  // The recipe runner loads on demand from AutomationWorkspaceHost. Its exact
  // pins precede broader automation pins so shared directory names cannot move
  // the runner into the install precache.
  //
  // Reference-image types and the image dimension parser stay in assets for
  // their editor consumers.
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/applyRecordedSteps/ProjectAutomationWorkspace.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/jobs/AutomationCurrentRun.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/project/projectIntentTreatmentHandoff.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/localSpatialReview.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/regionSuggestionProvenance.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/regionalBlurFullResolutionIntegrity.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialCleanup.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialCleanupReceiptExport.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatment.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatmentReceiptExport.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatmentReceiptExportV3.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatmentReceiptExportV4.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatmentV3.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/lib/automation/spatial/spatialTreatmentV4.ts' },
  //
  // (C) `agent-provider` — the OpenAI-shaped provider seat. These five modules
  // shipped inside the install-precached `assets/automationMutationExecutor-*.js`
  // chunk; their seven static import sites in `AutomationPanel.tsx` and
  // `AutomationBridge.tsx` became `await import()` at asynchronous call sites in
  // the same commit, and the two things those callers needed SYNCHRONOUSLY moved
  // to always-precached homes instead: the model name to `providerDefaults.ts`
  // (which the file's own header already scopes to exactly this) and the
  // run-event guard to `recipe/bridge.ts`, beside the event name it validates.
  //
  // `openaiBrowserApiResult.ts` is pinned with the other four although the brief
  // named only four: it value-imports `openAiAutomationRunVerificationState`
  // from the protocol, so leaving it unpinned makes it a module shared between
  // this root and a precached chunk, which Rollup extracts into `assets/` — the
  // cr8c failure mode, measured rather than assumed.
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/responsesProtocol.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/localOnlyStatus.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiSmoke.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiBrowser.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiBrowserApiResult.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/visionGrid.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativeBrowserProviderAdmission.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativeBrowserProviderTurn.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativePartnerBrowserTurn.ts' },
  // The creative-partner provider stage (request, response, validation, coverage, ledger) is what
  // creativePartnerBrowserTurn above runs; every importer of this chunk already reaches agent-run, so moving it here
  // shrinks the agent-run chunk without changing any first-use closure. The shared rules it reads while it loads
  // (assignmentValidation.ts) are in agent-leaf. providerStageComposition.ts stays in agent-run: Ask's host calls it,
  // and this chunk must not import agent-run, which statically imports it.
  ...([
    'src/lib/automation/agent/creativePartner/providerAdapter.ts',
    'src/lib/automation/agent/creativePartner/providerCoverage.ts',
    'src/lib/automation/agent/creativePartner/providerLedger.ts',
    'src/lib/automation/agent/creativePartner/providerPrompt.ts',
    'src/lib/automation/agent/creativePartner/providerRequest.ts',
    'src/lib/automation/agent/creativePartner/providerResponse.ts',
    'src/lib/automation/agent/creativePartner/providerValidation.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-provider', match: 'exact', path })),
  // CR9 (2026-09-04, north-star §11 item 7 — the orchestrator's per-wave pin commit): the
  // rollout plan and the library-version output are reached only through the grant-gated
  // coordinator's dynamic import; unpinned, Rollup dropped them into a precached `assets/`
  // chunk (install-precache 1128.32, red). Exact pins ahead of every prefix pin.
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/project/jobs/projectLookRolloutPlan.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/recipe/libraryVersionOutput.ts' },
  // CR9b (2026-09-05): the rollout's own sentences and Phase C's rehearsal, all
  // four reached only through `await import()` from the eligible branch in
  // `ApplyRunToProject` — which itself only opens for a kept keyless canary
  // bound to a project Assignment. Unpinned they would fall into whatever chunk
  // first reaches them; pinned, nobody who never presses Keep downloads them.
  //
  // `agentProjectLookGrant.ts` and `agentProjectLookRolloutController.ts` are
  // deliberately NOT here. The coordinator's grant gate is a synchronous seam —
  // `hasLiveGrant` cannot await — so the install-precached provider must import
  // the controller statically, and a precached chunk statically importing an
  // on-demand root is exactly what `check-bundle-budget.ts` refuses. They stay
  // in the precached graph and are accounted for in this lane's byte report.
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/agentProjectRehearsal.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/jobs/start-review/JobStartReview.tsx' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/jobs/start-review/jobStartReviewModel.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/jobs/start-review/jobStartReviewCopy.ts' },
  // The History recorder is optional editor tooling; retaining its stable root
  // keeps it out of install precache without coupling it to Agent Run.
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/SaveStepsDialog.tsx' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/lib/automation/recipe/historyRecipeRecorder.ts' },
  // Vite's `?worker` wrapper for the factory's import: its module id carries the query, so only a
  // prefix pin reaches it. Unpinned it becomes a source-less install-precached chunk of its own.
  { chunk: 'wand-select-host', match: 'prefix', path: 'src/tools/select/wandSelect.worker.ts' },
  // Ask's strokes and Color an Old Photo both start the color worker, and both load the hand.
  { chunk: 'agent-hand', match: 'prefix', path: 'src/ui/canvas/hand/hand.worker.ts' },
  { chunk: 'agent-hand', match: 'prefix', path: 'src/ui/canvas/color-old-photo-lazy/colorOldPhoto.worker.ts' },
  { chunk: 'menu-rare-paint-by-numbers', match: 'prefix', path: 'src/lib/paintByNumbers/paintByNumbers.worker.ts' },
  // The addresses of workers that only first-use parts start: one small file, stored after start-up like those parts.
  ...([
    'src/lib/combineGroup/combineGroupPhotos.worker.ts',
    'src/lib/export/printRender.worker.ts',
    'src/lib/image/photoMosaic/photoMosaic.worker.ts',
    'src/lib/movingPicture/movingPictureEncode.worker.ts',
    'src/lib/panorama/panorama.worker.ts',
    'src/lib/photoMap/photoMap.worker.ts',
    'src/lib/sky/skyMask.worker.ts',
    'src/lib/vector/traceShapes.worker.ts',
    'src/ui/canvas/change-words-lazy/changeWords.worker.ts',
    'src/ui/canvas/find-cables-lazy/findCables.worker.ts',
    'src/ui/canvas/find-specks-lazy/findSpecks.worker.ts',
    'src/ui/canvas/hand/handLook.worker.ts',
    'src/ui/canvas/hand/handLight.worker.ts',
    'src/ui/canvas/pixelOps/photoNoiseFilter.worker.ts',
    'src/ui/canvas/pixelOps/detailUpscale.worker.ts',
    'src/ui/canvas/pixelOps/multiLayerMerge.worker.ts',
    'src/ui/canvas/pixelOps/wholeLayerFilter.worker.ts',
    'src/ui/canvas/restore-old-photo-lazy/restoreOldPhoto.worker.ts',
    'src/ui/canvas/segmentation-lazy/upscale.worker.ts',
    'src/ui/canvas/touch-up-portrait-lazy/touchUpPortrait.worker.ts',
    'src/ui/dialogs/add-from-photo-lazy/otherPhoto.worker.ts',
    'src/ui/dialogs/learn-from-pair-lazy/learnFromPair.worker.ts',
    'src/ui/panels/adjust/look-from-photos-lazy/lookFromPhotos.worker.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'menu-rare-worker-addresses', match: 'prefix', path })),
  // The Pro panel and the review interfaces load at their own triggers. Shared write guards stay installed.
  { chunk: 'automation-panel', match: 'exact', path: 'src/lib/automation/recipe/recipeRunFeedback.ts' },
  { chunk: 'automation-panel', match: 'exact', path: 'src/ui/panels/AutomationPanel.tsx' },
  { chunk: 'automation-panel', match: 'exact', path: 'src/ui/panels/automationPanelCopy.ts' },
  { chunk: 'clear-history', match: 'exact', path: 'src/ui/dialogs/ClearHistoryDialog.tsx' },
  { chunk: 'project-photo-conflict', match: 'exact', path: 'src/ui/projects/ProjectPhotoConflictNotice.tsx' },
  { chunk: 'library-organization', match: 'prefix', path: 'src/ui/projects/organization-lazy/' },
  { chunk: 'library-organization', match: 'prefix', path: 'src/lib/library/organization-lazy/' },
  { chunk: 'library-organization', match: 'exact', path: 'src/ui/projects/ProjectDocumentSelectionInspector.tsx' },
  { chunk: 'library-organization', match: 'exact', path: 'src/ui/projects/projectDocumentSelectionInspectorModel.ts' },
  { chunk: 'library-organization', match: 'exact', path: 'src/ui/projects/ProjectDocumentSelectionResults.tsx' },
  { chunk: 'project-duplicates', match: 'prefix', path: 'src/ui/projects/duplicates-lazy/' },
  { chunk: 'project-deliverables-window', match: 'prefix', path: 'src/ui/projects/destinations/window/' },
  { chunk: 'project-deliverables-window', match: 'exact', path: 'src/lib/library/deliverables/destinationSettings.ts' },
  { chunk: 'project-deliverables-window', match: 'exact', path: 'src/lib/library/deliverables/preflight.ts' },
  { chunk: 'project-deliverables-window', match: 'exact', path: 'src/lib/library/deliverables/deliveryReport.ts' },
  { chunk: 'project-deliverables-window', match: 'exact', path: 'src/lib/library/deliverables/shopList.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/ProjectDeliverables.tsx' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/deliverablesCopy.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/deliveryReports.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/useProjectDeliveries.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/destination.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/deliveryState.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/deliveryStore.ts' },
  { chunk: 'project-home', match: 'prefix', path: 'src/ui/projects/home-lazy/' },
  // Project backup and restore, and opening a file over the size limits. They share the ZIP reader and are installed, so both work offline.
  { chunk: 'project-files', match: 'exact', path: 'src/lib/project/projectArchive.ts' },
  { chunk: 'project-files', match: 'exact', path: 'src/lib/project/projectArchiveZip.ts' },
  { chunk: 'project-files', match: 'exact', path: 'src/ui/projects/projectBackupDetails.ts' },
  { chunk: 'project-files', match: 'exact', path: 'src/ui/projects/ProjectRestoreDialog.tsx' },
  // The rules a backup's looks are read by, on their own because Project Methods lists those looks.
  { chunk: 'project-backup-rules', match: 'exact', path: 'src/lib/library/lookText.ts' },
  { chunk: 'project-backup-rules', match: 'exact', path: 'src/lib/library/projectBackupLooks.ts' },
  { chunk: 'project-backup-rules', match: 'exact', path: 'src/lib/project/projectArchiveDetails.ts' },
  { chunk: 'project-backup-rules', match: 'exact', path: 'src/lib/project/projectArchiveRecord.ts' },
  { chunk: 'project-families', match: 'prefix', path: 'src/ui/projects/families-lazy/' },
  // Products and By Product both read it, and Products already loads By Product's chunk; in Products' own chunk it made a cycle.
  { chunk: 'project-families', match: 'exact', path: 'src/lib/library/productSheet.ts' },
  { chunk: 'project-overview', match: 'prefix', path: 'src/ui/projects/overview-lazy/' },
  { chunk: 'project-products', match: 'prefix', path: 'src/ui/projects/products-lazy/' },
  { chunk: 'project-products', match: 'prefix', path: 'src/lib/library/products-lazy/' },
  { chunk: 'selection-refinement-host', match: 'exact', path: 'src/ui/canvas/SelectionRefinementMount.tsx' },
  { chunk: 'selection-refinement-host', match: 'exact', path: 'src/ui/canvas/selectionRefinementPlacement.ts' },
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/ui/canvas/selection-refinement-lazy/' },
  // w-precachetrim: read only by the refinement preview above; unpinned it was its own install-precached chunk.
  { chunk: 'selection-refinement', match: 'exact', path: 'src/engine/gl/selectionRefinementPreview.ts' },
  // Quick Selection and Transform Selection open at their first use too; fetched while idle, they stay out of the install.
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/tools/select/quickSelect/' },
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/ui/canvas/transform-selection-lazy/' },
  { chunk: 'selection-refinement', match: 'exact', path: 'src/lib/selection/transformSelection.ts' },
  { chunk: 'selection-refinement', match: 'exact', path: 'src/lib/selection/edgeRefinementMask.ts' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/history-recorder-lazy/historyRecorderCopy.ts' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/history-recorder-lazy/HistoryRecorderDetails.tsx' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/history-recorder-lazy/useHistoryRecorderRange.ts' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/history-recorder-lazy/useHistoryRecorderSave.ts' },
  { chunk: 'mask-reuse', match: 'prefix', path: 'src/ui/panels/mask-reuse-lazy/' },
  // The Layer > Mask command dialogs open only from a menu request, behind retryable seats.
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/MaskCommandDialog.tsx' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/LayerMaskReviewDialogHost.tsx' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/canvas/overlay/MaskViewNotice.tsx' },
  { chunk: 'gradient-ramp', match: 'prefix', path: 'src/ui/panels/gradient-ramp-lazy/' },
  { chunk: 'gradient-ramp', match: 'exact', path: 'src/ui/layout/GradientStopHandles.tsx' },
  { chunk: 'library-source-recovery', match: 'prefix', modes: ['hosted'], path: 'src/ui/projects/source-recovery-lazy/' },
  { chunk: 'export-comparison', match: 'prefix', path: 'src/ui/dialogs/export-comparison-lazy/' },
  // Export and review share the deferred ledger read. A CSV request never needs the review UI.
  { chunk: 'target-results-snapshot', match: 'exact', path: 'src/lib/automation/project/jobs/targetResultsSnapshot.ts' },
  // The per-photo result helpers the review UI and the Jobs dialog both read. In the dialog's chunk they made
  // the review chunk statically pull the dialog and its recorded-automation tail (over the 1,500 kB closure ceiling).
  { chunk: 'target-results-snapshot', match: 'exact', path: 'src/ui/automation/jobs/automationJobTargetResults.ts' },
  { chunk: 'target-results-snapshot', match: 'exact', path: 'src/ui/automation/jobs/automationJobTargetResultsCopy.ts' },
  // The checkpoint verdict and copy Job history's checkpoint panel and the Jobs dialog both read. In the dialog's
  // chunk they made opening Job history statically load the dialog and its recorded-automation tail (1,490 of the
  // 1,500 kB closure ceiling). Their own chunk, beside Job history, keeps each side's closure free of the other.
  { chunk: 'job-history-checkpoint', match: 'exact', path: 'src/ui/automation/jobs/interactiveRunCheckpointReview.ts' },
  { chunk: 'job-history-checkpoint', match: 'exact', path: 'src/ui/automation/jobs/interactiveRunCheckpointReviewCopy.ts' },
  // The frame both review folders share. Unpinned it would emit as a precached `assets/` orphan of two first-use chunks;
  // Jobs always loads this chunk first, so the results review pays nothing for it.
  { chunk: 'job-history-checkpoint', match: 'exact', path: 'src/ui/automation/jobs/RunReviewDialog.tsx' },
  // The plain words for a stored run reason: Activity, Run History, the results review and a project's own review all read
  // them, so a chunk of their own keeps each side's closure free of the others.
  { chunk: 'stored-run-reason', match: 'exact', path: 'src/ui/automation/jobs/storedRunReason.ts' },
  { chunk: 'stored-run-reason', match: 'exact', path: 'src/ui/automation/jobs/StoredReasonText.tsx' },
  // Install-precache trim: modules whose own chunks only first-use chunks imported (statically or through import()),
  // so precaching them bought nothing offline. Each joins a first-use chunk its importers already load.
  ...([
    'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
    'src/lib/automation/project/jobs/projectMethodCandidateCodec.ts',
    'src/lib/automation/project/jobs/projectMethodStorageReclaim.ts',
    'src/lib/automation/project/jobs/projectMethodTiming.ts',
    'src/lib/automation/project/context/reviewLedgerStore.ts',
    'src/lib/automation/project/context/photoSceneClass.ts',
    'src/lib/automation/project/context/photoContext.ts',
    'src/lib/automation/project/context/photoSceneLog.ts',
  ] as const).map((path): ManualChunkSourcePin => ({
    // Their own chunk, not project-method-contracts: the image task statically loads contracts, so in there they
    // sat inside the Jobs dialog's first-use closure although only the method run and the hub read them.
    chunk: 'project-method-batch', match: 'exact', path,
  })),
  { chunk: 'brand-kits', match: 'exact', path: 'src/lib/library/brandKitStore.ts' },
  { chunk: 'brand-kits', match: 'exact', path: 'src/lib/library/brandKitLogoStore.ts' },
  { chunk: 'brand-kits', match: 'exact', path: 'src/ui/hub/BrandKitColors.tsx' },
  { chunk: 'brand-kits', match: 'exact', path: 'src/lib/library/brandKitLogoImport.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportCodecCopy.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportFileSize.ts' },
  { chunk: 'menu-rare-color-range', match: 'exact', path: 'src/ui/dialogs/colorRangeDialogCopy.ts' },
  { chunk: 'target-review', match: 'prefix', path: 'src/ui/automation/jobs/target-review-lazy/' },
  { chunk: 'guide-workflow', match: 'prefix', path: 'src/ui/canvas/guide-workflow-lazy/' },
  { chunk: 'layer-clipping', match: 'prefix', path: 'src/ui/panels/layer-clipping-lazy/' },
  { chunk: 'blend-if-review', match: 'prefix', path: 'src/ui/panels/blend-if-review-lazy/' },
  // The resident workflow observes tab identity synchronously, before its optional dialog loads.
  { chunk: 'snapshot-open-identity', match: 'exact', path: 'src/ui/projects/snapshot-open-lazy/snapshotOpenTabIdentity.ts' },
  { chunk: 'library-snapshot-open', match: 'prefix', path: 'src/ui/projects/snapshot-open-lazy/' },
  { chunk: 'export-size-set', match: 'prefix', path: 'src/ui/dialogs/export-size-set-lazy/' },
  { chunk: 'job-history', match: 'prefix', path: 'src/ui/automation/jobs/job-history-lazy/' },
  { chunk: 'saved-selection-reuse', match: 'prefix', path: 'src/ui/dialogs/saved-selection-reuse-lazy/' },
  { chunk: 'layer-grouping', match: 'prefix', path: 'src/ui/panels/layer-grouping-lazy/' },
  { chunk: 'layer-naming', match: 'prefix', path: 'src/ui/panels/layer-naming-lazy/' },
  { chunk: 'effect-color-review', match: 'prefix', path: 'src/ui/panels/effect-color-review-lazy/' },
  { chunk: 'vector-anchor-geometry', match: 'prefix', path: 'src/ui/layout/vector-anchor-geometry-lazy/' },
  { chunk: 'shape-selection', match: 'prefix', path: 'src/ui/layout/shape-selection-lazy/' },
  { chunk: 'layer-style-selection', match: 'prefix', path: 'src/ui/panels/layer-style-selection-lazy/' },
  { chunk: 'palette-extraction', match: 'prefix', path: 'src/ui/panels/palette-extraction-lazy/' },
  { chunk: 'cull-preview', match: 'prefix', path: 'src/lib/library/cull-preview-lazy/' },
  { chunk: 'image-size-pack', match: 'prefix', path: 'src/ui/projects/image-size-pack-lazy/' },
  { chunk: 'image-size-pack', match: 'prefix', path: 'src/lib/export/pngSizePack/' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts' },
  // Saved looks and local mark removal share the detector without loading the marketplace dialog. It sits with the
  // Method engine in project-method-engine (see the methodLocalRunner pins), which Ask's image task already loads.
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/brandMarks.ts' },
  // Leaves the Method runner reads; on the marketplace/ prefix they made the Method engine and
  // marketplace-batch import each other (a static cycle) and kept the batch dialog in the image task's closure.
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/cornerGraphic.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineFault.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineFromPhoto.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineSpecks.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/plainPaper.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/wordsAndPictures.ts' },
  // The patch is loaded for a draft. The broader Ask pin would load its pixel helpers when Ask opens.
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/agent/creativePartner/markRemovalPatch.ts' },
  // Shared cutout and fill math has worker-safe identities above; batch UI keeps its own first-use boundary.
  { chunk: 'marketplace-batch', match: 'prefix', path: 'src/ui/projects/marketplace-batch-lazy/' },
  { chunk: 'marketplace-batch', match: 'prefix', path: 'src/lib/marketplace/' },
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/lib/selection/subjectBackgroundFill.ts' },
  // The full-size adapter remains with batch UI; its worker-safe numerical leaves are shared above.
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutFull.ts' },
  // Ask's lazy adapter stays here: it reads Agent copy, which the shared cutout root must not import.
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/ui/canvas/agent/partner/creativePartnerSubjectBackground.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/selection/floorShadowMake.ts' },
  // The face confidence grid comes from the same local model pass; Ask's face scoping reads it from here.
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/selection/subjectPhotoKey.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/selection/preparedSubjectLook.ts' },
  { chunk: 'document-close-review', match: 'prefix', path: 'src/ui/canvas/document-close-review-lazy/' },
  // Save Details opens only from the status-bar save control; StatusBar's load boundary offers Retry.
  { chunk: 'document-close-review', match: 'exact', path: 'src/ui/dialogs/ProjectSaveDetailsDialog.tsx' },
  { chunk: 'layer-photographic-merge', match: 'prefix', path: 'src/ui/panels/layer-photographic-merge-lazy/' },
  { chunk: 'effect-settings-reuse', match: 'prefix', path: 'src/ui/panels/effect-settings-reuse-lazy/' },
  { chunk: 'export-delivery-review', match: 'prefix', path: 'src/ui/dialogs/export-delivery-review-lazy/' },
  { chunk: 'history-return', match: 'prefix', path: 'src/ui/panels/history-return-lazy/' },
  { chunk: 'channel-mixer-review', match: 'prefix', path: 'src/ui/panels/channel-mixer-review-lazy/' },
  { chunk: 'library-version-review', match: 'prefix', path: 'src/ui/projects/version-review-lazy/' },
  { chunk: 'saved-selection-management', match: 'prefix', path: 'src/ui/dialogs/saved-selection-management-lazy/' },
  // Export Selected's settings review, its settings model and the per-photo conversion load when an export starts.
  { chunk: 'batch-export-review', match: 'prefix', path: 'src/ui/projects/batch-export-review-lazy/' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportSettings.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/projectExportSettings.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportNamePlanner.ts' },
  // Shared by the dialog and catalogue quick export: unpinned, Rollup gave it its own chunk that read batchExportSettings back.
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportPresets.ts' },
  // w-precachetrim: read only by the batch export review; unpinned they shared an install-precached chunk.
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportNameTemplate.ts' },
  // The Projects panel's door to that window: it loads when Export is pressed there, and only to open it.
  { chunk: 'batch-export-review', match: 'exact', path: 'src/ui/projects/ProjectPanelExport.tsx' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/export/folderConflictWriter.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/export/replaceRule.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/exportReceipts.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/knownOriginals.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/projectFileAiMark.ts' },
  // Saved-look subject resolution uses the SAM adapter and raster on demand; keeping them in project-method
  // prevents Ask's agent-image-task chunk from statically pulling project-method and brand-mark code.
  { chunk: 'project-method', match: 'exact', path: 'src/ui/projects/project-methods-lazy/projectMethodSamConnection.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/segmentation/localSamRaster.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/segmentation/thingOrPerson.ts' },
  // Make These Consistent: sample proof, saved versions, run review and per-photo Keep load when the person opens it.
  { chunk: 'project-methods', match: 'prefix', path: 'src/ui/projects/project-methods-lazy/' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/ProjectEngineStatusLazy.tsx' },
  // The look model question inside the look dialog, its review and a set's saved look, all in this chunk; unpinned it was
  // install-precached though nothing precached reaches it.
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/away/ObjectModelNeedLine.tsx' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/away/ObjectModelRunLine.tsx' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/away/objectModelNeed.ts' },
  // Asked only by the look proposal and a run of a look, both in this chunk: apart, each was installed with nothing offline to run it.
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/away/plainPhotoCheck.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/away/usePlainPhotoCheck.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/lib/library/projectPhotoBrandRaster.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/lib/library/projectPhotoPrepSubject.ts' },
  // Idle prep can start on the grid without downloading the Look dialog.
  { chunk: 'project-photo-prep', match: 'exact', path: 'src/lib/library/projectPhotoPrepScheduler.ts' },
  { chunk: 'project-photo-prep', match: 'exact', path: 'src/lib/library/projectPhotoPrepStore.ts' },
  { chunk: 'project-photo-prep', match: 'exact', path: 'src/lib/library/projectPhotoPrepClassical.ts' },
  // The project's on-device record. The page and the hub reach it only through `import()`; inside the first-use
  // project-methods root it would put that whole chunk on the hub's path.
  // The two command-line cards under Project options; their menu copy stays with the page that reads it.
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line/CommandLineCard.tsx' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line/commandLineCopy.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line/commandLineText.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line-results/CommandLineResultsCard.tsx' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line-results/commandLineResultsCopy.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/command-line-results/commandLineResultsText.ts' },
  { chunk: 'project-record', match: 'prefix', path: 'src/lib/automation/project/record/' },
  // Keep-join's record read, reached only by useKeepJoin's import() beside the record; its record-free half
  // (keepJoinPick.ts) follows the page and Ask, which import it statically.
  { chunk: 'project-record', match: 'exact', path: 'src/lib/automation/project/keepJoin/keepJoin.ts' },
  // Only the open look dialog reaches these. Unpinned, Rollup shares them with Ask command helpers in an install-precached
  // chunk that then statically imports the first-use project-method root.
  { chunk: 'project-methods', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodUndoAll.ts' },
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/useProjectMethodCoverage.ts' },
  // The project page's catalogue surfaces open through `import()` and are built on the Look dialog's review, run and
  // proposal code. Unpinned, each became an install-precached chunk that statically imports this first-use root.
  ...[
    'CatalogueCheckStrip.tsx', 'useCatalogueCheckQueue.ts', 'deliveryStep.ts', 'catalogueCheckKeys.ts', 'catalogueCheckStripCopy.ts',
    'CatalogueLookProposal.tsx', 'useCatalogueLookProposal.ts', 'useCatalogueLookChips.ts', 'catalogueLookChips.ts',
    'catalogueLookProposalSteps.ts', 'useProjectLookApply.ts', 'useProjectLookAuthoring.ts', 'findPassingSamples.ts', 'catalogueKeepAllReady.ts',
    'keepUndoStep.ts', 'keepUndoStepCopy.ts', 'takeBackKeep.ts',
    'lookProposalLayout.ts', 'catalogueLookPreviewCopy.ts', 'NeedYouRow.tsx', 'needYouGroups.ts', 'needYouCopy.ts', 'lookRequestRoute.ts',
    // Details' run sections and the left-alone line: reached through `import()` or from files already in this chunk.
    'RunDetails.tsx', 'runDetailsModel.ts', 'runDetailsCopy.ts', 'LeftAloneLine.tsx', 'leftAloneCopy.ts',
    'CatalogueNeedYouRuns.tsx',
  ].map(file => ({ chunk: 'project-methods' as const, match: 'exact' as const, path: `src/ui/projects/catalogue-flow/${file}` as const })),
  // The first row, the look-through and Details' spot-check counts: reached through `import()` from the project page.
  // The hooks, the walk order and the copy they share stay unpinned: the page imports them statically.
  ...[
    'FirstRow.tsx', 'ResultWalk.tsx', 'lookRecorder.ts', 'lookTimer.ts', 'walkRasters.ts', 'walkKeeps.ts', 'walkKeepPorts.ts', 'walkView.ts', 'walkViews.ts', 'SpotCheckCounts.tsx', 'spotCheckTally.ts', 'spotCheckCopy.ts',
  ].map(file => ({ chunk: 'project-methods' as const, match: 'exact' as const, path: `src/ui/projects/first-row/${file}` as const })),
  // The one writer of a person's answers about held photos: the need-you row and Full Review, both in this chunk, call it.
  { chunk: 'project-methods', match: 'prefix', path: 'src/ui/projects/decide/' },
  // Remember this, Forget, and the look-version notes: reached through `import()` from the project page or from
  // files already in this chunk. The page's own hook (useRememberedChoices.ts) and the order helper stay unpinned.
  { chunk: 'project-methods', match: 'prefix', path: 'src/ui/projects/remember/' },
  { chunk: 'project-methods', match: 'prefix', path: 'src/ui/projects/look-versions/' },
  // The need-you row's line about a group sent to the image engine.
  ...['GroupEngineBoardLine.tsx', 'groupEngineBoardCopy.ts', 'useLastGroupSend.ts']
    .map(file => ({ chunk: 'project-methods' as const, match: 'exact' as const, path: `src/ui/projects/group-engine/${file}` as const })),
  // The catalogue check strip and the method live stage are its only readers.
  { chunk: 'project-methods', match: 'exact', path: 'src/ui/projects/SettleIn.tsx' },
  { chunk: 'catalogue-check', match: 'prefix', path: 'src/ui/projects/consistency/' },
  // What a set shares and what brings a photo to it; the command line reads it too.
  { chunk: 'catalogue-check', match: 'prefix', path: 'src/lib/automation/agent/creativePartner/photoSet/' },
  { chunk: 'catalogue-check', match: 'exact', path: 'src/lib/library/projectConsistencyStore.ts' },
  // Restoring and rendering an existing LUT stays offline. Parsing a newly
  // selected `.cube` file is the optional first-use work in this root.
  { chunk: 'lut-picker', match: 'exact', path: 'src/ui/panels/adjust/lutImport.ts' },
  { chunk: 'lut-picker', match: 'exact', path: 'src/lib/pixelOps/lutCube.ts' },
  { chunk: 'pixel-provenance', match: 'exact', path: 'src/lib/pixelOps/pixelProvenance.ts' },
  { chunk: 'performance-hud', match: 'exact', path: 'src/ui/canvas/overlay/PerfHud.tsx' },
  // ICC-tagged flat-export writers are one first-use unit: `tiff16.ts`
  // imports `tiff.ts`, and the encoder awaits writer and profile together.
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/srgbProfile.ts' },
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/tiff.ts' },
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/tiff16.ts' },
  // The whole-layer CPU filters, bound to the first-use `whole-layer-filters` root. These pins MUST stay above the
  // `src/lib/pixelOps/` prefix pin below: `manualChunkForPinnedSource` returns the FIRST match, so the prefix would
  // otherwise keep pulling every filter module back into the install-precached chunk while the registry alone moved
  // out, splitting one load-together graph across two chunks and two budgets.
  //
  // The list names every module by its exact path rather than using a
  // `src/lib/pixelOps/` sub-prefix, for the reason the Creative Studio comment
  // gives: the directory also holds `exposureFusion`, `focusStack`,
  // `imagePyramid`, `lutCube` and `pixelProvenance` (pinned to chunks of their
  // own above), and `lut3d`. A prefix rule would take those with it.
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/ui/canvas/pixelOps/wholeLayerFilterCoreRegistry.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/ui/canvas/pixelOps/photoLayerFilterRegistry.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/ui/canvas/pixelOps/photoNoiseFilterRegistry.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/anisotropic.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/bilateral.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/canny.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/clahe.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/crosshatch.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/dehaze.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/equalize.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/floydSteinberg.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/halftoneCmyk.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/kuwahara.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/lowPoly.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/median.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/nlm.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/normalMap.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/photoDeblur.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/photoDenoise.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/photoJpegRepair.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/pixelArt.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/pixelSort.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/retinex.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/slic.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/stipple.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/totalVariation.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/xdog.ts' },
  ...['evenLighting', 'lowPolyDetail', 'photoDehaze', 'scalarFieldFilter', 'stippleDots'].map((name) => ({ chunk: 'whole-layer-filters' as const, match: 'exact' as const, path: `src/lib/pixelOps/${name}.ts` as const })),
  // What healing, resizing and component searches share stays installed, in `assets/`. The prefix has no on-demand
  // route and follows the exact pins of the filters above and of Exposure Fusion and Focus Stack
  // (`menu-rare-photographic-merge` in scripts/chunk-policy.ts).
  { chunk: 'whole-layer-pixel-ops', match: 'prefix', path: 'src/lib/pixelOps/' },
  // These native pixel calculations share the installed first-use pixel-operation chunk.
  { chunk: 'whole-layer-pixel-ops', match: 'exact', path: 'src/lib/medianCut.ts' },
  ...['matchColor', 'sceneLight'].map((name) => ({ chunk: 'menu-rare-match-color' as const, match: 'exact' as const, path: `src/lib/${name}.ts` as const })),
  { chunk: 'whole-layer-pixel-ops', match: 'exact', path: 'src/tools/paint/redEye.ts' },

  { chunk: 'cull-mode', match: 'exact', path: 'src/ui/projects/CullMode.tsx' },
  { chunk: 'cull-mode', match: 'exact', path: 'src/ui/projects/CullFilmstrip.tsx' },
  // Cull's preview pane and its helpers are read only by CullMode; unpinned, Rollup gave them an install-precached
  // `assets/` chunk that is useless offline without cull-mode itself (6.6 kB gzip of precache for nothing).
  ...([
    'src/ui/projects/CullPreviewCanvas.tsx',
    'src/ui/projects/CullPreviewPane.tsx',
    'src/ui/projects/CullRejectOthersButton.tsx',
    'src/ui/projects/cullModeCopy.ts',
    'src/ui/projects/cullPersistenceCopy.ts',
    'src/ui/projects/cullPreviewCache.ts',
    'src/ui/projects/cullPreviewCopy.ts',
    'src/ui/projects/useCullArrivalHighlight.ts',
    'src/ui/projects/useCullPaneZoom.ts',
    'src/ui/projects/useCullPreviewWorkflow.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'cull-mode', match: 'exact', path })),
  // w-precachetrim: each group below is read only by the first-use chunk it is pinned to; unpinned, Rollup gave each an
  // install-precached `assets/` chunk that is useless offline without that chunk (7.3 kB gzip of precache on main).
  ...([
    'src/ui/projects/catalogue-flow/useCatalogueCheckDraft.ts',
    'src/lib/automation/project/context/contextForgetStore.ts',
    'src/lib/automation/project/context/contextPreselect.ts',
    'src/lib/automation/project/context/contextPreselectSetting.ts',
    'src/lib/automation/project/context/shadowNoteScore.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'project-methods', match: 'exact', path })),
  // (batch-export-review and selection-refinement take theirs beside their own pins, in the reviewed-workflow inventory.)
  // u-precachetrim: install precache was 2511.89 kB against the 2500 kB ceiling. Each group below was precached although
  // no offline path needs it: reached only through one `import()` whose caller already tolerates a failed load, or
  // (the last one) through a first-use chunk alone.
  // The jobs database's best-effort memory/mask cleanup: `garbageCollect()` imports it with `.catch(() => undefined)`,
  // so an offline install skips that sweep until it is next online; jobs and their own stores are collected as before.
  ...([
    'src/lib/automation/procedure/agentProcedureV2.ts',
    'src/lib/automation/procedure/agentProcedureV3.ts',
    'src/lib/automation/project/memory/types.ts',
    'src/lib/automation/project/memory/ranking.ts',
    'src/lib/automation/project/memory/database.ts',
    'src/lib/automation/project/memory/maintenance.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'automation-memory-maintenance', match: 'exact', path })),
  // The Agent JSON protocol and capability catalog: precached only because the cleanup above imported it; its other
  // importers are Agent chunks that all load the leaf `agent-review` chunk already, so it joins that leaf.
  ...([
    'src/lib/automation/agent/layer/agentLayerStack.ts',
    'src/lib/automation/agent/layer/agentLayerMask.ts',
    'src/lib/automation/agent/selection/agentSelection.ts',
    'src/lib/automation/agent/capability/agentCapabilityCatalog.ts',
    'src/lib/automation/agent/agentProtocolJson.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-review', match: 'exact', path })),
  // Project management for `window.gimpshopAutomation` and the Pro panel: both reach it through `import()`, the bridge
  // per call (a failed load rejects that one call). Its copy gets a leaf of its own because the Look dialog reads it too.
  { chunk: 'automation-project-management', match: 'exact', path: 'src/ui/automation/shared/automationProjectManagement.ts' },
  { chunk: 'automation-project-management', match: 'exact', path: 'src/ui/automation/shared/automationProjectExportNames.ts' },
  { chunk: 'automation-project-management', match: 'exact', path: 'src/ui/automation/shared/automationProjectOriginal.ts' },
  { chunk: 'automation-project-management-copy', match: 'exact', path: 'src/ui/automation/shared/automationProjectManagementCopy.ts' },
  // Precache orphans: installed for everyone, while only first-use chunks import them. The live region and the review
  // viewport share no first-use chunk, so each is a leaf of its own; the rest join a chunk all their importers already
  // load.
  { chunk: 'automation-job-live-region', match: 'exact', path: 'src/ui/automation/jobs/AutomationJobLiveRegion.tsx' },
  { chunk: 'automation-job-live-region', match: 'exact', path: 'src/ui/automation/jobs/automationJobNarration.ts' },
  // The hosted sign-in gate reads the focus trap at start-up, so that build leaves it shared.
  { chunk: 'review-viewport', match: 'exact', modes: ['standalone', 'agentic'], path: 'src/ui/primitives/modalFocusTrap.ts' },
  ...(['groundedContactShadow', 'keptShadowTears', 'areaAverage', 'sourceAlphaCoverage', 'photoSteps'] as const)
    .map((name): ManualChunkSourcePin => ({ chunk: 'set-photo-math', match: 'exact', path: `src/lib/selection/${name}.ts` })),
  ...([
    'src/state/projectPhotoKeepHistory.ts',
    'src/ui/hooks/useRealUnmount.ts',
    'src/ui/dialogs/accounts/sandboxCopy.ts',
    'src/lib/platform/desktopDragOut.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-leaf', match: 'exact', path })),
  // The agentic build's object selector (samSelectionClient.ts, local-segmentation) reads it too, and must not load Ask's
  // chunk for one address: there Rollup leaves it in a small shared chunk.
  { chunk: 'agent-leaf', match: 'exact', modes: ['standalone', 'hosted'], path: 'src/lib/security/imageWorkerOrigin.ts' },
  // Orphans of several late chunks that share no other: together they are one small leaf, fetched in the background.
  ...([
    'src/ui/automation/applyRecordedSteps/recordedStepsSource.ts',
    'src/ui/automation/jobs/automationJobEarliestStartTime.ts',
    'src/ui/canvas/hooks/documentIoContracts.ts',
    'src/ui/dialogs/accounts/AccountsDialogWait.tsx',
    'src/ui/dialogs/usePhotoSheetPreviewHold.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'menu-rare-shared-leaf', match: 'exact', path })),
  // A precache orphan whose only importer is the provenance inspector.
  { chunk: 'pixel-provenance-inspector', match: 'exact', path: 'src/ui/canvas/overlay/pixelProvenanceCopy.ts' },
  // u-raredialogs: MenuBar's About, Preferences and editor-handoff fallback load on first open. They left the
  // precached, idle-warmed `menuBarDialogs` group because no offline path needs them.
  ...([
    'src/ui/dialogs/AboutDialog.tsx',
    'src/ui/dialogs/PreferencesDialog.tsx',
    'src/ui/dialogs/preferencesCopy.ts',
    'src/ui/dialogs/EditorHandoffFallbackDialog.tsx',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'menu-rare-dialogs', match: 'exact', path })),
  // Stored at install, so it opens offline from the first visit.
  { chunk: 'document-navigator', match: 'exact', path: 'src/ui/layout/OpenDocumentsDialog.tsx' },
  { chunk: 'document-navigator', match: 'exact', path: 'src/ui/layout/openDocumentsNavigation.ts' },
  { chunk: 'document-navigator', match: 'exact', path: 'src/ui/layout/OpenDocumentsHost.tsx' },
  // Optional surfaces that open on first use, each behind its own `import()`: stored in the background, not at install.
  { chunk: 'menu-rare-annotations', match: 'exact', path: 'src/ui/canvas/overlay/AnnotationOverlay.tsx' },
  { chunk: 'menu-rare-two-up', match: 'exact', path: 'src/ui/layout/TwoUpPane.tsx' },
  { chunk: 'menu-rare-two-up', match: 'exact', path: 'src/ui/layout/TwoUpSharpPhoto.tsx' },
  { chunk: 'menu-rare-two-up', match: 'exact', path: 'src/ui/layout/twoUpCopy.ts' },
  { chunk: 'menu-rare-two-up', match: 'exact', path: 'src/ui/layout/twoUpView.ts' },
  { chunk: 'menu-rare-layer-carry', match: 'exact', path: 'src/ui/canvas/layerCarrySession.ts' },
  { chunk: 'menu-rare-layer-carry', match: 'exact', path: 'src/ui/canvas/layerCarryCopy.ts' },
  { chunk: 'menu-rare-layer-carry', match: 'exact', path: 'src/ui/canvas/hooks/copyLayersBetweenPhotos.ts' },
  { chunk: 'menu-rare-layer-carry', match: 'exact', path: 'src/ui/canvas/hooks/pasteCopiedLayers.ts' },
  { chunk: 'gradient-line-overlay', match: 'exact', path: 'src/ui/canvas/overlay/GradientLineOverlay.tsx' },
  { chunk: 'gradient-line-overlay', match: 'exact', path: 'src/ui/canvas/overlay/gradientLineCopy.ts' },
  { chunk: 'gradient-line-overlay', match: 'exact', path: 'src/ui/canvas/geometry/gradientLine.ts' },
  // Prepares shaders ahead of need; without it each one is prepared at its first use.
  { chunk: 'menu-rare-shader-warmup', match: 'exact', path: 'src/engine/gl/idleProgramWarmup.ts' },
  { chunk: 'menu-rare-shader-warmup', match: 'exact', path: 'src/engine/ops/programPreparation.ts' },
  // Only a door to the Ask adapter, which is itself stored in the background.
  { chunk: 'project-context-return-entry', match: 'exact', path: 'src/ui/projects/projectContextReturnMountLazyEntry.ts' },
  // Revert to Saved runs only when asked, through one `import()` whose failure says the document was not reverted.
  { chunk: 'menu-rare-revert', match: 'exact', path: 'src/ui/canvas/hooks/revertToSaved.ts' },
  // Kept-look reads for the look dialogs, the duplicate scan and Ask; opening a project reads only coverage.
  { chunk: 'menu-rare-kept-look-reads', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodKeptReads.ts' },
  // Reads a finished export back for the record and Ask's export; both are on-demand.
  { chunk: 'menu-rare-export-pixels', match: 'exact', path: 'src/engine/readExportBitmapPixels.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/recipe/projectLookRuntime.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/library/photoTriageRequest.ts' },
  // Watch Folder and Schedule exist only in the desktop app, whose files are always on disk: an installed web copy
  // would precache them for nothing. Their `projectMenuOpener` stays with the installed project page, which imports it.
  ...([
    'src/ui/projects/HotFolderPanel.tsx',
    'src/ui/projects/ScheduleRunDialog.tsx',
    'src/ui/projects/useProjectMenuOpener.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'menu-rare-desktop-runs', match: 'exact', path })),
  // The app shell starts due runs on any screen, so their start must not bring in the panels above.
  ...([
    'src/ui/projects/scheduledRunStart.ts',
    'src/lib/automation/project/schedule/runSchedule.ts',
    'src/lib/platform/scheduledRunNotice.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'menu-rare-schedule-start', match: 'exact', path })),
  // Photo Info and Document Info load on first open. The shared sheet has its own chunk, so the File menu's Document
  // Info never pulls the project page's models in with it.
  ...([
    ['menu-rare-info-sheet', 'src/ui/dialogs/info/InfoSheet.tsx'],
    ['menu-rare-info-sheet', 'src/ui/dialogs/info/infoSheetModel.ts'],
    ['menu-rare-info-sheet', 'src/ui/dialogs/info/infoCopy.ts'],
    ['menu-rare-photo-info', 'src/ui/dialogs/info/PhotoInfoDialog.tsx'],
    ['menu-rare-photo-info', 'src/ui/dialogs/info/photoInfoModel.ts'],
    ['menu-rare-document-info', 'src/ui/dialogs/info/DocumentInfoDialog.tsx'],
    ['menu-rare-document-info', 'src/ui/dialogs/info/documentInfoModel.ts'],
  ] as const).map(([chunk, path]): ManualChunkSourcePin => ({ chunk, match: 'exact', path })),
  { chunk: 'creative-studio-root', match: 'exact', path: 'src/ui/creativeStudio/creativeStudioCopy.ts' },
  // Ask's project photo review measures, ranks and flags at first use; the installed grid keeps only its results view.
  { chunk: 'project-photo-review', match: 'exact', path: 'src/ui/projects/projectTriageReview.ts' },
  { chunk: 'project-photo-review', match: 'exact', path: 'src/ui/projects/projectPhotoSubjectEvidence.ts' },
  { chunk: 'project-photo-review', match: 'exact', path: 'src/lib/library/projectPhotoMeasurements.ts' },
  { chunk: 'project-photo-review', match: 'exact', path: 'src/lib/library/photoMeasurementCache.ts' },
  { chunk: 'project-photo-review', match: 'exact', path: 'src/lib/library/projectTriageFlags.ts' },
  // Designer delivery is explicit first-use work. Exact paths ensure a future
  // import lands in its reviewed root instead of minting an `assets/` chunk.
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/index.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/deliverableCatalogue.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/reflowSpecV2.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/reflowV2.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/deliveryPlan.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/productionManifest.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/deliveryPublication.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/deliveryExport.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/svgHandoff.ts' },
  { chunk: 'design-delivery', match: 'exact', path: 'src/lib/automation/studio/delivery/tokensHandoff.ts' },
  // Creative Studio remains exact-path first-use work; similarly named future
  // modules stay install-cached until their source and authority are reviewed.
  { chunk: 'creative-studio-root', match: 'exact', path: 'src/ui/creativeStudio/CreativeStudioRoot.tsx' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifacts.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/automationRuntime/creativeStudioArtifactController.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/contracts.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/evidence.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/presets.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/coverCrop.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/frameMapping.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/materializationMapping.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/prepareCandidate.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/candidates/compiler.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/candidates/render.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/council/creativeCouncil.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/layoutProjection.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/preparationLimits.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/candidates/distinctness.ts' },
  // cr-bytes B3: these four Creative Studio modules were emitted as their own
  // install-precached `assets/designRenderSampling-*` chunk even though the
  // only static importers are the two `creative-studio-lazy/` chunks. Binding
  // them to the reserved `creative-studio-artifacts` root moves them onto the
  // reviewed first-use side without changing a byte of behaviour.
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/council/designCouncilRoles.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/evaluators/designColorMetrics.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/evaluators/designRenderSampling.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/lib/automation/studio/grammar/designSpecV2.ts' },
  // CR8 Cut B — the editor coach. Exact paths, one line per module, and NOT a
  // `src/ui/canvas/editor-coach-lazy/` prefix rule: a prefix would silently
  // adopt whatever a later lane drops into the directory, and this root is
  // charged to the non-Agent on-demand fence that CR8c repriced by measurement.
  // The whole graph is reached through exactly one door — CanvasView's
  // `lazy(() => import('./editor-coach-lazy/EditorGuardSurface'))` — after a
  // committed editor edit, so nothing here is warmed at install.
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/EditorGuardSurface.tsx' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/projects/SampleTourHint.tsx' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/EditorGuardLine.tsx' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/EditorGuardLine.copy.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCommit.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardTypes.ts' },
  // Local segmentation uses exact reviewed entry modules. A filename or path
  // substring would let unrelated canvas code escape install caching unchecked.
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/subjectSelectionCanvas.ts' }, { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/subjectOneLayer.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/layerSubject.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/photoHeadStart.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/selection/subjectSelection.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx' },
  { chunk: 'local-segmentation', match: 'exact', modes: ['agentic'], path: 'src/ui/canvas/segmentation-lazy/SamSelectionHost.tsx' },
  // Only SamSelectionHost imports it; unpinned it joined a shared chunk that imports samSelectionProtocol back from here.
  { chunk: 'local-segmentation', match: 'exact', modes: ['agentic'], path: 'src/ui/canvas/segmentation-lazy/desktopSamSelectionClient.ts' },
  { chunk: 'local-segmentation', match: 'exact', modes: ['agentic'], path: 'src/ui/canvas/segmentation-lazy/samSelectionClient.ts' },
  { chunk: 'local-segmentation', match: 'exact', modes: ['agentic'], path: 'src/ui/canvas/segmentation-lazy/samSelectionCopy.ts' },
  { chunk: 'local-segmentation', match: 'exact', modes: ['agentic'], path: 'src/lib/segmentation/samSelectionProtocol.ts' },
  /*
   * CR7c Cut 2 — Circle It's ring review, measured into this existing root.
   *
   * The lane first tried to need NO pin: `LocalSegmentationSelectionHost.tsx`
   * (pinned above) statically re-exports `CircleItCandidateHost`, and the eager
   * canvas reaches it only through that one dynamic import. The emitted
   * artifact refused the shortcut, exactly as the AX5/AX30 note below predicts
   * — a manual chunk claims its PINNED members and nothing else, so the three
   * unpinned files became `assets/CircleItCandidateHost-CBH27Tww.js`, an
   * install-precached chunk statically importing
   * `segmentation-lazy/local-segmentation-VUI6FjpN.js`. That is two failures at
   * once: install-precache went 1123.42 -> 1127.86 kB (over the 1126.00 fence),
   * and the precache guard reported the chunk would fail to resolve offline
   * because `segmentation-lazy/` is never warmed at install. The segmentation
   * boundary script agreed from the other side ("normal asset sourcemap reaches
   * local segmentation implementation").
   *
   * These three rows are that measurement's answer. They add no root and no
   * budget: the members move OUT of install precache and into the already
   * registered `segmentation-lazy` first-use root.
   */
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/circleItCopy.ts' },
  { chunk: 'local-upscale', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/localUpscaleRuntime.ts' },
  { chunk: 'local-upscale', match: 'exact', path: 'src/lib/automation/generalImage/upscaleLiteRt.ts' },
  { chunk: 'pixel-provenance-inspector', match: 'exact', path: 'src/ui/canvas/overlay/PixelProvenanceInspector.tsx' },
  // AX29: GoalComposer reaches this provider-free planning and reversible
  // preview surface only through its settled-goal dynamic import. Exact pins
  // must precede the generic agentRun prefix below.
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts' },
  // CR8c, 2026-09-04 — three pins that keep this lane's cost off install
  // precache. MEASURED, not assumed: without them the first build reds nothing
  // but moves install-precache 1121.65 -> 1125.61 (+3.96 kB against 4.35 kB of
  // headroom), because `editor-coach-lazy` became the SECOND importer of two
  // modules that had lived inside one root each. Rollup extracts a module
  // shared by two manual chunks into `assets/`, and everything in `assets/` is
  // warmed at install — so an optional editor coach would have made 2.71 kB
  // mandatory for every visitor, which is the exact trade the on-demand roots
  // exist to refuse.
  //
  // Each pin is chosen by fetcher (bundle-audit §5.3), not by convenience.
  // `agentCriticProjectionV1` and its calibration constant exist only to rank
  // and filter `agentEditCritic`'s output, and every consumer of them already
  // fetches `agent-learn-lazy` for the evaluator itself, so that root is their
  // honest home. `agentMutationCheckpoint` has five importers: Agent Run's
  // workspace, the local tool executor, the selection-scoped adjustment
  // executor, cr6's Look execution, and cr8c's Guard commit — four of the five
  // are Agent surfaces, so `agent-run` is where the weight belongs, and the one
  // editor caller pays a small cross-root fetch rather than every visitor
  // paying an install.
  //
  // With these three pins: install-precache +0.93 kB, Agent on-demand -0.14 kB,
  // entry +0.75, boot +0.74 — every shared fence inside the 2 kB per-lane stop.
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/review/agentCriticProjectionV1.ts' },
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/review/agentCriticCalibrationV1.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/run/agentMutationCheckpoint.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/core/agentPositiveGoalGrammar.ts' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/canvas/agent/agentDisplayedTransientFrameInspection.ts' },
  // CR6: the Look feature behind the reserved `agent-look` root.
  // Only a human Look
  // gesture in the already-open Agent Run workspace fetches these four, and
  // the single value edge into them — `run/agentLookEntry.ts`'s dynamic
  // `import()` — deliberately stays in `agent-run` beside the intake that
  // calls it. These exact pins MUST precede the generic `agentRun` prefix pin
  // below, which would otherwise absorb the two components.
  //
  // `look/agentLookCopy.ts` is pinned WITH the feature, and the four strings
  // the door itself renders before the root exists live in the bridge, which
  // the copy module re-exports. The edge therefore runs root -> workspace,
  // which is free (the workspace chunk is already loaded); the other
  // direction would have made `agent-look` a static dependency of the
  // workspace chunk — fetched on open rather than on a gesture.
  // Creative Continuity (2026-09-06): checked canvas sessions and project
  // preparation are optional Agent work. Name the exclusive runtime/Library
  // dependencies explicitly because onlyExplicitManualChunks does not absorb
  // a caller's graph. Project UI exacts precede the broad workspace prefix.
  // Assignment cleanup and synchronous Jobs wire parsing stay in precached
  // seams; they must never acquire a static dependency on these optional roots.
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerCandidateAdapter.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerMarkRemoval.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerAreaFill.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerReviewedRegionInspection.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerNativeProof.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerSourceOpacity.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerGeometryAndDenoise.ts' },
  // Keep must work once Ask is open, offline or after a deploy has replaced the files, so its code loads with Ask.
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerKeepCommits.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerLayerFromArea.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerKeepRedo.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerKeptProof.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/creative/creativePartnerNativeKeep.ts' },
  // The project Context body (lazy in CreativePartnerWorkspaceHost) and the modules only it reaches. Exact, not a
  // `context/` prefix: contextCopy, the return card and open questions stay in agent-run for their eager callers.
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/AskContextPanel.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/ContextRecordCard.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/ProjectContextHandoffReview.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/ProjectContextSelectionControls.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/SaveDirectionPanel.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/SavePreferencePanel.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/SaveUnresolvedChoicePanel.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/SavedContextDraftAction.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/SavedContextWordsReview.tsx' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/contextPresentationTypes.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/contextSelectionCopy.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/projectContextController.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/projectContextSelectionReviewModel.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/savedContextWordsCopy.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/useProjectContextController.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/useProjectContextSelectionReview.ts' },
  { chunk: 'agent-ask-context', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/context/useSavedContextWordsReview.ts' },
  // Ask surfaces CreativePartnerWorkspaceHost loads right after the workspace paints (lazy, preloaded on mount):
  // the area overlay, demonstration history, protected areas and the region review card, with the modules only
  // they reach. None of them draws anything until a person marks, demonstrates, protects or reviews an area.
  // The project brief editor and the reference tray render only inside the lazy Context body, which opens after
  // these surfaces have been preloaded.
  ...([
    'src/ui/automation/agentRun/AgentProjectBriefEditor.tsx',
    'src/ui/automation/agentRun/projectBriefEditorCopy.ts',
    'src/ui/automation/agentRun/projectBriefProtection.ts',
    'src/ui/automation/agentRun/creative/references/ReferenceProvenance.tsx',
    'src/ui/automation/agentRun/creative/references/ReferenceTray.tsx',
    'src/ui/automation/agentRun/creative/references/referenceCopy.ts',
    'src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx',
    'src/ui/automation/agentRun/creative/partner/area/AskAreaCursor.tsx',
    'src/ui/automation/agentRun/creative/partner/area/AskAreaVectorEdge.tsx',
    'src/ui/automation/agentRun/creative/partner/area/askAreaBrushSize.ts',
    'src/ui/automation/agentRun/creative/partner/area/useAskAreaPanPassThrough.ts',
    'src/ui/automation/agentRun/creative/partner/demonstration/DemonstrationHistoryPanel.tsx',
    'src/ui/automation/agentRun/creative/partner/demonstration/DemonstrationRangeReview.tsx',
    'src/ui/automation/agentRun/creative/partner/demonstration/FollowThisEditReview.tsx',
    'src/ui/automation/agentRun/creative/partner/demonstration/demonstrationRangeCopy.ts',
    'src/ui/automation/agentRun/creative/partner/demonstration/followThisEditCopy.ts',
    'src/ui/automation/agentRun/creative/partner/demonstration/useDemonstrationForeground.ts',
    'src/ui/automation/agentRun/creative/partner/regions/ProtectedAreaControls.tsx',
    'src/ui/automation/agentRun/creative/partner/regions/RegionRectangleDraft.tsx',
    'src/ui/automation/agentRun/creative/partner/regions/RegionRefinementControls.tsx',
    'src/ui/automation/agentRun/creative/partner/regions/RegionReviewPanel.tsx',
    'src/ui/automation/agentRun/creative/partner/regions/protectionCopy.ts',
    // Ask's paused line opens the engine failure card on demand; on the generalImage/ prefix the card put agent-run in
    // the image task's static closure, and in agent-run it was downloaded with Ask though only a paused engine draws it.
    'src/ui/automation/agentRun/generalImage/EngineProblemFixRow.tsx',
    'src/ui/automation/agentRun/generalImage/engineFailureView.ts',
    'src/ui/automation/agentRun/generalImage/engineProblemFix.ts',
    // Ask draws these only around a draft, a dropped picture or a project, through `import()` (AskPhotoDraft,
    // AskExperience, AskComposer), preloaded once Ask has painted. Keep's own bar and strength stay in agent-run.
    'src/ui/automation/agentRun/creative/partner/AskVersionsStrip.tsx',
    'src/ui/automation/agentRun/creative/partner/askVersionsCopy.ts',
    'src/ui/automation/agentRun/creative/partner/AskRefineRow.tsx',
    'src/ui/automation/agentRun/creative/partner/askRefineRowCopy.ts',
    'src/ui/automation/agentRun/creative/partner/askRefineRowModel.ts',
    'src/ui/automation/agentRun/creative/partner/AskKeptPill.tsx',
    'src/ui/automation/agentRun/creative/partner/AskCropDraftOverlay.tsx',
    // The before picture is drawn once a request is sent; Ask's send and Discard reach it through askBeforePlayers.
    'src/ui/automation/agentRun/creative/partner/AskBeforePreview.tsx',
    'src/ui/automation/agentRun/creative/partner/AskReferencePill.tsx',
    'src/ui/automation/agentRun/creative/partner/AskSetScopeLine.tsx',
    'src/ui/automation/agentRun/creative/partner/AskSetStartingPoints.tsx',
    'src/ui/automation/agentRun/creative/partner/askProjectRestState.ts',
    'src/ui/automation/agentRun/creative/partner/area/AskAreaPhotoTag.tsx', 'src/ui/automation/agentRun/creative/partner/area/AskAreaThingsRow.tsx', 'src/ui/automation/agentRun/creative/partner/area/askAreaThings.ts', 'src/ui/automation/agentRun/creative/partner/area/askAreaThingsFollow.ts',
    'src/ui/automation/agentRun/creative/partner/area/askAreaAnchor.ts', 'src/ui/automation/agentRun/creative/partner/area/askAreaLayerJobs.ts', 'src/ui/automation/agentRun/creative/partner/area/useAskAreaThingsLook.ts',
    // The engine door's body, its view and the worker's abilities: drawn when a person opens the door or a status
    // shows the engine needs something; GeneralImageConnectionStatus, GeneralImageReconnect and GeneralImageSetup
    // reach it through `import()`.
    'src/ui/automation/agentRun/generalImage/EngineDoor.tsx',
    'src/ui/automation/agentRun/generalImage/engineDoorView.ts',
    'src/ui/automation/agentRun/generalImage/GeneralImageWorkerCaps.tsx',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-ask-surfaces', match: 'exact', path })),
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/automation/shared/correctPhotoTone.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/automation/shared/photoToneCopy.ts' },
  // ResourceManager reaches the codec only through its fixed dynamic import;
  // the facade also serves ordinary manual geometry. Keep these neutral leaves
  // install-precached and parse them on first use, independently of Agent Run,
  // so an offline manual edit never requires optional Agent-family chunks.
  // `agentResourceSnapshot.ts` remains eager because ordinary ResourceManager
  // layer-snapshot operations still require its non-geometry helpers.
  // A first Wand selection needs both its calculation and outline; keep that handoff in one installed chunk.
  { chunk: 'native-selection', match: 'exact', path: 'src/ui/canvas/overlay/selectionOutline.ts' },
  { chunk: 'native-selection', match: 'exact', path: 'src/tools/select/wandSelectionMath.ts' },
  { chunk: 'native-selection', match: 'exact', path: 'src/tools/select/wandReducedPreview.ts' },
  { chunk: 'wand-math', match: 'exact', path: 'src/tools/select/fuzzy.ts' },
  // A spill always serializes its tiles and opens storage, so neither operation waits on a second fetch.
  { chunk: 'undo-tile-spill', match: 'exact', path: 'src/ui/canvas/pixelOps/regionTileSpillSerialization.ts' },
  { chunk: 'undo-tile-spill', match: 'exact', path: 'src/ui/canvas/pixelOps/regionTileSpillStorage.ts' },
  // The first layer thumbnail uses both retention and PBO readback; checked uploads share that GL boundary.
  { chunk: 'compositor-readback-async', match: 'exact', path: 'src/engine/asyncTextureReadback.ts' },
  { chunk: 'compositor-readback-async', match: 'exact', path: 'src/engine/TextureUploadVerifier.ts' },
  { chunk: 'compositor-readback-async', match: 'exact', path: 'src/engine/layerThumbnailRetention.ts' },
  { chunk: 'document-geometry-resources', match: 'exact', path: 'src/engine/agentDocumentGeometryResourceCodec.ts' },
  { chunk: 'document-geometry-resources', match: 'exact', path: 'src/engine/agentDocumentGeometryResources.ts' },
  // Only Ask captures native leases or refines its subject mask; Compositor imports them at the trigger.
  { chunk: 'creativePartnerGpuProof', match: 'exact', path: 'src/engine/gl/creativePartnerCaptureLease.ts' },
  { chunk: 'creativePartnerGpuProof', match: 'exact', path: 'src/engine/gl/creativePartnerGpuProof.ts' },
  { chunk: 'creativePartnerGpuProof', match: 'exact', path: 'src/engine/gl/subjectCutoutGpuRefine.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/engine/gl/creativePartnerTileReadback.ts' },
  { chunk: 'agent-run', match: 'exact', modes: ['agentic'], path: 'src/lib/automation/agent/agentProviderTurn.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/library/creativeExampleDb.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesReview.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesDecision.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesMeasurements.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesAdaptation.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/project/jobs/projectSeriesRestore.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/project/jobs/creativeSeriesJobPort.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/project/jobs/creativeSeriesContinuation.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/ProjectSeriesReview.tsx' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesRehearsalAdapter.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesReviewModel.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesCopy.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesManifestCopy.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/ProjectSeriesContinuationPanel.tsx' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesContinuation.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesContinuationCopy.ts' },
  // Creative Partner keeps optional assignment work out of the editor boot
  // graph. Series is an independently opened project surface and must precede
  // the broader assignment prefix (manual chunk pins are first-match wins).
  { chunk: 'agent-project', match: 'prefix', path: 'src/lib/automation/agent/creativePartner/series/' },
  // Built-in looks fit themselves to the open photograph from the menus, the
  // Effects browser and the palette with Ask closed, so the measurement they
  // share with Ask is install-precached editor code rather than part of the
  // Ask download. The editor fetches it when a document opens
  // (`lookPhotoAdaptationLoader`); these leaves import types only, so Ask
  // reaching them never pulls editor code back the other way.
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/shell/lookPhotoAdaptation.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/effect/formerLooks.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/automation/agent/creativePartner/lookPhotoAnalysis.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/automation/agent/creativePartner/photoStatistics.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/automation/agent/creativePartner/lightBackground.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/automation/agent/creativePartner/operationOrder.ts' },
  // How Ask reads a request and words its reply. A second file beside `agent-run`, which imports it: nothing in these two
  // folders may import `agent-run` back.
  { chunk: 'agent-ask-rules', match: 'prefix', path: 'src/lib/automation/agent/creativePartner/' },
  // Keep Agent Run's UI entrypoints in an on-demand segment while Rollup owns
  // shared editor/runtime modules. `AskTopBarButton` remains eager: it is
  // rendered for every open document and has no Agent imports, so pinning it
  // would download the entire Agent Run segment on ordinary document opens.
  { chunk: 'agent-run', match: 'prefix', path: 'src/automationRuntime/creativePartner/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/partner/' },
  { chunk: 'agent-ask-rules', match: 'prefix', path: 'src/lib/automation/agent/creative/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/creativePlanner/' },
  { chunk: 'agent-reviewed-areas', match: 'prefix', path: 'src/ui/automation/agentRun/creative/partner/regions/reviewed-areas-lazy/' },
  // The existing sheet import runs only when a person chooses Apply to Other Photos.
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskSetSheet.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetRecipe.ts' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askSetPreviewTabs.ts' },
  // The series review screens and their controller load when a person opens a series; the controller
  // registry, contact sheet and saved-review cards stay with Ask.
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/SeriesComparisonReview.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/SeriesGroupReview.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/SeriesKeepReview.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/SeriesReviewPanel.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.tsx' },
  { chunk: 'agent-ask-replay', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/series/seriesReviewController.ts' },
  // The draft's strength control loads with Ask, as Keep does.
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/AskStrength.tsx' },
  // The workspace imports project export only after a matching request.
  { chunk: 'agent-ask-export', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/host/AskProjectExport.tsx' },
  { chunk: 'agent-ask-export', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/host/askProjectExportFile.ts' },
  // Ask renders these controls and reads their state before the image task is opened.
  // Colocate these dependencies so mounting Ask does not load the image task.
  ...([
    'src/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus.tsx',
    'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx',
    // GeneralImageSetup and GeneralImageTaskEntry (agent-run) render the reconnect control; on the generalImage/
    // prefix it closed agent-run -> agent-image-task -> agent-run, a TDZ that crashed History on desktop.
    'src/ui/automation/agentRun/generalImage/GeneralImageReconnect.tsx',
    // The engine door's one lazy seat, which those three draw the door through.
    'src/ui/automation/agentRun/generalImage/engineDoorSeat.tsx',
    // Ask's door popover (agent-run) and the seat read whether a Terminal command waits to be asked for.
    'src/ui/automation/agentRun/generalImage/engineDoorCommandOnAsk.ts',
    // The connection status and the reconnect control draw these; on the generalImage/ prefix they closed the same
    // agent-run -> agent-image-task -> agent-run cycle and put the whole image task in Ask's static closure.
    'src/ui/automation/agentRun/generalImage/EngineCopyCommand.tsx',
    'src/ui/automation/agentRun/generalImage/EngineSignal.tsx',
    // The engine panel's desktop Start button reads the shell's engine state before any image task exists.
    'src/ui/automation/agentRun/generalImage/desktopEngineStart.ts',
    // Ask reads the engine fail-fast pause and its line before any image task exists.
    'src/ui/automation/agentRun/generalImage/engineFailFastGuard.ts',
    // The engine door is drawn by the connection status and the reconnect control (agent-run), and Ask's paused line
    // reads the failure card's words; on the generalImage/ prefix they put the whole image task in Ask's static closure.
    'src/ui/automation/agentRun/generalImage/engineDoorCopy.ts',
    // Ask's door popover (agent-run) and the engine door return focus through it; on the generalImage/ prefix it put
    // the image task in agent-run's static closure and the project-methods closure over its ceiling.
    'src/ui/automation/agentRun/generalImage/engineDoorFocus.ts',
    'src/ui/automation/agentRun/generalImage/engineProblemFixCopy.ts',
    'src/ui/automation/agentRun/generalImage/generalImageDisplayNames.ts',
    'src/ui/automation/agentRun/generalImage/generalImageCandidateCopy.ts',
    'src/ui/automation/agentRun/generalImage/generalImageEstimate.ts',
    'src/ui/automation/agentRun/generalImage/generalImageRouteOffer.ts',
    // The set review's Escape reads whether a layer is open before any image task exists; on the generalImage/ prefix it
    // put the image task in the set chunk's static closure.
    'src/ui/automation/agentRun/generalImage/generalImageSendCardKeys.ts',
    // The task entry's "Undone." line (agent-run) offers Keep Again through it; on the generalImage/ prefix it closed
    // agent-run -> agent-image-task -> agent-run, and Ask could not load in the agentic build.
    'src/ui/automation/agentRun/generalImage/useGeneralImageKeepAgain.ts',
    'src/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo.ts',
    'src/lib/automation/generalImage/candidateOptions.ts',
  ] as const).map((path): ManualChunkSourcePin => ({ chunk: 'agent-run', match: 'exact', path })),
  ...IMAGE_ENGINE_CORE_SOURCE_PATHS.map((path): ManualChunkSourcePin => ({ chunk: 'agent-image-core', match: 'exact', path })),
  ...IMAGE_ENGINE_PROGRAM_SOURCE_PATHS.map((path): ManualChunkSourcePin => ({ chunk: 'agent-image-program', match: 'exact', path })),
  ...IMAGE_ENGINE_COLLECTION_SOURCE_PATHS.map((path): ManualChunkSourcePin => ({ chunk: 'agent-image-collection', match: 'exact', path })),
  { chunk: 'agent-image-collection', match: 'prefix', path: 'src/ui/automation/agentRun/generalImage/collection/' },
  { chunk: 'agent-image-collection', match: 'exact', path: 'src/lib/library/imageCollectionAccess.ts' },
  { chunk: 'agent-image-task', match: 'prefix', path: 'src/ui/automation/agentRun/generalImage/' },
  // Only the image task's result over the photo draws through it; unpinned it is an install-precached chunk of its own.
  { chunk: 'agent-image-task', match: 'exact', path: 'src/engine/gl/screenPresent.ts' },
  // The Jobs ledger and command grammar decode synchronously. Their execution paths import these chunks on demand.
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodApplyParallel.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodBatchPool.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodMemoryBudget.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodRunCommit.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodRunDriver.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodPhotoPrepare.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodReviewRasters.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodPrepareItem.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodCandidate.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodEarlierDrawing.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodExecutor.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodKeep.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodLibrary.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodNativePixels.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodPlan.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodResources.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodResultResources.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodStorage.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodSourceReader.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodAutomation.ts' },
  // The Method engine the image task reads statically (runner, subject, brand marks, sample proof, set summary,
  // escalation) has its own chunk, project-method-engine, beside the contracts it reads; the jobs layer stays in
  // project-method (w-bundlereds2, w-methodchunk).
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodInvocation.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodBrandMarks.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLookPresentation.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodCapabilitySessions.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalRunner.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalSam.ts' },
  // Only methodLocalSam reads these; on the generalImage/ prefix one made project-method import agent-image-task back.
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalPrintedPanel.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalCloserOutline.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalSubject.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalLeakedBackdrop.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalLogoSigns.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodModelCopy.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodSamProtocol.ts' },
  // The object fallback reads saved-method matte checks. Warming selection must not load that graph.
  { chunk: 'project-method', match: 'exact', path: 'src/lib/segmentation/localObjectSubject.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalPaperSubject.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodSampleProof.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/core/methodSampleWitness.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodSampleSelection.ts' },
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodVersionModel.ts' },
  // The Hub compares saved look identities without loading the pixel runner or the image task.
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalCatalog.ts' },
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/methodLocalCompatibility.ts' },
  // Both execution and Review read these messages during initialization, even when opened in either order: a leaf of
  // their own, on demand, because nothing installed says them.
  { chunk: 'menu-rare-method-copy', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodCopy.ts' },
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/project/jobs/projectMethodStaleResult.ts' },
  // Pure source-digest manifest read by `methodLocalCompatibility.ts` to verify capability runtime freshness without loading the sandbox.
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/capability/capabilityRuntimeManifest.ts' },
  // Carries runtime limits the pixel workers read (logo size bounds, keep-size fill): worker-safe, never beside the recipe parser.
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/methodRecipeTypes.ts' },
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/methodHandBuiltLimits.ts' },
  { chunk: 'project-method-catalog', match: 'exact', path: 'src/lib/automation/generalImage/methodJsonBudgets.ts' },
  // Sandboxed capability compiler, stdlib, proof parser, and browser iframe/worker host: reached only via `await import()`
  // when a saved look actually binds a capability, keeping `agent-image-task` and ordinary looks free of sandbox bytes.
  ...([
    'src/lib/automation/generalImage/capability/capabilityAuthoring.ts',
    'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts',
    'src/lib/automation/generalImage/capability/capabilityCompiler.ts',
    'src/lib/automation/generalImage/capability/capabilityProof.ts',
    'src/lib/automation/generalImage/capability/capabilityProtocol.ts',
    'src/lib/automation/generalImage/capability/capabilityScoring.ts',
    'src/lib/automation/generalImage/capability/capabilityStd.ts',
    'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts',
  ] as const).map((path): ManualChunkSourcePin => ({
    chunk: 'project-method-capability', match: 'exact', path,
  })),
  // The method grammar, independent of Ask's pixel code, the image task and the method executor.
  ...([
    'src/lib/automation/generalImage/compositionProtocol.ts',
    'src/lib/automation/generalImage/methodProtocol.ts',
    'src/lib/automation/generalImage/methodRecipeProtocol.ts',
    'src/lib/automation/generalImage/methodCredentialSafePng.ts',
    'src/lib/automation/generalImage/methodTypes.ts',
    'src/lib/automation/generalImage/methodReferenceWitness.ts',
    'src/lib/automation/generalImage/methodReferenceWitnessTypes.ts',
    'src/lib/automation/generalImage/methodSupportSetPreparationProtocol.ts',
    'src/lib/automation/generalImage/methodSupportSetPreparationTypes.ts',
    'src/lib/automation/generalImage/methodRegionPreparationProtocol.ts',
    'src/lib/automation/generalImage/methodRegionPreparationTypes.ts',
    'src/lib/automation/generalImage/modelRouting.ts',
    'src/lib/automation/generalImage/collection/collectionRepairProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionRepairTypes.ts',
  ] as const).map((path): ManualChunkSourcePin => ({
    chunk: 'project-method-contracts', match: 'exact', path,
  })),
  // The request/reply protocol the method contracts above parse with, and every module it reads at
  // load. Left on the generalImage/ prefix they join agent-image-task, and the contracts chunk (read
  // statically by Project Methods) would pull the whole image task into the Project Methods closure.
  ...([
    'src/lib/automation/generalImage/capabilityAuthoringProtocol.ts',
    'src/lib/automation/generalImage/methodAuthoringProtocol.ts',
    'src/lib/automation/generalImage/roleProgram.ts',
    'src/lib/automation/generalImage/approvedReferences.ts',
    'src/lib/automation/generalImage/backgroundReviewMeasurements.ts',
    'src/lib/automation/generalImage/blendSpec.ts',
    'src/lib/automation/generalImage/boundedVerification.ts',
    'src/lib/automation/generalImage/capabilityAuthoringLimits.ts',
    'src/lib/automation/generalImage/collection/collectionExecuteProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionExecuteTypes.ts',
    'src/lib/automation/generalImage/collection/collectionGuards.ts',
    'src/lib/automation/generalImage/collection/collectionIdentityProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionIssuanceProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionManifestProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionReceiptProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionReferenceProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionReferenceTypes.ts',
    'src/lib/automation/generalImage/collection/collectionRepairBudget.ts',
    'src/lib/automation/generalImage/collection/collectionSample.ts',
    'src/lib/automation/generalImage/collection/collectionSampleSelectionProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionSampleSelectionTypes.ts',
    'src/lib/automation/generalImage/collection/collectionSelectionProtocol.ts',
    'src/lib/automation/generalImage/collection/collectionSelectionTypes.ts',
    'src/lib/automation/generalImage/collection/collectionTypes.ts',
    'src/lib/automation/generalImage/continuationAdmission.ts',
    'src/lib/automation/generalImage/continuationReviewProtocol.ts',
    'src/lib/automation/generalImage/continuationReviewTypes.ts',
    'src/lib/automation/generalImage/currentRegionInputProtocol.ts',
    'src/lib/automation/generalImage/currentRegionInputTypes.ts',
    'src/lib/automation/generalImage/deliveryGateCopy.ts',
    'src/lib/automation/generalImage/diagnosticCandidateProtocol.ts',
    'src/lib/automation/generalImage/diagnosticCandidateTypes.ts',
    'src/lib/automation/generalImage/diagnosticRasterDigest.ts',
    'src/lib/automation/generalImage/diagnosticRasterProtocol.ts',
    'src/lib/automation/generalImage/diagnosticRasterTypes.ts',
    'src/lib/automation/generalImage/editScope.ts',
    'src/lib/automation/generalImage/errors.ts',
    'src/lib/automation/generalImage/featureCapabilities.ts',
    'src/lib/automation/generalImage/findingScopedFootprint.ts',
    'src/lib/automation/generalImage/frameExtensionMatte.ts',
    'src/lib/automation/generalImage/graphicPrintServiceShape.ts',
    'src/lib/automation/generalImage/groundCompositeFrame.ts',
    'src/lib/automation/generalImage/imageProviderRefusal.ts',
    'src/lib/automation/generalImage/imageReceipt.ts',
    'src/lib/automation/generalImage/imageServiceContext.ts',
    'src/lib/automation/generalImage/imageVariantBounds.ts',
    'src/lib/automation/generalImage/imageVariantProtocol.ts',
    'src/lib/automation/generalImage/imageVariantTypes.ts',
    'src/lib/automation/generalImage/layerProgramContract.ts',
    'src/lib/automation/generalImage/localCriticProtocol.ts',
    'src/lib/automation/generalImage/localCriticTypes.ts',
    'src/lib/automation/generalImage/localFrameSubject.ts',
    'src/lib/automation/generalImage/localRepairInputProtocol.ts',
    'src/lib/automation/generalImage/localRepairInputTypes.ts',
    'src/lib/automation/generalImage/measuredVerificationGeometry.ts',
    'src/lib/automation/generalImage/methodLearning.ts',
    'src/lib/automation/generalImage/nativeAdjustmentStepProtocol.ts',
    'src/lib/automation/generalImage/nativeAdjustmentStepTypes.ts',
    'src/lib/automation/generalImage/operationRegistry.ts',
    'src/lib/automation/generalImage/operationSkillCards.ts',
    'src/lib/automation/generalImage/originalReferenceProtocol.ts',
    'src/lib/automation/generalImage/originalReferenceTypes.ts',
    'src/lib/automation/generalImage/pasteZone.ts',
    'src/lib/automation/generalImage/pixelDigest.ts',
    'src/lib/automation/generalImage/productReviewCopy.ts',
    'src/lib/automation/generalImage/productReviewRanking.ts',
    'src/lib/automation/generalImage/proposalDiagnostic.ts',
    'src/lib/automation/generalImage/protocol.ts',
    'src/lib/automation/generalImage/qualityEvidenceProtocol.ts',
    'src/lib/automation/generalImage/qualityEvidenceTypes.ts',
    'src/lib/automation/generalImage/recolorMaterial.ts',
    'src/lib/automation/generalImage/regionProtocol.ts',
    'src/lib/automation/generalImage/regionTypes.ts',
    'src/lib/automation/generalImage/repairInputProtocol.ts',
    'src/lib/automation/generalImage/repairInputTypes.ts',
    'src/lib/automation/generalImage/reviewContract.ts',
    'src/lib/automation/generalImage/sceneModelAnalysis.ts',
    'src/lib/automation/generalImage/selectiveCrop.ts',
    'src/lib/automation/generalImage/spendLedgerProtocol.ts',
    'src/lib/automation/generalImage/workingInputProtocol.ts',
    'src/lib/automation/generalImage/workingInputTypes.ts',
  ] as const).map((path): ManualChunkSourcePin => ({
    chunk: 'project-method-contracts', match: 'exact', path,
  })),
  { chunk: 'project-method', match: 'exact', path: 'src/lib/automation/generalImage/methodOutputs.ts' },
  // The local method runner summarises a set with these two pure modules; on the generalImage/ prefix
  // they would tie project-method (and Project Methods) statically to agent-image-task.
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/catalogueSetSummary.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/automation/generalImage/methodEscalation.ts' },
  { chunk: 'agent-image-collection', match: 'prefix', path: 'src/lib/automation/generalImage/collection/' },
  { chunk: 'agent-image-program', match: 'prefix', path: 'src/lib/automation/generalImage/sources/' },
  { chunk: 'agent-image-core', match: 'prefix', path: 'src/lib/automation/generalImage/' },
  { chunk: 'agent-image-collection', match: 'prefix', path: 'src/automationRuntime/generalImage/generalImageCollection' },
  { chunk: 'agent-image-collection', match: 'prefix', path: 'src/automationRuntime/generalImage/generalImageFinite' },
  { chunk: 'agent-image-task', match: 'prefix', path: 'src/automationRuntime/generalImage/' },
  { chunk: 'agent-image-task', match: 'prefix', path: 'src/ui/canvas/agent/generalImage/' },
  { chunk: 'canvas-extension', match: 'exact', path: 'src/ui/automation/agentRun/creative/partner/askCanvasExtension.ts' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/agentRun/' },
  { chunk: 'marketplace-color-difference', match: 'prefix', path: 'src/lib/automation/agent/agentColorDifference' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionCoverageCompute' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentImageInspectionSample' },
  // Only inspection requests and exact agent resource commands fetch these implementations.
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/agentImageInspection.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/execution/agentExactResourceCommand.ts' },
  // CR7c — the inverted inspection twin. cr7's first lane landed the module with
  // no consumer and no pin, because the two cannot be separated: the budget gate
  // fails a dead pin, and an unpinned member of this directory forms its own
  // chunk off the eager CanvasView importer. CR7c's `readCircleItInspectionPair`
  // is that consumer, reached by `await import()` like its two neighbours, so
  // the pin and the reachability arrive together.
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionInspectionPair' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/agentCheckpointDiff.ts' },
  // cr-bytes B3: the run limits and the tool-name table were emitted as their
  // own install-precached `assets/agentRunLimits-*` chunk. Every static
  // importer is already under `agent-lazy/` or `agent-learn-lazy/` (the
  // precached references are `__vitePreload` dependency lists, not static
  // imports), so exact pins route them to the Agent family they belong to.
  // CC artifact verification exposed Replay's module-level explanation tables
  // reading names and limits through the workspace before initialization. The
  // actual static consumers already belong to agent-lazy/ or agent-learn-lazy/;
  // the only value dependency is the existing precached raster-transform table.
  // This leaf therefore initializes before both sides of the workspace/replay
  // cycle without adding an editor boot dependency or a new on-demand root.
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/lib/automation/agent/run/agentRunLimits.ts' },
  { chunk: 'agent-run-contracts', match: 'exact', path: 'src/lib/automation/agent/capability/agentToolNames.ts' },
  // cr-bytes B4: with the automation runtime and the minted-step replayer
  // reaching it through `await import()`, every remaining static importer of
  // the exact-store command graph is an `agent-lazy/` chunk — but Rollup, left
  // alone, minted a shared install-precached `assets/agentExactStoreCommand-*`
  // for it. Exact pins put the graph in the Agent family that actually fetches
  // it. `agentCanonicalDocumentAfter` is pinned alongside because it is
  // reached only through agent-lazy consumers and would otherwise splinter
  // back out into a precached chunk of its own.
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/execution/agentExactStoreCommand.ts' },
  // The text executor is first-use Agent work; its exact-store dependency cannot enter a precached shared chunk.
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/recipe/agentTextContentUpdateExecution.ts' },
  // Autopilot's retained task grant, call-domain classifier and settlement
  // receipt are reached only from the Agent Run graph. Keep them together so
  // Rollup cannot strand their shared parsers in an
  // install-precached assets chunk.
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/trust/agentAutopilotTaskGrant.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/trust/agentAutopilotCallDomain.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/run/agentAutopilotSettlement.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/run/agentAutopilotLimits.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts' },
  // AX5: the whole `agentBrief*` sibling family (record, inbox, pump, copy —
  // and any later Round-3 sibling) binds to the `agent-brief` root AX3
  // reserved, so a first UI import can never mint an install-precached
  // `assets/` chunk. AX3 could not write this pin itself: the budget gate
  // fails a dead pin, and these files did not exist until this lane.
  { chunk: 'agent-brief', match: 'prefix', path: 'src/lib/automation/agent/brief/agentBrief' },
  // GR1: Project Detail's first lazy stage for the standing-brief editor. The loader used to sit
  // in `agentBriefProjectHandoff`, so the AX5 prefix above carried it — and with it the ~1.0 kB
  // gzip dependency-name map Vite inlines beside a `React.lazy` edge. Moving the loader out of the
  // domain module (the UI↔library cycle the layering guard could not see) moved that map into an
  // unpinned `assets/` chunk: measured +1.02 kB install-precached, −1.01 kB on-demand — exactly the
  // failure mode the AX5 comment above names. This exact pin returns it to the same on-demand root
  // it has always been fetched from. It must NOT be a `src/ui/automation/agentRun/` placement
  // instead: the prefix pin at `agent-run` would bind the stage-1 module into the 573 kB
  // `agent-lazy` chunk and collapse the two-stage boundary entirely.
  { chunk: 'agent-brief', match: 'exact', path: 'src/ui/projects/agentProjectBriefEditorLazyEntry.ts' },
  // AX30: the edit-critic module binds to the `agent-learn` root AX3 reserved,
  // ahead of its badge wiring. The module ships unmounted today, so this pin is
  // inert until a first import — at which point it routes the critic to the
  // learning family instead of letting the importer's chunk (or, worse, a
  // precached chunk under green byte gates — the measured M8 failure mode)
  // absorb it silently. AX3 could not write this pin: the budget gate fails a
  // dead pin, and this file did not exist until this lane.
  { chunk: 'agent-learn', match: 'prefix', path: 'src/lib/automation/agent/agentEditCritic' },
  // AX32: the procedure provenance manifest, its envelope parser, and the
  // import review card that renders them are reached only through a
  // collapsed disclosure's React.lazy boundary (or, for the envelope, a
  // dynamic import at admission) — never a static import from the ordinary
  // role-binding path. Binding them to the `agent-learn` root AX3 reserved
  // keeps a first expansion from silently minting an install-precached
  // `assets/` chunk instead.
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/procedure/agentProcedureProvenanceV1.ts' },
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/procedure/agentProcedureEnvelopeV1.ts' },
] as const satisfies readonly ManualChunkSourcePin[];

export function manualChunkForPinnedSource(id: string, mode: CspBuildMode = 'standalone'): string | undefined {
  for (const pin of MANUAL_CHUNK_SOURCE_PINS as readonly ManualChunkSourcePin[]) {
    if (pin.modes && !pin.modes.includes(mode)) continue;
    const sourceId = `/${pin.path}`;
    if (pin.match === 'exact' ? id.endsWith(sourceId) : id.includes(sourceId)) return pin.chunk;
  }
  return undefined;
}

/** Pinned to a file the installed app stores later. A source without a pin may land in an installed file, so it answers false. */
export function isBackgroundSource(id: string, mode: CspBuildMode = 'standalone'): boolean {
  const chunk = manualChunkForPinnedSource(id, mode);
  if (chunk === undefined) return false;
  const tier = offlineTier(emittedChunkFileName(chunk).replace('[name]', chunk).replace('[hash]', 'AAAAAAAA'));
  return tier === 'background' || tier === 'online-once';
}

/** Hosted-only dependencies that must not join the eager generic vendor chunk. */
export function hostedVendorChunkForModule(id: string, hostedBuild: boolean): 'hosted-vendor' | undefined {
  if (!hostedBuild) return undefined;
  if (id.includes('node_modules/@supabase/') || id.includes('node_modules/iceberg-js/')) {
    return 'hosted-vendor';
  }
  return undefined;
}

// Relative base so the same build runs from any static host: a GitHub Pages
// project site (https://user.github.io/gimpshop-web/), a root domain, or a
// local `vite preview`. The app is a single client-side page, so relative
// asset URLs resolve correctly regardless of the deploy path.

/**
 * The emitted file-name pattern for one Rollup chunk name — the single
 * chunk-name → emitted-root mapping the build uses.
 *
 * Extracted to module scope (behaviour unchanged) so it is testable: the three
 * registration tests cover the exact-name registries, the precache filter and
 * the budget root lists, but nothing could see THIS map, which is the step that
 * turns a reserved name into a `*-lazy/` directory. A root registered in
 * `scripts/chunk-policy.ts` with no matching source pin silently emits into `assets/`,
 * where it joins the install precache — the exact silent landing the
 * reservations exist to stop. `scripts/vite.config.chunk-policy.test.ts` walks
 * every reserved name through this function.
 *
 * Fail-closed throughout: an unreviewed name matches nothing and falls through
 * to `assets/`, where the existing precache and boot guards see it.
 */
export function emittedChunkFileName(chunkName: string): string {
  if (['askPreparation.worker', 'pixelPreparation.worker'].includes(chunkName)) return 'agent-lazy/[name]-[hash].js';
  if (chunkName === 'subjectCutout.worker' || chunkName === 'projectThumbnail.worker') return 'worker-lazy/[name]-[hash].js';
  if ((EDITOR_FEATURE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(chunkName)) return `${chunkName}-lazy/[name]-[hash].js`;
  const isAgentRunChunk = isAgentRunOnDemandChunkName(chunkName);
  const isLutPickerChunk = isLutPickerOnDemandChunkName(chunkName);
  const isPixelProvenanceChunk = isPixelProvenanceOnDemandChunkName(chunkName);
  const isPerformanceChunk = isPerformanceOnDemandChunkName(chunkName);
  const isCullChunk = isCullOnDemandChunkName(chunkName);
  const isCreativeStudioChunk = isCreativeStudioOnDemandChunkName(chunkName);
  const isLocalSegmentationChunk = isLocalSegmentationOnDemandChunkName(chunkName);
  // Designer Team lanes each own a root so the bundle auditor can
  // attribute a move to a lane rather than to "the design work".
  const designerTeamRoot = designerTeamOnDemandChunkRoot(chunkName);
  if (designerTeamRoot) return `${designerTeamRoot}/[name]-[hash].js`;
  // Agent Experience (AX3) families each own a root, charged to the
  // same Agent on-demand fence as agent-lazy, so the auditor can
  // attribute a move to a family rather than to "the agent work".
  // Fail-closed: an unknown name gets null and falls through to the
  // existing guards below.
  const agentExperienceRoot = agentExperienceOnDemandChunkRoot(chunkName);
  if (agentExperienceRoot) return `${agentExperienceRoot}/[name]-[hash].js`;
  // Canvas Reply (north star §11 item 8). The map stays aligned with source
  // pins in the same commit: a pinned module resolves through the shared
  // resolver to this first-use root, while unpinned sources fall through to
  // `assets/`. The roots remain inert until a lane names their source pins.
  const agentLookRoot = agentLookOnDemandChunkRoot(chunkName);
  if (agentLookRoot) return `${agentLookRoot}/[name]-[hash].js`;
  const editorCoachRoot = editorCoachOnDemandChunkRoot(chunkName);
  if (editorCoachRoot) return `${editorCoachRoot}/[name]-[hash].js`;
  const textFormatRoot = textFormatOnDemandChunkRoot(chunkName);
  if (textFormatRoot) return `${textFormatRoot}/[name]-[hash].js`;
  const colorComparisonRoot = colorComparisonOnDemandChunkRoot(chunkName);
  if (colorComparisonRoot) return `${colorComparisonRoot}/[name]-[hash].js`;
  const libraryOrganizationRoot = libraryOrganizationOnDemandChunkRoot(chunkName);
  if (libraryOrganizationRoot) return `${libraryOrganizationRoot}/[name]-[hash].js`;
  const projectDuplicatesRoot = projectDuplicatesOnDemandChunkRoot(chunkName);
  if (projectDuplicatesRoot) return `${projectDuplicatesRoot}/[name]-[hash].js`;
  const projectDeliverablesRoot = projectDeliverablesOnDemandChunkRoot(chunkName);
  if (projectDeliverablesRoot) return `${projectDeliverablesRoot}/[name]-[hash].js`;
  const projectHomeRoot = projectHomeOnDemandChunkRoot(chunkName);
  if (projectHomeRoot) return `${projectHomeRoot}/[name]-[hash].js`;
  const projectFamiliesRoot = projectFamiliesOnDemandChunkRoot(chunkName);
  const projectOverviewRoot = projectOverviewOnDemandChunkRoot(chunkName);
  if (projectFamiliesRoot) return `${projectFamiliesRoot}/[name]-[hash].js`;
  if (projectOverviewRoot) return `${projectOverviewRoot}/[name]-[hash].js`;
  const projectProductsRoot = projectProductsOnDemandChunkRoot(chunkName);
  if (projectProductsRoot) return `${projectProductsRoot}/[name]-[hash].js`;
  const selectionRefinementRoot = selectionRefinementOnDemandChunkRoot(chunkName);
  if (selectionRefinementRoot) return `${selectionRefinementRoot}/[name]-[hash].js`;
  const maskReuseRoot = maskReuseOnDemandChunkRoot(chunkName);
  if (maskReuseRoot) return `${maskReuseRoot}/[name]-[hash].js`;
  const gradientRampRoot = gradientRampOnDemandChunkRoot(chunkName);
  if (gradientRampRoot) return `${gradientRampRoot}/[name]-[hash].js`;
  const librarySourceRecoveryRoot = librarySourceRecoveryOnDemandChunkRoot(chunkName);
  if (librarySourceRecoveryRoot) return `${librarySourceRecoveryRoot}/[name]-[hash].js`;
  const exportComparisonRoot = exportComparisonOnDemandChunkRoot(chunkName);
  if (exportComparisonRoot) return `${exportComparisonRoot}/[name]-[hash].js`;
  if (chunkName === 'target-results-snapshot') return 'target-review-lazy/[name]-[hash].js';
  if (chunkName === 'job-history-checkpoint' || chunkName === 'stored-run-reason') return 'job-history-lazy/[name]-[hash].js';
  // u-precachetrim: the jobs database's memory cleanup and the automation bridge's project management, both import()-only.
  if (chunkName === 'automation-memory-maintenance' || chunkName === 'automation-project-management' || chunkName === 'automation-project-management-copy'
    || chunkName === 'automation-job-live-region') {
    return 'project-automation-lazy/[name]-[hash].js';
  }
  if (chunkName === 'review-viewport') return 'cull-lazy/[name]-[hash].js';
  if (chunkName.startsWith('menu-rare-')) return 'menu-rare-lazy/[name]-[hash].js';
  if (chunkName === 'gradient-line-overlay') return 'gradient-ramp-lazy/[name]-[hash].js';
  if (chunkName === 'project-context-return-entry') return 'project-automation-lazy/[name]-[hash].js';
  // The refinement panel's seat, useless before the panel it opens has arrived.
  if (chunkName === 'selection-refinement-host') return 'selection-refinement-lazy/[name]-[hash].js';
  const targetReviewRoot = targetReviewOnDemandChunkRoot(chunkName);
  if (targetReviewRoot) return `${targetReviewRoot}/[name]-[hash].js`;
  const guideWorkflowRoot = guideWorkflowOnDemandChunkRoot(chunkName);
  if (guideWorkflowRoot) return `${guideWorkflowRoot}/[name]-[hash].js`;
  const layerClippingRoot = layerClippingOnDemandChunkRoot(chunkName);
  if (layerClippingRoot) return `${layerClippingRoot}/[name]-[hash].js`;
  const blendIfReviewRoot = blendIfReviewOnDemandChunkRoot(chunkName);
  if (blendIfReviewRoot) return `${blendIfReviewRoot}/[name]-[hash].js`;
  const librarySnapshotOpenRoot = librarySnapshotOpenOnDemandChunkRoot(chunkName);
  if (librarySnapshotOpenRoot) return `${librarySnapshotOpenRoot}/[name]-[hash].js`;
  const exportSizeSetRoot = exportSizeSetOnDemandChunkRoot(chunkName);
  if (exportSizeSetRoot) return `${exportSizeSetRoot}/[name]-[hash].js`;
  const jobHistoryRoot = jobHistoryOnDemandChunkRoot(chunkName);
  if (jobHistoryRoot) return `${jobHistoryRoot}/[name]-[hash].js`;
  const savedSelectionReuseRoot = savedSelectionReuseOnDemandChunkRoot(chunkName);
  if (savedSelectionReuseRoot) return `${savedSelectionReuseRoot}/[name]-[hash].js`;
  const layerGroupingRoot = layerGroupingOnDemandChunkRoot(chunkName);
  if (layerGroupingRoot) return `${layerGroupingRoot}/[name]-[hash].js`;
  const layerNamingRoot = layerNamingOnDemandChunkRoot(chunkName);
  if (layerNamingRoot) return `${layerNamingRoot}/[name]-[hash].js`;
  const vectorAnchorGeometryRoot = vectorAnchorGeometryOnDemandChunkRoot(chunkName);
  if (vectorAnchorGeometryRoot) return `${vectorAnchorGeometryRoot}/[name]-[hash].js`;
  const shapeSelectionRoot = shapeSelectionOnDemandChunkRoot(chunkName);
  if (shapeSelectionRoot) return `${shapeSelectionRoot}/[name]-[hash].js`;
  const layerStyleSelectionRoot = layerStyleSelectionOnDemandChunkRoot(chunkName);
  if (layerStyleSelectionRoot) return `${layerStyleSelectionRoot}/[name]-[hash].js`;
  const cullPreviewRoot = cullPreviewOnDemandChunkRoot(chunkName);
  if (cullPreviewRoot) return `${cullPreviewRoot}/[name]-[hash].js`;
  if (chunkName === 'native-selection') return 'native-selection-lazy/[name]-[hash].js';
  if (chunkName === 'export-mozjpeg' || chunkName === 'export-webp') return `${HEIC_DECODER_ROOT}/[name]-[hash].js`;
  if (chunkName === 'photo-action-preview') return 'photo-action-preview-lazy/[name]-[hash].js';
  if (chunkName === 'image-codecs' || chunkName === 'export-jpeg-encoder' || chunkName === 'export-webp-lossless') {
    return 'image-codecs-lazy/[name]-[hash].js';
  }
  if (chunkName === 'codec-worker-export' || chunkName === 'codec-worker-decode' || chunkName === 'codec-worker-recovery') return 'worker-lazy/[name]-[hash].js';
  if (chunkName === 'codec-worker-pack' || chunkName === 'lab-color') return 'worker-lazy/[name]-[hash].js';
  if (chunkName === 'image-size-pack') return 'image-size-pack-lazy/[name]-[hash].js';
  const marketplaceBatchRoot = marketplaceBatchOnDemandChunkRoot(chunkName);
  if (marketplaceBatchRoot) return `${marketplaceBatchRoot}/[name]-[hash].js`;
  const documentCloseReviewRoot = documentCloseReviewOnDemandChunkRoot(chunkName);
  if (documentCloseReviewRoot) return `${documentCloseReviewRoot}/[name]-[hash].js`;
  const layerPhotographicMergeRoot = layerPhotographicMergeOnDemandChunkRoot(chunkName);
  if (layerPhotographicMergeRoot) return `${layerPhotographicMergeRoot}/[name]-[hash].js`;
  const effectSettingsReuseRoot = effectSettingsReuseOnDemandChunkRoot(chunkName);
  if (effectSettingsReuseRoot) return `${effectSettingsReuseRoot}/[name]-[hash].js`;
  const exportDeliveryReviewRoot = exportDeliveryReviewOnDemandChunkRoot(chunkName);
  if (exportDeliveryReviewRoot) return `${exportDeliveryReviewRoot}/[name]-[hash].js`;
  const historyReturnRoot = historyReturnOnDemandChunkRoot(chunkName);
  if (historyReturnRoot) return `${historyReturnRoot}/[name]-[hash].js`;
  const paletteExtractionRoot = paletteExtractionOnDemandChunkRoot(chunkName);
  if (paletteExtractionRoot) return `${paletteExtractionRoot}/[name]-[hash].js`;
  const channelMixerReviewRoot = channelMixerReviewOnDemandChunkRoot(chunkName);
  if (channelMixerReviewRoot) return `${channelMixerReviewRoot}/[name]-[hash].js`;
  const effectColorReviewRoot = effectColorReviewOnDemandChunkRoot(chunkName);
  if (effectColorReviewRoot) return `${effectColorReviewRoot}/[name]-[hash].js`;
  const libraryVersionReviewRoot = libraryVersionReviewOnDemandChunkRoot(chunkName);
  if (libraryVersionReviewRoot) return `${libraryVersionReviewRoot}/[name]-[hash].js`;
  const savedSelectionManagementRoot = savedSelectionManagementOnDemandChunkRoot(chunkName);
  if (savedSelectionManagementRoot) return `${savedSelectionManagementRoot}/[name]-[hash].js`;
  const batchExportReviewRoot = batchExportReviewOnDemandChunkRoot(chunkName);
  if (batchExportReviewRoot) return `${batchExportReviewRoot}/[name]-[hash].js`;
  const catalogueCheckRoot = catalogueCheckOnDemandChunkRoot(chunkName);
  if (catalogueCheckRoot) return `${catalogueCheckRoot}/[name]-[hash].js`;
  const projectMethodsRoot = projectMethodsOnDemandChunkRoot(chunkName);
  if (projectMethodsRoot) return `${projectMethodsRoot}/[name]-[hash].js`;
  // `lazyEditorChrome.ts` keeps the chunk name the worker closure guard and the startup budget look up.
  if (chunkName === 'lazyEditorChrome') return 'assets/lazyEditorSurfaces-[hash].js';
  if (chunkName === 'project-photo-prep') return 'project-methods-lazy/[name]-[hash].js';
  if (chunkName === 'project-record') return 'project-methods-lazy/[name]-[hash].js';
  // Brand Kits opens from the hub's button through `import()`; it is brand setup for project methods, not editing.
  if (chunkName === 'brand-kits') return 'project-methods-lazy/[name]-[hash].js';
  // The whole-layer CPU filters. `whole-layer-pixel-ops` deliberately has NO
  // arm here and keeps falling through to `assets/`: healing and resizing call
  // it, so it must stay install-precached.
  const wholeLayerFiltersRoot = wholeLayerFiltersOnDemandChunkRoot(chunkName);
  if (wholeLayerFiltersRoot) return `${wholeLayerFiltersRoot}/[name]-[hash].js`;
  const projectAutomationRoot = projectAutomationOnDemandChunkRoot(chunkName);
  if (projectAutomationRoot) return `${projectAutomationRoot}/[name]-[hash].js`;
  const projectMethodRoot = projectMethodOnDemandChunkRoot(chunkName);
  if (projectMethodRoot) return `${projectMethodRoot}/[name]-[hash].js`;
  const agentProviderRoot = agentProviderOnDemandChunkRoot(chunkName);
  if (agentProviderRoot) return `${agentProviderRoot}/[name]-[hash].js`;
  return isAgentRunChunk
    ? 'agent-lazy/[name]-[hash].js'
    : isLutPickerChunk
      ? 'lut-lazy/[name]-[hash].js'
      : isPixelProvenanceChunk
        ? 'provenance-lazy/[name]-[hash].js'
        : isPerformanceChunk
          ? 'performance-lazy/[name]-[hash].js'
          : isCullChunk
            ? 'cull-lazy/[name]-[hash].js'
            : isCreativeStudioChunk
              ? 'creative-studio-lazy/[name]-[hash].js'
              : isLocalSegmentationChunk
                ? 'segmentation-lazy/[name]-[hash].js'
                : chunkName === 'history-recipe-recorder' || chunkName === 'recorded-automation' || chunkName === 'recorded-leaf' || chunkName === 'recorded-run'
                  ? 'history-recorder-lazy/[name]-[hash].js'
                  : 'assets/[name]-[hash].js';
}

/**
 * Deliberate names for unnamed shared chunks, keyed by one anchor module.
 *
 * Rollup names an unnamed shared chunk after the last module placed in it, so
 * an unrelated import can rename it — and the name is repeated in every
 * modulepreload list that references the chunk, so a longer accidental name
 * costs bytes in install precache and Agent Run. This renames the file only:
 * membership is still Rollup's choice (no `manualChunks` arm), and a rename
 * that would route the chunk to a different emitted root is refused, so the
 * chunk cannot change between the precache, boot and on-demand sets.
 */
export const STABLE_SHARED_CHUNK_NAMES = [
  // The resident executor anchors the common synchronous rendering dependencies.
  { name: 'engine', anchor: 'src/engine/ops/executor.ts' },
] as const;

export interface SharedLazyWasmSpec {
  readonly sourcePath: string;
  readonly outputRoot: 'assets' | typeof HEIC_DECODER_ROOT;
}

/**
 * Per-feature lazy WASM binaries shared by the page build and separate worker builds.
 * Each is emitted once by the page build at `<outputRoot>/<stem>-<8-char sha256>.wasm`,
 * and every worker build references that same URL relative to `self.location.href` instead
 * of emitting a duplicate copy under `worker-lazy/`.
 */
export const SHARED_LAZY_WASM_SPECS: readonly SharedLazyWasmSpec[] = [
  { sourcePath: 'native/filters-wasm/filters.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/filters2-wasm/filters2.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/jpeg-wasm/jpeg_encoder.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/heal-wasm/heal.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/fill-wasm/fill.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/png-wasm/png_encoder.wasm', outputRoot: 'assets' },
  { sourcePath: 'native/colour-wasm/icc_transform.wasm', outputRoot: HEIC_DECODER_ROOT },
  { sourcePath: 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', outputRoot: HEIC_DECODER_ROOT },
  { sourcePath: 'node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm', outputRoot: HEIC_DECODER_ROOT },
  { sourcePath: 'native/raw-wasm/raw_decoder.wasm', outputRoot: HEIC_DECODER_ROOT },
];

export interface SharedLazyWasmBuildState {
  readonly pageRefs: Map<string, string>;
  readonly workerSources: Set<string>;
}

/** Fresh per-build registry coordinating single-copy WASM emission between the page and worker passes. */
export function createSharedLazyWasmBuildState(): SharedLazyWasmBuildState {
  return { pageRefs: new Map(), workerSources: new Set() };
}

const WASM_IMPORT_META_URL_PATTERN = /\bnew\s+URL\(\s*(['"])([^'"]+\.wasm)\1\s*,\s*import\.meta\.url\s*\)/g;

/** Deterministic content-hashed output path for one shared lazy WASM binary; read lazily on demand, never at config import. */
export function sharedLazyWasmFileName(sourcePath: string, rootDir: string = import.meta.dirname): string {
  const spec = SHARED_LAZY_WASM_SPECS.find((entry) => entry.sourcePath === sourcePath);
  if (!spec) throw new Error(`Unknown shared lazy WASM module: ${sourcePath}`);
  const stem = basename(spec.sourcePath, '.wasm');
  const hash = createHash('sha256').update(readFileSync(resolve(rootDir, spec.sourcePath))).digest('hex').slice(0, 8);
  return `${spec.outputRoot}/${stem}-${hash}.wasm`;
}

function findSharedLazyWasmSpec(id: string, specifier: string, rootDir: string): { spec: SharedLazyWasmSpec; absolute: string } | null {
  const cleanId = id.split('?', 1)[0]!;
  const absolute = resolve(dirname(cleanId), specifier);
  const rel = relative(rootDir, absolute).split(sep).join('/');
  const spec = SHARED_LAZY_WASM_SPECS.find((entry) => entry.sourcePath === rel);
  return spec ? { spec, absolute } : null;
}

/**
 * Page-build plugin that emits each registered lazy WASM module once at its deterministic
 * content-hashed path and rewrites `new URL('.../*.wasm', import.meta.url)` to Rollup's
 * chunk-depth-aware file URL reference. Also emits any worker-only binary referenced solely
 * by a separate worker pass.
 */
export function sharedLazyWasmPagePlugin(
  rootDir: string = import.meta.dirname,
  state: SharedLazyWasmBuildState = createSharedLazyWasmBuildState(),
): Plugin {
  return {
    name: 'shared-lazy-wasm:page-pass',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      state.pageRefs.clear();
      state.workerSources.clear();
    },
    transform(source, id) {
      if (!isSharedLazyWasmSource(id, rootDir) || !source.includes('.wasm') || !source.includes('import.meta.url')) return null;
      let changed = false;
      let nextSource = source;
      if (nextSource.includes(JSQUASH_IMPORT_META_URL_POLYFILL)) {
        nextSource = nextSource.replace(JSQUASH_IMPORT_META_URL_POLYFILL, '');
        changed = true;
      }
      const code = nextSource.replace(WASM_IMPORT_META_URL_PATTERN, (match, _quote: string, specifier: string) => {
        const hit = findSharedLazyWasmSpec(id, specifier, rootDir);
        if (!hit) return match;
        let refId = state.pageRefs.get(hit.spec.sourcePath);
        if (refId === undefined) {
          this.addWatchFile(hit.absolute);
          refId = this.emitFile({
            type: 'asset',
            fileName: sharedLazyWasmFileName(hit.spec.sourcePath, rootDir),
            source: readFileSync(hit.absolute),
          });
          state.pageRefs.set(hit.spec.sourcePath, refId);
        }
        changed = true;
        return `new URL(import.meta.ROLLUP_FILE_URL_${refId}, import.meta.url)`;
      });
      return changed ? { code, map: null } : null;
    },
    generateBundle(_options, bundle) {
      for (const sourcePath of state.workerSources) {
        if (state.pageRefs.has(sourcePath)) continue;
        const fileName = sharedLazyWasmFileName(sourcePath, rootDir);
        if (fileName in bundle) continue;
        this.emitFile({
          type: 'asset',
          fileName,
          source: readFileSync(resolve(rootDir, sourcePath)),
        });
      }
    },
  };
}

/**
 * Worker-build plugin that rewrites every registered lazy WASM `new URL(..., import.meta.url)`
 * to the single page-emitted URL (`../<outputRoot>/<stem>-<hash>.wasm` relative to `self.location.href`)
 * without emitting any `.wasm` file into the worker bundle, and fails the build if a worker pass
 * emits a `.wasm` asset or places an entry at a directory depth other than 1.
 */
export function sharedLazyWasmWorkerPlugin(
  rootDir: string = import.meta.dirname,
  state: SharedLazyWasmBuildState = createSharedLazyWasmBuildState(),
): Plugin {
  return {
    name: 'shared-lazy-wasm:worker-pass',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!isSharedLazyWasmSource(id, rootDir) || !source.includes('.wasm') || !source.includes('import.meta.url')) return null;
      let changed = false;
      let nextSource = source;
      if (nextSource.includes(JSQUASH_IMPORT_META_URL_POLYFILL)) {
        nextSource = nextSource.replace(JSQUASH_IMPORT_META_URL_POLYFILL, '');
        changed = true;
      }
      const code = nextSource.replace(WASM_IMPORT_META_URL_PATTERN, (match, _quote: string, specifier: string) => {
        const hit = findSharedLazyWasmSpec(id, specifier, rootDir);
        if (!hit) return match;
        state.workerSources.add(hit.spec.sourcePath);
        const fileName = sharedLazyWasmFileName(hit.spec.sourcePath, rootDir);
        changed = true;
        return `new URL(${JSON.stringify(`../${fileName}`)}, self.location.href)`;
      });
      return changed ? { code, map: null } : null;
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'asset' && output.fileName.endsWith('.wasm')) {
          this.error(`Worker bundle emitted duplicate WebAssembly asset ${output.fileName}; register it in SHARED_LAZY_WASM_SPECS (vite.config.ts) so the page and workers share one copy.`);
        }
        if (output.type === 'chunk' && output.isEntry && output.fileName.split('/').length !== 2) {
          this.error(`Worker entry ${output.fileName} is not one directory below the app root; relative ../ URLs for shared lazy WASM require depth 1.`);
        }
      }
    },
  };
}

export function sharedChunkFileName(chunk: {
  readonly name: string;
  readonly facadeModuleId: string | null;
  readonly moduleIds: readonly string[];
}): string {
  if (chunk.facadeModuleId === LIBHEIF_LOADER_SOURCE) {
    const extra = chunk.moduleIds.filter((id) => id !== LIBHEIF_LOADER_SOURCE && id !== LIBHEIF_GLUE_SOURCE);
    if (extra.length > 0) throw new Error(`The HEIC decoder file must hold only its loader and libheif; it also holds ${extra.join(', ')}.`);
    return libheifPageChunkFileName();
  }
  const original = emittedChunkFileName(chunk.name);
  if (chunk.facadeModuleId !== null) return original;
  for (const { name, anchor } of STABLE_SHARED_CHUNK_NAMES) {
    if (!chunk.moduleIds.some((id) => id.endsWith(`/${anchor}`))) continue;
    const renamed = emittedChunkFileName(name);
    return renamed === original ? renamed.replace('[name]', name) : original;
  }
  return original;
}

/**
 * Build options that only cost time. `GIMPSHOP_FAST_BUILD=1` (`npm run build:fast`) is for local check builds:
 * no Terser and no sourcemaps. Anything else keeps the release options byte-for-byte. Gzip size reporting is off
 * for every build; it only prints sizes and never changes output.
 */
export function buildSpeedOptions(env: Record<string, string | undefined>) {
  const fast = env.GIMPSHOP_FAST_BUILD === '1';
  return {
    fast,
    minify: fast ? (false as const) : ('terser' as const),
    // Vite's default `safari10` workaround serves browsers older than the build target and than WebGL2.
    terserOptions: fast ? undefined : { safari10: false, compress: { passes: 2 }, maxWorkers: terserWorkerCount(env.GIMPSHOP_TERSER_WORKERS) },
    sourcemap: fast ? (false as const) : ('hidden' as const),
    reportCompressedSize: false,
  };
}
/**
 * True when this config is being loaded by the `vite-node` CLI (the `method` parent and its forked workers,
 * `catalogue:*`, Prepare, every `npm run <vite-node script>`). Detected from the entry script's basename, which
 * vite-node leaves in `process.argv[1]`; `GIMPSHOP_VITE_NODE_WATCH=1` opts a deliberate watch session back in.
 * vite-node asks Vite for `server.watch: null`, but Vite's `mergeConfig` skips null overrides, so with this file
 * present the chokidar/fsevents watcher still started (1.3-10 s of CPU per process). Setting it here survives.
 */
export function isViteNodeProcess(argv: readonly string[] = nodeArgv, env: Record<string, string | undefined> = nodeEnv): boolean {
  if (env.GIMPSHOP_VITE_NODE_WATCH === '1') return false;
  return /^vite-node(\.mjs)?$/.test(basename(argv[1] ?? ''));
}

/** Worker builds the page build runs at once; each project worker holds about 300 MB while it builds, and four at once take no less time. */
const WORKER_BUILDS_AT_ONCE = 2;

export default defineConfig(({ command }) => {
  const agentRunFlags = resolveAgentRunBuildFlags(command, process.env);
  // One reachability memo per build (see scripts/chunk-policy.ts).
  const chunkPolicyCache = new Map<string, boolean>();
  const iconChunk = createIconChunkRule(chunkPolicyCache, source => isBackgroundSource(source, cspBuildMode));
  const sharedLazyWasmState = createSharedLazyWasmBuildState();
  const speed = buildSpeedOptions(process.env);
  return {
  base: './',
  // Export and size-pack workers share this decoder; first use must not trigger a dev-page reload.
  optimizeDeps: { include: ['jpeg-js/lib/decoder.js'], exclude: [exportJpegEncoderSpecifier, LIBHEIF_GLUE_SPECIFIER, '@jsquash/webp'] },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_SHA__: JSON.stringify(buildSha),
    __DEV_ENGINE_REPOSITORY_FOLDER__: JSON.stringify(command === 'serve' ? import.meta.dirname : null),
    // Agent Run's keyless local planner ships by default. The companion keeps
    // its separate serve-only boundary below, so builds cannot reach a route,
    // provider, model, or credential path.
    __AGENT_RUNS__: JSON.stringify(agentRunFlags.__AGENT_RUNS__),
    __LOCAL_AI_COMPANION__: JSON.stringify(agentRunFlags.__LOCAL_AI_COMPANION__),
    __LOCAL_MCP_INBOX__: JSON.stringify(command === 'serve' && localMcpInboxEnabled),
    // ADR 0046: false in standalone and hosted, so the BYO-key browser
    // transports are dead-code-eliminated rather than merely unreachable — the
    // dist inspector then proves no provider endpoint string survived.
    __AGENTIC_PROVIDERS__: JSON.stringify(agentRunFlags.__AGENTIC_PROVIDERS__),
    // CI sets the hosted flag to '' to pin the offline build. Left to Vite it ships as `''.trim()…`, which the minifier
    // does not fold, so the hosted gate and its SDK stay in the artifact; `undefined?.trim()…` folds away. Only the
    // empty string: an unset flag may still come from .env.production.local, which only Vite reads.
    ...(command === 'build' && process.env.VITE_HOSTED_ACCESS_ENABLED === '' ? { 'import.meta.env.VITE_HOSTED_ACCESS_ENABLED': 'undefined' } : {}),
  },
  server: {
    // Script runs never need file watching; `null` is Vite's documented way to switch the watcher off.
    ...(command === 'serve' && isViteNodeProcess() ? { watch: null } : {}),
    ...(localAiCompanionEnabled ? { host: '127.0.0.1' } : {}),
    // Honor a PORT override (used by container/preview tooling); default to 5173.
    port: process.env.PORT ? Number(process.env.PORT) : 5173,
  },
  preview: {
    port: process.env.PORT ? Number(process.env.PORT) : 4173,
  },
  build: {
    modulePreload: { resolveDependencies: (_url, deps, context) => context.hostId.includes('worker-lazy/') || context.hostId.includes('image-codecs-lazy/') ? [] : deps },
    // Safe Terser compression recovers space for the reachable Autopilot flow
    // without moving optional code into install or increasing byte budgets.
    minify: speed.minify,
    terserOptions: speed.terserOptions,
    reportCompressedSize: speed.reportCompressedSize,
    outDir: buildOutDir,
    // The production evaluation smoke imports each emitted application chunk before warming its peers.
    manifest: true,
    chunkSizeWarningLimit: 900,
    // Emit sourcemaps but keep them out of the shipped JS (no sourceMappingURL
    // comment): production stacks stay symbolicatable from the .map files
    // without exposing sources to every visitor.
    sourcemap: speed.sourcemap,
    rollupOptions: {
      treeshake: { moduleSideEffects: hasLoadTimeEffects },
      output: {
        onlyExplicitManualChunks: true,
        // Keep source paths and mappings for commit-matched symbolication and
        // the bundle shape guard, but never publish full application source in
        // `sourcesContent`. Hidden maps are still ordinary static artifacts.
        sourcemapExcludeSources: true,
        // ADR 0024: Agent Run is shipped but fetched only when opened. Keep
        // its files below a stable root so precache policy never depends on a
        // content hash. Only the Agent Run entry and its independently lazy
        // Agent Run children move; shared editor chunks stay cacheable and,
        // critically, never become a false on-demand boot dependency.
        entryFileNames: (chunk) => isSharedCodecWorkerEntry(chunk.facadeModuleId) ? `${sharedPhotoWorkerOutputRoot(chunk.facadeModuleId)}/[name]-[hash].js` : 'assets/[name]-[hash].js',
        chunkFileNames: (chunk) => sharedChunkFileName(chunk),
        assetFileNames: pageAssetFileName,
        // Peel the heavy, downstream-only libraries (Radix primitives, the
        // icon set) into their own long-lived cache chunks so app edits don't
        // bust them. React and the rest stay in `vendor` — splitting React out
        // too creates a vendor<->react import cycle for no caching win. PSD
        // parsing stays isolated so its on-demand import does not inflate startup.
        manualChunks(id, { getModuleInfo }) {
          if (id === exportJpegEncoderPath) return 'export-jpeg-encoder';
          // Workers also decode images; the interop helper must not pull the DOM-owning vendor bundle into them.
          if (id === '\0commonjsHelpers.js') return 'worker-codec-core';
          // Source pins are ordered. `manualChunkForPinnedSource` returns the
          // first matching exact or prefix pin, preserving every root's routing
          // without duplicating that ordered dispatch here.
          const pinnedChunk = manualChunkForPinnedSource(id, cspBuildMode);
          if (pinnedChunk !== undefined) return pinnedChunk;
          // The generated helper depends on the core preload guard and has no source map of its own.
          if (id === '\0vite/preload-helper.js') return 'worker-codec-core';
          // The manual's pages, read as text by `manualPages.ts`. Not a source pin, those name files below src/; on their own
          // they join a file of the offline install, 80 kB that nothing there can open.
          if (id.includes('/docs/manual/')) return 'menu-rare-manual';
          // LiteRT's JS runtime is reachable only through the exact reviewed
          // local segmentation runtime above; model and WASM retain their
          // separately reviewed first-use paths.
          if (id.includes('node_modules/@litertjs/')) return 'litert-runtime';
          // Compression belongs to image and project I/O, each reached through an explicit first use.
          if (id.includes('node_modules/fflate/')) return 'image-compression';
          if (id.includes('node_modules/jpeg-js/')) return 'codec-worker-pack';
          // libheif's glue is reached only through `libheifWasm.ts`, the HEIC decoder's first-use file;
          // the generic `vendor` arm would make it boot JS.
          if (id.includes('node_modules/libheif-js/')) return undefined;
          // @jsquash/jpeg's mozjpeg_enc glue is reached only through `mozjpegEncode.ts` when high-compression
          // JPEG export is chosen; keep it in that lazy dynamic chunk, never in the boot `vendor` chunk.
          // It rides with its loader in the `export-mozjpeg` chunk (`heic-lazy/`, background tier), so it is fetched
          // only on a mozjpeg encode and is never part of the install precache or the eagerly loaded image-codecs chunk.
          if (id.includes('node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.js')) return 'export-mozjpeg';
          if (id.includes('node_modules/@jsquash/jpeg/')) return undefined;
          if (id.includes('node_modules/@jsquash/webp/')) return 'export-webp';
          // Icons drawn in the app travel with the library's: start-up ones preloaded, the rest not.
          if (id.includes('/src/ui/icons/')) {
            return isEagerReachable(id, getModuleInfo, chunkPolicyCache) ? 'icons' : 'icons-lazy';
          }
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('node_modules/ag-psd')
            || id.includes('node_modules/pako')
            || id.includes('node_modules/base64-js')
          ) return 'photoshop-vendor';
          // Isolate the Supabase SDK and its proven exclusive Iceberg
          // dependency so the lazily-imported hosted access gate keeps both out
          // of the startup vendor chunk. This exact directory arm is before
          // the generic vendor fallback; similarly named dependencies stay
          // visible to the normal byte guards.
          const hostedVendorChunk = hostedVendorChunkForModule(id, hostedBuild);
          if (hostedVendorChunk !== undefined) return hostedVendorChunk;
          // IMP19 Lane F — reachability-aware membership: only members a
          // static-import chain links to the entry stay in the preloaded
          // 'radix'/'icons' chunks; members reached solely through dynamic
          // boundaries (panels, Slider primitive chunk, automation surfaces)
          // move to '-lazy' siblings, which Vite never modulepreloads. The
          // rules stay (deleting them undoes a documented cache win) and an
          // unresolvable module keeps today's shape by classifying eager.
          if (id.includes('@radix-ui')) {
            return isEagerReachable(id, getModuleInfo, chunkPolicyCache) ? 'radix' : 'radix-lazy';
          }
          if (id.includes('lucide-react')) return iconChunk(id, getModuleInfo);
          return 'vendor';
        },
      },
    },
  },
  // Vite builds Workers through a SEPARATE Rollup pass with its own output
  // config: `bundleWorkerEntry` in the installed Vite 6.4.3
  // (`node_modules/vite/dist/node/chunks/dep-Dm0c1Wj2.js`) calls
  // `bundle.generate({ entryFileNames, chunkFileNames, assetFileNames,
  // ...config.worker.rollupOptions.output })`, defaulting all three to the
  // assets directory as `[name]-[hash]`. None of `build.rollupOptions` above —
  // not `emittedChunkFileName`, not `manualChunks`, not one reserved root — is
  // consulted for a worker. Without this block a Worker importing the
  // whole-layer CPU kernels emits them into `dist/assets/`, which is warmed
  // into every install: measured with a throwaway probe on 2026-09-11 at
  // +14.30 kB gzip of install precache (1108.70 to 1123.01 kB) and +1 precache
  // URL, with the bundle gate still reporting OK. That is the mandatory
  // install cost for optional heavy code the AGENTS.md heavy-optional-code
  // guardrail forbids, arriving through the one door the gate did not watch.
  //
  // All three kinds are set, because Vite spreads this output object over its
  // own defaults: an omitted kind silently keeps the `assets/` default.
  //
  // `worker.format` is deliberately NOT set here. Vite's default is `iife`,
  // which implies Rollup's `inlineDynamicImports` — measured with the same
  // probe: an `await import()` inside the worker was inlined into the single
  // worker entry rather than emitted as a chunk. So today the worker build
  // emits exactly one JavaScript file per worker entry, and `chunkFileNames`
  // is the route for the day a lane opts into `format: 'es'` to split inside a
  // worker. That flip is a runtime contract (module workers need
  // `new Worker(url, { type: 'module' })`, which Vite writes automatically for
  // the `?worker` import form) and a browser-support decision, so it belongs
  // to the lane that writes the worker, not to this routing policy. Both
  // routes are in place and gated either way.
  worker: {
    // A worker graph that reaches a reviewed photo worker must not build its own unreferenced IIFE copy of it.
    plugins: () => [stripShaderComments(), exportJpegEncoderPlugin(), sharedCodecWorkersInWorkerPass(resolve(import.meta.dirname)), libheifFromPageChunk(), compositorPageOnlyInWorkerPass(), sharedLazyWasmWorkerPlugin(resolve(import.meta.dirname), sharedLazyWasmState), buildCache(import.meta.dirname)],
    rollupOptions: {
      output: {
        // Worker builds use a separate Rollup pass, so they must independently
        // exclude application source from their hidden sourcemaps.
        sourcemapExcludeSources: true,
        // Vite's separate worker pass does not infer this from IIFE output.
        // Keep optional codec imports inside the one on-demand worker asset.
        inlineDynamicImports: true,
        entryFileNames: workerEntryFileName,
        chunkFileNames: workerOutputFileName('chunk'),
        assetFileNames: workerOutputFileName('asset'),
      },
    },
  },
  plugins: [localIsolation(hostedBuild), stripShaderComments(), exportJpegEncoderPlugin(), libheifGluePlugin(), sharedLazyWasmPagePlugin(resolve(import.meta.dirname), sharedLazyWasmState), sharedCodecWorkers(resolve(import.meta.dirname)), react(), offlinePreloadPlugin(), cspMetaInjection(), hostedArtifactBoundary(), hostedArtifactPostBuild(), minifyLiteRtRuntime(), buildCache(import.meta.dirname), ...workerBuildGate(WORKER_BUILDS_AT_ONCE), ...(localAiCompanionEnabled ? [localAiCompanionPlugin()] : [])],
  resolve: {
    alias: [
      AG_PSD_SOURCE_ALIAS,
      PAKO_CODEC_ALIAS,
      { find: '@', replacement: decodeURIComponent(new URL('./src', import.meta.url).pathname) },
    ],
  },
  };
});
