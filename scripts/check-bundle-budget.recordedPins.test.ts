import { readdirSync, readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manualChunkForPinnedSource, emittedChunkFileName, MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';
import { AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS, RECORDED_RUN_ON_DEMAND_SOURCE_PATHS } from './chunk-policy';
import {
  BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  NON_AGENT_ON_DEMAND_JS_ROOTS,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  evaluatePrecacheOrphanChunks,
  findPrecacheOrphanChunks,
  PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES,
  PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES,
  type PrecacheOrphanChunk,
  GZIP_MEASURER_ID,
  gzipMeasureStats,
  measureGzipBytes,
  readBundleReport,
  AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  BOOT_HARD_CEILING_GZIP_BYTES,
  DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
  DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  ENTRY_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_WARN_GZIP_BYTES,
  FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
  PRECACHE_TOTAL_RAW_CEILING_BYTES,
  bundleBudgetForRun,
  defaultBundleBudgetForMode,
  desktopBundleBudget,
  evaluateBundleBudget,
  evaluateFirstUseChunks,
  parseBundleGuardCliArgs,
  type BundleReport,
  type FirstUseChunkMetric,
} from './check-bundle-budget';
import { offlineTier } from './offline-plan';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { FILL_MODEL_FILE } from '@/lib/segmentation/fillModel';
import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';
import { APPROVED_REMOTE_MODEL_ARTIFACTS, evaluateRemoteModelArtifacts } from './remote-model-artifacts';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';

// Recorded-automation modules are reached only through `import()`. One left unpinned is shared by two lazy
// chunks, so Rollup emits it as its own chunk under assets/, which is precached and statically imports the
// never-warmed history-recorder-lazy/ chunk: the bundle guard's precache fence goes red and a first offline use
// fails to load it (recordedReplayPlan.ts, 2026-12-12).
const RECORDED_DIR = 'src/lib/automation/recorded';
// Helpers only tests import; they never reach the production graph.
const TEST_ONLY_HELPERS = new Set(['recordedAutomationFixtures.ts', 'recordedCompileTestRecording.ts']);

describe('recorded automation chunk pins', () => {
  it('pins every production module under src/lib/automation/recorded to a lazy chunk', () => {
    const files = readdirSync(resolve(import.meta.dirname, '..', RECORDED_DIR))
      .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !TEST_ONLY_HELPERS.has(name));
    expect(files.length).toBeGreaterThan(10);
    const unpinned = files.filter(name => manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/${name}`) === undefined);
    expect(unpinned).toEqual([]);
  });

  it('keeps replay planning with the compiler it wraps', () => {
    expect(manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/recordedReplayPlan.ts`)).toBe('recorded-automation');
  });

  it('keeps the plain-backdrop detector in the chunk of its static importers', () => {
    // recordedRoleAtlas.ts and useRecordedReplayDraft.ts (recorded-run) import it; pinned elsewhere it would be a
    // static edge between lazy chunks, or a cycle with recordedRoleAtlas's import() back.
    for (const name of ['recordedBackdrop.ts', 'recordedRoleAtlas.ts', 'useRecordedReplayDraft.ts']) {
      expect(manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/${name}`)).toBe('recorded-run');
    }
  });
});

describe('check-bundle-budget.jobHistoryPins', () => {
// Job history (job-history-lazy/) once value-imported the interactive-run checkpoint verdict and copy, which were
// pinned into the Jobs dialog's chunk. That one edge made opening Job history statically load the whole dialog, its
// recorded-automation halves and the image engine behind them: 1,490.18 of the 1,500 kB gzip first-use closure
// ceiling (main 16379a0ea, 2026-12-12). A Job history module may read the dialog's modules by type only.
const HISTORY_DIR = 'src/ui/automation/jobs/job-history-lazy';
const JOBS_DIR = 'src/ui/automation/jobs';
const CHECKPOINT_HELPERS = ['interactiveRunCheckpointReview.ts', 'interactiveRunCheckpointReviewCopy.ts'] as const;
const ALIAS = '@/';
const REPO = resolve(import.meta.dirname, '..');

function valueImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)) {
    if (match[1] === undefined) specifiers.push(match[2]);
  }
  return specifiers;
}

function sourcePathFor(specifier: string, dir: string): string | null {
  if (specifier.startsWith(ALIAS)) return `src/${specifier.slice(ALIAS.length)}`;
  if (specifier.startsWith('./')) return `${dir}/${specifier.slice(2)}`;
  return null;
}

function pinnedChunk(path: string): string | undefined {
  for (const extension of ['', '.ts', '.tsx']) {
    const chunk = manualChunkForPinnedSource(`/repo/${path}${extension}`);
    if (chunk !== undefined) return chunk;
  }
  return undefined;
}

function dialogEdges(dir: string, names: readonly string[], checked: string[]): string[] {
  const intoDialog: string[] = [];
  for (const name of names) {
    const source = readFileSync(resolve(REPO, dir, name), 'utf8');
    for (const specifier of valueImportSpecifiers(source)) {
      const path = sourcePathFor(specifier, dir);
      if (path === null) continue;
      checked.push(path);
      if (pinnedChunk(path) === 'automation-jobs-dialog') intoDialog.push(`${name} -> ${specifier}`);
    }
  }
  return intoDialog;
}

describe('job history chunk pins', () => {
  it('keeps every value import of the Job history modules out of the Jobs dialog chunk', () => {
    const files = readdirSync(resolve(REPO, HISTORY_DIR))
      .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(4);
    const checked: string[] = [];
    const intoDialog = dialogEdges(HISTORY_DIR, files, checked);
    expect(checked).toContain('src/ui/automation/jobs/interactiveRunCheckpointReview');
    expect(checked).toContain('src/ui/automation/jobs/interactiveRunCheckpointReviewCopy');
    expect(intoDialog).toEqual([]);
  });

  it('keeps the shared checkpoint helpers themselves free of dialog value imports', () => {
    const checked: string[] = [];
    expect(dialogEdges(JOBS_DIR, CHECKPOINT_HELPERS, checked)).toEqual([]);
  });

  it('puts the shared checkpoint helpers in their own chunk beside Job history', () => {
    for (const name of CHECKPOINT_HELPERS) {
      expect(manualChunkForPinnedSource(`/repo/${JOBS_DIR}/${name}`)).toBe('job-history-checkpoint');
    }
    // The frame both review folders share; unpinned it would become a precached `assets/` orphan.
    expect(manualChunkForPinnedSource(`/repo/${JOBS_DIR}/RunReviewDialog.tsx`)).toBe('job-history-checkpoint');
    expect(emittedChunkFileName('job-history-checkpoint')).toBe('job-history-lazy/[name]-[hash].js');
    for (const name of ['storedRunReason.ts', 'StoredReasonText.tsx']) {
      expect(manualChunkForPinnedSource(`/repo/${JOBS_DIR}/${name}`)).toBe('stored-run-reason');
    }
    expect(emittedChunkFileName('stored-run-reason')).toBe('job-history-lazy/[name]-[hash].js');
  });
});

// Modules whose emitted chunks only first-use chunks imported (main 16379a0ea): precaching them bought nothing
// offline, ~10.4 kB gzip of install-precache JS. Each must join a first-use chunk, never fall back to `assets/`.
const PRECACHE_TRIM_PINS: Readonly<Record<string, string>> = {
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts': 'project-method-batch',
  'src/lib/automation/project/jobs/projectMethodCandidateCodec.ts': 'project-method-batch',
  'src/lib/automation/project/jobs/projectMethodStorageReclaim.ts': 'project-method-batch',
  'src/lib/automation/project/jobs/projectMethodTiming.ts': 'project-method-batch',
  'src/lib/automation/project/context/reviewLedgerStore.ts': 'project-method-batch',
  'src/lib/automation/project/context/photoSceneClass.ts': 'project-method-batch',
  'src/lib/automation/project/context/photoContext.ts': 'project-method-batch',
  'src/lib/automation/project/context/photoSceneLog.ts': 'project-method-batch',
  'src/lib/library/brandKitStore.ts': 'brand-kits',
  'src/ui/dialogs/layeredExportCopy.ts': 'menu-rare-layered-export',
  'src/lib/export/exportCodecCopy.ts': 'export-dialog',
  'src/lib/library/batchExportFileSize.ts': 'batch-export-review',
  'src/ui/dialogs/colorRangeDialogCopy.ts': 'menu-rare-color-range',
};

describe('install-precache trim pins', () => {
  it('moves each first-use-only module into a first-use chunk in the standalone and hosted builds', () => {
    for (const [path, chunk] of Object.entries(PRECACHE_TRIM_PINS)) {
      for (const mode of ['standalone', 'hosted'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} (${mode})`).toBe(chunk);
      }
      expect(emittedChunkFileName(chunk), chunk).not.toMatch(/^assets\//);
    }
  });
});
});

