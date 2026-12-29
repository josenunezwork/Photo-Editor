// The fourth registration test (Canvas Reply, north star §11 item 8).
//
// Reserving a first-use root touches four files, and until now three of them
// had a test:
//
//   • `scripts/chunk-policy.test.ts`      — the exact-name registries and mappers.
//   • `scripts/sw-build.test.ts`          — the precache filter's own predicates.
//   • `scripts/check-bundle-budget.test.ts` — the gate's root and segment lists.
//
// Nothing covered the step BETWEEN them: `vite.config.ts`'s chunk-name →
// emitted-directory map, which is what actually turns a reserved name into a
// `*-lazy/` directory. That gap is not hypothetical. AX3 reserved four roots
// in every list before later lanes supplied source pins. The resolver test
// below now proves a source pin reaches its name, while this mapping test
// proves that name reaches the intended on-demand directory.
//
// So this file walks EVERY reserved chunk name through the real mapping
// function and requires the whole chain to agree: routed to its own root by
// `vite.config.ts`, filtered out of the install precache by `scripts/sw-build.ts`,
// charged to exactly one budget family, and banned from the boot preload list.
// A root registered in `chunk-policy.ts` but missing any one link fails here.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transformWithEsbuild } from 'vite';

import config, {
  MANUAL_CHUNK_SOURCE_PINS,
  emittedChunkFileName,
  hostedVendorChunkForModule,
  isBackgroundSource,
  manualChunkForPinnedSource,
  STABLE_SHARED_CHUNK_NAMES,
  sharedChunkFileName,
  type ManualChunkSourcePin,
} from '../vite.config';
import {
  AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
  AGENT_LEAF_SOURCE_PATHS,
  AGENT_PROJECT_CONTRACT_SOURCE_PATHS,
  AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS,
  AGENT_RUN_REPLAY_COMMON_SOURCE_PATHS,
  AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS,
  AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
  AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
  AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
  EDITOR_BOOT_COLOCATION_SOURCE_PATHS,
  EDITOR_FIRST_USE_SOURCE_PATHS,
  FORM_CONTROLS_SOURCE_PATHS,
  IMAGE_FILE_HEADER_SOURCE_PATHS,
  SHORTCUT_SHEET_SOURCE_PATHS,
  RENDERER_FIRST_USE_SOURCE_PATHS,
  AUTOMATION_RUNTIME_SOURCE_PATHS,
  BACKGROUND_FEATURE_SOURCE_PATHS,
  CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
  CULL_ON_DEMAND_CHUNK_NAMES,
  DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
  EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
  LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
  LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
  PERFORMANCE_ON_DEMAND_CHUNK_NAMES,
  PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
  PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
  WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
  WORKER_ON_DEMAND_OUTPUT_ROOT,
  WORKER_OUTPUT_FILE_KINDS,
  workerOutputFileName,
  workerEntryFileName,
} from './chunk-policy';
import {
  AGENT_ON_DEMAND_JS_ROOTS,
  BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  BOOT_FORBIDDEN_SOURCE_PREFIXES,
  NON_AGENT_ON_DEMAND_JS_ROOTS,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
} from './check-bundle-budget';
import { buildPrecacheManifest } from './sw-build';
import { offlineTier } from './offline-plan';

/**
 * Every chunk name any reviewed registry reserves, plus the one first-use
 * chunk that predates the registries and is still routed by a name literal in
 * `vite.config.ts`. Listing it here is the point: the mapping test must cover
 * the map as it is, not only the part of it that has a registry.
 */
const HISTORY_RECORDER_CHUNK_NAME = 'history-recipe-recorder';

/** Literal inventory: a removed production registry cannot remove a routing probe. */
const REVIEWED_WORKFLOW_CHUNK_NAMES = [
  'image-size-pack',
  'content-aware-scale',
  'export-dialog',
  'wand-select-host',
  'desktop-host',
  'photoshop',
  'photoshop-vendor',
  'gpu-paint',
  'automation-panel',
  'clear-history',
  'project-photo-conflict',
  'text-format',
  'color-comparison',
  'library-organization',
  'project-duplicates',
  'project-deliverables',
  'project-home',
  'project-families',
  'project-overview',
  'project-products',
  'selection-refinement',
  'mask-reuse',
  'gradient-ramp',
  'library-source-recovery',
  'export-comparison',
  'target-review',
  'guide-workflow',
  'layer-clipping',
  'blend-if-review',
  'library-snapshot-open',
  'export-size-set',
  'job-history',
  'saved-selection-reuse',
  'layer-grouping',
  'layer-naming',
  'effect-color-review',
  'vector-anchor-geometry',
  'shape-selection',
  'layer-style-selection',
  'palette-extraction',
  'cull-preview',
  'marketplace-batch',
  'document-close-review',
  'layer-photographic-merge',
  'effect-settings-reuse',
  'export-delivery-review',
  'history-return',
  'channel-mixer-review',
  'library-version-review',
  'saved-selection-management',
  'batch-export-review',
] as const;

const RESERVED_CHUNK_NAMES: readonly string[] = [
  'marketplace-color-difference',
  ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
  ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
  ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
  ...PERFORMANCE_ON_DEMAND_CHUNK_NAMES,
  ...CULL_ON_DEMAND_CHUNK_NAMES,
  ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
  ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
  ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
  ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
  ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
  ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
  ...REVIEWED_WORKFLOW_CHUNK_NAMES,
  ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
  ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
  ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
  HISTORY_RECORDER_CHUNK_NAME,
];

function expectRealFilesListedOnce(paths: readonly string[]): void {
  expect(paths.filter((path, index) => paths.indexOf(path) !== index)).toEqual([]);
  expect(paths.filter((path) => !existsSync(resolve(import.meta.dirname, '..', path)))).toEqual([]);
}

/** `agent-look` → `agent-look-lazy`, by way of the real Vite mapping. */
function emittedRootFor(chunkName: string): string {
  const pattern = emittedChunkFileName(chunkName);
  const [root, ...rest] = pattern.split('/');
  // The mapping's shape is part of the contract: one directory segment, then
  // Rollup's own name/hash placeholders. A root that hashed its directory
  // would break every path-segment predicate downstream.
  expect(rest.join('/')).toBe('[name]-[hash].js');
  return root;
}

const viteConfigSource = readFileSync(resolve(import.meta.dirname, '..', 'vite.config.ts'), 'utf8');

it.each([false, true])('emits engine probe worker imports only for agentic builds (%s)', async agentic => {
  const source = readFileSync(resolve(import.meta.dirname, '../src/ui/automation/agentRun/generalImage/generalImageConnection.ts'), 'utf8');
  const { code } = await transformWithEsbuild(source, 'generalImageConnection.ts', {
    define: { __AGENTIC_PROVIDERS__: JSON.stringify(agentic) },
  });
  expect(code.includes('./generalImageConnectionProbe')).toBe(agentic);
  if (agentic) expect(code).toContain('import("./generalImageConnectionProbe")');
});

it('keeps the Ask connection UI with the workspace and the engine host behind its own import', () => {
  const directory = '/src/ui/automation/agentRun/generalImage/';
  expect(manualChunkForPinnedSource(directory + 'GeneralImageConnectionStatus.tsx', 'agentic')).toBe('agent-run');
  expect(manualChunkForPinnedSource('/src/lib/automation/generalImage/money.ts', 'agentic')).toBe('agent-leaf');
  expect(manualChunkForPinnedSource(directory + 'GeneralImageTaskHost.tsx', 'agentic')).toBe('agent-image-task');
});

it('keeps the desktop SAM client in local-segmentation with its only importer, so no shared chunk imports it back', () => {
  const directory = '/src/ui/canvas/segmentation-lazy/';
  expect(manualChunkForPinnedSource(directory + 'desktopSamSelectionClient.ts', 'agentic')).toBe('local-segmentation');
  expect(manualChunkForPinnedSource(directory + 'SamSelectionHost.tsx', 'agentic')).toBe('local-segmentation');
});

it.each(['standalone', 'agentic'] as const)('loads local mark removal with its pixel helpers in the %s build', mode => {
  expect(manualChunkForPinnedSource('/src/lib/automation/agent/creativePartner/markRemovalPatch.ts', mode)).toBe('project-method');
});

/**
 * Roots whose emitted directory `vite.config.ts` does NOT enumerate for the
 * precache manifest builder. Enumeration is belt-and-braces — a directory the
 * builder never sees cannot reach the manifest either — but the AX3 comment in
 * `vite.config.ts` states the standard: enumerate the root so its exclusion is
 * *proven* by `standalonePrecachePaths`'s own tests rather than
 * accidental-by-omission. DT0's five roots shipped without it.
 *
 * This is an exact list so the gap stays visible and so a NEW reserved root
 * cannot join it silently. Closing it (enumerating the design roots) is a
 * Designer Team change, not a Canvas Reply one; shrink this literal then.
 */
const ROOTS_NOT_ENUMERATED_FOR_THE_PRECACHE_BUILDER = [
  'design-council-lazy',
  'design-delivery-lazy',
  'design-evaluators-lazy',
  'design-grammar-lazy',
  'design-substrate-lazy',
];

// These two members of RF1's frozen 132-source artifact serve provider turns.
// Keep the original source-map oracle while checking that
// no first-use family pin claims them in any mode.
const PLANNER_CONTRACT_SOURCES = BACKGROUND_FEATURE_SOURCE_PATHS['agent-provider'];
const PLANNER_TOOL_SOURCES = [
  'src/lib/automation/recipe/toolCatalog.ts',
  'src/lib/automation/recipe/toolCalls.ts',
] as const;

const SHARED_SOURCE_OVERRIDES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(AGENT_LEAF_SOURCE_PATHS.map(path => [path, 'agent-leaf'])),
  ...Object.fromEntries(AGENT_PROJECT_CONTRACT_SOURCE_PATHS.map(path => [path, 'agent-project'])),
  'src/lib/automation/provider/agentBrowserProviderTurn.ts': 'agent-provider',
  'src/lib/automation/provider/boundedJsonResponse.ts': 'agent-provider',
  'src/lib/automation/provider/geminiNodeTransport.ts': 'agent-provider',
  'src/lib/automation/provider/hostedAgentTurnLimits.ts': 'agent-provider',
  'src/lib/automation/provider/openaiNodeTransport.ts': 'agent-provider',
  'src/engine/ops/layerEffectCacheBudget.ts': 'worker-codec-core',
  'src/lib/automation/agent/trust/agentAuthorityProfile.ts': 'worker-codec-core',
  'src/lib/automation/core/canonicalJson.ts': 'worker-codec-core',
  'src/lib/automation/core/digest.ts': 'worker-codec-core',
  'src/lib/automation/core/exactData.ts': 'worker-codec-core',
  'src/lib/document/documentTabs.ts': 'worker-codec-core',
  'src/lib/homography.ts': 'worker-codec-core',
  'src/lib/image/documentColorSettings.ts': 'worker-codec-core',
  'src/lib/layer/layerQuad.ts': 'worker-codec-core',
  'src/lib/layer/layerTransform.ts': 'worker-codec-core',
  'src/lib/platform/indexedDb.ts': 'worker-codec-core',
  'src/lib/project/projectFileKinds.ts': 'worker-codec-core',
  'src/lib/retainedBufferBytes.ts': 'worker-codec-core',
  'src/model/EmbeddedSource.ts': 'worker-codec-core',
  'src/model/Layer.ts': 'worker-codec-core',
  'src/model/LutAsset.ts': 'worker-codec-core',
  'src/model/Selection.ts': 'worker-codec-core',
  'src/lib/automation/core/budgets.ts': 'worker-codec-core',
  'src/lib/automation/guards.ts': 'worker-codec-core',
  'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts': 'agent-preparation-shared',
};

