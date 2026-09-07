import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { defineConfig } from 'vite';
import { deriveCacheVersion, rewriteServiceWorkerVersion, standalonePrecachePaths } from './scripts/sw-build';
import {
  isAgentRunOnDemandChunkName,
  isEagerReachable,
  isLutPickerOnDemandChunkName,
  isPixelProvenanceOnDemandChunkName,
  isPerformanceOnDemandChunkName,
  isCullOnDemandChunkName,
  isCreativeStudioOnDemandChunkName,
  isLocalSegmentationOnDemandChunkName,
  isProjectMissionOnDemandChunkName,
  designerTeamOnDemandChunkRoot,
  agentExperienceOnDemandChunkRoot,
  agentLookOnDemandChunkRoot,
  editorCoachOnDemandChunkRoot,
  wholeLayerFiltersOnDemandChunkRoot,
  projectAutomationOnDemandChunkRoot,
  agentProviderOnDemandChunkRoot,
} from './scripts/chunk-policy';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from './src/lib/security/cspPolicy';
import { localAiCompanionPlugin } from './scripts/local-ai-companion-plugin';
import { resolveAgentRunBuildFlags } from './scripts/agent-run-build-flags';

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
const hostedServiceWorkerKillSwitch = `/* GIMPSHOP_HOSTED_KILL_SWITCH
 * This production artifact replaces any historical offline worker. It owns no
 * fetches: activation clears GIMPshop caches, unregisters, and reloads clients
 * onto the network-only hosted admission boundary.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('gimpshop-')).map((key) => caches.delete(key)));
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
    closeBundle() {
      const dist = resolve(import.meta.dirname, buildOutDir);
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
      // Non-hosted (standalone/PWA) build: stamp the offline worker's cache
      // name with a build-derived version so every deploy ships byte-different
      // worker source and the browser actually re-installs it. public/sw.js is
      // copied verbatim into dist by Vite, so we rewrite the emitted copy.
      const swPath = resolve(dist, 'sw.js');
      const source = readFileSync(swPath, 'utf8');
      writeFileSync(swPath, rewriteServiceWorkerVersion(source, deriveCacheVersion(buildSha)), 'utf8');

      // Emit the install-time precache list. The worker warms these into
      // Cache Storage on install so a client that goes offline after a deploy
      // still resolves the brand-new hashed chunks referenced by index.html.
      // Sourcemaps are 'hidden' (never fetched at runtime), so precaching them
      // would only bloat the install — list every asset except the .map files.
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
        lut: emittedFiles(resolve(dist, 'lut-lazy')),
        provenance: emittedFiles(resolve(dist, 'provenance-lazy')),
        performance: emittedFiles(resolve(dist, 'performance-lazy')),
        cull: emittedFiles(resolve(dist, 'cull-lazy')),
        historyRecorder: emittedFiles(resolve(dist, 'history-recorder-lazy')),
        creativeStudio: emittedFiles(resolve(dist, 'creative-studio-lazy')),
        segmentation: emittedFiles(resolve(dist, 'segmentation-lazy')),
        projectMission: emittedFiles(resolve(dist, 'project-mission-lazy')),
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
        agentProvider: emittedFiles(resolve(dist, 'agent-provider-lazy')),
      };
      writeFileSync(
        resolve(dist, 'precache-manifest.json'),
        standalonePrecachePaths(assetPaths, liteRtWasmPaths, agentRunPaths, optionalRoots),
        'utf8',
      );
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
  readonly path: `src/${string}`;
}

// Single source of truth for every production-source path that manualChunks
// binds. The bundle-budget check imports this registry and proves each pin is
// still live, so a move cannot silently void a chunk assignment.
export const MANUAL_CHUNK_SOURCE_PINS = [
  // Core Library maintenance remains install-precached for first-use offline
  // save/delete/reconciliation. Its async boundary defers parsing on empty Hub
  // boot; this is not an on-demand network family or a precache byte eviction.
  { chunk: 'library-maintenance', match: 'exact', path: 'src/lib/library/libraryMaintenance.ts' },
  // The approved-mask authority graph, evicted from boot when `CanvasView`
  // stopped importing it eagerly. It stays install-precached in `assets/` —
  // this is a boot-parse eviction, not an on-demand network family, and the
  // local mask capability must keep working offline.
  //
  // The pin exists for the NAME, not the routing: unpinned, Rollup emitted the
  // store pair as `assets/localSegmentationAcceptedStore-*.js`, and
  // `check-segmentation-lazy-boundary.ts` rightly reds on any `assets/` chunk
  // whose file name says "local segmentation" — the playbook's "a chunk name is
  // a product contract, not a substring heuristic". Naming the whole graph once
  // also spends one chunk of framing instead of two.
  { chunk: 'approved-mask-authority', match: 'exact', path: 'src/lib/automation/spatial/approvedMaskAuthority.ts' },
  { chunk: 'approved-mask-authority', match: 'exact', path: 'src/lib/automation/spatial/spatialMaskStore.ts' },
  { chunk: 'approved-mask-authority', match: 'exact', path: 'src/lib/automation/spatial/localSegmentationAcceptedStore.ts' },
  // ── cr-precache-evict (2026-09-05, north-star §11.38) ──────────────────────
  // Two install-precache evictions, kept as ONE contiguous block at the head of
  // the list because `manualChunkForPinnedSource` returns the FIRST match: these
  // are all exact pins for paths no other pin names, so their position cannot
  // shadow anything below, and holding them together keeps a concurrent lane's
  // added pin from interleaving with them.
  //
  // (A) `project-automation` — the workspace `AutomationWorkspaceHost` already
  // fetches with `lazy(() => import(...))`, plus the three treatment surfaces
  // exclusively inside its graph.
  //
  // Exact paths, one line per module, and NOT a `src/ui/automation/` prefix
  // rule: that directory also holds the Agent Run workspace (pinned to
  // `agent-run` below), the Jobs surfaces and the shared automation panels,
  // none of which move.
  //
  // The list is 35 modules, not the 6 doors, and that is the whole-layer-filters
  // lesson repeated: MEASURED on this lane's first build, pinning only the six
  // workspace entry modules moved 63.48 kB and left the other 38 members of the
  // one baseline `assets/ProjectAutomationWorkspace-*.js` chunk behind in
  // install precache. Rollup does not follow a manual chunk's exclusive
  // dependencies into it; the pin list has to name them.
  //
  // Nine members of that baseline chunk are deliberately NOT pinned, because a
  // module a precached consumer statically imports must stay precached or the
  // static-import boundary reds: `referenceImages/types.ts` and
  // `referenceImages/encodedImage.ts` (the `referenceImages/` barrel and its
  // database), `image/encodedDimensions.ts` (`spatial/regionSuggestionPreview`),
  // `provider/localPlanningFailure.ts` (five companions),
  // `project/projectVisualAnalysis.ts` (`projectAnalysisCompanion`),
  // `spatial/regionSuggestionText.ts` (`spatial/regionSuggestion` and its
  // companion), `project/memory/procedureSkillRetrieval.ts` (the `memory/`
  // barrel), and `projectMission/projectMissionModel.ts` +
  // `shared/BatchTreatmentJourney.tsx` (`ProjectMissionWorkspace`, which has
  // its own reserved root). They extract into `assets/` and stay warmed, which
  // is the honest answer for code with a precached fetcher.
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/ProjectAutomationWorkspace.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/FullProjectRequestWorkspace.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/OutcomeMemoryDisclosure.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/ProjectIntentCandidateReviewDialog.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/ProjectMissionWorkspaceBoundary.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/fullProjectRequestModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentPlanComparisonModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentPlanningModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentReviewSummary.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentReviewerDecisions.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentTreatmentHandoffReviewModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/projectMission/projectIntentTreatmentImportModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/aiTreatment/AiTreatmentPlanChangesCard.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/aiTreatment/aiTreatmentComposeIssues.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/aiTreatment/aiTreatmentPlanChanges.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/aiTreatment/aiTreatmentWorkspaceModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/localRegion/LocalRegionCleanupWorkspace.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/localRegion/LocalRegionSuggestionPanel.tsx' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/localRegion/localRegionCleanupModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/localRegion/regionSuggestionUiModel.ts' },
  { chunk: 'project-automation', match: 'exact', path: 'src/ui/automation/jobs/AdaptiveBatchWorkspace.tsx' },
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
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiSmoke.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiBrowser.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/openaiBrowserApiResult.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/visionGrid.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativeBrowserProviderAdmission.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativeBrowserProviderTurn.ts' },
  { chunk: 'agent-provider', match: 'exact', path: 'src/lib/automation/provider/creativePartnerBrowserTurn.ts' },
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
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/agentProjectRehearsal.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/RehearsalSheet.tsx' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/ui/panels/HistoryRecipeRecorderDialog.tsx' },
  { chunk: 'history-recipe-recorder', match: 'exact', path: 'src/lib/automation/recipe/historyRecipeRecorder.ts' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeTypes.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeValidation.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeStats.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeMarkdown.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeVariables.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeStorage.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipeSchemas.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/builtInRecipes.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/agentCommandSchema.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/agentCapabilities.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/agentPlaybook.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/designerLoopTaskPacks.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/llmToolManifest.' },
  { chunk: 'recipe-catalog', match: 'prefix', path: 'src/lib/automation/recipe/recipes.ts' },
  { chunk: 'lut-picker', match: 'exact', path: 'src/ui/panels/properties/lutImport.ts' },
  { chunk: 'lut-picker', match: 'exact', path: 'src/lib/pixelOps/lutCube.ts' },
  { chunk: 'pixel-provenance', match: 'exact', path: 'src/lib/pixelOps/pixelProvenance.ts' },
  { chunk: 'performance-hud', match: 'exact', path: 'src/ui/canvas/overlay/PerfHud.tsx' },
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/srgbProfile.ts' },
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/tiff.ts' },
  { chunk: 'flat-export-writers', match: 'exact', path: 'src/lib/export/tiff16.ts' },
  // The 22 whole-layer CPU filters, bound to the first-use `whole-layer-filters`
  // root. These pins MUST stay above the `src/lib/pixelOps/` prefix pin below:
  // `manualChunkForPinnedSource` returns the FIRST match, so the prefix would
  // otherwise keep pulling all 21 filter modules back into the
  // install-precached chunk while the registry alone moved out, splitting one
  // load-together graph across two chunks and two budgets.
  //
  // The list is exact-path and one line per module rather than a
  // `src/lib/pixelOps/` sub-prefix, for the reason the Creative Studio comment
  // gives: the directory also holds `exposureFusion`, `focusStack`,
  // `imagePyramid` (Layer > Merge, reached from CanvasView's own
  // `await import()` — not through the registry, so NOT first-use-equivalent
  // and NOT moved), `lutCube` and `pixelProvenance` (pinned to their own roots
  // above), and `lut3d`. A prefix rule would take those with it.
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts' },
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
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/pixelArt.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/pixelSort.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/retinex.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/slic.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/stipple.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/totalVariation.ts' },
  { chunk: 'whole-layer-filters', match: 'exact', path: 'src/lib/pixelOps/xdog.ts' },
  { chunk: 'whole-layer-pixel-ops', match: 'prefix', path: 'src/lib/pixelOps/' },
  { chunk: 'cull-mode', match: 'exact', path: 'src/ui/projects/CullMode.tsx' },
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
  { chunk: 'creative-studio-root', match: 'exact', path: 'src/ui/creativeStudio/CreativeStudioRoot.tsx' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifacts.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/automationRuntime/creativeStudioArtifactController.ts' },
  { chunk: 'creative-studio-artifacts', match: 'exact', path: 'src/automationRuntime/creativeStudioAgentRunHandoff.ts' },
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
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/EditorGuardLine.tsx' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/EditorGuardLine.copy.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCommit.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore.ts' },
  { chunk: 'editor-coach', match: 'exact', path: 'src/ui/canvas/editor-coach-lazy/editorGuardTypes.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/automation/localRegion/LocalSegmentationMaskPanel.tsx' },
  { chunk: 'local-segmentation', match: 'exact', path: 'src/lib/automation/spatial/localSegmentation.ts' },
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
  { chunk: 'pixel-provenance-inspector', match: 'exact', path: 'src/ui/canvas/overlay/PixelProvenanceInspector.tsx' },
  // AX29: GoalComposer reaches this provider-free planning and reversible
  // preview surface only through its settled-goal dynamic import. Exact pins
  // must precede the generic agentRun prefix below.
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/ghost/agentGhostPlan.ts' },
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/ghost/agentGhostStage.ts' },
  { chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts' },
  { chunk: 'agent-learn', match: 'exact', path: 'src/ui/automation/agentRun/ghost/AgentGhostStoryboard.tsx' },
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
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts' },
  { chunk: 'agent-review', match: 'exact', path: 'src/ui/canvas/agent/agentDisplayedTransientFrameInspection.ts' },
  // CR6: the Look feature behind the reserved `agent-look` root (north-star
  // §11 item 8; `.codex/cr6-marks-on-the-photo.md` §6). Only a human Look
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
  { chunk: 'agent-look', match: 'exact', path: 'src/ui/automation/agentRun/look/AgentLookController.tsx' },
  { chunk: 'agent-look', match: 'exact', path: 'src/ui/automation/agentRun/look/agentLookCopy.ts' },
  { chunk: 'agent-look', match: 'exact', path: 'src/ui/automation/agentRun/look/AgentLookFindings.tsx' },
  { chunk: 'agent-look', match: 'exact', path: 'src/lib/automation/agent/agentLookFinding.ts' },
  { chunk: 'agent-look', match: 'exact', path: 'src/lib/automation/agent/execution/agentLookExecution.ts' },
  // Creative Continuity (2026-09-06): checked canvas sessions and project
  // preparation are optional Agent work. Name the exclusive runtime/Library
  // dependencies explicitly because onlyExplicitManualChunks does not absorb
  // a caller's graph. Project UI exacts precede the broad workspace prefix.
  // Assignment cleanup and synchronous Jobs wire parsing stay in precached
  // seams; they must never acquire a static dependency on these optional roots.
  { chunk: 'agent-run', match: 'exact', path: 'src/automationRuntime/creativeSessionCoordinator.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/automationRuntime/creativePlannerCoordinator.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativeSessionCanvasHost.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerCandidateAdapter.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/ui/canvas/agent/creativePartnerNativeProof.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/engine/gl/creativePartnerTileReadback.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/agentProviderTurn.ts' },
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/library/creativeExampleDb.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesRehearsalBinding.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesReview.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesDecision.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesMeasurements.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesAdaptation.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/lib/automation/agent/project/projectSeriesIntent.ts' },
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
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/ProjectSeriesContinuationPanel.tsx' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesContinuation.ts' },
  { chunk: 'agent-project', match: 'exact', path: 'src/ui/automation/agentRun/project/projectSeriesContinuationCopy.ts' },
  // Creative Partner keeps optional assignment work out of the editor boot
  // graph. Series is an independently opened project surface and must precede
  // the broader assignment prefix (manual chunk pins are first-match wins).
  { chunk: 'agent-project', match: 'prefix', path: 'src/lib/automation/agent/creativePartner/series/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/creativePartner/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/automationRuntime/creativePartner/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/partner/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/creative/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/creativePlanner/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/agentRun/' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/agentColorDifference' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionCoverageCompute' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentImageInspectionSample' },
  // CR7c — the inverted inspection twin. cr7's first lane landed the module with
  // no consumer and no pin, because the two cannot be separated: the budget gate
  // fails a dead pin, and an unpinned member of this directory forms its own
  // chunk off the eager CanvasView importer. CR7c's `readCircleItInspectionPair`
  // is that consumer, reached by `await import()` like its two neighbours, so
  // the pin and the reachability arrive together.
  { chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionInspectionPair' },
  { chunk: 'agent-run', match: 'prefix', path: 'src/lib/automation/agent/agentCheckpointDiff' },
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
  { chunk: 'agent-run', match: 'exact', path: 'src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts' },
  // AX5: the whole `agentBrief*` sibling family (record, inbox, pump, copy —
  // and any later Round-3 sibling) binds to the `agent-brief` root AX3
  // reserved, so a first UI import can never mint an install-precached
  // `assets/` chunk. AX3 could not write this pin itself: the budget gate
  // fails a dead pin, and these files did not exist until this lane.
  { chunk: 'agent-brief', match: 'prefix', path: 'src/lib/automation/agent/brief/agentBrief' },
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
  { chunk: 'agent-learn', match: 'exact', path: 'src/ui/automation/reviewedProcedure/ProcedureProvenanceCard.tsx' },
  { chunk: 'editor-core', match: 'exact', path: 'src/lib/shell/keymap.ts' },
] as const satisfies readonly ManualChunkSourcePin[];

export function manualChunkForPinnedSource(id: string): string | undefined {
  for (const pin of MANUAL_CHUNK_SOURCE_PINS) {
    const sourceId = `/${pin.path}`;
    if (pin.match === 'exact' ? id.endsWith(sourceId) : id.includes(sourceId)) return pin.chunk;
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
 * `scripts/chunk-policy.ts` with no arm here silently emits into `assets/`,
 * where it joins the install precache — the exact silent landing the
 * reservations exist to stop. `scripts/vite.config.chunk-policy.test.ts` walks
 * every reserved name through this function.
 *
 * Fail-closed throughout: an unreviewed name matches nothing and falls through
 * to `assets/`, where the existing precache and boot guards see it.
 */
export function emittedChunkFileName(chunkName: string): string {
  const isAgentRunChunk = isAgentRunOnDemandChunkName(chunkName);
  const isLutPickerChunk = isLutPickerOnDemandChunkName(chunkName);
  const isPixelProvenanceChunk = isPixelProvenanceOnDemandChunkName(chunkName);
  const isPerformanceChunk = isPerformanceOnDemandChunkName(chunkName);
  const isCullChunk = isCullOnDemandChunkName(chunkName);
  const isCreativeStudioChunk = isCreativeStudioOnDemandChunkName(chunkName);
  const isLocalSegmentationChunk = isLocalSegmentationOnDemandChunkName(chunkName);
  const isProjectMissionChunk = isProjectMissionOnDemandChunkName(chunkName);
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
  // Canvas Reply (north star §11 item 8). Reserved with their dispatch arms in
  // the SAME commit as the registry entries, deliberately: AX3 reserved
  // `agent-project`/`agent-review` with a registry entry and a gate entry but
  // no arm here, so a pinned module would have fallen through to an
  // install-precached `assets/` chunk — the silent landing the reservation
  // exists to stop. Inert until a lane's exact source pin names the chunk.
  const agentLookRoot = agentLookOnDemandChunkRoot(chunkName);
  if (agentLookRoot) return `${agentLookRoot}/[name]-[hash].js`;
  const editorCoachRoot = editorCoachOnDemandChunkRoot(chunkName);
  if (editorCoachRoot) return `${editorCoachRoot}/[name]-[hash].js`;
  // The whole-layer CPU filters. `whole-layer-pixel-ops` deliberately has NO
  // arm here and keeps falling through to `assets/`: it still carries the
  // Layer > Merge float-pyramid trio, which must stay install-precached so a
  // cold offline merge works.
  const wholeLayerFiltersRoot = wholeLayerFiltersOnDemandChunkRoot(chunkName);
  if (wholeLayerFiltersRoot) return `${wholeLayerFiltersRoot}/[name]-[hash].js`;
  // cr-precache-evict (2026-09-05). `project-mission` keeps its own arm below
  // and its own root: these two names are near-neighbours on purpose and share
  // no prefix rule, because `check-project-mission-boundary.ts` requires
  // exactly one chunk under `project-mission-lazy/`.
  const projectAutomationRoot = projectAutomationOnDemandChunkRoot(chunkName);
  if (projectAutomationRoot) return `${projectAutomationRoot}/[name]-[hash].js`;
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
                : isProjectMissionChunk
                  ? 'project-mission-lazy/[name]-[hash].js'
                  : chunkName === 'history-recipe-recorder'
                    ? 'history-recorder-lazy/[name]-[hash].js'
                    : 'assets/[name]-[hash].js';
}

export default defineConfig(({ command }) => {
  const agentRunFlags = resolveAgentRunBuildFlags(command, process.env);
  // One reachability memo per build (see scripts/chunk-policy.ts).
  const chunkPolicyCache = new Map<string, boolean>();
  return {
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_SHA__: JSON.stringify(buildSha),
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
  },
  server: {
    ...(localAiCompanionEnabled ? { host: '127.0.0.1' } : {}),
    // Honor a PORT override (used by container/preview tooling); default to 5173.
    port: process.env.PORT ? Number(process.env.PORT) : 5173,
  },
  preview: {
    port: process.env.PORT ? Number(process.env.PORT) : 4173,
  },
  build: {
    outDir: buildOutDir,
    chunkSizeWarningLimit: 900,
    // Emit sourcemaps but keep them out of the shipped JS (no sourceMappingURL
    // comment): production stacks stay symbolicatable from the .map files
    // without exposing sources to every visitor.
    sourcemap: 'hidden',
    rollupOptions: {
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
        chunkFileNames: (chunk) => emittedChunkFileName(chunk.name),
        // Peel the heavy, downstream-only libraries (Radix primitives, the
        // icon set) into their own long-lived cache chunks so app edits don't
        // bust them. React and the rest stay in `vendor` — splitting React out
        // too creates a vendor<->react import cycle for no caching win. PSD
        // parsing stays isolated so its on-demand import does not inflate startup.
        manualChunks(id, { getModuleInfo }) {
          // The History recorder is optional editor tooling; retaining its
          // stable root keeps it out of install precache without coupling it
          // to the Agent Run capability surface.
          if (manualChunkForPinnedSource(id) === 'history-recipe-recorder') return 'history-recipe-recorder';
          // ONE chunk for the recipe catalog.
          //
          // IMP55 split the 3,123-line `recipes.ts` into modules named for what
          // they hold. Rollup then emitted five extra install-precached chunks
          // for the same code. Naming them back into one unit takes the build
          // from 66 chunks to 62 at the same total bytes (1117.13 -> 1117.10 kB
          // gzip, i.e. the byte cost of the split is NOT per-chunk overhead —
          // measured, not assumed). It is kept for the request count and because
          // the catalog really is one first-use unit: a menu action that touches
          // any of it pulls most of it. The source split is for people; the chunk
          // boundary is for the network, and they do not have to agree.
          if (manualChunkForPinnedSource(id) === 'recipe-catalog') return 'recipe-catalog';
          // A LUT asset can be restored and rendered entirely by the regular
          // offline engine. Only parsing a newly person-selected `.cube` file
          // is optional, so this exact module gets a stable first-use root.
          if (manualChunkForPinnedSource(id) === 'lut-picker') return 'lut-picker';
          if (manualChunkForPinnedSource(id) === 'performance-hud') return 'performance-hud';
          // The ICC-tagged flat-export writers are one first-use unit.
          // `srgbProfile.ts` exists only to tag these writers' output (its own
          // header names TIFF tag 34675 and PDF `/ICCBased`), `tiff16.ts`
          // statically imports `tiff.ts`, and `encode.ts` awaits the writer and
          // then the profile back to back for a single export. Rollup was
          // emitting four install-precached chunks for that one action.
          if (manualChunkForPinnedSource(id) === 'flat-export-writers') return 'flat-export-writers';
          // TWO first-use chunks for the heavy CPU pixel algorithms, split by
          // where their bytes are charged rather than by what they compute.
          //
          // Every module in both is a pure pixel function reachable only after
          // a person (or a recipe) picks a menu command. None of it runs before
          // first paint, and none of it is needed to open a document.
          //
          //  • `whole-layer-filters` — the 22 filters behind Image > Filters
          //    and the 21 pixel-op modules only they import, reached through
          //    the single memoised `await import()` in
          //    `pixelOps/wholeLayerFilterActions.ts`. It emits to
          //    `whole-layer-filters-lazy/` (scripts/chunk-policy.ts) and is
          //    therefore EXCLUDED from install precache and charged to the
          //    non-Agent on-demand aggregate. Until 2026-09-03 these bytes had
          //    a first-use import but no first-use route, so they were still
          //    warmed into every install — the split moves install cost to
          //    first-use fetch cost; it does not shrink anything.
          //  • `whole-layer-pixel-ops` — Layer > Merge's two float-pyramid
          //    modes. It keeps NO on-demand route and stays under
          //    `dist/assets/`, install-precached, so a merge still works on a
          //    cold offline open.
          //
          // Merge stayed one chunk because Rollup was otherwise splitting it
          // across three install-precached chunks — exposureFusion (0.43 kB)
          // and focusStack (0.48 kB) are awaited from the two arms of the SAME
          // ternary at CanvasView's merge call site and both import the shared
          // pyramid (1.92 kB), so three chunk framings were being paid for
          // bytes that are never loaded apart. Both lists are exact-path, like
          // the reviewed roots above, for the reason the Creative Studio
          // comment gives: an unnamed sibling silently mints its own precached
          // chunk instead of joining one of these.
          //
          // Order matters here exactly as it does in the pin list: the filters
          // are tested first, because the `src/lib/pixelOps/` prefix pin below
          // them would otherwise claim all 21 filter modules.
          // ── cr-precache-evict (2026-09-05, north-star §11.38) ─────────────
          // The two eviction arms, kept together with their pins at the head of
          // the pin list. cr6 proved these arms are load-bearing and invisible
          // to the four registration files: `agent-look` was reserved
          // everywhere and its first pinned module still landed in
          // install-precached `assets/`, because nothing here returned the
          // name. `scripts/vite.config.chunk-policy.test.ts` reads this file as
          // text and requires an arm for every reserved name that carries an
          // exact pin, so a pin without an arm is now a red test rather than a
          // silent 100 kB.
          if (manualChunkForPinnedSource(id) === 'project-automation') return 'project-automation';
          if (manualChunkForPinnedSource(id) === 'agent-provider') return 'agent-provider';
          if (manualChunkForPinnedSource(id) === 'library-maintenance') return 'library-maintenance';
          if (manualChunkForPinnedSource(id) === 'approved-mask-authority') return 'approved-mask-authority';
          if (manualChunkForPinnedSource(id) === 'whole-layer-filters') return 'whole-layer-filters';
          if (manualChunkForPinnedSource(id) === 'whole-layer-pixel-ops') return 'whole-layer-pixel-ops';
          if (manualChunkForPinnedSource(id) === 'cull-mode') return 'cull-mode';
          // Designer Team DT7. The delivery matrix is explicit first-use work
          // reached only after a person has chosen a direction, and it pulls the
          // V2 compiler and the evaluator registry behind it. DT0 reserved
          // `design-delivery` for exactly this; naming the modules exact-path
          // (the same discipline as the Creative Studio roots above) means the
          // day a UI surface imports them the bytes land in the reserved root
          // instead of silently minting an install-precached `assets/` chunk.
          if (manualChunkForPinnedSource(id) === 'design-delivery') return 'design-delivery';
          // Agent Experience AX5. The brief record, inbox, pump, and copy are
          // explicit first-use work reached only from an Agent Run handoff
          // gesture; the reserved `agent-brief` root (chunk-policy.ts) keeps
          // them out of install precache and charged to the Agent fence.
          if (manualChunkForPinnedSource(id) === 'agent-brief') return 'agent-brief';
          // Agent Experience AX30. The edit critic is explicit first-use work
          // reached only from the Agent Run review surface once its badge
          // wiring lands; the reserved `agent-learn` root (chunk-policy.ts)
          // keeps it out of install precache and charged to the Agent fence.
          // Inert while the module ships unmounted — and measured to matter:
          // without it, a static boot-graph import of the critic passed every
          // byte gate green while reaching install precache.
          if (manualChunkForPinnedSource(id) === 'agent-learn') return 'agent-learn';
          // Agent Experience AX3 reserved four roots; `agent-brief` and
          // `agent-learn` got their dispatch above when AX5 and AX30 wrote the
          // first pin into each. These two had the root and the gate entry but
          // no dispatch arm, so a pinned module would have fallen through to an
          // install-precached `assets/` chunk — the exact silent landing AX3's
          // reservation exists to stop, and the one AX30 measured going green
          // while reaching precache. Landed ahead of the lanes that need them
          // (`agent-project`: AX17's fan-out and AX19/AX20's job surfaces;
          // `agent-review`: the deferred decision and critic-badge wiring) so
          // the routing is in place before the first pin, not after. Inert
          // until a pin matches: `manualChunkForPinnedSource` returns null for
          // every source while no `MANUAL_CHUNK_SOURCE_PINS` entry names these
          // chunks, and a pin naming a path that does not exist fails
          // `evaluateSourcePathPinExistence`, so the pins land with their lanes.
          if (manualChunkForPinnedSource(id) === 'agent-project') return 'agent-project';
          if (manualChunkForPinnedSource(id) === 'agent-review') return 'agent-review';
          // CR6. `agent-look` was reserved in chunk-policy.ts, sw-build.ts,
          // check-bundle-budget.ts and the emitted-root map, but had no
          // dispatch arm here — so the first pinned module fell straight
          // through to an install-precached `assets/` chunk, exactly the AX3
          // failure the comment above describes. Nothing caught it: the fourth
          // registration test walks chunk NAME → emitted root, and this arm is
          // the step before it, source → chunk name. Measured on the first
          // build of this lane. `editor-coach` (cr8) still has no arm.
          if (manualChunkForPinnedSource(id) === 'agent-look') return 'agent-look';
          if (manualChunkForPinnedSource(id) === 'editor-coach') return 'editor-coach';
          // `src/lib/export/pdfProduction.ts` deliberately stays OUT of that
          // list: `pdf.ts` imports it statically, so naming it here would make
          // the ordinary PDF export path reach into a boot-forbidden on-demand
          // root. It is ~2 kB of pure geometry and belongs with the writers.
          // Creative Studio is explicit first-use work. Keep both reviewed
          // roots exact: future similarly named modules remain install-cached
          // until their source and authority boundary is reviewed.
          if (manualChunkForPinnedSource(id) === 'creative-studio-root') return 'creative-studio-root';
          // The last three registry entries were reachable ONLY from the main
          // artifact modules and previously escaped into install precache.
          if (manualChunkForPinnedSource(id) === 'creative-studio-artifacts') return 'creative-studio-artifacts';
          // Exact reviewed entry modules only: a filename/path substring would
          // let a future canvas graph escape install caching without review.
          if (manualChunkForPinnedSource(id) === 'local-segmentation') return 'local-segmentation';
          // Pixel provenance is a rare explicit View inspector. Its readback
          // placement already uses dynamic imports; stable roots keep the
          // inspector and evaluator out of every install until first use.
          if (manualChunkForPinnedSource(id) === 'pixel-provenance') return 'pixel-provenance';
          if (manualChunkForPinnedSource(id) === 'pixel-provenance-inspector') return 'pixel-provenance-inspector';
          // Keep Agent Run's UI entrypoints in an on-demand segment. Their
          // transitive implementation graph remains owned by Rollup so shared
          // editor/runtime modules retain their existing cache chunks.
          // The whole `Agent*` family in this directory is reachable only from
          // AgentRunWorkspace (verified at IMP24 integration: every importer of
          // AgentCapabilityBrowser, AgentOperationPolicyEditor,
          // AgentConversationThread, and AgentOutputWorkspace is the workspace
          // itself). Matching the family — not just the `AgentRun` prefix —
          // keeps a newly-deferred sibling inside the on-demand segment instead
          // of silently minting a precached chunk, which is exactly what lane
          // C's deferrals did before this widening.
          // NOT LocalAgentRunShortcut: it is a ~1 kB top-bar button with no
          // agent imports, rendered whenever the Project Hub is closed. Putting
          // it in this chunk made opening ANY document download the entire
          // 202 kB on-demand segment — the exact cost ADR 0024 exists to avoid
          // (found by the shipped-artifact suite at IMP24 integration). Only
          // modules that are genuinely reachable solely from the workspace
          // belong here.
          // The additional agent-run prefixes cover checkpoint-only math,
          // sampling, and heatmap modules reached solely on Agent Run traffic.
          if (manualChunkForPinnedSource(id) === 'agent-run') return 'agent-run';
          if (manualChunkForPinnedSource(id) === 'agent-run-contracts') return 'agent-run-contracts';
          // The shared keymap is the entry point for stable editor state and
          // shortcut infrastructure. Keep that eager core in its own cache chunk
          // so ordinary AppShell changes do not push the main entry over budget.
          if (manualChunkForPinnedSource(id) === 'editor-core') return 'editor-core';
          // LiteRT's JS runtime is reachable only through the exact reviewed
          // local segmentation runtime above; model and WASM retain their
          // separately reviewed first-use paths.
          if (id.includes('node_modules/@litertjs/')) return 'litert-runtime';
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('node_modules/ag-psd')
            || id.includes('node_modules/pako')
            || id.includes('node_modules/base64-js')
          ) return 'photoshop-vendor';
          // Isolate the Supabase SDK so the lazily-imported hosted access gate
          // keeps it out of the offline/PWA startup vendor chunk.
          if (hostedBuild && id.includes('@supabase')) return 'hosted-vendor';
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
          if (id.includes('lucide-react')) {
            return isEagerReachable(id, getModuleInfo, chunkPolicyCache) ? 'icons' : 'icons-lazy';
          }
          return 'vendor';
        },
      },
    },
  },
  plugins: [react(), cspMetaInjection(), hostedArtifactBoundary(), ...(localAiCompanionEnabled ? [localAiCompanionPlugin()] : [])],
  resolve: {
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
  };
});