describe('check-bundle-budget.targetReviewPins', () => {
// The Jobs target review chunk (target-review-lazy/) once value-imported two helpers that were pinned into the
// Jobs dialog's chunk. That one edge made opening the review statically load the whole dialog, its recorded-
// automation halves and the image engine behind them: 1,501 kB gzip, over the 1,500 kB first-use closure
// ceiling (main 0a8bdb172, 2026-12-12). A review module may read the dialog's modules by type only.
const REVIEW_DIR = 'src/ui/automation/jobs/target-review-lazy';
const ALIAS = '@/';

function valueImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)) {
    if (match[1] === undefined) specifiers.push(match[2]);
  }
  return specifiers;
}

function sourcePathFor(specifier: string): string | null {
  if (specifier.startsWith(ALIAS)) return `src/${specifier.slice(ALIAS.length)}`;
  if (specifier.startsWith('./')) return `${REVIEW_DIR}/${specifier.slice(2)}`;
  return null;
}

function pinnedChunk(path: string): string | undefined {
  for (const extension of ['.ts', '.tsx']) {
    const chunk = manualChunkForPinnedSource(`/repo/${path}${extension}`);
    if (chunk !== undefined) return chunk;
  }
  return undefined;
}

describe('target review chunk pins', () => {
  it('keeps every value import of the review modules out of the Jobs dialog chunk', () => {
    const files = readdirSync(resolve(import.meta.dirname, '..', REVIEW_DIR))
      .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(4);
    const checked: string[] = [];
    const intoDialog: string[] = [];
    for (const name of files) {
      const source = readFileSync(resolve(import.meta.dirname, '..', REVIEW_DIR, name), 'utf8');
      for (const specifier of valueImportSpecifiers(source)) {
        const path = sourcePathFor(specifier);
        if (path === null) continue;
        checked.push(path);
        if (pinnedChunk(path) === 'automation-jobs-dialog') intoDialog.push(`${name} -> ${specifier}`);
      }
    }
    expect(checked).toContain('src/ui/automation/jobs/automationJobTargetResults');
    expect(intoDialog).toEqual([]);
  });

  it('puts the shared per-photo result helpers with the deferred ledger read', () => {
    for (const name of ['automationJobTargetResults.ts', 'automationJobTargetResultsCopy.ts']) {
      expect(manualChunkForPinnedSource(`/repo/src/ui/automation/jobs/${name}`)).toBe('target-results-snapshot');
    }
  });
});
});

