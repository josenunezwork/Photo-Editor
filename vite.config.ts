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

// Relative base so the same build runs from any static host: a GitHub Pages
// project site (https://user.github.io/gimpshop-web/), a root domain, or a
// local `vite preview`. The app is a single client-side page, so relative
// asset URLs resolve correctly regardless of the deploy path.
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
        chunkFileNames(chunk) {
          const isAgentRunChunk = isAgentRunOnDemandChunkName(chunk.name);
          const isLutPickerChunk = isLutPickerOnDemandChunkName(chunk.name);
          const isPixelProvenanceChunk = isPixelProvenanceOnDemandChunkName(chunk.name);
          const isPerformanceChunk = isPerformanceOnDemandChunkName(chunk.name);
          const isCullChunk = isCullOnDemandChunkName(chunk.name);
          const isCreativeStudioChunk = isCreativeStudioOnDemandChunkName(chunk.name);
          const isLocalSegmentationChunk = isLocalSegmentationOnDemandChunkName(chunk.name);
          const isProjectMissionChunk = isProjectMissionOnDemandChunkName(chunk.name);
          // Designer Team lanes each own a root so the bundle auditor can
          // attribute a move to a lane rather than to "the design work".
          const designerTeamRoot = designerTeamOnDemandChunkRoot(chunk.name);
          if (designerTeamRoot) return `${designerTeamRoot}/[name]-[hash].js`;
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
                      : chunk.name === 'history-recipe-recorder'
                        ? 'history-recorder-lazy/[name]-[hash].js'
                        : 'assets/[name]-[hash].js';
        },
        // Peel the heavy, downstream-only libraries (Radix primitives, the
        // icon set) into their own long-lived cache chunks so app edits don't
        // bust them. React and the rest stay in `vendor` — splitting React out
        // too creates a vendor<->react import cycle for no caching win. PSD
        // parsing stays isolated so its on-demand import does not inflate startup.
        manualChunks(id, { getModuleInfo }) {
          // The History recorder is optional editor tooling; retaining its
          // stable root keeps it out of install precache without coupling it
          // to the Agent Run capability surface.
          if (
            id.endsWith('/src/ui/panels/HistoryRecipeRecorderDialog.tsx')
            || id.endsWith('/src/lib/automation/recipe/historyRecipeRecorder.ts')
          ) return 'history-recipe-recorder';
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
          if (
            id.includes('/src/lib/automation/recipe/recipeTypes.')
            || id.includes('/src/lib/automation/recipe/recipeValidation.')
            || id.includes('/src/lib/automation/recipe/recipeStats.')
            || id.includes('/src/lib/automation/recipe/recipeMarkdown.')
            || id.includes('/src/lib/automation/recipe/recipeVariables.')
            || id.includes('/src/lib/automation/recipe/recipeStorage.')
            || id.includes('/src/lib/automation/recipe/recipeSchemas.')
            || id.includes('/src/lib/automation/recipe/builtInRecipes.')
            || id.includes('/src/lib/automation/recipe/agentCommandSchema.')
            || id.includes('/src/lib/automation/recipe/agentCapabilities.')
            || id.includes('/src/lib/automation/recipe/agentPlaybook.')
            || id.includes('/src/lib/automation/recipe/designerLoopTaskPacks.')
            || id.includes('/src/lib/automation/recipe/llmToolManifest.')
            || id.includes('/src/lib/automation/recipe/recipes.ts')
          ) return 'recipe-catalog';
          // A LUT asset can be restored and rendered entirely by the regular
          // offline engine. Only parsing a newly person-selected `.cube` file
          // is optional, so this exact module gets a stable first-use root.
          if (id.endsWith('/src/ui/panels/properties/lutImport.ts') || id.endsWith('/src/lib/lutCube.ts')) return 'lut-picker';
          if (id.endsWith('/src/ui/canvas/PerfHud.tsx')) return 'performance-hud';
          // The ICC-tagged flat-export writers are one first-use unit.
          // `srgbProfile.ts` exists only to tag these writers' output (its own
          // header names TIFF tag 34675 and PDF `/ICCBased`), `tiff16.ts`
          // statically imports `tiff.ts`, and `encode.ts` awaits the writer and
          // then the profile back to back for a single export. Rollup was
          // emitting four install-precached chunks for that one action.
          if (
            id.endsWith('/src/lib/export/srgbProfile.ts')
            || id.endsWith('/src/lib/export/tiff.ts')
            || id.endsWith('/src/lib/export/tiff16.ts')
          ) return 'flat-export-writers';
          // ONE first-use chunk for the heavy CPU pixel algorithms.
          //
          // Every module below is a pure pixel function reachable only after a
          // person (or a recipe) picks a menu command: the 22 whole-layer
          // filters behind Image/Filters, and Layer > Merge's two float-pyramid
          // modes. None of it runs before first paint, and none of it is needed
          // to open a document.
          //
          // It is one chunk rather than several because Rollup was otherwise
          // splitting this single class across four install-precached chunks —
          // exposureFusion (0.43 kB) and focusStack (0.48 kB) are awaited from
          // the two arms of the SAME ternary at CanvasView's merge call site and
          // both import the shared pyramid (1.92 kB), so three chunk framings
          // were being paid for bytes that are never loaded apart. The list is
          // exact-path, like the reviewed roots above, for the reason the
          // Creative Studio comment gives: an unnamed sibling silently mints its
          // own precached chunk instead of joining this one.
          //
          // The chunk stays under `dist/assets/`, so it is install-precached and
          // every one of these commands still works offline on a cold first
          // open. What changed is only WHEN the bytes are parsed.
          if (
            id.endsWith('/src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts')
            || id.endsWith('/src/lib/clahe.ts')
            || id.endsWith('/src/lib/dehaze.ts')
            || id.endsWith('/src/lib/bilateral.ts')
            || id.endsWith('/src/lib/pixelSort.ts')
            || id.endsWith('/src/lib/floydSteinberg.ts')
            || id.endsWith('/src/lib/slic.ts')
            || id.endsWith('/src/lib/lowPoly.ts')
            || id.endsWith('/src/lib/xdog.ts')
            || id.endsWith('/src/lib/nlm.ts')
            || id.endsWith('/src/lib/retinex.ts')
            || id.endsWith('/src/lib/anisotropic.ts')
            || id.endsWith('/src/lib/stipple.ts')
            || id.endsWith('/src/lib/kuwahara.ts')
            || id.endsWith('/src/lib/halftoneCmyk.ts')
            || id.endsWith('/src/lib/canny.ts')
            || id.endsWith('/src/lib/normalMap.ts')
            || id.endsWith('/src/lib/totalVariation.ts')
            || id.endsWith('/src/lib/crosshatch.ts')
            || id.endsWith('/src/lib/median.ts')
            || id.endsWith('/src/lib/pixelArt.ts')
            || id.endsWith('/src/lib/equalize.ts')
            || id.endsWith('/src/lib/exposureFusion.ts')
            || id.endsWith('/src/lib/focusStack.ts')
            || id.endsWith('/src/lib/imagePyramid.ts')
          ) return 'whole-layer-pixel-ops';
          if (id.endsWith('/src/ui/projects/CullMode.tsx')) return 'cull-mode';
          // Designer Team DT7. The delivery matrix is explicit first-use work
          // reached only after a person has chosen a direction, and it pulls the
          // V2 compiler and the evaluator registry behind it. DT0 reserved
          // `design-delivery` for exactly this; naming the modules exact-path
          // (the same discipline as the Creative Studio roots above) means the
          // day a UI surface imports them the bytes land in the reserved root
          // instead of silently minting an install-precached `assets/` chunk.
          if (
            id.endsWith('/src/lib/automation/studio/delivery/index.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/deliverableCatalogue.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/reflowSpecV2.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/reflowV2.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/deliveryPlan.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/productionManifest.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/deliveryPublication.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/deliveryExport.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/svgHandoff.ts')
            || id.endsWith('/src/lib/automation/studio/delivery/tokensHandoff.ts')
          ) return 'design-delivery';
          // `src/lib/export/pdfProduction.ts` deliberately stays OUT of that
          // list: `pdf.ts` imports it statically, so naming it here would make
          // the ordinary PDF export path reach into a boot-forbidden on-demand
          // root. It is ~2 kB of pure geometry and belongs with the writers.
          // Creative Studio is explicit first-use work. Keep both reviewed
          // roots exact: future similarly named modules remain install-cached
          // until their source and authority boundary is reviewed.
          if (id.endsWith('/src/ui/creativeStudio/CreativeStudioRoot.tsx')) return 'creative-studio-root';
          if (
            id.endsWith('/src/ui/canvas/creativeStudioCanvasArtifacts.ts')
            || id.endsWith('/src/ui/canvas/creativeStudioCanvasArtifactHost.ts')
            || id.endsWith('/src/ui/canvas/creativeStudioCanvasExactWitness.ts')
            || id.endsWith('/src/ui/canvas/creativeStudioCanvasPublication.ts')
            || id.endsWith('/src/app/creativeStudioArtifactController.ts')
            || id.endsWith('/src/app/creativeStudioAgentRunHandoff.ts')
            || id.endsWith('/src/lib/automation/studio/contracts.ts')
            || id.endsWith('/src/lib/automation/studio/evidence.ts')
            || id.endsWith('/src/lib/automation/studio/presets.ts')
            || id.endsWith('/src/lib/automation/studio/coverCrop.ts')
            || id.endsWith('/src/lib/automation/studio/frameMapping.ts')
            || id.endsWith('/src/lib/automation/studio/materializationMapping.ts')
            || id.endsWith('/src/lib/automation/studio/prepareCandidate.ts')
            || id.endsWith('/src/lib/automation/studio/candidates/compiler.ts')
            || id.endsWith('/src/lib/automation/studio/candidates/render.ts')
            || id.endsWith('/src/lib/automation/studio/council/creativeCouncil.ts')
            // These three were reachable ONLY from the four modules above
            // (compiler.ts, prepareCandidate.ts, creativeCouncil.ts) and from
            // nothing else in the tree — but because the list is exact-path and
            // they were never named, Rollup gave them their own chunk under
            // `dist/assets/`, i.e. INSTALL-PRECACHED. Every visitor downloaded
            // 2.56 kB gzip of Creative Studio layout projection, preparation
            // limits, and set-distinctness scoring at install, for a surface
            // that is explicit first-use work by design. This is precisely the
            // "newly-deferred sibling silently minting a precached chunk"
            // failure the comment above warns about, so name them.
            || id.endsWith('/src/lib/automation/studio/layoutProjection.ts')
            || id.endsWith('/src/lib/automation/studio/preparationLimits.ts')
            || id.endsWith('/src/lib/automation/studio/candidates/distinctness.ts')
          ) return 'creative-studio-artifacts';
          // Exact reviewed entry modules only: a filename/path substring would
          // let a future canvas graph escape install caching without review.
          if (
            id.endsWith('/src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx')
            || id.endsWith('/src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx')
            || id.endsWith('/src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts')
            || id.endsWith('/src/ui/automation/LocalSegmentationMaskPanel.tsx')
            || id.endsWith('/src/lib/automation/spatial/localSegmentation.ts')
          ) return 'local-segmentation';
          // Pixel provenance is a rare explicit View inspector. Its readback
          // placement already uses dynamic imports; stable roots keep the
          // inspector and evaluator out of every install until first use.
          if (id.endsWith('/src/lib/pixelProvenance.ts')) return 'pixel-provenance';
          if (id.endsWith('/src/ui/canvas/PixelProvenanceInspector.tsx')) return 'pixel-provenance-inspector';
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
          if (
            id.includes('/src/ui/automation/Agent')
            || id.includes('/src/ui/automation/runWorkspace/')
            // ADR 0031: the CIEDE2000 module is reachable ONLY through
            // CanvasView's dynamic sampler import, and that import is awaited
            // only on checkpoint-diff traffic — which exists solely while an
            // Agent Run drives the canvas, when this on-demand segment is
            // already resident. Routing it here keeps the perceptual math out
            // of the install-precached set instead of minting a new precached
            // micro-chunk.
            || id.includes('/src/lib/automation/agent/agentColorDifference')
            // Same reasoning: selection-coverage grid sampling is reached only
            // through dynamic imports on agent-run traffic.
            || id.includes('/src/ui/canvas/agentSelectionCoverageCompute')
            // Same reasoning again (IMP43-47 integration): the inspection
            // sampling bounds and selection-mask loops are awaited only inside
            // CanvasView's agent inspection/checkpoint-diff callbacks, which
            // run solely on agent traffic. Routing the module here (instead of
            // letting it mint a precached micro-chunk) is what keeps the
            // B1+B2 union under the install-precache budget.
            || id.includes('/src/ui/canvas/agentImageInspectionSample')
            // And the checkpoint-diff store + heatmap encoder (this prefix
            // matches agentCheckpointDiff.ts AND agentCheckpointDiffImage.ts):
            // both are reached only through the same memoized dynamic import
            // as the sampler above, on checkpoint-diff traffic that exists
            // solely while an Agent Run drives the canvas.
            || id.includes('/src/lib/automation/agent/agentCheckpointDiff')
          ) return 'agent-run';
          // The shared keymap is the entry point for stable editor state and
          // shortcut infrastructure. Keep that eager core in its own cache chunk
          // so ordinary AppShell changes do not push the main entry over budget.
          if (id.endsWith('/src/lib/keymap.ts')) return 'editor-core';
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