describe('vite.config.ts chunk-name → emitted-root mapping', () => {
  it('keeps completed-command witness validation behind Agent first use', () => {
    const path = 'src/lib/automation/agent/execution/agentCommitWitness.ts';
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain(path);
    expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe('agent-run');
  });

  it('co-locates only the measured editor boot sources without widening the rule', () => {
    // No count: how much start-up may weigh is the bundle budget's to say, and a number here only failed the next landing.
    expect(new Set(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).size).toBe(EDITOR_BOOT_COLOCATION_SOURCE_PATHS.length);
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).toContain('src/lib/library/libraryNotifications.ts');
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).toContain('src/lib/library/projectPhotoHead.ts');
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain('src/ui/projects/projectDocumentLinkage.ts');
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain('src/ui/canvas/agent/agentCanvasEdgeOverlayGeometry.ts');
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain('src/ui/canvas/overlay/transientCanvasMarkPainters.ts');
    for (const path of EDITOR_BOOT_COLOCATION_SOURCE_PATHS) {
      expect(path.startsWith('src/')).toBe(true);
      expect(BOOT_FORBIDDEN_SOURCE_PREFIXES.some(prefix => path.startsWith(prefix))).toBe(false);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe(SHARED_SOURCE_OVERRIDES[path] ?? 'editor-core');
      }
    }
    expect(manualChunkForPinnedSource('/project/src/engine/CompositorExtra.ts')).toBeUndefined();
    expect(manualChunkForPinnedSource('/project/src/ui/layout/AppShell.tsx')).toBeUndefined();
    expect(manualChunkForPinnedSource('/project/node_modules/react/index.js')).toBeUndefined();
  });

  it('keeps synchronous tone and LUT publishing helpers with their editor store', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/lib/shell/toneAdjustmentEntry.ts', mode)).toBe('editor-core');
      expect(manualChunkForPinnedSource('/project/src/lib/layer/lutEffect.ts', mode)).toBe('editor-core');
      expect(manualChunkForPinnedSource('/project/src/lib/effect/untouchedEffect.ts', mode)).toBe('editor-core');
      expect(manualChunkForPinnedSource('/project/src/lib/text/textLinePlace.ts', mode)).toBe('editor-core');
      expect(manualChunkForPinnedSource('/project/src/lib/shell/canvasDraftUndo.ts', mode)).toBe('editor-core');
      for (const path of ['src/lib/layer/layerSetTransform.ts', 'src/state/layerSetTransform.ts', 'src/state/textUniformScale.ts', 'src/lib/vector/rectCorners.ts']) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('editor-core');
      }
    }
  });

  it('loads the renderer closure with the document without delaying a stroke or Undo', () => {
    expect(new Set(RENDERER_FIRST_USE_SOURCE_PATHS).size).toBe(RENDERER_FIRST_USE_SOURCE_PATHS.length);
    for (const path of RENDERER_FIRST_USE_SOURCE_PATHS) {
      expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain(path);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe('renderer');
      }
    }
    expect(EDITOR_FIRST_USE_SOURCE_PATHS).toContain('src/engine/ops/gaussianPyramid.ts');
    expect(manualChunkForPinnedSource('/project/src/lib/shell/programWarmupRequest.ts')).toBe('editor-core');
    expect(emittedChunkFileName('renderer')).toBe('assets/[name]-[hash].js');
  });

  it.each([
    ['editor-first-use', EDITOR_FIRST_USE_SOURCE_PATHS],
    ['form-controls', FORM_CONTROLS_SOURCE_PATHS],
    ['menu-rare-shortcut-sheet', SHORTCUT_SHEET_SOURCE_PATHS],
    ['image-file-headers', IMAGE_FILE_HEADER_SOURCE_PATHS],
  ])('keeps %s out of the start-up chunks in every build', (chunk, paths) => {
    for (const path of paths) {
      expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain(path);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe(chunk);
      }
    }
    expect(emittedChunkFileName(chunk)).toBe(`${chunk.startsWith('menu-rare-') ? 'menu-rare-lazy' : 'assets'}/[name]-[hash].js`);
  });

  it('co-locates only the already unconditional automation host closure', () => {
    expectRealFilesListedOnce(AUTOMATION_RUNTIME_SOURCE_PATHS);
    for (const path of AUTOMATION_RUNTIME_SOURCE_PATHS) {
      expect(manualChunkForPinnedSource(`/project/${path}`)).toBe(SHARED_SOURCE_OVERRIDES[path] ?? 'AutomationRoot');
      expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain(path);
    }
    expect(AUTOMATION_RUNTIME_SOURCE_PATHS).not.toContain('src/lib/automation/project/memory/types.ts');
    expect(AUTOMATION_RUNTIME_SOURCE_PATHS).not.toContain('src/ui/automation/shared/automationProjectManagement.ts');
    expect(emittedChunkFileName('AutomationRoot')).toBe('assets/[name]-[hash].js');
  });

  it('keeps Compositor-only renderer helpers and the Ask area worker client in their first-use chunks', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const file of ['gl/drawableDifference', 'gl/gradientFill', 'incrementalResourceCheckpoint']) {
        expect(manualChunkForPinnedSource(`/project/src/engine/${file}.ts`, mode)).toBe('renderer');
      }
      expect(manualChunkForPinnedSource('/project/src/lib/selection/areaMaskOffMain.ts', mode)).toBe('agent-preparation-shared');
    }
    // The boot-time CPU ramp reads the shader limits from a leaf, never from the renderer's gradientFill module.
    const ramp = readFileSync(resolve(import.meta.dirname, '../src/tools/paint/gradientRamp.ts'), 'utf8');
    expect(ramp).not.toMatch(/^import \{[^}]*\bGRADIENT_FILL_[A-Z_]+[^}]*\} from '@\/engine\/gl\/gradientFill';/m);
    expect(ramp).toContain("from '@/engine/gl/gradientFillShape'");
  });

  it('keeps Ask native capture and subject refinement in an independent first-use chunk', () => {
    for (const file of ['creativePartnerGpuProof', 'creativePartnerCaptureLease', 'subjectCutoutGpuRefine']) {
      expect(manualChunkForPinnedSource(`/project/src/engine/gl/${file}.ts`)).toBe('creativePartnerGpuProof');
    }
    expect(emittedChunkFileName('creativePartnerGpuProof')).toBe('agent-lazy/[name]-[hash].js');
  });

  it('keeps synchronous snapshot tab identity installed outside the optional dialog', () => {
    expect(manualChunkForPinnedSource('/project/src/ui/projects/snapshot-open-lazy/snapshotOpenTabIdentity.ts')).toBe('snapshot-open-identity');
    expect(emittedChunkFileName('snapshot-open-identity')).toBe('assets/[name]-[hash].js');
    expect(manualChunkForPinnedSource('/project/src/ui/projects/snapshot-open-lazy/ProjectSnapshotOpenDialog.tsx')).toBe('library-snapshot-open');
  });

  it('keeps selection and inspection calculations out of the boot co-location set', () => {
    for (const path of [
      'src/tools/select/fuzzy.ts',
      'src/lib/automation/agent/agentImageInspection.ts',
      'src/lib/automation/agent/selection/agentColorRangeSelection.ts',
    ]) {
      expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS).not.toContain(path);
    }
    expect(manualChunkForPinnedSource('/project/src/lib/automation/agent/agentImageInspection.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/project/src/lib/automation/agent/execution/agentExactResourceCommand.ts')).toBe('agent-run');
  });

  it('co-locates the asynchronous readback pieces fetched together for layer thumbnails', () => {
    for (const file of ['asyncTextureReadback', 'TextureUploadVerifier', 'layerThumbnailRetention']) {
      expect(manualChunkForPinnedSource('/project/src/engine/' + file + '.ts')).toBe('compositor-readback-async');
    }
    expect(emittedChunkFileName('compositor-readback-async')).toBe('assets/[name]-[hash].js');
    const manifest = JSON.parse(buildPrecacheManifest(['assets/compositor-readback-async-abc123.js'])) as string[];
    expect(manifest).toContain('./assets/compositor-readback-async-abc123.js');
  });

  it('keeps Color Range out of the idle dialog warmer with retryable selection first-use code', () => {
    for (const file of ['ColorRangeDialogHost.tsx', 'ColorRangeDialog.tsx', 'colorRangeSelection.ts']) {
      expect(manualChunkForPinnedSource('/project/src/ui/dialogs/' + file)).toBe('menu-rare-color-range');
    }
    expect(emittedChunkFileName('menu-rare-color-range')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('loads undo tile serialization and storage together without changing offline availability', () => {
    for (const file of ['regionTileSpillSerialization', 'regionTileSpillStorage']) {
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/pixelOps/' + file + '.ts')).toBe('undo-tile-spill');
    }
    expect(emittedChunkFileName('undo-tile-spill')).toBe('assets/[name]-[hash].js');
  });

  it('fetches Wand calculation and its first outline together, runtime-caching it after first use', () => {
    for (const path of ['src/ui/canvas/overlay/selectionOutline.ts', 'src/tools/select/wandSelectionMath.ts', 'src/tools/select/wandReducedPreview.ts', 'src/tools/select/fuzzy.ts']) {
      expect(manualChunkForPinnedSource('/project/' + path)).toBe(path === 'src/tools/select/fuzzy.ts' ? 'wand-math' : 'native-selection');
    }
    expect(emittedChunkFileName('native-selection')).toBe('native-selection-lazy/[name]-[hash].js');
  });

  it('fetches canvas extension separately from the Ask workspace', () => {
    expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/askCanvasExtension.ts'))
      .toBe('canvas-extension');
    expect(emittedChunkFileName('canvas-extension')).toBe('canvas-extension-lazy/[name]-[hash].js');
  });

  it('keeps local enlargement inference in the first-use model directory', () => {
    expect(manualChunkForPinnedSource('/project/src/ui/canvas/segmentation-lazy/localUpscaleRuntime.ts')).toBe('local-upscale');
    expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/upscaleLiteRt.ts')).toBe('local-upscale');
    expect(emittedChunkFileName('local-upscale')).toBe('segmentation-lazy/[name]-[hash].js');
  });

  it('defers the Jobs target ledger reader separately from the review UI', () => {
    expect(manualChunkForPinnedSource('/project/src/lib/automation/project/jobs/targetResultsSnapshot.ts'))
      .toBe('target-results-snapshot');
    expect(emittedChunkFileName('target-results-snapshot')).toBe('target-review-lazy/[name]-[hash].js');
  });

  it('keeps method execution and output encoding off the installed paths in every build mode', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const file of ['projectMethodCandidate', 'projectMethodExecutor', 'projectMethodKeep', 'projectMethodLibrary', 'projectMethodResultResources', 'projectMethodStorage']) {
        expect(manualChunkForPinnedSource(`/project/src/lib/automation/project/jobs/${file}.ts`, mode))
          .toBe('project-method');
      }
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/methodAutomation.ts', mode))
        .toBe('project-method');
      // The Method engine the image task reads statically has its own chunk beside the contracts (w-bundlereds2, w-methodchunk).
      for (const file of ['methodInvocation', 'methodLocalRunner']) {
        expect(manualChunkForPinnedSource(`/project/src/lib/automation/generalImage/${file}.ts`, mode))
          .toBe('project-method-engine');
      }
      expect(manualChunkForPinnedSource('/project/src/lib/segmentation/localObjectSubject.ts', mode))
        .toBe('project-method');
      for (const file of ['methodLocalCatalog', 'methodLocalCompatibility']) {
        expect(manualChunkForPinnedSource(`/project/src/lib/automation/generalImage/${file}.ts`, mode))
          .toBe('project-method-catalog');
      }
      for (const file of ['projectMethodCopy', 'projectMethodStaleResult']) {
        expect(manualChunkForPinnedSource(`/project/src/lib/automation/project/jobs/${file}.ts`, mode))
          .toBe(file === 'projectMethodCopy' ? 'menu-rare-method-copy' : 'project-method-catalog');
      }
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/capability/capabilityRuntimeManifest.ts', mode))
        .toBe('project-method-catalog');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/methodCapabilitySessions.ts', mode))
        .toBe('project-method');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts', mode))
        .toBe('project-method-capability');
      expect(emittedChunkFileName('project-method-capability')).toBe('project-method-lazy/[name]-[hash].js');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/methodOutputs.ts', mode))
        .toBe('project-method');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/methodProtocol.ts', mode))
        .toBe('project-method-contracts');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/generalImage/methodLocalOperations.ts', mode))
        .toBe('agent-set-pixels');
      // The job coordinator reads the method job contract during startup; the bridge brings the command contract.
      expect(manualChunkForPinnedSource('/project/src/lib/automation/project/jobs/projectMethodTypes.ts', mode))
        .toBe('AutomationRoot');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/recipe/localMethodCommand.ts', mode))
        .toBe('menu-rare-automation-bridge');
    }
  });

  it('loads the saved method SAM adapter and raster with project-method, and brand marks with the Method engine, at first use', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of [
        'src/lib/segmentation/localSamRaster.ts',
        'src/lib/segmentation/thingOrPerson.ts',
        'src/lib/automation/generalImage/methodLocalPaperSubject.ts',
        'src/lib/automation/generalImage/methodSamProtocol.ts',
        'src/lib/automation/generalImage/methodLocalSam.ts',
        'src/lib/automation/generalImage/methodLocalPrintedPanel.ts',
        'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts',
        'src/ui/projects/project-methods-lazy/projectMethodSamConnection.ts',
      ]) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('project-method');
      }
      for (const path of [
        'src/lib/automation/generalImage/methodBrandMarks.ts',
        'src/lib/marketplace/brandMarks.ts',
      ]) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('project-method-engine');
      }
    }
    expect(emittedChunkFileName('project-method')).toBe('project-method-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('project-method-engine')).toBe('project-method-lazy/[name]-[hash].js');
  });

  it('defers the other-photo review and recipe saver until its sheet opens', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const file of ['AskSetSheet.tsx', 'askSetRecipe.ts']) {
        expect(manualChunkForPinnedSource(`/project/src/ui/automation/agentRun/creative/partner/${file}`, mode))
          .toBe('agent-ask-replay');
      }
      expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx', mode))
        .toBe('agent-run');
    }
    expect(emittedChunkFileName('agent-ask-set')).toBe('marketplace-batch-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('agent-ask-set-extra')).toBe('assets/[name]-[hash].js');
  });

  it('keeps the pure Ask set scope rule in the host chunk, not the set chunk', () => {
    // The host and the set controller will both read it; pinned to `agent-ask-set`, opening Ask would load the set.
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/scope/askSetScope.ts', mode))
        .toBe('agent-run');
    }
  });

  it('keeps the Ask scope facts with the scope rule, and the set\'s scope hook with the set controller', () => {
    // The facts are read by the host's scope hooks as well as the set; the hook is the set controller's own.
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/scope/askScopeFacts.ts', mode))
        .toBe('agent-run');
      expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/useAskSetScope.ts', mode))
        .toBe('agent-ask-set');
    }
  });

  it('defers the series review screens until a series opens while Activity keeps the controller registry', () => {
    const series = '/project/src/ui/automation/agentRun/creative/partner/series';
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const file of ['SeriesWorkspace.tsx', 'SeriesReviewPanel.tsx', 'SeriesGroupReview.tsx', 'SeriesComparisonReview.tsx', 'SeriesKeepReview.tsx', 'seriesReviewController.ts']) {
        expect(manualChunkForPinnedSource(`${series}/${file}`, mode), file).toBe('agent-ask-replay');
      }
      for (const file of ['seriesReviewControllers.ts', 'SeriesContactSheet.tsx', 'SeriesResultReview.tsx', 'seriesCopy.ts', 'seriesView.ts']) {
        expect(manualChunkForPinnedSource(`${series}/${file}`, mode), file).toBe('agent-run');
      }
    }
  });

  it('keeps shared Agent goal grammar in the existing optional run chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/lib/automation/core/agentPositiveGoalGrammar.ts', mode))
        .toBe('agent-run');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/core/agentPositiveGoalGrammarExtra.ts', mode))
        .toBeUndefined();
    }
  });

  it('keeps the PSD encoder adapter in the on-demand vendor chunk', () => {
    expect(manualChunkForPinnedSource('/project/src/lib/project/psdCompressionAdapter.ts'))
      .toBe('photoshop-vendor');
    expect(manualChunkForPinnedSource('/project/src/lib/project/psdCompressionAdapterExtra.ts'))
      .toBeUndefined();
    expect(emittedChunkFileName('photoshop-vendor')).toBe('photoshop-vendor-lazy/[name]-[hash].js');
  });

  it('co-locates the frozen Replay set minus the planner tool schemas by artifact mode', () => {
    const listed: readonly string[] = [...AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS, ...AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS];
    expectRealFilesListedOnce(listed);
    // Start-up code that imported one of these would fetch the whole Ask run chunk with the app.
    const replay = new Set(listed);
    expect([...AUTOMATION_RUNTIME_SOURCE_PATHS, ...EDITOR_BOOT_COLOCATION_SOURCE_PATHS].flatMap((path) =>
      runtimeImports(path).filter((target) => replay.has(target)).map((target) => `${path} -> ${target}`)))
      .toEqual([]);
    for (const path of AGENT_RUN_REPLAY_COMMON_SOURCE_PATHS) {
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe(SHARED_SOURCE_OVERRIDES[path] ?? 'agent-run');
      }
    }
    expect(manualChunkForPinnedSource('/project/src/lib/library/providerKeyStore.ts', 'standalone'))
      .toBe('agent-leaf');
    expect(manualChunkForPinnedSource('/project/src/lib/library/providerKeyStore.ts', 'agentic'))
      .toBe('agent-leaf');
    expect(manualChunkForPinnedSource('/project/src/lib/library/providerKeyStore.ts', 'hosted'))
      .toBeUndefined();
    for (const path of AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS) {
      expect(manualChunkForPinnedSource(`/project/${path}`, 'agentic')).toBe(SHARED_SOURCE_OVERRIDES[path] ?? 'agent-run');
      expect(manualChunkForPinnedSource(`/project/${path}`, 'standalone')).toBeUndefined();
      expect(manualChunkForPinnedSource(`/project/${path}`, 'hosted')).toBeUndefined();
    }
  });

  it('keeps planner tool schemas with the provider and out of the installed Hub in every artifact mode', () => {
    for (const path of PLANNER_TOOL_SOURCES) {
      expect(AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS).not.toContain(path);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe('agent-provider');
      }
    }
    // Recipe validation starts with the app and needs only the tool names.
    const validation = readFileSync(resolve(import.meta.dirname, '../src/lib/automation/recipe/validation.ts'), 'utf8');
    expect(validation).toContain("from './toolCallNames'");
    expect(validation).not.toMatch(/from '[^']*\/(?:toolCalls|toolCatalog)'/u);
  });

  it('does not widen Replay co-location to adjacent Agent or Library paths', () => {
    for (const path of [
      'src/lib/automation/agent/run/agentRunLimits.ts',
      'src/lib/automation/agent/brief/agentBriefRecord.ts',
      'src/lib/library/projectDocuments.ts',
      'src/lib/library/creativeContinuityDbExtra.ts',
    ]) {
      expect(AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS).not.toContain(path);
    }
    expect(manualChunkForPinnedSource('/project/src/lib/automation/agent/run/agentRunLimits.ts'))
      .toBe('agent-run-contracts');
    expect(manualChunkForPinnedSource('/project/src/lib/automation/project/jobs/interactiveRunCheckpoint.ts'))
      .toBeUndefined();
    expect(manualChunkForPinnedSource('/project/src/lib/library/creativeContinuityDbExtra.ts')).toBeUndefined();
  });

  it('gives each Replay source one Replay pin, and one earlier pin only when a shared chunk owns it', () => {
    const replayPaths = new Set<string>([
      ...AGENT_RUN_REPLAY_COLOCATION_SOURCE_PATHS,
      ...AGENT_RUN_REPLAY_AGENTIC_SOURCE_PATHS,
    ]);
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const active = (MANUAL_CHUNK_SOURCE_PINS as readonly ManualChunkSourcePin[]).filter(
        (pin) => replayPaths.has(pin.path) && (!pin.modes || pin.modes.includes(mode)),
      );
      const chunks = new Map<string, string[]>();
      for (const pin of active) chunks.set(pin.path, [...chunks.get(pin.path) ?? [], pin.chunk]);
      for (const [path, owners] of chunks) {
        const sharedOwner = ['agent-leaf', 'agent-project', 'agent-provider'].includes(owners[0]);
        expect(owners, `${path} in ${mode}`).toEqual(sharedOwner && owners.length === 2 ? [owners[0], 'agent-run'] : [owners[0]]);
      }
    }
  });

  it('defers Library maintenance parsing while preserving first-use offline availability', () => {
    expect(manualChunkForPinnedSource('/project/src/lib/library/libraryMaintenance.ts')).toBe('library-maintenance');
    expect(emittedChunkFileName('library-maintenance')).toBe('assets/[name]-[hash].js');
    const manifest = JSON.parse(buildPrecacheManifest(['assets/library-maintenance-abc123.js'])) as string[];
    expect(manifest).toContain('./assets/library-maintenance-abc123.js');
    expect(BOOT_FORBIDDEN_SOURCE_PREFIXES).toContain('src/lib/library/libraryMaintenance.');
  });

  it('keeps project documents in the installed automation-host closure', () => {
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectDocuments.ts'))
      .toBe('AutomationRoot');
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectSnapshotExtras.ts'))
      .toBe('AutomationRoot');
    expect(manualChunkForPinnedSource('/project/src/lib/library/deepHalfPixelPack.ts'))
      .toBe('worker-codec-core');
    expect(manualChunkForPinnedSource('/project/src/lib/project/interchangeLossWarnings.ts'))
      .toBe('menu-rare-interchange-loss');
    expect(manualChunkForPinnedSource('/project/src/lib/library/libraryVersionActions.ts'))
      .toBe('AutomationRoot');
    expect(manualChunkForPinnedSource('/project/src/lib/library/creativeCompanionActions.ts'))
      .toBe('AutomationRoot');
    expect(emittedChunkFileName('AutomationRoot')).toBe('assets/[name]-[hash].js');
    const manifest = JSON.parse(buildPrecacheManifest(['assets/AutomationRoot-abc123.js'])) as string[];
    expect(manifest).toContain('./assets/AutomationRoot-abc123.js');
    expect(BOOT_FORBIDDEN_SOURCE_PREFIXES).toContain('src/lib/library/projectDocuments.');
    expect(BOOT_FORBIDDEN_SOURCE_PREFIXES).toContain('src/lib/library/libraryVersionActions.');
    expect(BOOT_FORBIDDEN_SOURCE_PREFIXES).toContain('src/lib/library/creativeCompanionActions.');
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectDocumentsExtra.ts')).toBeUndefined();
    expect(manualChunkForPinnedSource('/project/src/lib/library/libraryVersionActionsExtra.ts')).toBeUndefined();
    expect(manualChunkForPinnedSource('/project/src/lib/library/creativeCompanionActionsExtra.ts')).toBeUndefined();
  });

  it('defers project-sync sidecars while retaining ordinary offline Library availability', () => {
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectSyncSidecars.ts', 'hosted'))
      .toBe('library-project-sync-sidecars');
    // Only hosted accounts sync, so the other builds drop the module and must not emit an empty chunk for it.
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectSyncSidecars.ts', 'standalone')).toBeUndefined();
    expect(emittedChunkFileName('library-project-sync-sidecars')).toBe('assets/[name]-[hash].js');
    const manifest = JSON.parse(buildPrecacheManifest(['assets/library-project-sync-sidecars-abc123.js'])) as string[];
    expect(manifest).toContain('./assets/library-project-sync-sidecars-abc123.js');
    expect(BOOT_FORBIDDEN_SOURCE_PREFIXES).toContain('src/lib/library/projectSyncSidecars.');
    expect(manualChunkForPinnedSource('/project/src/lib/library/projectSyncSidecarsExtra.ts')).toBeUndefined();
  });

  it('stores the approved-mask authority graph in the background, under a name that is not local segmentation', () => {
    // Unpinned, Rollup named the shared store chunk after `localSegmentationAcceptedStore.ts`, and
    // `check-segmentation-lazy-boundary.ts` refuses an `assets/` file that says "local segmentation".
    for (const path of [
      'src/lib/automation/spatial/approvedMaskAuthority.ts',
      'src/lib/automation/spatial/spatialMaskLimits.ts',
      'src/lib/automation/spatial/localSegmentationAcceptedStore.ts',
    ]) {
      expect(manualChunkForPinnedSource(`/project/${path}`)).toBe('menu-rare-approved-mask');
    }
    expect(emittedChunkFileName('menu-rare-approved-mask')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps CP native tile proof and provider definitions behind the Agent first-use boundary', () => {
    expect(manualChunkForPinnedSource('/project/src/engine/gl/creativePartnerTileReadback.ts')).toBe('agent-run');
    const providerCore = '/project/src/lib/automation/agent/agentProviderTurn.ts';
    expect(manualChunkForPinnedSource(providerCore, 'agentic')).toBe('agent-run');
    expect(manualChunkForPinnedSource(providerCore, 'standalone')).toBeUndefined();
    expect(manualChunkForPinnedSource(providerCore, 'hosted')).toBeUndefined();
  });

  it('keeps Agent execution optional while precaching the shared manual geometry codec', () => {
    expect(manualChunkForPinnedSource('/project/src/ui/canvas/agent/agentDocumentGeometryExecution.ts')).toBeUndefined();
    for (const path of [
      'src/engine/agentDocumentGeometryResourceCodec.ts',
      'src/engine/agentDocumentGeometryResources.ts',
    ]) {
      expect(manualChunkForPinnedSource(`/project/${path}`)).toBe('document-geometry-resources');
    }
    expect(emittedChunkFileName('document-geometry-resources')).toBe('assets/[name]-[hash].js');
    const manifest = JSON.parse(buildPrecacheManifest(['assets/document-geometry-resources-abc123.js'])) as string[];
    expect(manifest).toContain('./assets/document-geometry-resources-abc123.js');
    expect(manualChunkForPinnedSource('/project/src/ui/canvas/agent/agentDocumentGeometryExecutionExtra.ts'))
      .toBeUndefined();
    expect(manualChunkForPinnedSource('/project/src/engine/agentResourceSnapshot.ts')).toBe('editor-first-use');
  });

  it('keeps the native text executor and its Agent-only shared leaves in the existing Agent root', () => {
    const sources = [
      'src/lib/automation/agent/recipe/agentTextContentUpdateExecution.ts',
      'src/lib/automation/agent/recipe/agentRecipeActionLimits.ts',
      'src/lib/automation/agent/recipe/agentTextContentUpdate.ts',
      'src/ui/canvas/agent/creativePartnerSelectionContext.ts',
      'src/lib/automation/agent/agentProviderDeclarationBudget.ts',
      'src/lib/shell/projectContextHandoff.ts',
    ];
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of sources) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode)).toBe(SHARED_SOURCE_OVERRIDES[path] ?? 'agent-run');
        expect(manualChunkForPinnedSource(`/project/${path.replace(/\.ts$/, 'Extra.ts')}`, mode)).toBeUndefined();
      }
    }
  });

  it('routes only the exact Supabase Iceberg dependency directory to hosted-vendor', () => {
    expect(hostedVendorChunkForModule('/project/node_modules/iceberg-js/dist/index.mjs', true))
      .toBe('hosted-vendor');
    expect(hostedVendorChunkForModule('/project/node_modules/@supabase/storage-js/dist/index.mjs', true))
      .toBe('hosted-vendor');
    for (const id of [
      '/project/node_modules/iceberg-js-extra/dist/index.mjs',
      '/project/node_modules/not-iceberg-js/dist/index.mjs',
      '/project/src/iceberg-js/adapter.ts',
    ]) {
      expect(hostedVendorChunkForModule(id, true)).toBeUndefined();
    }
    expect(hostedVendorChunkForModule('/project/node_modules/iceberg-js/dist/index.mjs', false))
      .toBeUndefined();
  });
  it('routes every reserved chunk name to its own first-use root', () => {
    for (const chunkName of RESERVED_CHUNK_NAMES) {
      const root = emittedRootFor(chunkName);
      // The failure mode this whole file exists for: a name that is reserved
      // everywhere else but has no matching source pin lands in `assets/`, which
      // IS the install precache.
      expect(`${chunkName} → ${root}`).not.toBe(`${chunkName} → assets`);
      expect(root.endsWith('-lazy')).toBe(true);
    }
  });

  it('maps every reviewed workflow family to its exact own root and rejects nearby names', () => {
    for (const name of REVIEWED_WORKFLOW_CHUNK_NAMES) {
      expect(emittedChunkFileName(name)).toBe(`${name}-lazy/[name]-[hash].js`);
      for (const nearMiss of [`${name}-extra`, `${name}-lazy`, `assets/${name}`]) {
        expect(emittedChunkFileName(nearMiss)).toBe('assets/[name]-[hash].js');
      }
      expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain(`${name}-lazy`);
      expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain(`${name}-lazy`);
    }
    for (const name of ['agent-reviewed-areas']) {
      expect(emittedChunkFileName(name)).toBe('agent-lazy/[name]-[hash].js');
      expect(emittedChunkFileName(`${name}-extra`)).toBe('assets/[name]-[hash].js');
    }
  });

  it('maps the two Canvas Reply roots to their exact reserved directories', () => {
    expect(emittedChunkFileName('agent-look')).toBe('agent-look-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('editor-coach')).toBe('editor-coach-lazy/[name]-[hash].js');
  });

  it('routes the recipe runner and provider protocol to their exact roots', () => {
    expect(emittedChunkFileName('project-automation')).toBe('project-automation-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('project-automation-extra')).toBe('assets/[name]-[hash].js');
    expect(emittedChunkFileName('agent-provider')).toBe('agent-provider-lazy/[name]-[hash].js');
  });

  it('routes the whole-layer filters out of assets/ while the shared pixel code stays in it', () => {
    // The one reserved root that carries live bytes on the day it is added, so
    // both halves of the split are asserted together. `whole-layer-pixel-ops`
    // has no arm on purpose: healing and resizing call it, so it must remain
    // install-precached. If a later edit gives it a root, this assertion is
    // the one that says so.
    expect(emittedChunkFileName('whole-layer-filters')).toBe('whole-layer-filters-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('whole-layer-pixel-ops')).toBe('assets/[name]-[hash].js');
  });

  it('keeps each family on its own root rather than a shared one', () => {
    // The reason the roots are separate at all: the auditor must be able to
    // say WHICH family moved the aggregate.
    expect(emittedRootFor('agent-run')).toBe('agent-lazy');
    expect(emittedRootFor('agent-run-contracts')).toBe('agent-lazy');
    expect(emittedRootFor('agent-ask-export')).toBe('agent-lazy');
    expect(emittedRootFor('agent-brief')).toBe('agent-brief-lazy');
    expect(emittedRootFor('agent-learn')).toBe('agent-learn-lazy');
    expect(emittedRootFor('design-delivery')).toBe('design-delivery-lazy');
    expect(emittedRootFor('local-segmentation')).toBe('segmentation-lazy');
    expect(emittedRootFor('lut-picker')).toBe('lut-lazy');
    expect(emittedRootFor(HISTORY_RECORDER_CHUNK_NAME)).toBe('history-recorder-lazy');
  });

  it('fails closed for a name no registry reserves', () => {
    // Unknown names must fall through to `assets/`, where the byte, precache
    // and boot guards can all see them — never to a silent exemption.
    for (const name of ['agent', 'agent-look-extra', 'agentLook', 'editor-coach-extra', 'whole-layer', 'whole-layer-filters-extra', 'wholeLayerFilters', 'vendor', 'index', '', 'project', 'project-automation-extra', 'projectAutomation', 'agent-provider-extra', 'agentProvider']) {
      expect(emittedChunkFileName(name)).toBe('assets/[name]-[hash].js');
    }
  });
});

it('keeps startup automation contracts out of the optional project runner chunk', () => {
  const sources = [
    'src/automationRuntime/AutomationRoot.tsx',
    'src/lib/automation/project/jobs/batchResultPreviews.ts',
    'src/lib/automation/project/jobs/projectMethodTypes.ts',
    'src/lib/library/projectPhotoOpenLock.ts',
    'src/lib/library/storageUsage.ts',
    'src/ui/projects/projectAskPhotoHistory.ts',
  ];
  for (const source of sources) {
    expect(manualChunkForPinnedSource(`/project/${source}`, 'standalone'), source).toBe('AutomationRoot');
  }
});

describe('the reserved roots agree across all four registration files', () => {
  it('excludes every reserved root from the install precache', () => {
    for (const chunkName of RESERVED_CHUNK_NAMES) {
      const root = emittedRootFor(chunkName);
      // scripts/check-bundle-budget.ts's policy list …
      expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain(`${root}/`);
      // … and, independently, the pure builder that actually writes the
      // manifest. A root listed in the policy but not filtered by sw-build.ts
      // would be precached while the gate reported it as on-demand.
      const manifest = JSON.parse(
        buildPrecacheManifest([`${root}/probe-abc123.js`, 'assets/app.js']),
      ) as string[];
      // A root scripts/offline-plan.ts installs with the app (Export, the wand host, ...) is listed by that decision alone.
      expect(manifest.includes(`./${root}/probe-abc123.js`), root).toBe(offlineTier(`${root}/probe-abc123.js`) === 'install');
      expect(manifest).toContain('./assets/app.js');
    }
  });

  it('charges every reserved root to exactly one budget family', () => {
    for (const chunkName of RESERVED_CHUNK_NAMES) {
      const root = emittedRootFor(chunkName);
      const agent = (AGENT_ON_DEMAND_JS_ROOTS as readonly string[]).includes(root);
      const nonAgent = (NON_AGENT_ON_DEMAND_JS_ROOTS as readonly string[]).includes(root);
      // Neither list means `findUnmeasuredJavaScriptOutputs` red-gates the day
      // the root first emits; both lists would double-count the same bytes.
      expect(`${root}: agent=${agent} nonAgent=${nonAgent}`).toBe(
        `${root}: agent=${agent} nonAgent=${!agent}`,
      );
      expect(agent || nonAgent).toBe(true);
    }
    // The two Canvas Reply roots, by name, in the families their specs argue
    // for: CR6's Look is fetched by an already-open Agent Run workspace; CR8's
    // Guard coach is reached from an ordinary editor commit.
    expect(AGENT_ON_DEMAND_JS_ROOTS).toContain('agent-look-lazy');
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).not.toContain('agent-look-lazy');
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('editor-coach-lazy');
    expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain('editor-coach-lazy');
    // The whole-layer filters are fetched by a person picking a menu command
    // in the editor, with no Agent Run workspace open, so they are non-Agent.
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('whole-layer-filters-lazy');
    expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain('whole-layer-filters-lazy');
    // The 2026-09-05 evictions. The provider seat is the one whose NAME could
    // mislead: `agent-provider-lazy` is charged to the NON-Agent aggregate,
    // because the fetcher is the Automation panel's harness rather than an
    // Agent Run workspace, and §5.3 routes by fetcher.
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('project-automation-lazy');
    expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain('project-automation-lazy');
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('agent-provider-lazy');
    expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain('agent-provider-lazy');
  });

  it('bans every reserved root from the boot preload list', () => {
    for (const chunkName of RESERVED_CHUNK_NAMES) {
      if (chunkName === 'marketplace-color-difference' || (REVIEWED_WORKFLOW_CHUNK_NAMES as readonly string[]).includes(chunkName)) {
        // The boot guard reads emitted basenames, so these pins name the
        // chunk stem rather than its containing on-demand directory.
        expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain(`${chunkName}-`);
      } else {
        expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain(emittedRootFor(chunkName));
      }
    }
  });

  it('enumerates every reserved root for the precache manifest builder', () => {
    const missing = RESERVED_CHUNK_NAMES
      .map(emittedRootFor)
      .filter((root) => !viteConfigSource.includes(`resolve(dist, '${root}')`));
    expect([...new Set(missing)].sort()).toEqual(ROOTS_NOT_ENUMERATED_FOR_THE_PRECACHE_BUILDER);
  });
});