describe('check-bundle-budget.recordedRunPins', () => {
// u-jobsplit (2026-12-13): the Jobs dialog's first-use closure was 1,491.96 of 1,500 kB because the recorded try-on
// renderer and project batch run shared its chunk, though no Jobs module imports them. They now load from their own
// on-demand `recorded-run` chunk. These checks keep that split from re-forming a chunk cycle (the df0c82061 TDZ).
const ROOT = resolve(import.meta.dirname, '..');
const RUN_PATHS = new Set<string>(RECORDED_RUN_ON_DEMAND_SOURCE_PATHS);

/** Repo-relative source paths of a file's runtime (non-type) static imports and re-exports. */
function runtimeImportPaths(path: string): string[] {
  const source = readFileSync(join(ROOT, path), 'utf8');
  const specifiers = [...source.matchAll(/^(?:import|export)\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map(match => match[1]);
  return specifiers.flatMap(specifier => {
    const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : specifier.startsWith('.') ? join(dirname(path), specifier) : null;
    if (base === null) return [];
    const hit = ['.ts', '.tsx', '/index.ts', '/index.tsx', ''].map(ext => `${base}${ext}`).find(candidate => existsSync(join(ROOT, candidate)) && !candidate.endsWith('/'));
    return hit === undefined ? [] : [hit];
  });
}

function pinnedTo(chunk: string): string[] {
  return MANUAL_CHUNK_SOURCE_PINS.filter(pin => pin.chunk === chunk && pin.match === 'exact').map(pin => pin.path);
}

describe('recorded-run chunk pins', () => {
  it('pins the try-on and project-run halves to recorded-run, served on demand', () => {
    expect(RUN_PATHS.size).toBe(12);
    for (const path of RUN_PATHS) expect(manualChunkForPinnedSource(`/repo/${path}`), path).toBe('recorded-run');
    expect(emittedChunkFileName('recorded-run')).toBe('history-recorder-lazy/[name]-[hash].js');
    // recordedBatch (recorded-automation) imports the replay planner, so it stays in recorded-automation.
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/recorded/recordedReplay.ts')).toBe('recorded-automation');
  });

  it('keeps the halves off the Jobs dialog list, so opening Jobs no longer downloads them', () => {
    expect(AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS.filter(path => path.includes('/recorded'))).toEqual([]);
    let scanned = 0;
    const reaches = AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS.flatMap(path => {
      const imports = runtimeImportPaths(path);
      scanned += imports.length;
      return imports.filter(dependency => RUN_PATHS.has(dependency) || dependency.includes('/recorded')).map(dependency => `${path} -> ${dependency}`);
    });
    expect(scanned).toBeGreaterThan(20);
    expect(reaches).toEqual([]);
  });

  it('gives recorded-run no static importer among the chunks it imports (no evaluation cycle)', () => {
    const importedChunks = ['recorded-automation', 'recorded-leaf', 'history-recipe-recorder', 'automation-jobs-dialog'];
    let scanned = 0;
    const backEdges = importedChunks.flatMap(chunk => pinnedTo(chunk).flatMap(path => {
      const imports = runtimeImportPaths(path);
      scanned += imports.length;
      return imports.filter(dependency => manualChunkForPinnedSource(`/repo/${dependency}`) === 'recorded-run').map(dependency => `${chunk}: ${path} -> ${dependency}`);
    }));
    // recordedBatch -> recordedReplay alone is in scope, so the scan reaches real recorded imports.
    expect(runtimeImportPaths('src/lib/automation/recorded/recordedBatch.ts')).toContain('src/lib/automation/recorded/recordedReplay.ts');
    expect(scanned).toBeGreaterThan(40);
    expect(backEdges).toEqual([]);
  });
});
});

describe('check-bundle-budget.recordedClosurePins', () => {
// Main df0c82061 went red twice after the recorded-automation project run landed:
// - check-chunk-evaluation: recordedProjectRun.ts (in recorded-automation) imports the try-on renderer from the Jobs
//   dialog chunk, which imports recorded-automation back; the dialog's module-scope namespace object read
//   RECORDED_PICTURE_COPY before initialization ("Cannot access 'yt'", 6 failures).
// - check-bundle-budget: ProjectRoleMethods statically imports the hold-reason words and the Run Automation refusal,
//   which pulled recorded-automation and the Jobs dialog into the methods chunk's closure (1,875.81 kB of 1,500).
const PROJECT_RUN = 'src/lib/automation/recorded/recordedProjectRun.ts';
const LEAVES = [
  'src/lib/automation/recorded/recordedAutomationCopy.ts',
  'src/ui/projects/recorded-lazy/ProjectRunAutomationPicker.tsx',
] as const;
// Installed shared modules a leaf may import at run time; anything else could give the leaf chunk a lazy edge.
const LEAF_RUNTIME_IMPORTS = new Set(['react', 'lucide-react', '@/ui/primitives', '@/ui/primitives/dialogLayout', '@/ui/primitives/dialogParts', './projectRunAutomationCopy']);

function runtimeImports(path: string): string[] {
  const source = readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');
  return [...source.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map(match => match[1]);
}

describe('recorded closure chunk pins', () => {
  it('keeps the project batch run with the try-on renderer it calls, not in recorded-automation', () => {
    // u-jobsplit moved both from the Jobs dialog chunk to `recorded-run`.
    expect(manualChunkForPinnedSource(`/repo/${PROJECT_RUN}`)).toBe('recorded-run');
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/recorded/useRecordedReplayDraft.ts')).toBe('recorded-run');
  });

  it('pins the statically imported leaves to an on-demand leaf chunk', () => {
    for (const leaf of LEAVES) expect(manualChunkForPinnedSource(`/repo/${leaf}`)).toBe('recorded-leaf');
    expect(emittedChunkFileName('recorded-leaf')).toBe('history-recorder-lazy/[name]-[hash].js');
  });

  it('keeps the leaves free of runtime imports that could reach another lazy chunk', () => {
    expect(runtimeImports(LEAVES[0])).toEqual([]);
    const picker = runtimeImports(LEAVES[1]);
    expect(picker.length).toBeGreaterThan(0);
    expect(picker.filter(specifier => !LEAF_RUNTIME_IMPORTS.has(specifier))).toEqual([]);
  });
});
});

describe('check-bundle-budget.askStatusPins', () => {
  // Ask's status words are read at module scope by Activity (agent-run) and Series review (agent-project). Left in
  // agent-run, the agent-run <-> agent-project chunk cycle read them before initialization: check-chunk-evaluation
  // failed 38 times on main d33c4f2a6a.. ("Cannot access 'u' before initialization"). The leaf sits in
  // agent-run-contracts, which both chunks load first and which imports neither.
  const LEAF = 'src/ui/automation/agentRun/creative/partner/activity/askStatusCopy.ts';

  describe('Ask status words chunk pin', () => {
    it('puts the status-word leaf in agent-run-contracts', () => {
      expect(manualChunkForPinnedSource(`/repo/${LEAF}`)).toBe('agent-run-contracts');
    });

    it('keeps the leaf import-free so the contracts chunk cannot gain an agent-run edge through it', () => {
      const source = readFileSync(resolve(import.meta.dirname, '..', LEAF), 'utf8');
      expect(source).toContain('export const ASK_STATUS_COPY');
      expect(source.match(/^\s*import\s/gm) ?? []).toEqual([]);
    });
  });
});

describe('check-bundle-budget.rareDialogsPins', () => {
// u-raredialogs (2026-12-13). Install precache JS sat 12 kB under its 2500 kB ceiling, and the idle-warmed MenuBar
// dialog group carried dialogs no offline path needs. These leave the group for one first-use chunk outside `assets/`.
const MOVED = [
  'src/ui/dialogs/AboutDialog.tsx',
  'src/ui/dialogs/PreferencesDialog.tsx',
  'src/ui/dialogs/preferencesCopy.ts',
  'src/ui/dialogs/EditorHandoffFallbackDialog.tsx',
] as const;

// Recent Files reopens photos offline, so it stays precached.
const KEPT = ['src/ui/dialogs/RecentFilesDialog.tsx'] as const;

// Optional surfaces moved from install to the background store, each keeping its own first-use chunk.
const BACKGROUND_SURFACES = [
  ['src/ui/canvas/overlay/AnnotationOverlay.tsx', 'menu-rare-annotations', 'menu-rare-lazy'],
  ['src/ui/layout/TwoUpPane.tsx', 'menu-rare-two-up', 'menu-rare-lazy'],
  ['src/ui/canvas/overlay/GradientLineOverlay.tsx', 'gradient-line-overlay', 'gradient-ramp-lazy'],
  ['src/ui/canvas/overlay/MatchColorDialog.tsx', 'menu-rare-match-color', 'menu-rare-lazy'],
  ['src/ui/canvas/overlay/BackgroundReplacementDialog.tsx', 'menu-rare-background-replacement', 'menu-rare-lazy'],
  ['src/ui/canvas/hooks/replaceContentsRun.ts', 'menu-rare-replace-contents', 'menu-rare-lazy'],
  ['src/ui/dialogs/CanvasSizeDialog.tsx', 'menu-rare-canvas-dialogs', 'menu-rare-lazy'],
  ['src/ui/dialogs/SavedSelectionDialog.tsx', 'menu-rare-saved-selection', 'menu-rare-lazy'],
  ['src/ui/dialogs/ShortcutsDialog.tsx', 'menu-rare-shortcuts', 'menu-rare-lazy'],
  ['src/engine/gl/idleProgramWarmup.ts', 'menu-rare-shader-warmup', 'menu-rare-lazy'],
  ['src/ui/projects/ScheduleRunDialog.tsx', 'menu-rare-desktop-runs', 'menu-rare-lazy'],
  ['src/ui/projects/projectContextReturnMountLazyEntry.ts', 'project-context-return-entry', 'project-automation-lazy'],
  ['src/ui/canvas/SelectionRefinementMount.tsx', 'selection-refinement-host', 'selection-refinement-lazy'],
] as const;

describe('u-raredialogs pins', () => {
  it('keeps the notices themselves installed', () => {
    expect(manualChunkForPinnedSource('/repo/src/ui/canvas/overlay/NotificationCenter.tsx')).toBeUndefined();
  });

  for (const [path, chunk, root] of BACKGROUND_SURFACES) {
    it(`stores ${path} in the background under ${root}`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe(chunk);
      expect(emittedChunkFileName(chunk)).toBe(`${root}/[name]-[hash].js`);
      expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain(`${root}/`);
      expect(offlineTier(`${root}/${chunk}-Ab12Cd34.js`)).toBe('background');
    });
  }

  it('installs Open Documents', () => {
    for (const file of ['OpenDocumentsDialog.tsx', 'OpenDocumentsHost.tsx', 'openDocumentsNavigation.ts']) {
      expect(manualChunkForPinnedSource(`/repo/src/ui/layout/${file}`)).toBe('document-navigator');
    }
    expect(emittedChunkFileName('document-navigator')).toBe('assets/[name]-[hash].js');
  });

  for (const path of MOVED) {
    it(`moves ${path} out of install precache into menu-rare-lazy`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe('menu-rare-dialogs');
    });
  }

  it('emits the rare dialogs under a registered first-use root, never assets/', () => {
    const emitted = emittedChunkFileName('menu-rare-dialogs');
    expect(emitted).toBe('menu-rare-lazy/[name]-[hash].js');
    expect(emitted.startsWith('assets/')).toBe(false);
    expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain('menu-rare-lazy/');
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('menu-rare-lazy');
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('menu-rare-');
  });

  it('keeps the info sheets on demand, with the shared sheet apart from the project models', () => {
    const chunk = (file: string) => manualChunkForPinnedSource(`/repo/src/ui/dialogs/info/${file}`);
    expect([chunk('InfoSheet.tsx'), chunk('PhotoInfoDialog.tsx'), chunk('DocumentInfoDialog.tsx')])
      .toEqual(['menu-rare-info-sheet', 'menu-rare-photo-info', 'menu-rare-document-info']);
    for (const name of ['menu-rare-info-sheet', 'menu-rare-photo-info', 'menu-rare-document-info']) {
      expect(emittedChunkFileName(name)).toBe('menu-rare-lazy/[name]-[hash].js');
    }
  });

  it('keeps Revert to Saved and the desktop-only run panels on demand', () => {
    expect(manualChunkForPinnedSource('/repo/src/ui/canvas/hooks/revertToSaved.ts')).toBe('menu-rare-revert');
    for (const file of ['HotFolderPanel.tsx', 'ScheduleRunDialog.tsx']) {
      expect(manualChunkForPinnedSource(`/repo/src/ui/projects/${file}`)).toBe('menu-rare-desktop-runs');
    }
    expect(emittedChunkFileName('menu-rare-desktop-runs')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  for (const path of KEPT) {
    it(`keeps ${path} in the precached dialog group`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBeUndefined();
    });
  }
});
});

describe('check-bundle-budget.precacheTrimPins', () => {
// u-precachetrim (2026-12-13). Install precache was 2511.89 kB gzip against the 2500 kB ceiling. These modules were
// precached although no offline path needs them; each pin moves them under a first-use root.
const PINS: Readonly<Record<string, readonly [chunk: string, emitted: string]>> = {
  // Reached only through the jobs database's `garbageCollect()` import(), which already swallows a failed load.
  'src/lib/automation/procedure/agentProcedureV2.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/procedure/agentProcedureV3.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/types.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/ranking.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/database.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/maintenance.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  // Precached only through the cleanup above; its other importers all load the leaf agent-review chunk.
  'src/lib/automation/agent/layer/agentLayerStack.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/layer/agentLayerMask.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/selection/agentSelection.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/capability/agentCapabilityCatalog.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/agentProtocolJson.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  // The automation bridge's and Pro panel's project management, reached only through import().
  'src/ui/automation/shared/automationProjectManagement.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectExportNames.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectOriginal.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectManagementCopy.ts': ['automation-project-management-copy', 'project-automation-lazy/[name]-[hash].js'],
  // Precache orphans: only first-use chunks (Ask, the Jobs dialog, Project Automation, Cull) import these.
  'src/ui/automation/jobs/AutomationJobLiveRegion.tsx': ['automation-job-live-region', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/jobs/automationJobNarration.ts': ['automation-job-live-region', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/primitives/modalFocusTrap.ts': ['review-viewport', 'cull-lazy/[name]-[hash].js'],
  'src/lib/selection/groundedContactShadow.ts': ['set-photo-math', 'marketplace-batch-lazy/[name]-[hash].js'],
  'src/state/projectPhotoKeepHistory.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/ui/hooks/useRealUnmount.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/ui/dialogs/accounts/sandboxCopy.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/lib/platform/desktopDragOut.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/lib/security/imageWorkerOrigin.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  // A precache orphan only the provenance inspector imports.
  'src/ui/canvas/overlay/pixelProvenanceCopy.ts': ['pixel-provenance-inspector', 'provenance-lazy/[name]-[hash].js'],
};

describe('u-precachetrim pins', () => {
  for (const [path, [chunk, emitted]] of Object.entries(PINS)) {
    it(`moves ${path} out of install precache into ${emitted.split('/')[0]}`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe(chunk);
      expect(emittedChunkFileName(chunk)).toBe(emitted);
      expect(emittedChunkFileName(chunk).startsWith('assets/')).toBe(false);
    });
  }
});
});

describe('check-bundle-budget.precacheOrphans', () => {
// u-dialogbudget (2026-12-13). On main 2dbdba7b39 Rollup parked a 10.38 kB gzip shared chunk of Ask and Jobs-dialog
// modules (named after automationJobControlOutcomeCopy) in `assets/`: install-precached, while only first-use chunks
// imported it, with every other fence green. These tests drive the orphan guard on synthetic dists.

/** Incompressible-enough filler so a synthetic chunk crosses the small-orphan size. */
function filler(seed: number, length: number): string {
  let state = seed;
  let out = '';
  for (let i = 0; i < length; i += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out += String.fromCharCode(97 + (state % 26));
  }
  return `const s${seed}="${out}";`;
}

const INDEX_HTML = '<script type="module" src="./assets/index-AAAAAAAA.js"></script>';

function offline(urls: readonly string[]) {
  return { offlineArtifact: true, urls: urls.map(url => `./${url}`) };
}

describe('findPrecacheOrphanChunks', () => {
  it('flags a precached chunk only an unprecached chunk imports, naming its importer', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js': 'import{a}from"./shared-BBBBBBBB.js";import("../agent-lazy/run-CCCCCCCC.js");',
      'assets/shared-BBBBBBBB.js': 'export const a=1;',
      'agent-lazy/run-CCCCCCCC.js': `import{b}from"../assets/orphan-DDDDDDDD.js";`,
      'assets/orphan-DDDDDDDD.js': `${filler(1, 4000)}export const b=2;`,
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/shared-BBBBBBBB.js', 'assets/orphan-DDDDDDDD.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => orphan.path)).toEqual(['assets/orphan-DDDDDDDD.js']);
    expect(orphans[0]!.stem).toBe('assets/orphan');
    expect(orphans[0]!.referencedBy).toEqual(['agent-lazy/run-CCCCCCCC.js']);
    expect(orphans[0]!.gzipBytes).toBeGreaterThanOrEqual(PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES);
    const errors = evaluatePrecacheOrphanChunks(orphans, []);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('assets/orphan-DDDDDDDD.js');
    expect(errors[0]).toContain('agent-lazy/run-CCCCCCCC.js');
  });

  it('counts import() and worker URLs from precached code as reaching a chunk', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js':
        'import("./palette-BBBBBBBB.js");new Worker(new URL(""+new URL("tile.worker-CCCCCCCC.js",self.location.href).href,import.meta.url));',
      'assets/palette-BBBBBBBB.js': 'export const p=1;',
      'assets/tile.worker-CCCCCCCC.js': 'self.onmessage=()=>{};',
    };
    expect(findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/palette-BBBBBBBB.js', 'assets/tile.worker-CCCCCCCC.js']),
      INDEX_HTML,
    )).toEqual([]);
  });

  it('does not call the blocking head script an orphan: the page runs it by name, without a hash', () => {
    expect(findPrecacheOrphanChunks({ 'theme.js': 'x' }, offline(['theme.js']), '<script src="./theme.js"></script>')).toEqual([]);
  });

  it('does not count a Vite preload list as reaching a chunk', () => {
    // Precached index preloads `dep` only as a dependency of the first-use `run` chunk.
    const artifacts = {
      'assets/index-AAAAAAAA.js':
        'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["../agent-lazy/run-CCCCCCCC.js","./dep-DDDDDDDD.js"])))=>i.map(i=>d[i]);import("../agent-lazy/run-CCCCCCCC.js");',
      'agent-lazy/run-CCCCCCCC.js': 'import{d}from"../assets/dep-DDDDDDDD.js";',
      'assets/dep-DDDDDDDD.js': 'export const d=1;',
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/dep-DDDDDDDD.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => orphan.path)).toEqual(['assets/dep-DDDDDDDD.js']);
  });

  it('flags a precached chunk reached only through another orphan', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js': 'export const i=0;',
      'agent-lazy/run-CCCCCCCC.js': 'import"../assets/outer-DDDDDDDD.js";',
      'assets/outer-DDDDDDDD.js': 'import"./inner-EEEEEEEE.js";',
      'assets/inner-EEEEEEEE.js': 'export const n=1;',
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/outer-DDDDDDDD.js', 'assets/inner-EEEEEEEE.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => [orphan.path, orphan.referencedBy])).toEqual([
      ['assets/inner-EEEEEEEE.js', ['assets/outer-DDDDDDDD.js']],
      ['assets/outer-DDDDDDDD.js', ['agent-lazy/run-CCCCCCCC.js']],
    ]);
  });

  it('is silent for the hosted artifact, which has no install precache', () => {
    expect(findPrecacheOrphanChunks(
      { 'assets/orphan-DDDDDDDD.js': 'export const b=2;' },
      { offlineArtifact: false, urls: null },
      INDEX_HTML,
    )).toEqual([]);
  });
});

