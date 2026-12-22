import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';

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
  'src/ui/dialogs/layeredExportCopy.ts': 'export-dialog',
  'src/lib/export/exportCodecCopy.ts': 'export-dialog',
  'src/lib/library/batchExportFileSize.ts': 'batch-export-review',
  'src/ui/dialogs/colorRangeDialogCopy.ts': 'native-selection',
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