/**
 * The pixel-op modules the whole-layer filter registry is the sole importer
 * of, plus the registry itself. Written out rather than derived from the pin
 * list, so that deleting a pin fails here instead of shrinking the expectation
 * along with the thing it checks.
 */
const WHOLE_LAYER_FILTER_SOURCES: readonly string[] = [
  'src/ui/canvas/pixelOps/photoLayerFilterRegistry.ts',
  'src/ui/canvas/pixelOps/photoNoiseFilterRegistry.ts',
  'src/ui/canvas/pixelOps/wholeLayerFilterCoreRegistry.ts',
  'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts',
  'src/lib/pixelOps/anisotropic.ts',
  'src/lib/pixelOps/bilateral.ts',
  'src/lib/pixelOps/canny.ts',
  'src/lib/pixelOps/clahe.ts',
  'src/lib/pixelOps/crosshatch.ts',
  'src/lib/pixelOps/dehaze.ts',
  'src/lib/pixelOps/equalize.ts',
  'src/lib/pixelOps/evenLighting.ts',
  'src/lib/pixelOps/floydSteinberg.ts',
  'src/lib/pixelOps/halftoneCmyk.ts',
  'src/lib/pixelOps/kuwahara.ts',
  'src/lib/pixelOps/lowPoly.ts',
  'src/lib/pixelOps/lowPolyDetail.ts',
  'src/lib/pixelOps/median.ts',
  'src/lib/pixelOps/nlm.ts',
  'src/lib/pixelOps/normalMap.ts',
  'src/lib/pixelOps/photoDehaze.ts',
  'src/lib/pixelOps/photoDeblur.ts',
  'src/lib/pixelOps/photoDenoise.ts',
  'src/lib/pixelOps/photoJpegRepair.ts',
  'src/lib/pixelOps/pixelArt.ts',
  'src/lib/pixelOps/pixelSort.ts',
  'src/lib/pixelOps/retinex.ts',
  'src/lib/pixelOps/scalarFieldFilter.ts',
  'src/lib/pixelOps/slic.ts',
  'src/lib/pixelOps/stipple.ts',
  'src/lib/pixelOps/stippleDots.ts',
  'src/lib/pixelOps/totalVariation.ts',
  'src/lib/pixelOps/xdog.ts',
];

/** Exposure Fusion and Focus Stack, stored in the background like the window that offers them. */
const MERGE_PYRAMID_SOURCES: readonly string[] = [
  'src/lib/align/focusStackAlign.ts',
  'src/lib/pixelOps/exposureFusion.ts',
  'src/lib/pixelOps/filters2Wasm.ts',
  'src/lib/pixelOps/focusStack.ts',
  'src/lib/pixelOps/imagePyramid.ts',
  'src/lib/pixelOps/multiShotStacks.ts',
];

describe('the whole-layer pin split resolves in the right order', () => {
  // Found by mutation, 2026-09-03, and this block is the answer to it. Hoisting
  // the `src/lib/pixelOps/` prefix pin above the 22 exact `whole-layer-filters`
  // pins puts 21 of the 22 filter modules back into the install-precached
  // chunk — 10.95 kB gzip of the eviction silently undone — and EVERY byte
  // fence stays green (install-precache 1110.71 -> 1121.66, cap 1126), every
  // registry list still agrees, and the precache static-import boundary is
  // still satisfied because on-demand -> precached is the allowed direction.
  // Nothing in the four registration files could see it: they check that the
  // ROOT is wired, never that the right SOURCES resolve into it.

  it('binds every whole-layer filter source to the first-use root', () => {
    for (const path of WHOLE_LAYER_FILTER_SOURCES) {
      expect(`${path} -> ${manualChunkForPinnedSource(`/${path}`)}`)
        .toBe(`${path} -> whole-layer-filters`);
    }
  });

  it('keeps the two photographic merges out of the installed chunk and out of the filters', () => {
    // The prefix pin would put them back in every install; `whole-layer-filters` would make a merge fetch every filter.
    for (const path of MERGE_PYRAMID_SOURCES) {
      expect(`${path} -> ${manualChunkForPinnedSource(`/${path}`)}`)
        .toBe(`${path} -> menu-rare-photographic-merge`);
    }
  });

  it('keeps every exact filter pin ahead of the pixelOps prefix pin', () => {
    // The mechanism behind the two assertions above, pinned directly so the
    // failure message names the cause rather than the symptom:
    // `manualChunkForPinnedSource` returns the FIRST matching pin.
    const prefixIndex = MANUAL_CHUNK_SOURCE_PINS.findIndex(
      (pin) => pin.chunk === 'whole-layer-pixel-ops' && pin.path === 'src/lib/pixelOps/',
    );
    expect(prefixIndex).toBeGreaterThan(-1);
    const exactIndexes = MANUAL_CHUNK_SOURCE_PINS
      .map((pin, index) => (pin.chunk === 'whole-layer-filters' ? index : -1))
      .filter((index) => index >= 0);
    expect(exactIndexes).toHaveLength(WHOLE_LAYER_FILTER_SOURCES.length);
    for (const index of exactIndexes) expect(index).toBeLessThan(prefixIndex);
  });
});

describe('the pinned filter set is derived from the registry, not remembered', () => {
  // The list above is hand-written, so it can only ever go stale in one
  // direction: a filter added to `wholeLayerFilterRegistry.ts` without an exact
  // pin lands in the install-precached `whole-layer-pixel-ops` chunk through
  // the prefix pin, every fence green. Read the registry's own value imports
  // and require the pinned set to be exactly that set plus the registry.
  it('pins exactly the registry and every pixelOps module it statically imports', () => {
    const registries = [
      'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts',
      'src/ui/canvas/pixelOps/wholeLayerFilterCoreRegistry.ts',
      'src/ui/canvas/pixelOps/photoLayerFilterRegistry.ts',
      'src/ui/canvas/pixelOps/photoNoiseFilterRegistry.ts',
    ];
    const sharedPixelOps = new Set(['rgbaImage', 'filtersWasm', 'filters2Wasm']);
    const imported = new Set<string>();
    const queue: string[] = [];
    for (const registry of registries) {
      const source = readFileSync(resolve(process.cwd(), registry), 'utf8');
      for (const match of source.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'@\/lib\/pixelOps\/([A-Za-z0-9_]+)';/gm)) {
        const mod = `src/lib/pixelOps/${match[1]}.ts`;
        if (!imported.has(mod)) {
          imported.add(mod);
          queue.push(mod);
        }
      }
    }
    while (queue.length > 0) {
      const mod = queue.pop()!;
      const source = readFileSync(resolve(process.cwd(), mod), 'utf8');
      for (const match of source.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'\.\/([A-Za-z0-9_]+)';/gm)) {
        if (sharedPixelOps.has(match[1]!)) continue;
        const dep = `src/lib/pixelOps/${match[1]}.ts`;
        if (!imported.has(dep)) {
          imported.add(dep);
          queue.push(dep);
        }
      }
    }
    expect(imported.size).toBeGreaterThan(0);
    const expected = [...imported, ...registries].sort();
    const pinned = MANUAL_CHUNK_SOURCE_PINS
      .filter((pin) => pin.chunk === 'whole-layer-filters')
      .map((pin) => pin.path)
      .sort();
    expect(pinned).toEqual(expected);
    expect([...WHOLE_LAYER_FILTER_SOURCES].sort()).toEqual(expected);
  });
});

describe('manualChunks dispatches every source pin through the shared resolver', () => {
  it('loads the filmstrip with Culling', () => {
    const chunk = manualChunkForPinnedSource('/repo/src/ui/projects/CullFilmstrip.tsx');
    expect(chunk).toBe('cull-mode');
    expect(emittedChunkFileName('cull-mode')).toBe('cull-lazy/[name]-[hash].js');
  });

  it('formats copied LiteRT loaders only during production builds', () => {
    if (typeof config !== 'function') throw new Error('Expected a Vite config factory');
    const resolved = config({ command: 'build', mode: 'production' });
    if (resolved instanceof Promise) throw new Error('Expected a synchronous Vite config');
    const plugin = resolved.plugins?.flat().find((candidate) => candidate && 'name' in candidate && candidate.name === 'minify-litert-runtime');
    expect(plugin).toMatchObject({ apply: 'build', writeBundle: expect.any(Function) });
  });

  it('keeps CommonJS interop worker-safe without evaluating the UI vendor bundle', () => {
    const source = readFileSync(resolve('vite.config.ts'), 'utf8');
    expect(source).toContain("if (id === '\\0commonjsHelpers.js') return 'worker-codec-core';");
  });

  it('optimizes the shared worker decoder before a cold Export can trigger a page reload', () => {
    if (typeof config !== 'function') throw new Error('Expected a Vite config factory');
    const resolved = config({ command: 'serve', mode: 'development' });
    if (resolved instanceof Promise) throw new Error('Expected synchronous config');
    expect(resolved.optimizeDeps?.include).toContain('jpeg-js/lib/decoder.js');
  });

  it('keeps the generated preload helper with its core dependency, without matching lookalikes', () => {
    if (typeof config !== 'function') throw new Error('Expected a Vite config factory');
    const resolved = config({ command: 'build', mode: 'production' });
    if (resolved instanceof Promise) throw new Error('Expected a synchronous Vite config');
    const output = resolved.build?.rollupOptions?.output;
    if (!output || Array.isArray(output) || typeof output.manualChunks !== 'function') throw new Error('Missing manual chunk callback');
    const context = { getModuleInfo: () => null, getModuleIds: () => [][Symbol.iterator]() };
    expect(output.manualChunks('\0vite/preload-helper.js', context)).toBe('worker-codec-core');
    expect(output.manualChunks('/project/src/preload-helper.js', context)).toBeUndefined();
    expect(output.manualChunks('\0vite/preload-helper-extra.js', context)).toBeUndefined();
  });

  it('keeps startup file-name helpers outside the archive codec module', () => {
    for (const path of ['src/ui/panels/LayersPanel.tsx', 'src/ui/dialogs/SaveProjectAsDialog.tsx']) {
      const source = readFileSync(resolve(process.cwd(), path), 'utf8');
      expect(source).toContain("from '@/lib/project/projectFileKinds'");
      expect(source).not.toContain("from '@/lib/project/gimpshop'");
      expect(source).not.toContain("from '@/lib/project/openRaster'");
    }
  });

  it('keeps compression out of the eager vendor chunk without matching another package', () => {
    if (typeof config !== 'function') throw new Error('Expected a Vite config factory');
    const resolved = config({ command: 'build', mode: 'production' });
    if (resolved instanceof Promise) throw new Error('Expected a synchronous Vite config');
    const output = resolved.build?.rollupOptions?.output;
    if (!output || Array.isArray(output) || typeof output.manualChunks !== 'function') throw new Error('Missing manual chunk callback');
    const context = { getModuleInfo: () => null, getModuleIds: () => [][Symbol.iterator]() };
    expect(output.manualChunks('/project/node_modules/fflate/esm/browser.js', context)).toBe('image-compression');
    expect(output.manualChunks('/project/node_modules/fflate-extra/index.js', context)).toBe('vendor');
  });

  it('leaves the dynamically imported HEIC decoder out of the boot vendor chunk', () => {
    if (typeof config !== 'function') throw new Error('Expected a Vite config factory');
    const resolved = config({ command: 'build', mode: 'production' });
    if (resolved instanceof Promise) throw new Error('Expected a synchronous Vite config');
    const output = resolved.build?.rollupOptions?.output;
    if (!output || Array.isArray(output) || typeof output.manualChunks !== 'function') throw new Error('Missing manual chunk callback');
    const context = { getModuleInfo: () => null, getModuleIds: () => [][Symbol.iterator]() };
    expect(output.manualChunks('/project/node_modules/libheif-js/libheif-wasm/libheif.js', context)).toBeUndefined();
  });

  // A resolver-only test cannot prove the inline Vite closure uses it. Keep
  // this source-level assertion independent of the pin registry so a future
  // per-root arm or a second resolver call cannot silently change precedence.
  it('calls the resolver once and returns its first matching pin before vendor routing', () => {
    const manualChunksStart = viteConfigSource.indexOf('manualChunks(id, { getModuleInfo }) {');
    const manualChunksEnd = viteConfigSource.indexOf('\n        },', manualChunksStart);
    expect(manualChunksStart).toBeGreaterThan(-1);
    expect(manualChunksEnd).toBeGreaterThan(manualChunksStart);

    const manualChunksSource = viteConfigSource.slice(manualChunksStart, manualChunksEnd);
    expect(manualChunksSource).toContain(
      'const pinnedChunk = manualChunkForPinnedSource(id, cspBuildMode);\n          if (pinnedChunk !== undefined) return pinnedChunk;',
    );
    expect(manualChunksSource.match(/manualChunkForPinnedSource\(id, cspBuildMode\)/g)).toHaveLength(1);
    expect(manualChunksSource.indexOf('if (pinnedChunk !== undefined) return pinnedChunk;'))
      .toBeLessThan(manualChunksSource.indexOf("id.includes('node_modules/@litertjs/')"));
    expect(manualChunksSource).toContain(
      'const hostedVendorChunk = hostedVendorChunkForModule(id, hostedBuild);\n          if (hostedVendorChunk !== undefined) return hostedVendorChunk;',
    );
    expect(manualChunksSource.indexOf('if (hostedVendorChunk !== undefined) return hostedVendorChunk;'))
      .toBeLessThan(manualChunksSource.lastIndexOf("return 'vendor';"));
  });
});

const EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS = {
  'src/automationRuntime/generalImage/askTurnMemory.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/catalogueFramePlacement.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/criticClaimCheck.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/directPictureCopy.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/directPictureRun.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageActiveItemSlots.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageAssignmentCoordinator.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageBestEffortDelivery.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionCanaryReview.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionController.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionDeliveryQueue.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionItemRunner.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionNumericRepair.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionReference.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionRevisionController.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionRuntimeCopy.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageCollectionSelection.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageDeliveryQueue.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageFiniteMethod.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageFinitePreparationReference.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageFiniteReview.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageFiniteTypes.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageMethodPreparation.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageMethods.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageModelRoutingCopy.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageModelTurns.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImagePaidJournalCopy.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImagePreparedReference.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageProgramDrafts.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageProgramTask.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageQualityReview.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageQualityReviewCopy.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageRememberedProgram.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageServiceAvailability.ts': ['agent-leaf', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageSpendLedger.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageTaskAdmission.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts': ['agent-image-core', 'agent-image-task'],
  'src/automationRuntime/generalImage/generalImageWorkingScope.ts': ['agent-image-collection', 'agent-image-task'],
  'src/automationRuntime/generalImage/graphicPrintDispatch.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/imageRouteAvailability.ts': ['agent-leaf', 'agent-image-task'],
  'src/automationRuntime/generalImage/layerBlameAblation.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/layerProgramFindings.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/layerProgramFlow.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/modelPaintedLayers.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/paidDetailRetention.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/paidPatchCache.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/plannerGenerativeAdmission.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/removalLeftStanding.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/removalRemnantOfTarget.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/sceneRoleMetrics.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/secondDraftRepeat.ts': ['agent-image-program', 'agent-image-task'],
  'src/automationRuntime/generalImage/wholePhotoStop.ts': ['agent-image-core', 'agent-image-task'],
  'src/engine/ops/layerEffectCacheBudget.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/automation/agent/agentExportRequest.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/agentPolicyFeedback.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/agentRunProtocol.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/agentToolSurface.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/creative/candidateDerivationDirectionsV1.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/candidateDerivationSeriesV1.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/candidateInitialDocumentV1.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativeCandidateProposal.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativeCandidateTemplate.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativePartnerNativeKeep.ts': ['agent-run', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativeSeriesManifest.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativeSessionTypes.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/creativeSessionValidation.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/instrumentCatalogV1.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/instrumentCorrectionMappingV1.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creative/regions/regionalPreservationBudget.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/askEverydayWords.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/askLookSentence.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/assignmentCanonical.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/assignmentProgram.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/assignmentTypes.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/assignmentValidation.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/colorRanges.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/colorTreatments.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/cropOperationRect.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handAgreement.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handAnswer.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handColors.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handOffer.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handPlaces.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handPrompt.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handRows.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/hand/handWish.ts': ['agent-ask-hand', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/imageEngineFallbackCopy.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/lightBackground.ts': ['look-photo-analysis', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/lightBackgroundProduct.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/localResizeRequest.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/lookPhotoAnalysis.ts': ['look-photo-analysis', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/markRemovalPatch.ts': ['project-method', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/markRemovalRequest.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/measuredPhotoCorrection.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/nearestOnDeviceReply.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/operationOrder.ts': ['look-photo-analysis', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/consistencyFindings.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/consistencyFixes.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/consistencyMatch.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/paleParts.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/productLight.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/productOutline.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoSet/textPage.ts': ['catalogue-check', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoStatistics.ts': ['look-photo-analysis', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/photoStatisticsExposure.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/productFramingIntent.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/projectBriefRules.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerAdapter.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerCoverage.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerLedger.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerPrompt.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerRequest.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerResponse.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerTypes.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/providerValidation.ts': ['agent-provider', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/referenceLookDerivation.ts': ['agent-ask-set', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/backgroundReplacement.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/cutoutLastLook.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts': ['segmentation-worker-math', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/paperOfPhoto.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/productShare.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/relightPaper.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/replacementBackdropSurface.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/replacementFloorShadow.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/replacementSubjectMatte.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts': ['local-segmentation', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutFull.ts': ['marketplace-batch', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts': ['segmentation-worker-math', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts': ['segmentation-worker-math', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts': ['segmentation-worker-math', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectNouns.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/regions/subjectPhrase.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/resources/nativeSourceDigest.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/resources/resourceAdmission.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/resources/tileCoverage.ts': ['agent-preparation-shared', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesArtifactRegistry.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesBudget.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesIntent.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesKeepReview.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesPersistence.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesPreparation.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesProjection.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/series/seriesPutBack.ts': ['agent-project', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/setFollowUpResolver.ts': ['agent-ask-set', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/setFramingCopy.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/setPhotoGeometry.ts': ['agent-set-pixels', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/setPhotoOperations.ts': ['agent-ask-set', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/spellingRepair.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/creativePartner/treatmentMapping.ts': ['agent-leaf', 'agent-ask-rules'],
  'src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts': ['agent-project', 'agent-run'],
  'src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts': ['agent-project', 'agent-run'],
  'src/lib/automation/agent/layer/agentEffectDocumentMutation.ts': ['agent-project', 'agent-run'],
  'src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts': ['agent-project', 'agent-run'],
  'src/lib/automation/agent/layer/agentLayerTransform.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/recipe/agentRecipeActions.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/agent/review/agentProposalPreviewDocument.ts': ['agent-project', 'agent-run'],
  'src/lib/automation/agent/trust/agentAuthorityProfile.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/automation/agent/trust/agentExportAuthority.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/core/agentTurnWireBudget.ts': ['agent-leaf', 'agent-run'],
  'src/lib/automation/core/budgets.ts': ['worker-codec-core', 'AutomationRoot'],
  'src/lib/automation/core/canonicalJson.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/automation/core/digest.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/automation/core/exactData.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/automation/generalImage/approvedReferences.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/areaEdit.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/assetPlacement.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/backgroundReviewMeasurements.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/base64Shape.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/binaryTransport.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/blendSpec.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/boundedVerification.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/candidateChangeRects.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/candidateOptions.ts': ['agent-run', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityAuthoring.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityCompiler.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityProof.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityProtocol.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityRuntimeManifest.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityScoring.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityStd.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts': ['project-method-capability', 'agent-image-core'],
  'src/lib/automation/generalImage/capabilityAuthoringLimits.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/capabilityAuthoringProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/catalogueLayerRunner.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/catalogueSetSummary.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/collateralFacts.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionAccounting.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionArtifactDeliveryActions.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionCanaryRetention.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionClient.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionDelivery.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionDeliveryActions.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionDeliveryPersistence.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionBootstrap.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionBootstrapRead.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionDelivery.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionDeliveryActions.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionPersistence.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionPixels.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionProtocol.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionEditionTypes.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionExecuteProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionExecuteTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionExecutionPorts.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionFilesystem.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionGuards.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionIdentityProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionIndividualEditSource.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionIndividualEditTypes.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionIssuanceProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionLearningHandoff.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionLearningTypes.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionManifestProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionOutcomeSummary.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionPixelCodec.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionPreparationAdmission.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionPreparationStorage.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionProtocol.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionQualityStorage.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReadPorts.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReceiptProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferencePersistence.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferencePrepare.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferenceProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferenceReadPorts.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferenceStorage.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReferenceTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairBudget.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairPersistence.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairSubset.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairSubsetMerge.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRepairTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReviewPreview.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReviewReadPorts.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionReviewRetention.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRevisionChildResult.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRevisionOrigin.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRevisionSource.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionRevisionSourceTypes.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSample.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSamplePersistence.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSampleSelectionProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSampleSelectionTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSampleStorage.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSelectionPrepare.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSelectionProtocol.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSelectionTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSourceDecode.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionSourceRegistry.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionStore.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionStoreInternals.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionStoreTypes.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionStoredRecords.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionTypes.ts': ['project-method-contracts', 'agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/collection/collectionUnreadable.ts': ['agent-image-collection', 'agent-image-core'],
  'src/lib/automation/generalImage/colorRegionQuery.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/compositeGenerativeGrounding.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/compositeProductProtection.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/compositionProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/continuationAdmission.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/continuationReviewProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/continuationReviewTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/cpuAdjustmentOps.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/criticCoverageKernel.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/currentRegionInputProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/currentRegionInputTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/cylinderSurface.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/damageDetectors.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/deliveryGateCopy.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/detailRetention.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/detailTransfer.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/diagnosticCandidateProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/diagnosticCandidateTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/diagnosticRasterDigest.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/diagnosticRasterProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/diagnosticRasterTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/directPicture.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/discovery.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/editScope.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/engineProblem.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/errors.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/failureBrief.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/feasibilityClassifier.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/featureCapabilities.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/findingScopedFootprint.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/frameExtensionMatte.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/framing.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/framingRaster.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/generalImageLimits.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/generativeHallucination.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/glassContentsIntent.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/graphicFidelity.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/graphicPrintRoute.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/graphicPrintServiceShape.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/graphicSubstrate.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/graphicSurfaceReference.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/groundCompositeFrame.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/groundingConfirmation.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/imageProviderRefusal.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/imageReceipt.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/imageServiceContext.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/imageVariantBounds.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/imageVariantProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/imageVariantTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/keepAgain.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramAdjustments.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramAutomation.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramContract.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramCopy.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramKeep.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramOverlay.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/layerProgramRepair.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/layerSourceTiling.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/localCriticProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/localCriticTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/localFrameRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/localFrameSubject.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/localRemovalShadow.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/localRepairInputProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/localRepairInputTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/logoPlacement.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/logoPlacementCopy.ts': ['agent-image-kernels', 'agent-run-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/markCollarRepair.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/markGroundingConfirmation.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/markResidue.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/markSegmentGrounding.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/markedSpotHeal.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/markedSpotHealContract.ts': ['menu-rare-automation-bridge', 'agent-image-core'],
  'src/lib/automation/generalImage/matteEdge.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/matteExpr.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/matteWriteScope.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/measuredVerificationGeometry.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodAuthoringLimits.ts': ['agent-run-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodAuthoringProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodAutomation.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodBrandMarks.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodCapabilitySessions.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodCredentialSafePng.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodEscalation.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodHandBuiltLimits.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/methodInvocation.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodJsonBudgets.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLearning.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLibrary.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLibrarySidecar.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalCastShadow.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalCatalog.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalCloserOutline.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalCompatibility.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalContactShadow.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalFraming.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalLeakedBackdrop.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalLogoSigns.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalOperations.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalPaperSubject.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalPixels.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalPrintedPanel.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalRunner.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalSam.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalSourceAlpha.ts': ['agent-set-pixels', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLocalSubject.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodLookPresentation.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodModelCopy.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodOutputs.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodQualification.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodRecipeProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodRecipeTypes.ts': ['project-method-catalog', 'agent-image-core'],
  'src/lib/automation/generalImage/methodReferenceWitness.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodReferenceWitnessTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodRegionPreparationProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodRegionPreparationTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodSamProtocol.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodSampleProof.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodSampleSelection.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/methodSupportSetPreparationProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodSupportSetPreparationTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/methodUnavailable.ts': ['project-method-engine', 'agent-image-core'],
  'src/lib/automation/generalImage/methodVersionModel.ts': ['project-method', 'agent-image-core'],
  'src/lib/automation/generalImage/modelRouting.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/money.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/nativeAdjustmentStepProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/nativeAdjustmentStepTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/nativeMarkGrounding.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/nativeMaskReplay.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/nativeRoiExecution.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/neutralOverlayGrounding.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/newPictureRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/noChangeRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/objectShadowGrounding.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/operationPlanRunner.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/operationRegistry.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/operationRemoval.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/operationSceneFacts.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/operationSkillCards.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/originalReferenceProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/originalReferenceTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/overlayBridgeClosure.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/overlayHalo.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/overlayInkCoverage.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/overlayStrokeFootprint.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/overlayStrokeMatte.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/paidPatchPrompt.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/paidRemovalBrief.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/paidRescueApplicability.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/paidResultDoubt.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/paidTurnCalls.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/partialApplicationDiagnostics.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/pasteZone.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/perceptualBracket.ts': ['segmentation-worker-math', 'agent-image-core'],
  'src/lib/automation/generalImage/perspectiveStraighten.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/perspectiveStraightenRequest.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/photoPhysicsProfile.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelDigest.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelLock.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelLockCopy.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelPreparation.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelPreparation.worker.ts': ['pixelPreparation.worker', 'agent-image-core'],
  'src/lib/automation/generalImage/pixelStringCache.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/pixels.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/productReviewCopy.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/productReviewRanking.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/productReviewRegion.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/programMemoryStorage.ts': ['library-maintenance', 'agent-image-core'],
  'src/lib/automation/generalImage/projectMethodSynthesis.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/projectRoleBatch.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/projectRoleMethodLibrary.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/projectRoleMethodMemory.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/proposalDiagnostic.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/protocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/qualityEvidenceProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/qualityEvidenceTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/recolorMaterial.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/recolorNamedSwatches.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/recolorResidue.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/referenceLookMatch.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/regionProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/regionTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/removalProductCover.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/removalRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/removalTargetWords.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/repairInputProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/repairInputTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/replyAtFullSize.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/residueMatte.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/reviewContract.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/roleProgram.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/roleProgramReplayChecks.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/roleProgramTypes.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/scatteredSpecks.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneModel.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneModelAnalysis.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneModelBuilder.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneModelProtocol.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneModelTypes.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/sceneStagingRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/screenedPoissonBlend.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/seamContourColour.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/selectiveCrop.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/selectiveCropBackdrop.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/serviceRequest.ts': ['agent-leaf', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/assetSource.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/bevelRimCleanup.ts': ['agent-image-core', 'agent-image-program'],
  'src/lib/automation/generalImage/sources/boundaryFlux.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/compete.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/componentLocalFill.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/fillSource.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/generatedDraftSelection.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/generativeSource.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/graphicPrintSource.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/guidedPatchFill.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/index.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/inpaintSource.ts': ['agent-image-core', 'agent-image-program'],
  'src/lib/automation/generalImage/sources/layerSourceComposite.ts': ['agent-image-core', 'agent-image-program'],
  'src/lib/automation/generalImage/sources/miganSource.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/missedSiblingHotspots.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/missedSiblingProtection.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/nearMissRefinement.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/opSource.ts': ['agent-image-core', 'agent-image-program'],
  'src/lib/automation/generalImage/sources/outerMarkInk.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/paidPatchCompetition.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/physicalDraftFeatures.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/railExtrusion.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/removalDraftSignals.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/removalFloorTrigger.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/removalWitnessKernel.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/runSource.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/seamContinuation.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/silhouetteFacetPartition.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/sourcePriorTable.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/types.ts': ['agent-image-kernels', 'agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/unmaskedSiblings.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/sources/workerRefusalReasons.ts': ['agent-image-core', 'agent-image-program'],
  'src/lib/automation/generalImage/spendLedgerProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/structuralLineProtection.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/structuralRemovalFill.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/surfaceQuadDetect.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/surgicalRepair.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/targetColorResolver.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/throughInkHardware.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/types.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/upscale.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/upscaleLiteRt.ts': ['local-upscale', 'agent-image-core'],
  'src/lib/automation/generalImage/upscaleRaster.ts': ['agent-image-kernels', 'agent-image-core'],
  'src/lib/automation/generalImage/verificationDossier.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/wholePhotoScale.ts': ['agent-pixel-math', 'agent-image-core'],
  'src/lib/automation/generalImage/wholePhotoScaleWorkerClient.ts': ['agent-image-program', 'agent-image-core'],
  'src/lib/automation/generalImage/workingInputProtocol.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/generalImage/workingInputTypes.ts': ['project-method-contracts', 'agent-image-core'],
  'src/lib/automation/guards.ts': ['worker-codec-core', 'AutomationRoot'],
  'src/lib/automation/project/record/engineSendEvents.ts': ['agent-leaf', 'project-record'],
  'src/lib/automation/project/record/recordPrimitives.ts': ['agent-leaf', 'project-record'],
  'src/lib/automation/project/record/sampleOrder.ts': ['agent-leaf', 'project-record'],
  'src/lib/automation/provider/agentBrowserProviderTurn.ts': ['agent-provider', 'agent-run'],
  'src/lib/automation/provider/boundedJsonResponse.ts': ['agent-provider', 'agent-run'],
  'src/lib/automation/provider/geminiNodeTransport.ts': ['agent-provider', 'agent-run'],
  'src/lib/automation/provider/hostedAgentTurnLimits.ts': ['agent-provider', 'agent-run'],
  'src/lib/automation/provider/openaiNodeTransport.ts': ['agent-provider', 'agent-run'],
  'src/lib/document/documentTabs.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/export/pngSizePack/admission.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/baselineJpeg.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/contract.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/jpegDecode.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/jpegTables.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/plan.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/process.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/sizePack.worker.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/pngSizePack/workerProtocol.ts': ['codec-worker-pack', 'image-size-pack'],
  'src/lib/export/srgbProfile.ts': ['image-codecs', 'flat-export-writers'],
  'src/lib/export/tiff.ts': ['image-codecs', 'flat-export-writers'],
  'src/lib/export/tiff16.ts': ['image-codecs', 'flat-export-writers'],
  'src/lib/homography.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/image/colorProfile.ts': ['look-photo-analysis', 'image-open'],
  'src/lib/image/documentColorSettings.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/image/srgbSource.ts': ['image-file-headers', 'image-open'],
  'src/lib/layer/layerQuad.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/layer/layerTransform.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/marketplace/backdropSampler.ts': ['agent-image-kernels', 'marketplace-batch'],
  'src/lib/marketplace/brandMarks.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/busySceneCutout.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/color.ts': ['lab-color', 'marketplace-batch'],
  'src/lib/marketplace/contrastSubjectCutout.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/cornerGraphic.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/cutoutDetails.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/layout.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/litBackdropCutout.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/maskSanity.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/morphology.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/outlineAtFullSize.ts': ['menu-rare-outline-edge', 'marketplace-batch'],
  'src/lib/marketplace/outlineFault.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/outlineFromPhoto.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/outlineSpecks.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/plainBackgroundCutout.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/plainPaper.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/marketplace/pointObjectParts.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/lib/marketplace/pointProductBackdrop.ts': ['agent-set-pixels', 'marketplace-batch'],
  'src/lib/marketplace/qualification.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/resample.ts': ['codec-worker-pack', 'marketplace-batch'],
  'src/lib/marketplace/setSummary.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/smoothBackdropCutout.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/subject.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/toneAnchorEvidence.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/toneAnchors.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/toneCompactHardware.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/toneMatch.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/toneSampling.ts': ['set-photo-math', 'marketplace-batch'],
  'src/lib/marketplace/types.ts': ['codec-worker-pack', 'marketplace-batch'],
  'src/lib/marketplace/wordsAndPictures.ts': ['project-method-engine', 'marketplace-batch'],
  'src/lib/pixelOps/anisotropic.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/bilateral.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/borderedPhotoPrint.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/canny.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/clahe.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/cleanPageProtocol.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/cleanPageWorkerClient.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/connectedComponents.ts': ['menu-rare-mask-pieces', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/crosshatch.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/dehaze.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/equalize.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/evenLighting.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/exposureFusion.ts': ['menu-rare-photographic-merge', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/filters2Wasm.ts': ['menu-rare-photographic-merge', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/floydSteinberg.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/focusStack.ts': ['menu-rare-photographic-merge', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/halftoneCmyk.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/hidePrivate/findPrivateFaces.ts': ['menu-rare-hide-private-faces', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/hidePrivate/hidePrivateDetailsProtocol.ts': ['menu-rare-hide-private', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient.ts': ['menu-rare-hide-private', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/hidePrivate/hidePrivateTypes.ts': ['menu-rare-hide-private', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/hidePrivate/redactPixels.ts': ['menu-rare-hide-private', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/imagePyramid.ts': ['menu-rare-photographic-merge', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/kuwahara.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/lowPoly.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/lowPolyDetail.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/lutCube.ts': ['lut-picker', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/median.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/multiShotStacks.ts': ['menu-rare-photographic-merge', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/nlm.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/normalMap.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pageClean.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pageClosedQuad.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pageGeometry.ts': ['menu-rare-clean-page', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/photoDeblur.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/photoDehaze.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/photoDenoise.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/photoJpegRepair.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/photoSoftnessSquares.ts': ['menu-rare-photo-softness', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pixelArt.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pixelProvenance.ts': ['pixel-provenance', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/pixelSort.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/retinex.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/scalarFieldFilter.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/slic.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/stipple.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/stippleDots.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/totalVariation.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/pixelOps/xdog.ts': ['whole-layer-filters', 'whole-layer-pixel-ops'],
  'src/lib/platform/indexedDb.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/project/projectFileKinds.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/retainedBufferBytes.ts': ['worker-codec-core', 'editor-core'],
  'src/lib/selection/subjectBackgroundFill.ts': ['set-photo-math', 'marketplace-batch'],
  'src/model/EmbeddedSource.ts': ['worker-codec-core', 'editor-core'],
  'src/model/Layer.ts': ['worker-codec-core', 'editor-core'],
  'src/model/LutAsset.ts': ['worker-codec-core', 'editor-core'],
  'src/model/Selection.ts': ['worker-codec-core', 'editor-core'],
  'src/ui/automation/agentRun/AgentProjectBriefEditor.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskBeforePreview.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskCropDraftOverlay.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskCutoutFinderAsk.tsx': ['menu-rare-ask-object-finder-ui', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskHandTurn.tsx': ['agent-ask-hand', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskKeptPill.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskNumbers.tsx': ['agent-ask-numbers', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskReferencePill.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskRefineRow.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetCompareView.tsx': ['ask-set-compare', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetDiscardDialog.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetEngineBlocked.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetEnginePhotoChoice.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetProjectLookSave.tsx': ['project-methods', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetReviewSurface.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetRuntime.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetScopeLine.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetSheet.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskSetStartingPoints.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskTapQuestion.tsx': ['agent-ask-numbers', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/AskVersionsStrip.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/activity/askStatusCopy.ts': ['agent-run-contracts', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/AskAreaCursor.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/AskAreaPhotoTag.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/AskAreaThingsRow.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/AskAreaVectorEdge.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaAnchor.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster.ts': ['segmentation-worker-math', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaBrushSize.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaLayerJobs.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaThings.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaThingsFollow.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/askAreaWholeThing.ts': ['menu-rare-whole-thing', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/useAskAreaPanPassThrough.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/area/useAskAreaThingsLook.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askCanvasExtension.ts': ['canvas-extension', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askCopy.ts': ['agent-leaf', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askMeasuredFixBlocked.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askProjectRestState.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askRefineRowCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askRefineRowModel.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetCompare.ts': ['ask-set-compare', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetEngineAllowance.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetEngineCanvas.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetEngineOutcomes.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetGridResults.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetInspectionRegions.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetInstructions.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetKeepStep.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetKeepStepCopy.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetPreviewTabs.ts': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetProgress.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetProjectLookCopy.ts': ['agent-leaf', 'agent-run-contracts', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetProjectRevert.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetRecipe.ts': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetReviewCopy.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetSourceRevision.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetStorage.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetTilePure.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetToProjectLook.ts': ['agent-leaf', 'agent-run-contracts', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askSetTypes.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/askVersionsCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/AskContextPanel.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/ContextRecordCard.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/ProjectContextHandoffReview.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/ProjectContextSelectionControls.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/SaveDirectionPanel.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/SavePreferencePanel.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/SaveUnresolvedChoicePanel.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/SavedContextDraftAction.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/SavedContextWordsReview.tsx': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/contextPresentationTypes.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/contextSelectionCopy.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/projectContextController.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/projectContextSelectionReviewModel.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/savedContextWordsCopy.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/useProjectContextController.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/useProjectContextSelectionReview.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/context/useSavedContextWordsReview.ts': ['agent-ask-context', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/DemonstrationHistoryPanel.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/DemonstrationRangeReview.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/FollowThisEditReview.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/demonstrationRangeCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/followThisEditCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/demonstration/useDemonstrationForeground.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/group-engine/GroupEngineCard.tsx': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/group-engine/groupEngineCopy.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/group-engine/groupEngineFacts.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/group-engine/groupEngineSetPort.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/group-engine/useGroupEngineRun.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/host/AskProjectExport.tsx': ['agent-ask-export', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/host/askProjectExportFile.ts': ['agent-ask-export', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/host/askProjectLookPort.ts': ['agent-leaf', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/namedThing.ts': ['menu-rare-ask-object-finder-ui', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/ProtectedAreaControls.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/RegionRectangleDraft.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/RegionRefinementControls.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/RegionReviewPanel.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/protectionCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/reviewed-areas-lazy/ReviewedAreasReview.tsx': ['agent-reviewed-areas', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/reviewed-areas-lazy/reviewedAreaPreview.ts': ['agent-reviewed-areas', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/regions/reviewedAreasCopy.ts': ['agent-review', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/SeriesComparisonReview.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/SeriesGroupReview.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/SeriesKeepReview.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/SeriesReviewPanel.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.tsx': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/series/seriesReviewController.ts': ['agent-ask-replay', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetController.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetEngine.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetFollowUps.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetInspection.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetKeepUndo.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetPreparation.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetReviewLeave.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetScope.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetSession.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/partner/useAskSetTiles.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/automation/agentRun/creative/references/ReferenceProvenance.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/references/ReferenceTray.tsx': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/creative/references/referenceCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/EngineCopyCommand.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/EngineDoor.tsx': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/EngineProblemFixRow.tsx': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/EngineSignal.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/EngineStateMark.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageActionBar.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageActivityTimeline.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageAssignmentLedger.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageCandidateFilmstrip.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageCandidateInspector.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageCompareView.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/GeneralImageFailedOptions.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageFailureCard.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageFollowups.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageInspectorDialog.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageLayerProgramPanel.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageLiveRequirements.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodCompatibility.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodLocalization.tsx': ['agent-image-core', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodObservations.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageMethodSupportSetEvidence.tsx': ['agent-image-core', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageMethods.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageNativeInspection.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImagePaceControl.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImagePerformance.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImagePhaseGlyph.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImagePhotoWarmup.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImagePreviewImage.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageProgress.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageQueuedDirection.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageReconnect.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/GeneralImageRecovery.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageRegionLocator.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageRegionSpotlight.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageRegionStatus.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageRetry.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageSendCard.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageSetup.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageStepRail.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskHost.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskParts.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageThreadLiveLine.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/GeneralImageWorkerCaps.tsx': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/ImageLimitField.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/LocalImageReview.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/OnePictureSendCard.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/SendCardButton.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionAllowance.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionBlobImage.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionBudgetFields.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionCanary.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionCensus.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionCounts.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionEditionPanel.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionIndividualControls.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionInspection.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionLearningOption.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionMethodSettings.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionNumericRepairHistory.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionNumericRepairOption.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionPage.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionReferenceSetup.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionReferenceStatus.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionRepairActivity.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionRequestSummary.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionRetryDialog.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionReviewGrid.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionRunSummary.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionSampleOption.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionSampleStatus.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionStoredPage.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/CollectionTask.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/UnreadableCollections.tsx': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionCopy.ts': ['agent-image-core', 'agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionCurrentness.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionDraftHolds.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionEditionCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionIndividualCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionLearningCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionLearningDraft.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionNumericRepair.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionNumericRepairCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionOutcomeReason.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionPrepare.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionReattachment.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionReferenceCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionReferenceUi.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionResumeMode.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionReviewCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionRunSummaryCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionRunSummaryModel.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionSampleCopy.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/collectionSampleUi.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/useCollectionIndividual.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/useCollectionLearning.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/useCollectionReviewPage.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/collection/useCollectionRevision.ts': ['agent-image-collection', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/desktopEngineStart.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineDoorCommandOnAsk.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineDoorCopy.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineDoorFocus.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineDoorSeat.tsx': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineDoorView.ts': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/engineFailFastGuard.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineFailureView.ts': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/engineProblemCopy.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/engineProblemFix.ts': ['agent-ask-surfaces', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/engineProblemFixCopy.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/engineProblemFreshness.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageActionCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageAreaPreview.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageAsset.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCandidateCopy.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCollectionHandoff.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCollectionIndividualCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCollectionLearningCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCollectionRevisionCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCompareCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageConnection.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageConnection.worker.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageConnectionCopy.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageConnectionProbe.ts': ['agent-image-core', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageCopy.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageDiagnostic.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageDisplayNames.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/generalImageDraftSettle.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageEstimate.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/generalImageFailureCardCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageFailureHelp.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageFollowupCauseCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageInspectorCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageKeepAgainCanvas.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageKeepProblem.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageKeepable.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageLedgerCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageLiveLine.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageLiveLineCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageLiveRequirementsCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMethodCompatibilityCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMethodLearningCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMethodLocalizationCopy.ts': ['agent-image-core', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMethodsCopy.ts': ['agent-image-core', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMethodsSelection.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageMoney.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePaidDisclosure.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePartialMask.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePartialProgress.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePerformanceCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePerformanceSummary.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImagePlainNotes.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageProjectReferences.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageRecoveryContext.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageRecoveryCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageRegionLink.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageResultLine.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageResultLineCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageResultPlacement.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageRouteOffer.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/generalImageScrollport.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageSendCardCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageSendCardKeys.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/generalImageSendDisclosure.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageSessionSetup.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageSetupCopy.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageStageTiming.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageStatus.worker.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageTaskAssets.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageTaskCompletion.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageTaskSentences.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageThreadSeat.ts': ['agent-leaf', 'agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageUnsentRequest.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/generalImageWorkspaceTypes.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/localImageReviewCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/onePictureCopy.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/onePictureLaunch.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/onePictureMark.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/resultScreenCanvas.browserFixture.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/resultScreenCanvas.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/runEngineHandshakeProbe.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/runEngineProbe.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useCandidateImageUrl.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useCutOut.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useGeneralImageArrivalNotice.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useGeneralImageKeepAgain.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo.ts': ['agent-run', 'agent-image-task'],
  'src/ui/automation/agentRun/generalImage/useGeneralImageThreadTurn.tsx': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useKeptMark.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useLimitOverAnnouncement.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useOnePicture.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useOnePictureMark.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useOnePictureUndo.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useSendCardSeat.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/generalImage/useSteadyControls.ts': ['agent-image-task', 'agent-run'],
  'src/ui/automation/agentRun/project/ProjectSeriesContinuationPanel.tsx': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/ProjectSeriesReview.tsx': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesContinuation.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesContinuationCopy.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesCopy.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesManifestCopy.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesRehearsalAdapter.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/project/projectSeriesReviewModel.ts': ['agent-project', 'agent-run'],
  'src/ui/automation/agentRun/projectBriefEditorCopy.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/projectBriefProtection.ts': ['agent-ask-surfaces', 'agent-run'],
  'src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts': ['agent-review', 'agent-run'],
  'src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts': ['agent-image-program', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageCanvasSafety.ts': ['agent-image-core', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageLivePreview.ts': ['agent-image-core', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageNativeAdjustmentStage.ts': ['agent-image-program', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageNativeStage.ts': ['agent-image-program', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageNativeStagePlan.ts': ['agent-image-program', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/generalImageNativeStageResources.ts': ['agent-image-program', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/openCheckedGeneralImageCollectionSource.ts': ['agent-image-collection', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionIndividualSource.ts': ['agent-image-collection', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionLearningSource.ts': ['agent-image-collection', 'agent-image-task'],
  'src/ui/canvas/agent/generalImage/openGeneralImageCollectionRevisionSource.ts': ['agent-image-collection', 'agent-image-task'],
  'src/ui/canvas/agent/partner/askPreparation.worker.ts': ['askPreparation.worker', 'agent-run'],
  'src/ui/canvas/agent/partner/askPreparationWorkerClient.ts': ['agent-leaf', 'agent-run'],
  'src/ui/canvas/agent/partner/askPreparationWorkerProtocol.ts': ['agent-preparation-shared', 'agent-run'],
  'src/ui/canvas/agent/partner/askSetFrame.ts': ['agent-set-pixels', 'agent-run'],
  'src/ui/canvas/agent/partner/askSetFraming.ts': ['agent-set-pixels', 'agent-run'],
  'src/ui/canvas/agent/partner/askSetFullSizeKeep.ts': ['agent-ask-set', 'agent-run'],
  'src/ui/canvas/agent/partner/askSetWorkerOps.ts': ['agent-set-pixels', 'agent-run'],
  'src/ui/canvas/agent/partner/carryBackdropOn.ts': ['agent-set-pixels', 'agent-run'],
  'src/ui/canvas/agent/partner/creativePartnerSubjectBackground.ts': ['marketplace-batch', 'agent-run'],
  'src/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy.ts': ['agent-leaf', 'agent-run'],
  'src/ui/canvas/agent/partner/redrawForSet.ts': ['agent-set-pixels', 'agent-run'],
  'src/ui/projects/marketplace-batch-lazy/pointObjectCutout.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts': ['local-segmentation', 'marketplace-batch'],
  'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts': ['segmentation-worker-math', 'marketplace-batch'],
  'src/ui/projects/project-methods-lazy/projectMethodSamConnection.ts': ['project-method', 'project-methods'],
  'src/ui/projects/snapshot-open-lazy/snapshotOpenTabIdentity.ts': ['snapshot-open-identity', 'library-snapshot-open'],
} as const;

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name) || entry.name.includes('.test.')) return [];
    return [relative(process.cwd(), path)];
  });
}

function matchingPinnedChunks(id: string): string[] {
  return [...new Set(MANUAL_CHUNK_SOURCE_PINS
    .filter((pin) => {
      const sourceId = `/${pin.path}`;
      return pin.match === 'exact' ? id.endsWith(sourceId) : id.includes(sourceId);
    })
    .map((pin) => pin.chunk))];
}

function sourcePinCollisions(paths: readonly string[]): Record<string, string[]> {
  return Object.fromEntries(paths.flatMap((path) => {
    const matchingChunks = matchingPinnedChunks(`/repo/${path}`);
    return matchingChunks.length > 1 ? [[path, matchingChunks]] : [];
  }));
}

/** Source admission oracle, separate from the production pin registry. */
const REVIEWED_WORKFLOW_SOURCE_PINS = [
  { chunk: 'automation-panel', match: 'exact', path: 'src/lib/automation/recipe/automationBridgeHealth.ts' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/layerMaskReviewConfirm.ts' },
  { chunk: 'library-version-review', match: 'exact', path: 'src/ui/primitives/compareSplitControls.tsx' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/exportRecord/multiPresetExportRecord.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/ui/projects/projectBatchExportRecords.ts' },
  { chunk: 'channel-mixer-review', match: 'exact', path: 'src/ui/panels/adjust/channelMixerEditorCopy.ts' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/useMaskPropertyPreview.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/layout/systemFileRows.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/lib/platform/keepUnsavedEdits.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/summary.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportSizePresets.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportDeliveryPreset.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportBatchCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportDeepColorCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportPreviewCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportOptionsDisclosure.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportFlowCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportWorkspaceCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportQueuePanel.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportPresetInventoryCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPresetDeliverySummary.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPresetPanel.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportFormatSetCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportSourceReviewCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportByteLimitCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportRemainingRevisionCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportRunManifest.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportByteLimitModel.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportByteLimitField.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportByteLimitPanel.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportFormatSetModel.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportFormatSetPanel.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportWorkspaceModel.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportRemainingRevisionModel.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportPresetInventory.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportPresetInventory.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportEncodingComparisonOwner.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportEncodingComparisonOwnerCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportWidthSetOwner.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportWidthSetOwnerCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportDeliveryReceiptOwnerCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportDeliveryReceiptOwner.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportCompletionCopy.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportMoreOptions.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportFlowSettings.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportDialog.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportMetadataSection.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportAiMark.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/project/tiffExportLoss.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/TiffExportLossNotice.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportScopeFallback.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPreviewToolbar.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPreviewViewport.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportQuickPresetChips.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportPreviewStatus.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportPreviewView.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportPreviewEncodes.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPreviewDivider.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportPreviewState.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportChoiceSizes.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportSizeFit.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/lastExportFiles.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportAllSizes.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportOpenPhotosButton.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useWhiteEdge.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportPaperRow.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportSizeTabs.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/ExportWebpRefusal.tsx' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportSizeFit.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportChoiceFile.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportPreviewDetail.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportDeliveryReceipt.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportDeliveryReceiptModel.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/useExportSourceReview.ts' },
  { chunk: 'export-dialog', match: 'exact', path: 'src/ui/dialogs/exportScopeCopy.ts' },
  { chunk: 'content-aware-scale', match: 'exact', path: 'src/lib/seamCarving.ts' },
  { chunk: 'content-aware-scale', match: 'exact', path: 'src/ui/canvas/pixelOps/contentAwareScaleCooperative.ts' },
  { chunk: 'wand-select-host', match: 'exact', path: 'src/tools/select/wandSelectWorkerFactory.ts' },
  { chunk: 'wand-select-host', match: 'exact', path: 'src/tools/select/wandSelectWorkerHost.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/lib/platform/host/desktopBridgeContract.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/lib/platform/host/desktopPlatformHost.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/dialogs/accounts/DesktopAccountsDialog.tsx' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/dialogs/accounts/useDesktopAccounts.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/dialogs/accounts/desktopAccountsActions.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/dialogs/accounts/accountsCopy.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/layout/SystemMenuFileRows.tsx' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/layout/shareFinishedPhoto.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/layout/systemMenu.ts' },
  { chunk: 'desktop-host', match: 'exact', path: 'src/ui/layout/systemMenuLayout.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/colorProfile.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/open.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/density.ts' },
  { chunk: 'image-open', match: 'exact', path: 'src/lib/image/srgbSource.ts' },
  { chunk: 'composite-export', match: 'exact', path: 'src/ui/canvas/hooks/compositeExportActions.ts' },
  { chunk: 'composite-export', match: 'exact', path: 'src/ui/canvas/snapshot/exportRegions16.ts' },
  { chunk: 'crop-controls', match: 'exact', path: 'src/ui/canvas/overlay/CropActionStrip.tsx' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/SelectedTextFormatEditor.tsx' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/textFormatModel.ts' },
  { chunk: 'text-format', match: 'exact', path: 'src/ui/panels/text-format-lazy/textFormatCopy.ts' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/CapturedColorComparison.tsx' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/capturedColorComparisonModel.ts' },
  { chunk: 'color-comparison', match: 'exact', path: 'src/ui/panels/color-comparison-lazy/capturedColorComparisonCopy.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshop.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopEmbeddedSourceEnvelope.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopEmbeddedSources.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAiMark.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopRoom.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAdjustmentImport.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopAdjustments.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopSpecialLayers.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopTextImportFidelity.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopTextExport.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopShownLayers.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopColorModes.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopFillLayer.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopMixing.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopMaskExport.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopOnePicture.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopReadingLoss.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopStoredPicture.ts' },
  { chunk: 'photoshop', match: 'exact', path: 'src/lib/project/photoshopUnpacking.ts' },
  { chunk: 'photoshop-vendor', match: 'exact', path: 'src/lib/project/psdCompressionAdapter.ts' },
  { chunk: 'gpu-paint', match: 'exact', path: 'src/engine/gpuPaint.ts' },
  { chunk: 'wand-select-host', match: 'prefix', path: 'src/tools/select/wandSelect.worker.ts' },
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
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/ProjectDeliverables.tsx' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/deliverablesCopy.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/deliveryReports.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/ui/projects/destinations/useProjectDeliveries.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/destination.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/deliveryState.ts' },
  { chunk: 'project-deliverables', match: 'exact', path: 'src/lib/library/deliverables/deliveryStore.ts' },
  { chunk: 'project-home', match: 'prefix', path: 'src/ui/projects/home-lazy/' },
  { chunk: 'project-families', match: 'prefix', path: 'src/ui/projects/families-lazy/' },
  { chunk: 'project-families', match: 'exact', path: 'src/lib/library/productSheet.ts' },
  { chunk: 'project-overview', match: 'prefix', path: 'src/ui/projects/overview-lazy/' },
  { chunk: 'project-products', match: 'prefix', path: 'src/ui/projects/products-lazy/' },
  { chunk: 'project-products', match: 'prefix', path: 'src/lib/library/products-lazy/' },
  { chunk: 'selection-refinement-host', match: 'exact', path: 'src/ui/canvas/SelectionRefinementMount.tsx' },
  { chunk: 'selection-refinement-host', match: 'exact', path: 'src/ui/canvas/selectionRefinementPlacement.ts' },
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/ui/canvas/selection-refinement-lazy/' },
  { chunk: 'selection-refinement', match: 'exact', path: 'src/engine/gl/selectionRefinementPreview.ts' },
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/tools/select/quickSelect/' },
  { chunk: 'selection-refinement', match: 'prefix', path: 'src/ui/canvas/transform-selection-lazy/' },
  { chunk: 'selection-refinement', match: 'exact', path: 'src/lib/selection/transformSelection.ts' },
  { chunk: 'selection-refinement', match: 'exact', path: 'src/lib/selection/edgeRefinementMask.ts' },
  { chunk: 'mask-reuse', match: 'prefix', path: 'src/ui/panels/mask-reuse-lazy/' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/MaskCommandDialog.tsx' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/dialogs/LayerMaskReviewDialogHost.tsx' },
  { chunk: 'mask-reuse', match: 'exact', path: 'src/ui/canvas/overlay/MaskViewNotice.tsx' },
  { chunk: 'gradient-ramp', match: 'prefix', path: 'src/ui/panels/gradient-ramp-lazy/' },
  { chunk: 'gradient-ramp', match: 'exact', path: 'src/ui/layout/GradientStopHandles.tsx' },
  { chunk: 'library-source-recovery', match: 'prefix', modes: ['hosted'], path: 'src/ui/projects/source-recovery-lazy/' },
  { chunk: 'export-comparison', match: 'prefix', path: 'src/ui/dialogs/export-comparison-lazy/' },
  // Install-precache trim (u-jobhistbudget): copy modules only the export dialogs and batch review imported.
  { chunk: 'export-dialog', match: 'exact', path: 'src/lib/export/exportCodecCopy.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportFileSize.ts' },
  { chunk: 'target-review', match: 'prefix', path: 'src/ui/automation/jobs/target-review-lazy/' },
  { chunk: 'guide-workflow', match: 'prefix', path: 'src/ui/canvas/guide-workflow-lazy/' },
  { chunk: 'layer-clipping', match: 'prefix', path: 'src/ui/panels/layer-clipping-lazy/' },
  { chunk: 'blend-if-review', match: 'prefix', path: 'src/ui/panels/blend-if-review-lazy/' },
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
  { chunk: 'marketplace-batch', match: 'prefix', path: 'src/ui/projects/marketplace-batch-lazy/' },
  { chunk: 'marketplace-batch', match: 'prefix', path: 'src/lib/marketplace/' },
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/lib/selection/subjectBackgroundFill.ts' },
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutFull.ts' },
  { chunk: 'marketplace-batch', match: 'exact', path: 'src/ui/canvas/agent/partner/creativePartnerSubjectBackground.ts' },
  { chunk: 'document-close-review', match: 'prefix', path: 'src/ui/canvas/document-close-review-lazy/' },
  { chunk: 'document-close-review', match: 'exact', path: 'src/ui/dialogs/ProjectSaveDetailsDialog.tsx' },
  { chunk: 'layer-photographic-merge', match: 'prefix', path: 'src/ui/panels/layer-photographic-merge-lazy/' },
  { chunk: 'effect-settings-reuse', match: 'prefix', path: 'src/ui/panels/effect-settings-reuse-lazy/' },
  { chunk: 'export-delivery-review', match: 'prefix', path: 'src/ui/dialogs/export-delivery-review-lazy/' },
  { chunk: 'history-return', match: 'prefix', path: 'src/ui/panels/history-return-lazy/' },
  { chunk: 'channel-mixer-review', match: 'prefix', path: 'src/ui/panels/channel-mixer-review-lazy/' },
  { chunk: 'library-version-review', match: 'prefix', path: 'src/ui/projects/version-review-lazy/' },
  { chunk: 'saved-selection-management', match: 'prefix', path: 'src/ui/dialogs/saved-selection-management-lazy/' },
  { chunk: 'batch-export-review', match: 'prefix', path: 'src/ui/projects/batch-export-review-lazy/' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportSettings.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/projectExportSettings.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportNamePlanner.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportPresets.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/batchExportNameTemplate.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/export/folderConflictWriter.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/export/replaceRule.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/exportReceipts.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/knownOriginals.ts' },
  { chunk: 'batch-export-review', match: 'exact', path: 'src/lib/library/projectFileAiMark.ts' },
  { chunk: 'agent-reviewed-areas', match: 'prefix', path: 'src/ui/automation/agentRun/creative/partner/regions/reviewed-areas-lazy/' },
] as const;

const REVIEWED_WORKFLOW_SOURCE_OVERRIDES = [
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/brandMarks.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/cornerGraphic.ts' },
  { chunk: 'menu-rare-outline-edge', match: 'exact', path: 'src/lib/marketplace/outlineAtFullSize.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineFault.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineFromPhoto.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/outlineSpecks.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/plainPaper.ts' },
  { chunk: 'project-method-engine', match: 'exact', path: 'src/lib/marketplace/wordsAndPictures.ts' },
  { chunk: 'agent-set-pixels', match: 'exact', path: 'src/lib/marketplace/pointProductBackdrop.ts' },
  { chunk: 'agent-image-kernels', match: 'exact', path: 'src/lib/marketplace/backdropSampler.ts' },
  { chunk: 'look-photo-analysis', match: 'exact', path: 'src/lib/image/colorProfile.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/smoothBackdropCutout.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneMatch.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/subject.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/qualification.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/layout.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneSampling.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneAnchorEvidence.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneAnchors.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/toneCompactHardware.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/selection/subjectBackgroundFill.ts' },
  { chunk: 'set-photo-math', match: 'exact', path: 'src/lib/marketplace/setSummary.ts' },
  { chunk: 'snapshot-open-identity', match: 'exact', path: 'src/ui/projects/snapshot-open-lazy/snapshotOpenTabIdentity.ts' },
  { chunk: 'image-file-headers', match: 'exact', path: 'src/lib/image/srgbSource.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/sizePack.worker.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/contract.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/workerProtocol.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/process.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/admission.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/jpegTables.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/baselineJpeg.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/jpegDecode.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/export/pngSizePack/plan.ts' },
  { chunk: 'lab-color', match: 'exact', path: 'src/lib/marketplace/color.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/marketplace/resample.ts' },
  { chunk: 'codec-worker-pack', match: 'exact', path: 'src/lib/marketplace/types.ts' },

  { chunk: 'local-segmentation', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/subjectCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/subjectCutoutLocal.ts' },
  // The subject-cutout worker's point-object job imports it; its imports are all worker math.
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/ui/projects/marketplace-batch-lazy/pointObjectCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/plainBackgroundCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/contrastSubjectCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/busySceneCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/litBackdropCutout.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/pointObjectParts.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/morphology.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/cutoutDetails.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/marketplace/maskSanity.ts' },
  { chunk: 'segmentation-worker-math', match: 'exact', path: 'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts' },
] as const;

describe('reviewed workflow source routing', () => {
  it('pins the complete admitted source set without broadening its residency', () => {
    const names = new Set<string>([
      ...REVIEWED_WORKFLOW_CHUNK_NAMES,
      'agent-reviewed-areas', 'image-open', 'composite-export', 'crop-controls', 'selection-refinement-host',
    ]);
    const configured = MANUAL_CHUNK_SOURCE_PINS.filter(pin => names.has(pin.chunk));
    expect(configured).toEqual(REVIEWED_WORKFLOW_SOURCE_PINS);
    const files = sourceFiles(resolve(process.cwd(), 'src'));
    for (const override of REVIEWED_WORKFLOW_SOURCE_OVERRIDES) {
      expect(MANUAL_CHUNK_SOURCE_PINS).toContainEqual(override);
      expect(files).toContain(override.path);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${override.path}`, mode)).toBe(override.chunk);
      }
    }
    for (const pin of REVIEWED_WORKFLOW_SOURCE_PINS) {
      const members = files.filter(path => pin.match === 'exact' ? path === pin.path : path.startsWith(pin.path));
      expect(members.length, `dead source admission: ${pin.path}`).toBeGreaterThan(0);
      for (const path of members) {
        for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
          const override = REVIEWED_WORKFLOW_SOURCE_OVERRIDES.find(entry => entry.path === path);
          const expected = 'modes' in pin && !pin.modes.some(allowed => allowed === mode) ? undefined : override?.chunk ?? pin.chunk;
          expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe(expected);
        }
      }
    }
  });

  it('keeps reviewed areas ahead of the broad workspace pin', () => {
    const broad = MANUAL_CHUNK_SOURCE_PINS.findIndex(pin => pin.path === 'src/ui/automation/agentRun/');
    expect(broad).toBeGreaterThan(-1);
    for (const path of [
      'src/ui/automation/agentRun/creative/partner/regions/reviewed-areas-lazy/',
    ]) {
      const index = MANUAL_CHUNK_SOURCE_PINS.findIndex(pin => pin.path === path);
      expect(index).toBeGreaterThan(-1);
      expect(index).toBeLessThan(broad);
    }
  });
});

describe('the ordered source-pin collision contract', () => {
  it('keeps every filesystem collision and its winner/shadowed order explicit', () => {
    const collisions = sourcePinCollisions(sourceFiles(resolve(process.cwd(), 'src')));
    expect(collisions).toEqual(EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS);

    for (const [path, [winner]] of Object.entries(EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS)) {
      const mode = AGENTIC_PROVIDER_SOURCES.includes(path) ? 'agentic' : 'standalone';
      expect(manualChunkForPinnedSource(`/repo/${path}`, mode), path).toBe(winner);
    }
  });

  it('detects a nested source suffix collision as a literal-oracle failure', () => {
    const nestedPath = 'src/fixtures/src/lib/pixelOps/canny.ts';
    const nestedId = `/repo/${nestedPath}`;

    expect(matchingPinnedChunks(nestedId)).toEqual(['whole-layer-filters', 'whole-layer-pixel-ops']);
    expect(manualChunkForPinnedSource(nestedId)).toBe('whole-layer-filters');

    const collisionsWithUnexpectedSource = sourcePinCollisions([
      ...sourceFiles(resolve(process.cwd(), 'src')),
      nestedPath,
    ]);
    expect(collisionsWithUnexpectedSource).not.toEqual(EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS);
  });
});

/**
 * The modules of the project automation workspace graph that have no static
 * value importer outside it, and the five modules of the OpenAI provider seat.
 *
 * Written out rather than derived from the pin list, for the reason the
 * whole-layer block above gives: a list derived from the pins shrinks along with
 * a deleted pin instead of failing.
 */
const PROJECT_AUTOMATION_SOURCES: readonly string[] = [
  'src/ui/automation/applyRecordedSteps/projectAutomationSelection.ts',
  'src/lib/automation/provider/localPlanningFailure.ts',
  'src/lib/automation/project/memory/procedureSkillRetrieval.ts',
  'src/lib/automation/agent/local/agentLocalRegionHandoff.ts',
  'src/lib/automation/spatial/regionSuggestionText.ts',
  'src/ui/automation/shared/BatchTreatmentJourney.tsx',
  'src/lib/automation/project/projectVisualAnalysis.ts',
  'src/ui/automation/applyRecordedSteps/projectAutomationWorkspaceCopy.ts',
  'src/ui/automation/jobs/automationCurrentRunCopy.ts',
  'src/ui/automation/applyRecordedSteps/ProjectAutomationWorkspace.tsx',
  'src/ui/automation/jobs/AutomationCurrentRun.tsx',
  'src/lib/automation/project/projectIntentTreatmentHandoff.ts',
  'src/lib/automation/spatial/localSpatialReview.ts',
  'src/lib/automation/spatial/regionSuggestionProvenance.ts',
  'src/lib/automation/spatial/regionalBlurFullResolutionIntegrity.ts',
  'src/lib/automation/spatial/spatialCleanup.ts',
  'src/lib/automation/spatial/spatialCleanupReceiptExport.ts',
  'src/lib/automation/spatial/spatialTreatment.ts',
  'src/lib/automation/spatial/spatialTreatmentReceiptExport.ts',
  'src/lib/automation/spatial/spatialTreatmentReceiptExportV3.ts',
  'src/lib/automation/spatial/spatialTreatmentReceiptExportV4.ts',
  'src/lib/automation/spatial/spatialTreatmentV3.ts',
  'src/lib/automation/spatial/spatialTreatmentV4.ts',
];

const AGENT_PROVIDER_SOURCES: readonly string[] = [
  'src/lib/automation/recipe/toolCalls.ts',
  'src/lib/automation/recipe/toolCatalog.ts',
  'src/lib/automation/provider/responsesProtocol.ts',
  'src/lib/automation/provider/localOnlyStatus.ts',
  'src/lib/automation/provider/openaiSmoke.ts',
  'src/lib/automation/provider/openaiBrowser.ts',
  'src/lib/automation/provider/openaiBrowserApiResult.ts',
  'src/lib/automation/provider/visionGrid.ts',
  // CC's agentic-only closed transports share this existing optional family.
  'src/lib/automation/provider/creativeBrowserProviderAdmission.ts',
  'src/lib/automation/provider/creativeBrowserProviderTurn.ts',
  'src/lib/automation/provider/creativePartnerBrowserTurn.ts',
  'src/lib/automation/provider/agentBrowserProviderTurn.ts',
  'src/lib/automation/provider/boundedJsonResponse.ts',
  'src/lib/automation/provider/hostedAgentTurnLimits.ts',
  // The creative-partner provider stage that turn runs.
  'src/lib/automation/agent/creativePartner/providerAdapter.ts',
  'src/lib/automation/agent/creativePartner/providerCoverage.ts',
  'src/lib/automation/agent/creativePartner/providerLedger.ts',
  'src/lib/automation/agent/creativePartner/providerPrompt.ts',
  'src/lib/automation/agent/creativePartner/providerRequest.ts',
  'src/lib/automation/agent/creativePartner/providerResponse.ts',
  'src/lib/automation/agent/creativePartner/providerValidation.ts',
];

/** The Node transports the agentic artifact alone contains. */
const AGENTIC_PROVIDER_SOURCES: readonly string[] = [
  'src/lib/automation/provider/geminiNodeTransport.ts',
  'src/lib/automation/provider/openaiNodeTransport.ts',
];

/**
 * Members of the one baseline `assets/ProjectAutomationWorkspace-*.js` chunk that
 * are deliberately NOT pinned, because each has a static value importer that is
 * itself install-precached. Pinning one would red
 * `evaluatePrecacheStaticImportBoundary` — correctly — so this list is the other
 * half of the eviction's contract, and a later lane adding one of these to the
 * pin block should fail here first rather than at a build.
 */
const DELIBERATELY_PRECACHED_NEIGHBOURS: readonly string[] = [
  'src/lib/referenceImages/types.ts',
  'src/lib/referenceImages/encodedImage.ts',
  'src/lib/image/encodedDimensions.ts',
];

describe('the recipe runner and provider pins resolve to their roots, in order', () => {
  it('binds every project automation source to the first-use root', () => {
    for (const path of PROJECT_AUTOMATION_SOURCES) {
      expect(`${path} -> ${String(manualChunkForPinnedSource(`/${path}`))}`)
        .toBe(`${path} -> project-automation`);
    }
  });

  it('binds every provider seat source to the first-use root', () => {
    for (const path of AGENT_PROVIDER_SOURCES) {
      expect(`${path} -> ${String(manualChunkForPinnedSource(`/${path}`))}`)
        .toBe(`${path} -> agent-provider`);
    }
    for (const path of AGENTIC_PROVIDER_SOURCES) {
      expect(manualChunkForPinnedSource(`/${path}`, 'agentic'), path).toBe('agent-provider');
    }
  });

  it('keeps Creative Partner assignments optional and series in its project family', () => {
    expect(manualChunkForPinnedSource('/src/lib/automation/agent/creativePartner/assignmentValidation.ts')).toBe('agent-leaf');
    expect(manualChunkForPinnedSource('/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts')).toBe('agent-ask-rules');
    expect(manualChunkForPinnedSource('/src/automationRuntime/creativePartner/assignmentCoordinator.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/src/ui/canvas/agent/creativePartnerMarkRemoval.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/src/ui/canvas/agent/creativePartnerNativeProof.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts')).toBe('agent-run');
    expect(manualChunkForPinnedSource('/src/lib/automation/agent/creativePartner/series/seriesPersistence.ts')).toBe('agent-project');
    expect(manualChunkForPinnedSource('/src/ui/automation/agentRun/creative/partner/AskExperience.tsx')).toBe('agent-run');
  });

  it('keeps shared neighbours in the precached graph', () => {
    // The other half of the contract. If one of these ever resolved to
    // `project-automation`, an install-precached chunk would statically import a
    // never-warmed root and an offline reload of that surface would fail to
    // resolve its module graph.
    for (const path of DELIBERATELY_PRECACHED_NEIGHBOURS) {
      const chunk = manualChunkForPinnedSource(`/${path}`);
      expect(`${path} -> ${String(chunk)}`).not.toBe(`${path} -> project-automation`);
      expect(`${path} -> ${String(chunk)}`).not.toBe(`${path} -> agent-provider`);
    }
  });

  it('keeps the eviction pins ahead of every prefix pin', () => {
    // The mechanism behind the three assertions above, pinned directly so a
    // failure names the cause rather than the symptom:
    // `manualChunkForPinnedSource` returns the FIRST matching pin, so a prefix
    // pin hoisted above this block silently captures part of it.
    const evictionIndexes = MANUAL_CHUNK_SOURCE_PINS
      .map((pin, index) => (pin.chunk === 'project-automation' || pin.chunk === 'agent-provider' ? index : -1))
      .filter((index) => index >= 0);
    expect(evictionIndexes).toHaveLength(
      PROJECT_AUTOMATION_SOURCES.length + AGENT_PROVIDER_SOURCES.length + PLANNER_CONTRACT_SOURCES.length + AGENTIC_PROVIDER_SOURCES.length,
    );
    const firstPrefixIndex = MANUAL_CHUNK_SOURCE_PINS.findIndex((pin) => pin.match === 'prefix');
    expect(firstPrefixIndex).toBeGreaterThan(-1);
    for (const index of evictionIndexes) expect(index).toBeLessThan(firstPrefixIndex);
  });
});

/**
 * The worker-build route (2026-09-11), the fifth registration in this file and
 * the only one with no chunk name. Vite builds Workers in a SEPARATE Rollup
 * pass and takes its output file names from config.worker.rollupOptions.output
 * — bundleWorkerEntry in the installed Vite, which spreads that object over its
 * own assets/-rooted defaults. So emittedChunkFileName, manualChunks and every
 * reserved root above are simply not consulted, and a worker importing the
 * whole-layer CPU kernels put them in install precache with a green gate.
 *
 * This block walks the same chain the reserved-name block walks, for a route
 * that is three patterns rather than a name map: routed by vite.config.ts,
 * filtered out of the install precache, charged to exactly one budget family,
 * banned from the boot preload list, and enumerated for the manifest builder.
 */
describe('vite.config.ts worker-build output route', () => {
  const workerOutput = (config as unknown as ViteConfigFactory)(
    { command: 'build', mode: 'production' },
  ).worker?.rollupOptions?.output ?? {};

  it('keeps overlay measurement and matte helpers in the pixel worker’s numerical dependency graph', () => {
    for (const file of ['overlayStrokeFootprint', 'overlayBridgeClosure', 'structuralRemovalFill']) {
      expect(manualChunkForPinnedSource(`/project/src/lib/automation/generalImage/${file}.ts`)).toBe('agent-pixel-math');
    }
  });

  it('routes all three worker output kinds through the reserved root', () => {
    // The step this file exists for, applied to the worker pass: a root
    // registered in chunk-policy.ts that the config never USES emits into
    // assets/ and joins the install precache — silently, with every byte
    // fence green. Reading the real config object is what closes that gap.
    expect(workerOutput.entryFileNames).toBe(workerEntryFileName);
    for (const name of ['askPreparation.worker', 'pixelPreparation.worker', 'subjectCutoutFull.worker', 'generalImageConnection.worker', 'generalImageStatus.worker']) {
      expect(workerEntryFileName({ name })).toBe('agent-lazy/[name]-[hash].js');
      expect(workerEntryFileName({ name: `${name}-other` })).toBe(workerOutputFileName('entry'));
    }
    expect(workerEntryFileName({ name: 'wholeLayerFilter.worker' })).toBe(workerOutputFileName('entry'));
    expect(workerEntryFileName({ name: 'photoLayerFilter.worker' })).toBe(workerOutputFileName('entry'));
    expect(workerEntryFileName({ name: 'photoNoiseFilter.worker' })).toBe(workerOutputFileName('entry'));
    expect(workerEntryFileName({ name: 'askPreparation.worker-other' })).toBe(workerOutputFileName('entry'));
    expect(workerOutput.chunkFileNames).toBe(workerOutputFileName('chunk'));
    expect(workerOutput.assetFileNames).toBe(workerOutputFileName('asset'));
    for (const kind of WORKER_OUTPUT_FILE_KINDS) {
      expect(workerOutputFileName(kind).startsWith(`${WORKER_ON_DEMAND_OUTPUT_ROOT}/`)).toBe(true);
    }
  });

  it('inlines dynamic codec imports in the classic worker output', () => {
    expect(workerOutput.inlineDynamicImports).toBe(true);
  });

  it('excludes application source from worker sourcemaps', () => {
    // Worker builds are a separate Rollup pass, so the main build's hidden-map
    // setting cannot protect maps emitted below worker-lazy/.
    expect(workerOutput.sourcemapExcludeSources).toBe(true);
  });

  it('completes the same chain every reserved root must complete', () => {
    expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain(`${WORKER_ON_DEMAND_OUTPUT_ROOT}/`);
    // Charged to exactly one family. Non-Agent, because the only planned
    // worker is the whole-layer CPU kernel worker reached from Image >
    // Filters, with no Agent Run workspace involved (bundle-audit §5.3
    // routes by fetcher, never by which program asked).
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain(WORKER_ON_DEMAND_OUTPUT_ROOT);
    expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain(WORKER_ON_DEMAND_OUTPUT_ROOT);
    // A worker entry is fetched by new Worker(url) and can never legitimately
    // be a modulepreload.
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain(WORKER_ON_DEMAND_OUTPUT_ROOT);
    // Enumerated for the manifest builder, so the exclusion is PROVEN by the
    // pure builder rather than resting on it never seeing the directory.
    expect(viteConfigSource).toContain(`resolve(dist, '${WORKER_ON_DEMAND_OUTPUT_ROOT}')`);
  });

  it('keeps worker output out of the install precache manifest', () => {
    const list = JSON.parse(buildPrecacheManifest([
      'assets/index-abc.js',
      `${WORKER_ON_DEMAND_OUTPUT_ROOT}/wholeLayerKernels-abc.js`,
      `${WORKER_ON_DEMAND_OUTPUT_ROOT}/seamCarving-abc.js`,
    ])) as string[];
    expect(list.some((path) => path.startsWith(`./${WORKER_ON_DEMAND_OUTPUT_ROOT}/`))).toBe(false);
    expect(list).toContain('./assets/index-abc.js');
  });

  it('is not reachable from the MAIN build name map', () => {
    // Scope, enforced from the other side: this root holds worker-pass output
    // and nothing else, so no main-build chunk name may resolve into it.
    for (const chunkName of [...RESERVED_CHUNK_NAMES, 'worker', 'worker-lazy', 'vendor']) {
      expect(emittedChunkFileName(chunkName).startsWith(`${WORKER_ON_DEMAND_OUTPUT_ROOT}/`)).toBe(false);
    }
  });
});

/**
 * The shape of vite.config.ts's default export, narrowed to the worker output
 * this block reads. Declared rather than imported from Vite so the assertion
 * is on the repo's own config object and not on a Vite type alias.
 */
interface ViteConfigFactory {
  (env: { command: string; mode: string }): {
    worker?: { rollupOptions?: { output?: {
      entryFileNames?: unknown;
      chunkFileNames?: unknown;
      assetFileNames?: unknown;
      sourcemapExcludeSources?: unknown;
      inlineDynamicImports?: unknown;
    } } };
  };
}


it('defers subject-background preparation with the shared cutout cache', () => {
  for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
    expect(manualChunkForPinnedSource('/repo/src/ui/canvas/agent/partner/creativePartnerSubjectBackground.ts', mode)).toBe('marketplace-batch');
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts', mode)).toBe('local-segmentation');
  }
  const host = readFileSync(resolve('src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts'), 'utf8');
  expect(host).toContain("import('./creativePartnerSubjectBackground')");
});

it('routes the unchanged shared numerical source into the marketplace root', () => {
  for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/agent/agentColorDifference.ts', mode)).toBe('marketplace-color-difference');
  }
  expect(emittedChunkFileName('marketplace-color-difference')).toBe('marketplace-batch-lazy/[name]-[hash].js');
  expect(emittedChunkFileName('marketplace-color-difference-extra')).toBe('assets/[name]-[hash].js');
  expect(NON_AGENT_ON_DEMAND_JS_ROOTS.filter(root => root === 'marketplace-batch-lazy')).toHaveLength(1);
  expect(AGENT_ON_DEMAND_JS_ROOTS).not.toContain('marketplace-batch-lazy');
});

describe('stable shared-chunk names', () => {
  const chunk = (name: string, moduleIds: string[], facadeModuleId: string | null = null) => ({ name, moduleIds, facadeModuleId });

  it('renames only the file, and only inside the same emitted root', () => {
    for (const { name, anchor } of STABLE_SHARED_CHUNK_NAMES) {
      expect(readFileSync(resolve(import.meta.dirname, '..', anchor), 'utf8').length).toBeGreaterThan(0);
      expect(emittedChunkFileName(name)).toBe('assets/[name]-[hash].js');
      expect(RESERVED_CHUNK_NAMES).not.toContain(name);
      for (const banned of BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES) expect(name.startsWith(banned)).toBe(false);
      expect(sharedChunkFileName(chunk('HistoryClearLoadBoundary', ['/repo/src/x.ts', `/repo/${anchor}`])))
        .toBe(`assets/${name}-[hash].js`);
    }
  });

  it('leaves entries, facades, unanchored chunks and other roots alone', () => {
    const anchor = `/repo/${STABLE_SHARED_CHUNK_NAMES[0].anchor}`;
    expect(sharedChunkFileName(chunk('Other', ['/repo/src/x.ts']))).toBe('assets/[name]-[hash].js');
    expect(sharedChunkFileName(chunk('Facade', [anchor], anchor))).toBe('assets/[name]-[hash].js');
    expect(sharedChunkFileName(chunk(AGENT_RUN_ON_DEMAND_CHUNK_NAMES[0], [anchor])))
      .toBe(emittedChunkFileName(AGENT_RUN_ON_DEMAND_CHUNK_NAMES[0]));
  });
});

it('keeps worker entrypoints out of the Ask UI barrel and keeps eager scheduling free of set math', () => {
  for (const [path, name, root] of [
    ['src/ui/canvas/agent/partner/askPreparation.worker.ts', 'askPreparation.worker', 'agent-lazy'],
    ['src/lib/automation/generalImage/pixelPreparation.worker.ts', 'pixelPreparation.worker', 'agent-lazy'],
    ['src/ui/canvas/segmentation-lazy/subjectCutout.worker.ts', 'subjectCutout.worker', 'worker-lazy'],
    ['src/lib/library/projectThumbnail.worker.ts', 'projectThumbnail.worker', 'worker-lazy'],
  ]) {
    expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe(name);
    expect(emittedChunkFileName(name!)).toBe(`${root}/[name]-[hash].js`);
  }
  expect(manualChunkForPinnedSource('/repo/src/lib/library/thumbnailBudget.ts')).toBe('worker-codec-core');
  expect(manualChunkForPinnedSource('/repo/src/lib/platform/tileStore.ts')).toBe('tile-store');
  expect(manualChunkForPinnedSource('/repo/src/lib/image/fastHeaderProbe.ts')).toBe('project-thumbnail-shared');
  expect(manualChunkForPinnedSource('/repo/src/lib/image/downsamplePixelBuffer.ts')).toBe('project-thumbnail-shared');
  expect(manualChunkForPinnedSource('/repo/src/lib/library/projectGridDerivativeStore.ts')).toBe('project-thumbnail-shared');
  expect(manualChunkForPinnedSource('/repo/src/lib/library/projectSnapshotCompositeRead.ts')).toBe('project-snapshot-read');
  expect(manualChunkForPinnedSource('/repo/src/lib/shell/askIdleScheduler.ts')).toBe('worker-codec-core');
  expect(manualChunkForPinnedSource('/repo/src/lib/selection/subjectMask.ts')).toBe('segmentation-worker-math');
  expect(emittedChunkFileName('segmentation-worker-math')).toBe('segmentation-lazy/[name]-[hash].js');
});

it('keeps shared local method pixel helpers in the set worker graph', () => {
  for (const file of ['methodLocalCastShadow', 'methodLocalContactShadow', 'methodLocalFraming', 'methodLocalOperations', 'methodLocalPixels', 'methodLocalSourceAlpha']) {
    expect(manualChunkForPinnedSource(`/repo/src/lib/automation/generalImage/${file}.ts`)).toBe('agent-set-pixels');
  }
});

it('keeps static value imports of installed project screens out of first-use roots', () => {
  const files = new Set(sourceFiles(resolve(process.cwd(), 'src')));
  for (const importer of ['src/ui/projects/ProjectDetail.tsx', 'src/ui/hub/ProjectsSection.tsx']) {
    const source = readFileSync(resolve(process.cwd(), importer), 'utf8');
    const importerDir = importer.slice(0, importer.lastIndexOf('/'));
    for (const match of source.matchAll(/^\s*import\s+(?!type\b)[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gmu)) {
      const specifier = match[1]!;
      const stem = specifier.startsWith('@/')
        ? `src/${specifier.slice(2)}`
        : specifier.startsWith('./')
          ? `${importerDir}/${specifier.slice(2)}`
          : null;
      if (!stem) continue;
      const target = [stem, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`].find(candidate => files.has(candidate));
      expect(target, `${importer} -> ${specifier}`).toBeDefined();
      for (const mode of ['standalone', 'agentic'] as const) {
        const chunk = manualChunkForPinnedSource(`/repo/${target!}`, mode);
        if (!chunk) continue;
        const emitted = emittedChunkFileName(chunk);
        expect(
          PRECACHE_ON_DEMAND_PATH_SEGMENTS.some(segment => emitted.startsWith(segment)),
          `${importer} statically imports ${target!} -> ${chunk} (${emitted}) in ${mode}`,
        ).toBe(false);
      }
    }
  }
});

describe('the Ask project Context chunk stays off the Ask-open path', () => {
  // A static value import of any `agent-ask-context` module from outside the set makes `agent-run` statically
  // import the chunk, so every Ask open fetches it again and the byte budget it freed is silently spent.
  const pinned = new Set<string>(MANUAL_CHUNK_SOURCE_PINS
    .filter((pin) => pin.chunk === 'agent-ask-context' && pin.match === 'exact').map((pin) => pin.path));
  const staticValueSpecifiers = (source: string): string[] => [
    ...source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type[\s{])([^;]*?)\s+from\s+['"]([^'"]+)['"]/gu),
  ].flatMap(([, clause, specifier]) => {
    const named = /^\{([\s\S]*)\}$/u.exec(clause!.trim());
    const parts = named ? named[1]!.split(',').map((part) => part.trim()).filter(Boolean) : [];
    return named && parts.length > 0 && parts.every((part) => part.startsWith('type ')) ? [] : [specifier!];
  });
  const resolveSource = (from: string, specifier: string, files: ReadonlySet<string>): string | undefined => {
    const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
      : specifier.startsWith('.') ? relative(process.cwd(), resolve(process.cwd(), from, '..', specifier)) : undefined;
    return base === undefined ? undefined : [base, `${base}.ts`, `${base}.tsx`].find((path) => files.has(path));
  };

  it('is entered only through the workspace host\'s dynamic import', () => {
    expect(pinned.size).toBeGreaterThan(0);
    const files = new Set(sourceFiles(resolve(process.cwd(), 'src')));
    const leaks = [...files].filter((file) => !pinned.has(file)).flatMap((file) => staticValueSpecifiers(readFileSync(file, 'utf8'))
      .map((specifier) => resolveSource(file, specifier, files))
      .filter((target): target is string => target !== undefined && pinned.has(target))
      .map((target) => `${file} -> ${target}`));
    expect(leaks).toEqual([]);
    const host = readFileSync(resolve(process.cwd(), 'src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx'), 'utf8');
    expect(host).toContain("import('@/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter')");
  });
});

/** Repo-relative source files a module evaluates at load: value imports and re-exports, never `import type`. */
function runtimeImports(path: string): string[] {
  const source = readFileSync(resolve(process.cwd(), path), 'utf8');
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^(?:import|export)\s+(type\s+)?(?:([^;]*?)\s+from\s+)?'([^']+)';/gmsu)) {
    if (match[1] !== undefined) continue;
    const clause = match[2];
    const named = clause?.match(/^\{([^}]*)\}$/su)?.[1];
    if (named !== undefined && named.split(',').map(part => part.trim()).filter(Boolean).every(part => part.startsWith('type '))) continue;
    specifiers.push(match[3]!);
  }
  return resolveSourceImports(path, specifiers);
}

/** Modules `path` loads with `import('…')`; `import('…').Type` and `typeof import('…')` are types, not loads. */
function dynamicImports(path: string): string[] {
  const source = readFileSync(resolve(process.cwd(), path), 'utf8').replace(/^\s*(?:\/\/|\*).*$/gmu, '');
  return resolveSourceImports(path, [...source.matchAll(/(?<!typeof )\bimport\('([^'?]+)'\)(?!\.[A-Z])/gu)].map(match => match[1]!));
}

function resolveSourceImports(path: string, specifiers: readonly string[]): string[] {
  return specifiers.flatMap(specifier => {
    const base = specifier.startsWith('@/') ? resolve(process.cwd(), 'src', specifier.slice(2))
      : specifier.startsWith('.') ? resolve(process.cwd(), path, '..', specifier) : undefined;
    // A stylesheet or a picture (imported as its URL) evaluates no module, so it adds no load edge.
    if (base === undefined || specifier.includes('?') || /\.(?:css|jpg|png|svg|webp)$/u.test(specifier)) return [];
    for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
      try { readFileSync(candidate); return [relative(process.cwd(), candidate)]; } catch { /* next */ }
    }
    throw new Error(`Cannot resolve ${specifier} from ${path}.`);
  });
}

// An icon only such screens draw is stored with them. A wrong yes here would leave an installed screen without its icon offline.
it('calls a source background only when its own file is stored later', () => {
  expect(isBackgroundSource('/repo/src/ui/layout/TwoUpPane.tsx')).toBe(true);
  expect(isBackgroundSource('/repo/src/ui/dialogs/exportFlowCopy.ts')).toBe(false);
  expect(isBackgroundSource('/repo/src/ui/layout/TwoUpSeat.tsx')).toBe(false);
  expect(isBackgroundSource('/repo/src/ui/anything/withoutAPin.tsx')).toBe(false);
});

/**
 * The image panel loads Ask's starting points for a single photo. One import of `askSetGridResults` here once pulled the
 * whole photo-set bundle in with it (+794 kB gzip on the first image task), and only a full build showed it.
 */
it('keeps Ask\'s starting points off the photo-set code', () => {
  const imports = runtimeImports('src/ui/automation/agentRun/creative/partner/AskSetStartingPoints.tsx');
  expect(imports).toContain('src/ui/projects/askSetGridBridge.ts');
  const photoSet = manualChunkForPinnedSource('/repo/src/ui/automation/agentRun/creative/partner/askSetGridResults.ts', 'agentic');
  expect(photoSet).toBeDefined();
  expect(imports.filter(path => manualChunkForPinnedSource(`/repo/${path}`, 'agentic') === photoSet)).toEqual([]);
});

/**
 * `project-method` and `agent-image-task` both statically import `project-method-contracts`. A contracts module that
 * reads a module landing in either adds the reverse edge: the chunks then form a cycle, and a cold load of contracts
 * evaluates the other chunk first, which reads a contracts binding in TDZ (2026-12-09: `protocol.ts` reading
 * `graphicPrintServiceShape.ts` and `methodLearning.ts`, and `reviewContract.ts` reading `measuredVerification.ts`,
 * which pulled the method-local subject engine). Every module a contracts module reads at load must land elsewhere.
 * `project-method-engine` (w-methodchunk) reads the contracts too, so a contracts read of an engine module is the same cycle.
 */
describe('the project-method-contracts load closure', () => {
  it('reads nothing that lands in agent-image-task, project-method or project-method-engine', () => {
    const contracts = (MANUAL_CHUNK_SOURCE_PINS as readonly ManualChunkSourcePin[])
      .filter(pin => pin.chunk === 'project-method-contracts' && pin.match === 'exact').map(pin => pin.path);
    expect(contracts.length).toBeGreaterThan(50);
    const leaks = contracts.flatMap(path => runtimeImports(path)
      .filter(dependency => ['agent-image-task', 'project-method', 'project-method-engine'].includes(manualChunkForPinnedSource(`/repo/${dependency}`, 'standalone') ?? ''))
      .map(dependency => `${path} -> ${dependency}`));
    expect(leaks).toEqual([]);
  });
});

/**
 * `agent-image-task` statically imports `project-method` (the image task reads saved looks and the method-local
 * subject engine). The reverse edge makes the two chunks a cycle: it passed chunk evaluation only because neither
 * chunk read the other's bindings at top level (2026-12-09: `methodLocalSam.ts` read `methodLocalSmoothBackdrop.ts`,
 * which sat on the generalImage/ prefix). Rollup folds an unpinned module into the chunk that reaches it, so the walk
 * follows unpinned sources until it meets a pinned one; none of them may be agent-image-task.
 */
/**
 * w-bundlereds2 (2026-12-11): three bundle-budget reds after w-bundlereds, cleared by placement only (no ceiling moved).
 * - agent-image-task's unprecached closure (1507 kB gzip on Node 24, ceiling 1500): the image task read 15 symbols from
 *   the project-method chunk, which pulled the Project Methods jobs layer, the batch dialog and photo prep with it.
 *   The Method engine it reads now sits in project-method-contracts, which the task already loads (w-methodchunk then
 *   gave it its own chunk, project-method-engine, to keep contracts' own size under its warn line).
 * - agent-run's own size (425.9 kB, ceiling 425): the creative-partner provider stage joins the provider seat
 *   (agent-provider), which agent-run statically imports and every importer of which already reaches agent-run.
 * - install precache (2502 kB under Node 26's zlib, ceiling 2500): Cull's preview pane, read only by CullMode, had its
 *   own `assets/` chunk; it now loads with cull-mode.
 */
const IMAGE_TASK_METHOD_ENGINE_SOURCES: readonly string[] = [
  'src/lib/automation/generalImage/catalogueSetSummary.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodEscalation.ts',
  'src/lib/automation/generalImage/methodInvocation.ts',
  'src/lib/automation/generalImage/methodLibrary.ts',
  'src/lib/automation/generalImage/methodLibrarySidecar.ts',
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodModelCopy.ts',
  'src/lib/automation/generalImage/methodQualification.ts',
  'src/lib/automation/generalImage/methodSampleProof.ts',
  'src/lib/automation/generalImage/methodUnavailable.ts',
  'src/lib/marketplace/brandMarks.ts',
  'src/lib/marketplace/cornerGraphic.ts',
  'src/lib/marketplace/outlineFault.ts',
  'src/lib/marketplace/outlineFromPhoto.ts',
  'src/lib/marketplace/outlineSpecks.ts',
  'src/lib/marketplace/plainPaper.ts',
  'src/lib/marketplace/wordsAndPictures.ts',
];

const CULL_PREVIEW_SOURCES: readonly string[] = [
  'src/ui/projects/CullPreviewCanvas.tsx',
  'src/ui/projects/CullPreviewPane.tsx',
  'src/ui/projects/cullModeCopy.ts',
  'src/ui/projects/cullPersistenceCopy.ts',
  'src/ui/projects/cullPreviewCache.ts',
  'src/ui/projects/cullPreviewCopy.ts',
  'src/ui/projects/useCullArrivalHighlight.ts',
  'src/ui/projects/useCullPaneZoom.ts',
  'src/ui/projects/useCullPreviewWorkflow.ts',
];

describe('w-bundlereds2 budget placements', () => {
  it('loads the Method engine the image task reads with project-method-engine, not project-method', () => {
    // w-methodchunk: its own chunk, so project-method-contracts' own size stays under the 150 kB warn line.
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of IMAGE_TASK_METHOD_ENGINE_SOURCES) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe('project-method-engine');
      }
    }
  });

  it('keeps the image-task Method engine free of project-method and marketplace-batch at load', () => {
    // Either edge would put the jobs layer or the batch dialog back in agent-image-task's first-use closure, and
    // marketplace-batch -> project-method-engine -> marketplace-batch is a static cycle.
    const leaks: string[] = [];
    for (const mode of ['standalone', 'hosted'] as const) {
      const seen = new Set<string>();
      const walk = (path: string, trail: readonly string[]): void => {
        for (const dependency of runtimeImports(path)) {
          const chunk = manualChunkForPinnedSource(`/repo/${dependency}`, mode);
          if (chunk === 'project-method' || chunk === 'marketplace-batch') leaks.push(`${mode}: ${[...trail, dependency].join(' -> ')} (${chunk})`);
          if (chunk !== undefined || seen.has(dependency)) continue;
          seen.add(dependency);
          walk(dependency, [...trail, dependency]);
        }
      };
      for (const root of IMAGE_TASK_METHOD_ENGINE_SOURCES) walk(root, [root]);
    }
    expect(leaks).toEqual([]);
  });

  it('keeps the creative-partner provider stage in the provider seat, and its composition with Ask', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of AGENT_PROVIDER_SOURCES.filter(entry => entry.includes('/agent/creativePartner/provider'))) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe('agent-provider');
      }
      expect(manualChunkForPinnedSource('/repo/src/lib/automation/agent/creativePartner/providerStageComposition.ts', mode)).toBe('agent-ask-rules');
    }
  });

  it("loads Cull's preview pane with cull-mode instead of the install precache", () => {
    const files = sourceFiles(resolve(process.cwd(), 'src'));
    for (const path of CULL_PREVIEW_SOURCES) {
      expect(files, path).toContain(path);
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe('cull-mode');
      }
    }
  });
});

it('keeps the renderer out of what the shared editor chunk imports, which the start screen loads', () => {
  const leaks: string[] = [];
  const seen = new Set<string>(EDITOR_FIRST_USE_SOURCE_PATHS);
  for (const path of seen) {
    for (const dependency of runtimeImports(path)) {
      const chunk = manualChunkForPinnedSource(`/repo/${dependency}`, 'standalone');
      if (chunk === 'renderer') leaks.push(`${path} -> ${dependency}`);
      if (chunk === undefined) seen.add(dependency);
    }
  }
  expect(leaks).toEqual([]);
});

describe('the project-method load closure', () => {
  it('never reaches agent-image-task', () => {
    // The Method engine (w-bundlereds2, now project-method-engine) loads with the same chunk family.
    const roots = [
      ...(MANUAL_CHUNK_SOURCE_PINS as readonly ManualChunkSourcePin[])
        .filter(pin => pin.chunk === 'project-method' && pin.match === 'exact').map(pin => pin.path),
      ...IMAGE_TASK_METHOD_ENGINE_SOURCES,
    ];
    expect(roots.length).toBeGreaterThan(30);
    const leaks: string[] = [];
    for (const mode of ['standalone', 'hosted'] as const) {
      const seen = new Set<string>();
      const walk = (path: string, trail: readonly string[]): void => {
        for (const dependency of runtimeImports(path)) {
          const chunk = manualChunkForPinnedSource(`/repo/${dependency}`, mode);
          if (chunk === 'agent-image-task') leaks.push(`${mode}: ${[...trail, dependency].join(' -> ')}`);
          if (chunk !== undefined || seen.has(dependency)) continue;
          seen.add(dependency);
          walk(dependency, [...trail, dependency]);
        }
      };
      for (const root of roots) walk(root, [root]);
    }
    expect(leaks).toEqual([]);
  });
});

/**
 * `batch-export-review` is entered through more than one dynamic import (the review dialog, catalogue quick export).
 * Rollup moves an unpinned module that several of those entries share into its own chunk; if that module reads a
 * batch-export-review module back, the two chunks form a cycle and a cold load reads a binding in TDZ (2026-12-11:
 * `folderConflictWriter.ts`, `batchExportPresets.ts` and `batchExportNameTemplate.ts` shared a chunk that read
 * `batchExportSettings.ts`). Every unpinned module the chunk reads at load must stay clear of the chunk itself.
 */
describe('the batch-export-review load closure', () => {
  it('reads no unpinned module that leads back into batch-export-review', () => {
    const pins = (MANUAL_CHUNK_SOURCE_PINS as readonly ManualChunkSourcePin[]).filter(pin => pin.chunk === 'batch-export-review');
    const lazy = pins.filter(pin => pin.match === 'prefix').flatMap(pin => sourceFiles(resolve(process.cwd(), pin.path)))
      .map(path => relative(process.cwd(), path)).filter(path => /\.tsx?$/u.test(path) && !/\.test\.tsx?$/u.test(path));
    const roots = [...lazy, ...pins.filter(pin => pin.match === 'exact').map(pin => pin.path)];
    expect(roots.length).toBeGreaterThan(8);
    const reachesChunk = new Map<string, boolean>();
    const leadsBack = (path: string, stack: Set<string>): boolean => {
      const known = reachesChunk.get(path);
      if (known !== undefined) return known;
      if (stack.has(path)) return false;
      stack.add(path);
      const result = runtimeImports(path).some(dependency => {
        const chunk = manualChunkForPinnedSource(`/repo/${dependency}`, 'standalone');
        return chunk === 'batch-export-review' || (chunk === undefined && leadsBack(dependency, stack));
      });
      stack.delete(path);
      reachesChunk.set(path, result);
      return result;
    };
    const leaks = roots.flatMap(root => runtimeImports(root)
      .filter(dependency => manualChunkForPinnedSource(`/repo/${dependency}`, 'standalone') === undefined && leadsBack(dependency, new Set()))
      .map(dependency => `${root} -> ${dependency}`));
    expect([...new Set(leaks)]).toEqual([]);
  });
});

/**
 * A person can open Ask, lose the connection (or have a deploy replace the files), and still expect Keep to work. On
 * 2026-12-15 the Keep code sat in its own chunk that only Keep fetched: Keep was refused and never recovered.
 */
describe('opening Ask loads everything Keep needs', () => {
  const KEEP_ENTRIES = {
    'src/ui/canvas/agent/creativePartnerCandidateAdapter.ts': ['src/ui/canvas/agent/creativePartnerKeepCommits.ts', 'src/ui/canvas/agent/creativePartnerLayerFromArea.ts'],
    'src/ui/automation/agentRun/creative/partner/AskExperience.tsx': ['src/ui/automation/agentRun/creative/partner/AskStrength.tsx'],
  } as const;

  it.each(['standalone', 'hosted', 'agentic'] as const)('in the %s build', mode => {
    const chunkOf = (path: string) => manualChunkForPinnedSource(`/repo/${path}`, mode);
    // What an open Ask has: every chunk its own chunk reaches through static imports.
    const loaded = new Set<string | undefined>(['agent-run']);
    const files = sourceFiles(resolve(process.cwd(), 'src'));
    const seen = new Set(files.filter(path => chunkOf(path) === 'agent-run'));
    for (const path of seen) {
      loaded.add(chunkOf(path));
      for (const dependency of runtimeImports(path)) seen.add(dependency);
    }

    const keep = new Map<string, string>();
    for (const [entry, modules] of Object.entries(KEEP_ENTRIES)) {
      for (const module of modules) {
        expect(dynamicImports(entry), entry).toContain(module);
        keep.set(module, entry);
      }
    }
    // Keep's own modules count with what they import on demand; the modules those share with Ask, with their static imports.
    const own = new Set(keep.keys());
    for (const [path] of keep) {
      const onDemand = own.has(path) ? dynamicImports(path) : [];
      for (const dependency of onDemand) own.add(dependency);
      for (const dependency of [...runtimeImports(path), ...onDemand]) if (!keep.has(dependency)) keep.set(dependency, path);
    }
    expect(keep.has('src/ui/canvas/agent/creativePartnerKeptProof.ts')).toBe(true);
    expect(keep.has('src/lib/automation/agent/creative/creativePartnerNativeKeep.ts')).toBe(true);
    const missing = [...keep].filter(([path]) => !loaded.has(chunkOf(path))
      && !emittedChunkFileName(chunkOf(path)!).startsWith('assets/'))
      .map(([path, from]) => `${from} -> ${path} (${chunkOf(path)!})`);
    expect(missing).toEqual([]);
  });
});

/**
 * Ask's workspace (`agent-run`) statically imports these chunks. An import back into Ask closes a cycle: the browser
 * then evaluates the shared chunk first, so a constant it reads while loading is still uninitialised (2026-12-11), and
 * every surface that wants one small helper downloads all of Ask (the 2026-12-13 budget failure).
 */
describe('the chunks Ask imports do not import Ask back', () => {
  it('keeps the object selector off Ask\'s chunks in the agentic build, the only one that ships it', () => {
    const local = sourceFiles(resolve(process.cwd(), 'src')).filter(path => manualChunkForPinnedSource(`/repo/${path}`, 'agentic') === 'local-segmentation');
    expect(local).toContain('src/ui/canvas/segmentation-lazy/samSelectionClient.ts');
    const leaks = local.flatMap(path => runtimeImports(path).filter(dependency => manualChunkForPinnedSource(`/repo/${dependency}`, 'agentic')?.startsWith('agent-'))
      .map(dependency => `${path} -> ${dependency}`));
    expect(leaks).toEqual([]);
  });

  // No shipped module imports these two, so no build contains them; if one returns, `--whole-manifest` reports its cycle.
  const UNSHIPPED = ['src/lib/automation/provider/creativeBrowserProviderAdmission.ts', 'src/lib/automation/provider/creativeBrowserProviderTurn.ts'];

  it.each(['standalone', 'hosted', 'agentic'] as const)('in the %s build', mode => {
    const chunkOf = (path: string) => manualChunkForPinnedSource(`/repo/${path}`, mode);
    const files = sourceFiles(resolve(process.cwd(), 'src'));
    for (const [chunk, banned] of [
      ['agent-leaf', ['agent-run', 'agent-provider', 'agent-project']],
      ['agent-provider', ['agent-run', 'agent-project']],
      ['agent-project', ['agent-run', 'agent-ask-rules']],
      ['agent-ask-rules', ['agent-run']],
      ['segmentation-worker-math', ['agent-preparation-shared', 'agent-set-pixels']],
    ] as const) {
      const sources = files.filter(path => chunkOf(path) === chunk && !UNSHIPPED.includes(path));
      expect(sources.length, chunk).toBeGreaterThan(10);
      const backEdges = sources.flatMap(path => runtimeImports(path)
        .filter(dependency => (banned as readonly (string | undefined)[]).includes(chunkOf(dependency)))
        .map(dependency => `${path} -> ${dependency}`));
      expect(backEdges, chunk).toEqual([]);
    }
  });

  // Lowest first: a chunk may statically import only the ones before it. Ask loads the last one, the image task, on
  // demand; one hook that Ask's task entry read from it closed a cycle, and no Ask chunk could load (2026-12-22).
  const ASK_CHUNKS_LOWEST_FIRST = ['agent-leaf', 'agent-provider', 'agent-project', 'agent-ask-rules', 'agent-run', 'agent-ask-set', 'agent-ask-surfaces', 'agent-image-task'];

  it.each(['standalone', 'hosted', 'agentic'] as const)('and the chunks built on Ask are never imported by it, in the %s build', mode => {
    const rank = (path: string) => ASK_CHUNKS_LOWEST_FIRST.indexOf(manualChunkForPinnedSource(`/repo/${path}`, mode) ?? '');
    const sources = sourceFiles(resolve(process.cwd(), 'src')).filter(path => rank(path) >= 0 && !UNSHIPPED.includes(path));
    expect(new Set(sources.map(rank)).size).toBe(ASK_CHUNKS_LOWEST_FIRST.length);
    const upward = sources.flatMap(path => runtimeImports(path).filter(dependency => rank(dependency) > rank(path))
      .map(dependency => `${path} (${ASK_CHUNKS_LOWEST_FIRST[rank(path)]!}) -> ${dependency} (${ASK_CHUNKS_LOWEST_FIRST[rank(dependency)]!})`));
    expect(upward).toEqual([]);
  });

  it('routes the shared leaf chunk to the Agent first-use root', () => {
    expect(emittedChunkFileName('agent-leaf')).toBe('agent-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('agent-leaf-extra')).toBe('assets/[name]-[hash].js');
  });
});

// fix-bundle (2026-12-12): the recorded-automation surface and Brand Kits leave the install precache.
describe('first-use routing of the recorded-automation surface and Brand Kits', () => {
  it.each([
    ['src/ui/panels/recorded-lazy/RecordedAutomationHost.tsx', 'history-recipe-recorder', 'history-recorder-lazy/'],
    ['src/ui/projects/recorded-lazy/projectRunAutomationPrograms.ts', 'history-recipe-recorder', 'history-recorder-lazy/'],
    ['src/lib/automation/recorded/recordedStepContext.ts', 'recorded-automation', 'history-recorder-lazy/'],
    ['src/lib/automation/recorded/recordedBatch.ts', 'recorded-automation', 'history-recorder-lazy/'],
    ['src/ui/hub/BrandKitsDialog.tsx', 'brand-kits', 'project-methods-lazy/'],
    ['src/ui/projects/SavedLookThumbnail.tsx', 'brand-kits', 'project-methods-lazy/'],
  ])('%s joins %s under %s', (path, chunk, root) => {
    expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe(chunk);
    expect(emittedChunkFileName(chunk).startsWith(root)).toBe(true);
  });

  it('keeps the project menu copy precached, since the project page imports it statically', () => {
    expect(manualChunkForPinnedSource('/repo/src/ui/projects/recorded-lazy/projectRunAutomationMenuCopy.ts')).toBeUndefined();
  });
});

// Pure record shapes the image-engine group in Ask reads statically; the record database is never among them.
const ASK_READS_RECORD_SHAPES: ReadonlySet<string> = new Set(['engineSendEvents.ts', 'recordPrimitives.ts', 'sampleOrder.ts']
  .map(file => `src/lib/automation/project/record/${file}`));

describe('project record and the project page sections of wave 1', () => {
  const recordFiles = readdirSync(resolve(import.meta.dirname, '..', 'src/lib/automation/project/record'))
    .filter(file => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)).map(file => `src/lib/automation/project/record/${file}`);
  const pageSections = ['RunDetails.tsx', 'runDetailsModel.ts', 'runDetailsCopy.ts', 'LeftAloneLine.tsx', 'leftAloneCopy.ts']
    .map(file => `src/ui/projects/catalogue-flow/${file}`);

  it('keeps every record file in its own on-demand chunk and the five sections with project-methods, out of Ask and the install', () => {
    expect(recordFiles.length).toBeGreaterThan(10);
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of recordFiles) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe(ASK_READS_RECORD_SHAPES.has(path) ? 'agent-leaf' : 'project-record');
      }
      for (const path of pageSections) expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('project-methods');
    }
    // Both roots are emitted where the precache filter leaves them out (the project-methods roots' own test proves it).
    expect(emittedChunkFileName('project-record')).toBe(emittedChunkFileName('project-photo-prep'));
    expect(emittedChunkFileName('project-record')).not.toMatch(/^assets\//);
    expect(emittedChunkFileName('project-methods')).not.toMatch(/^assets\//);
  });
});

describe('the project page sections of wave 2', () => {
  const lazy = ['FirstRow.tsx', 'ResultWalk.tsx', 'lookRecorder.ts', 'lookTimer.ts', 'walkRasters.ts', 'walkKeeps.ts', 'walkKeepPorts.ts', 'walkView.ts', 'walkViews.ts', 'SpotCheckCounts.tsx', 'spotCheckTally.ts', 'spotCheckCopy.ts']
    .map(file => `src/ui/projects/first-row/${file}`);
  // The page imports these statically; pinned to an on-demand chunk they would put it on the page's first paint.
  const pageStatic = ['useFirstRow.ts', 'firstRowCopy.ts', 'useSetAside.ts', 'setAside.ts', 'setAsideCopy.ts', 'NotThisOne.tsx',
    'useSpotCheckCounts.ts', 'walkOrder.ts', 'resultWalkCopy.ts'].map(file => `src/ui/projects/first-row/${file}`);

  it('keeps the lazily reached first-row files with project-methods and leaves the page-static ones unpinned', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of lazy) expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('project-methods');
      for (const path of pageStatic) expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBeUndefined();
    }
  });
});

describe('the project page sections of waves 3 and 4', () => {
  it('pins Remember this and the look-version notes to project-methods and leaves the page hooks unpinned', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const path of ['src/ui/projects/remember/RememberLine.tsx', 'src/ui/projects/remember/forgetRuntime.ts',
        'src/ui/projects/look-versions/LookChangeLine.tsx', 'src/ui/projects/group-engine/GroupEngineBoardLine.tsx']) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBe('project-methods');
      }
      for (const path of ['src/ui/projects/useRememberedChoices.ts', 'src/ui/projects/usualChoiceOrder.ts', 'src/ui/projects/group-engine/groupEngineBoard.ts']) {
        expect(manualChunkForPinnedSource(`/project/${path}`, mode), path).toBeUndefined();
      }
    }
  });

  it('keeps the image-engine group with the Ask set and the record database out of it', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/automation/agentRun/creative/partner/group-engine/GroupEngineCard.tsx', mode)).toBe('agent-ask-set');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/project/record/projectRecordDb.ts', mode)).toBe('project-record');
      expect(manualChunkForPinnedSource('/project/src/lib/automation/project/groupEngine/groupSendRecord.ts', mode)).toBe('agent-leaf');
    }
  });

  it('keeps numeric crop and angle-rotation commands in their own on-demand chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/dialogs/cropGeometryCommands.ts', mode)).toBe('menu-rare-crop-commands');
      expect(manualChunkForPinnedSource('/project/src/tools/surePerspective.ts', mode)).toBe('menu-rare-sure-perspective');
    }
    expect(emittedChunkFileName('menu-rare-crop-commands')).toBe('menu-rare-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('menu-rare-sure-perspective')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps quick photo edit runner in its own on-demand chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/quickPhotoEdit.ts', mode)).toBe('menu-rare-quick-photo-edit');
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/quickPhotoEdit.worker.ts', mode)).toBe('menu-rare-quick-photo-edit');
    }
    expect(emittedChunkFileName('menu-rare-quick-photo-edit')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps photo background replacement in its own on-demand chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/backdrop-photo-lazy/PhotoBackdropSection.tsx', mode)).toBe('menu-rare-backdrop-photo');
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/backdrop-photo-lazy/photoBackdropFit.ts', mode)).toBe('menu-rare-backdrop-photo');
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/backdrop-photo-lazy/photoBackdropSession.ts', mode)).toBe('menu-rare-backdrop-photo');
    }
    expect(emittedChunkFileName('menu-rare-backdrop-photo')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps Match Color LUT worker and shared strip readback in their own on-demand chunks', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/overlay/matchColorCube.worker.ts', mode)).toBe('menu-rare-match-color-cube');
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/overlay/matchColorCubeWorkerClient.ts', mode)).toBe('menu-rare-match-color-cube');
      expect(manualChunkForPinnedSource('/project/src/ui/canvas/readCompositeStrips.ts', mode)).toBe('menu-rare-read-strips');
    }
    expect(emittedChunkFileName('menu-rare-match-color-cube')).toBe('menu-rare-lazy/[name]-[hash].js');
    expect(emittedChunkFileName('menu-rare-read-strips')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps the slow Undo/Redo replay notice out of the boot chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(manualChunkForPinnedSource('/project/src/ui/layout/HistoryReplayNotice.tsx', mode)).toBe('menu-rare-history-replay-notice');
      expect(manualChunkForPinnedSource('/project/src/ui/layout/historyReplaySentence.ts', mode)).toBe('menu-rare-history-replay-notice');
    }
    expect(emittedChunkFileName('menu-rare-history-replay-notice')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps small parts that only late chunks import out of the install set', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const source of [
        'ui/automation/applyRecordedSteps/recordedStepsSource.ts',
        'ui/automation/jobs/automationJobEarliestStartTime.ts',
        'ui/canvas/hooks/documentIoContracts.ts',
        'ui/dialogs/accounts/AccountsDialogWait.tsx',
        'ui/dialogs/usePhotoSheetPreviewHold.ts',
      ]) expect(manualChunkForPinnedSource(`/project/src/${source}`, mode)).toBe('menu-rare-shared-leaf');
    }
    expect(emittedChunkFileName('menu-rare-shared-leaf')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  it('keeps crash copies of typed words, the empty-layer line and the streaming save out of the boot chunk', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const [source, chunk] of [
        ['ui/canvas/hooks/inlineTextDraftFollow.ts', 'menu-rare-typed-words'],
        ['ui/canvas/hooks/inlineTextDraftRestore.ts', 'menu-rare-typed-words'],
        ['ui/canvas/hooks/inlineTextDraftStore.ts', 'menu-rare-typed-words'],
        ['ui/canvas/hooks/emptyLayerStroke.ts', 'menu-rare-empty-layer'],
        ['ui/canvas/hooks/streamPhotoAtSave.ts', 'menu-rare-stream-save'],
        ['lib/library/streamProjectDocument.ts', 'menu-rare-stream-save'],
      ]) expect(manualChunkForPinnedSource(`/project/src/${source}`, mode)).toBe(chunk);
    }
  });
});