describe('evaluatePrecacheOrphanChunks', () => {
  const orphan = (stem: string, gzipBytes: number): PrecacheOrphanChunk => ({
    path: `${stem}-ZZZZZZZZ.js`, stem, gzipBytes, referencedBy: ['agent-lazy/run-CCCCCCCC.js'],
  });

  it('lets a reviewed allowance keep a large orphan precached', () => {
    const large = orphan('worker-lazy/codec-worker-pack', 12_000);
    expect(evaluatePrecacheOrphanChunks([large], [{ stem: 'worker-lazy/codec-worker-pack', reason: 'offline decode' }]))
      .toEqual([]);
    expect(evaluatePrecacheOrphanChunks([large], [])).toHaveLength(1);
  });

  it('tolerates small orphans until together they reach the small total', () => {
    const small = PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES - 1;
    const underCount = Math.floor((PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES - 1) / small);
    const under = Array.from({ length: underCount }, (_, i) => orphan(`assets/leaf${i}`, small));
    expect(evaluatePrecacheOrphanChunks(under, [])).toEqual([]);
    const over = [...under, orphan('assets/one-more', small)];
    const errors = evaluatePrecacheOrphanChunks(over, []);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Small install-precached orphans total');
  });

  it('keeps the shipped allowance list to reviewed, reasoned entries', async () => {
    const { PRECACHE_ORPHAN_ALLOWANCES } = await import('./check-bundle-budget');
    for (const allowance of PRECACHE_ORPHAN_ALLOWANCES) {
      expect(allowance.stem).not.toMatch(/-[A-Za-z0-9_-]{8}$/);
      expect(allowance.reason.length).toBeGreaterThan(40);
    }
  });
});

// The batch protocol group left project-method-contracts (which the image task, and so the Jobs dialog, statically
// load) for its own project-method chunk, which only the method run and the Project Methods hub import.
const PROJECT_METHOD_BATCH_SOURCES = [
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
  'src/lib/automation/project/jobs/projectMethodCandidateCodec.ts',
  'src/lib/automation/project/jobs/projectMethodStorageReclaim.ts',
  'src/lib/automation/project/jobs/projectMethodTiming.ts',
  'src/lib/automation/project/context/reviewLedgerStore.ts',
  'src/lib/automation/project/context/photoSceneClass.ts',
  'src/lib/automation/project/context/photoContext.ts',
  'src/lib/automation/project/context/photoSceneLog.ts',
] as const;

describe('precache orphan pins', () => {
  it('gives the project-method batch group its own first-use chunk in the standalone and hosted builds', () => {
    for (const path of PROJECT_METHOD_BATCH_SOURCES) {
      for (const mode of ['standalone', 'hosted'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} (${mode})`).toBe('project-method-batch');
      }
    }
    expect(emittedChunkFileName('project-method-batch')).toBe('project-method-lazy/[name]-[hash].js');
  });
});
});

describe('check-bundle-budget.remoteModel', () => {
describe('first-use remote model allowlist', () => {
  it('pins exactly the runtime models, by URL and hash', () => {
    const files = Object.values(PROMPT_OBJECT_MODEL.files);
    expect(APPROVED_REMOTE_MODEL_ARTIFACTS).toEqual({
      [SALIENT_OBJECT_MODEL.url]: SALIENT_OBJECT_MODEL.sha256,
      ...Object.fromEntries(files.map((file) => [file.url, file.sha256])),
      [FILL_MODEL_FILE.url]: FILL_MODEL_FILE.sha256,
      [LARGE_FILL_FILE.url]: LARGE_FILL_FILE.sha256,
    });
    for (const url of [SALIENT_OBJECT_MODEL.url, ...files.map((file) => file.url), FILL_MODEL_FILE.url, LARGE_FILL_FILE.url]) expect(url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
  });

  it('checks the object selector constants file like the model files, not only .tflite', () => {
    const constants = PROMPT_OBJECT_MODEL.files.promptConst.url;
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/prompt-segmentation-abc.js': `fetch("${constants}")` })).toEqual([]);
    expect(evaluateRemoteModelArtifacts({ 'assets/index-abc.js': `fetch("${constants}")` })).toEqual([
      expect.stringContaining('outside segmentation-lazy/'),
    ]);
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/x.js': `fetch("${constants.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main')}")` })).toEqual([
      expect.stringContaining('unapproved remote model file'),
    ]);
  });

  it('admits the approved model URL only from the first-use segmentation root', () => {
    const literal = `const u="${SALIENT_OBJECT_MODEL.url}";`;
    expect(evaluateRemoteModelArtifacts({ 'segmentation-lazy/local-segmentation-abc.js': literal, 'assets/index-abc.js': 'const x = 1;' })).toEqual([]);
    expect(evaluateRemoteModelArtifacts({ 'assets/index-abc.js': literal })).toEqual([
      expect.stringContaining('outside segmentation-lazy/'),
    ]);
  });

  it('refuses any other remote model file, wherever it appears', () => {
    const errors = evaluateRemoteModelArtifacts({
      'segmentation-lazy/local-segmentation-abc.js': 'fetch("https://huggingface.co/someone/model/resolve/main/model.onnx")',
      'assets/vendor-abc.js': 'load("https://example.com/m/RMBG-1.4.tflite")',
      'segmentation-lazy/query.js': `fetch("${SALIENT_OBJECT_MODEL.url}?extra=1")`,
      'segmentation-lazy/suffix.js': `fetch("${SALIENT_OBJECT_MODEL.url}/extra")`,
      // The pinned file under a moving revision is a different, unapproved URL.
      'segmentation-lazy/other-abc.js': `x("${SALIENT_OBJECT_MODEL.url.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main')}")`,
    });
    expect(errors).toHaveLength(5);
    for (const error of errors) expect(error).toContain('unapproved remote model file');
  });
});
});

describe('check-bundle-budget.gzipStable', () => {
  // Deterministic JS-like text: keywords, identifiers and punctuation from a
  // fixed LCG, so the table below never depends on the machine.
  function jsLikeText(bytes: number, seed: number): Uint8Array {
    const words = ['const', 'let', 'function', 'return', 'export', 'import', 'from', 'if', 'else', 'for', 'width', 'height',
      'pixels', 'layer', 'mask', 'alpha', 'canvas', 'gl', 'texture', 'buffer', '=>', '{', '}', '(', ')', ';', '=', '+', '*',
      '0', '1', '255', 'null', 'true'];
    let state = seed >>> 0;
    const next = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };
    let out = '';
    while (out.length < bytes) {
      out += words[next() % words.length]!;
      out += next() % 7 === 0 ? '\n' : ' ';
      if (next() % 11 === 0) out += `v${(next() % 4096).toString(36)}`;
    }
    return new TextEncoder().encode(out.slice(0, bytes));
  }

  // High-entropy bytes stand in for already-compressed payloads (WASM, images).
  function noiseBytes(bytes: number, seed: number): Uint8Array {
    const out = new Uint8Array(bytes);
    let state = seed >>> 0;
    for (let i = 0; i < bytes; i += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      out[i] = state >>> 24;
    }
    return out;
  }

  // Sizes pinned from pako 2.1.0 level 6 (equal to stock zlib 1.2.12). Node 24's
  // node:zlib (1.3.2.1) gives 441 / 18,013 / 139,358 / 543,297 for the JS rows, so
  // a node:zlib measurer fails this table on one of the two Nodes.
  const PINNED: readonly (readonly [label: string, input: () => Uint8Array, gzipBytes: number])[] = [
    ['empty', () => new Uint8Array(0), 20],
    ['js 1 kB', () => jsLikeText(1_000, 1), 448],
    ['js 64 kB', () => jsLikeText(64_000, 2), 18_100],
    ['js 512 kB', () => jsLikeText(512_000, 3), 140_223],
    ['js 2 MB', () => jsLikeText(2_000_000, 4), 546_799],
    ['incompressible 64 kB', () => noiseBytes(64_000, 5), 64_038],
  ];

  describe('measureGzipBytes (Node-independent gzip measuring)', () => {
    it('gives the pinned size for every synthetic input, whatever process.versions.zlib is', () => {
      const measured = PINNED.map(([label, input]) => [label, measureGzipBytes(input())] as const);
      expect(Object.fromEntries(measured)).toEqual(Object.fromEntries(PINNED.map(([label, , bytes]) => [label, bytes])));
      expect(GZIP_MEASURER_ID).toBe('pako-2.1.0/level-6');
    });

    it('measures a real gzip stream of the input', () => {
      const input = jsLikeText(4_096, 9);
      const fromAgPsd = createRequire(createRequire(import.meta.url).resolve('ag-psd/package.json'));
      const pako = fromAgPsd('pako') as { gzip: (data: Uint8Array, options: { level: number }) => Uint8Array };
      const stream = pako.gzip(input, { level: 6 });
      // node:zlib only checks the stream is valid gzip; sizes never come from it.
      expect(gunzipSync(stream)).toEqual(Buffer.from(input));
      expect(measureGzipBytes(input)).toBe(stream.byteLength);
    });

    it('is what the production dist reader uses for every chunk', () => {
      const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-gzip-stable-'));
      try {
        mkdirSync(resolve(dist, 'assets'), { recursive: true });
        writeFileSync(
          resolve(dist, 'index.html'),
          '<!doctype html><head><script type="module" src="./assets/index-abc.js"></script></head>',
        );
        const files = {
          'index-abc.js': jsLikeText(20_000, 11),
          'feature-def.js': jsLikeText(70_000, 12),
          'vendor-ghi.js': jsLikeText(3_000, 13),
        };
        for (const [name, bytes] of Object.entries(files)) writeFileSync(resolve(dist, 'assets', name), bytes);
        const before = gzipMeasureStats.calls;
        const report = readBundleReport(dist);
        const calls = gzipMeasureStats.calls - before;
        expect(calls).toBeGreaterThanOrEqual(Object.keys(files).length);
        for (const name of Object.keys(files)) {
          expect(report.chunkGzipBytes[name]).toBe(measureGzipBytes(readFileSync(resolve(dist, 'assets', name))));
        }
      } finally {
        rmSync(dist, { recursive: true, force: true });
      }
    });
  });
});

describe('check-bundle-budget.desktopTable', () => {
// u-desktopbundle: the desktop renderer (the agentic build, loaded from local app:// files with no service worker) is
// checked with `--desktop` against its own table. The web tables, and the agentic artifact without the flag, keep
// today's numbers; `--desktop` refuses a standalone or hosted dist.

const KB = 1000;

function chunk(path: string, ownKb: number, closureKb: number): FirstUseChunkMetric {
  return { path, root: path.split('/')[0]!, family: 'agent', ownGzipBytes: ownKb * KB, closureGzipBytes: closureKb * KB, closureChunkPaths: [path] };
}

// Two first-use chunks shaped like the desktop build of 63d0840bb0 (largest own chunk, largest closure).
const measured = [chunk('agent-lazy/agent-image-task-x.js', 784.12, 1733.77), chunk('project-methods-lazy/project-methods-x.js', 224.52, 2137.19)];
const report = { firstUseChunks: measured } as unknown as BundleReport;

describe('desktop renderer budget table (--desktop)', () => {
  it('leaves every web table at today\'s numbers', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const budget = defaultBundleBudgetForMode(mode);
      expect(bundleBudgetForRun(mode, false)).toEqual(budget);
      expect(budget.entryGzipBytes).toBe(450 * KB);
      expect(budget.bootGzipBytes).toBe(655 * KB);
      expect(budget.precachedGzipBytes).toBe(2_720 * KB);
      expect(budget.precacheTotalRawBytes).toBe(10_000 * KB);
      expect(budget.firstUseChunkWarnGzipBytes).toBe(FIRST_USE_CHUNK_WARN_GZIP_BYTES);
      expect(budget.firstUseChunkHardCeilingGzipBytes).toBe(500 * KB);
      expect(budget.firstUseClosureWarnGzipBytes).toBe(mode === 'agentic' ? AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES : FIRST_USE_CLOSURE_WARN_GZIP_BYTES);
      expect(budget.firstUseClosureHardCeilingGzipBytes).toBe(1_830 * KB);
    }
  });

  it('keeps entry, boot and every structural fence of the agentic table; replaces only wire- and install-priced ceilings', () => {
    const agentic = defaultBundleBudgetForMode('agentic');
    const desktop = desktopBundleBudget();
    expect(desktop.entryGzipBytes).toBe(ENTRY_HARD_CEILING_GZIP_BYTES);
    expect(desktop.bootGzipBytes).toBe(BOOT_HARD_CEILING_GZIP_BYTES);
    expect(desktop.forbiddenEntrySourcePrefixes).toBe(agentic.forbiddenEntrySourcePrefixes);
    expect(desktop.forbiddenBootSourcePrefixes).toBe(agentic.forbiddenBootSourcePrefixes);
    expect(desktop.forbiddenBootChunkNamePrefixes).toBe(agentic.forbiddenBootChunkNamePrefixes);
    expect(desktop.forbiddenShippedSourcePrefixes).toBe(agentic.forbiddenShippedSourcePrefixes);
    expect(desktop.firstUseChunkHardCeilingGzipBytes).toBeGreaterThan(FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES);
    expect(desktop.firstUseClosureHardCeilingGzipBytes).toBeGreaterThan(FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES);
    expect(desktop.precachedGzipBytes).toBeGreaterThan(PRECACHE_JS_HARD_CEILING_GZIP_BYTES);
    expect(desktop.precacheTotalRawBytes).toBeGreaterThan(PRECACHE_TOTAL_RAW_CEILING_BYTES);
    expect(desktop.firstUseChunkWarnGzipBytes).toBeLessThan(desktop.firstUseChunkHardCeilingGzipBytes);
    expect(desktop.firstUseClosureWarnGzipBytes).toBeLessThan(desktop.firstUseClosureHardCeilingGzipBytes);
  });

  it('only an agentic dist may use it', () => {
    expect(bundleBudgetForRun('agentic', true)).toEqual(desktopBundleBudget());
    expect(() => bundleBudgetForRun('standalone', true)).toThrow('--desktop checks the desktop renderer, which is the agentic build; this dist is standalone.');
    expect(() => bundleBudgetForRun('hosted', true)).toThrow('this dist is hosted.');
  });

  it('parses --desktop, default off', () => {
    expect(parseBundleGuardCliArgs([]).desktop).toBe(false);
    expect(parseBundleGuardCliArgs(['.tmp/desktop-web']).desktop).toBe(false);
    const parsed = parseBundleGuardCliArgs(['.tmp/desktop-web', '--desktop']);
    expect(parsed.desktop).toBe(true);
    expect(parsed.distDir).toBe('.tmp/desktop-web');
  });

  it('the measured desktop chunks fail the agentic web table and pass the desktop table, with warnings', () => {
    const web = evaluateFirstUseChunks(report, defaultBundleBudgetForMode('agentic'));
    // The agentic web table (500 kB chunk, 1,750 kB closure) still fails two: the image-task chunk's own size (784.12 kB)
    // and the methods chunk's closure (2,137.19 kB). The image-task closure (1,733.77 kB) fit under the raised 1,750 kB
    // closure ceiling, so it no longer adds a third error.
    expect(web.errors).toHaveLength(2);
    expect(web.errors.some(error => error.includes('agent-image-task-x.js is 784.12 kB gzip'))).toBe(true);
    expect(web.errors.some(error => error.includes('project-methods-x.js unprecached static closure is 2137.19 kB'))).toBe(true);
    const desktop = evaluateFirstUseChunks(report, bundleBudgetForRun('agentic', true));
    expect(desktop.chunks).toHaveLength(2);
    expect(desktop.errors).toEqual([]);
    expect(desktop.warnings).toEqual([
      'First-use chunk agent-lazy/agent-image-task-x.js is 784.12 kB gzip (over 600.00 kB soft warning; ceiling 1200.00 kB).',
    ]);
  });

  it('still fails a chunk or closure over the desktop ceilings', () => {
    const over = { firstUseChunks: [
      chunk('agent-lazy/huge-x.js', DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES / KB + 1, 100),
      chunk('agent-lazy/chain-x.js', 10, DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES / KB + 1),
    ] } as unknown as BundleReport;
    expect(evaluateFirstUseChunks(over, desktopBundleBudget()).errors).toEqual([
      'First-use chunk agent-lazy/huge-x.js is 1201.00 kB gzip, over the 1200.00 kB per-chunk ceiling by 1.00 kB.',
      'First-use chunk agent-lazy/chain-x.js unprecached static closure is 3001.00 kB gzip across 1 chunk(s), over the 3000.00 kB closure ceiling by 1.00 kB.',
    ]);
  });

  it('evaluateBundleBudget applies the desktop precache backstop, not the web install ceiling', () => {
    const assets: BundleReport = {
      entryChunk: 'index-a.js', chunkGzipBytes: { 'index-a.js': 300 * KB, 'big-b.js': 2_450 * KB }, bootChunks: ['index-a.js'],
      entrySources: ['src/main.tsx'], bootChunkSources: { 'index-a.js': ['src/main.tsx'] },
      onDemandChunkGzipBytes: {}, nonAgentOnDemandChunkGzipBytes: {}, unknownOnDemandRoots: [], firstUseChunks: [],
    };
    const web = evaluateBundleBudget(assets, defaultBundleBudgetForMode('agentic'), 'agentic');
    expect(web.some(error => error.startsWith('Install-precached JavaScript is 2750.00 kB gzip'))).toBe(true);
    const desktop = evaluateBundleBudget(assets, desktopBundleBudget(), 'agentic');
    expect(desktop.some(error => error.startsWith('Install-precached JavaScript'))).toBe(false);
  });
});
});

describe('check-bundle-budget.lazyWasm.imports', () => {
  describe('check-bundle-budget.lazyWasm.test.ts imports', () => {
    it('reaches src/ through the @/ alias, never a parent-relative specifier (lint:imports)', () => {
      const source = readFileSync(new URL('./check-bundle-budget.lazyWasm.test.ts', import.meta.url), 'utf8');
      expect(source.match(/['"]\.\.\/src\/[^'"]*['"]/gu) ?? []).toEqual([]);
    });
  });
});
