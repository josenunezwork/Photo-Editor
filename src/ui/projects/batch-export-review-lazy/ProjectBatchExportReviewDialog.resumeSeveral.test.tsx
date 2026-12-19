// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BatchExportResume } from '@/lib/library/batchExportNamePlanner';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  writeBatchExportPresets,
  type BatchExportPreset,
} from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { batchExportResumeOf } from '@/ui/projects/projectDocumentBatch';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import type { ConfirmedBatchExportReview } from './ProjectBatchExportReviewDialog';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

type User = ReturnType<typeof userEvent.setup>;

const photos: LibraryDocumentRef[] = Array.from({ length: 3 }, (_, index) => ({
  id: `p${index}`, title: `p${index}.png`, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
}));
/** The export stopped after the first photo; "Finish this export" offers the other two. */
const left = photos.slice(1);
const SEVERAL = COPY.presets.several;
const site: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048', namingPattern: 'project-seq' };
const marketplace: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'square', customLongEdgePx: 1600 };
const presets: BatchExportPreset[] = [
  { id: 'site', name: 'Site', settings: site },
  { id: 'market', name: 'Market/Place', settings: marketplace },
  { id: 'third', name: 'Third', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq', format: 'webp' } },
];

const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
const goneLine = () => document.querySelector('[data-batch-export-resume-presets-gone]');

function show(documents: LibraryDocumentRef[], resume?: BatchExportResume) {
  const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
  render(
    <ProjectBatchExportReviewDialog
      documents={documents} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open
      projectName="Catalogue" resume={resume}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

async function confirm(user: User, onConfirm: ReturnType<typeof show>) {
  await user.click(primary());
  await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  return onConfirm.mock.calls[0]![0];
}

/** Runs the dialog over every photo, ticking the named presets, and returns the record ProjectDetail keeps. */
async function exportedRecord(user: User, ...ticked: string[]) {
  const onConfirm = show(photos);
  if (ticked.length) {
    await user.click(screen.getByRole('button', { name: SEVERAL.open }));
    for (const name of ticked) await user.click(screen.getByRole('checkbox', { name }));
  }
  const review = await confirm(user, onConfirm);
  cleanup();
  return { review, resume: batchExportResumeOf(review) };
}

const onlyLeft = (names: readonly { id: string }[]) => names.filter(entry => entry.id !== 'p0');

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
  writeBatchExportPresets(presets);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
});

describe('finishing a several-preset export', () => {
  it('ProjectDetail records every confirmed export through the resume helper', () => {
    const source = readFileSync('src/ui/projects/ProjectDetail.tsx', 'utf8');
    expect(source.match(/resume: batchExportResumeOf\(review\)/g)).toHaveLength(2);
    expect(source).not.toMatch(/resume: \{ settings:/);
    // "Finish this export" hands the recorded operation's resume straight back to the dialog.
    expect(source).toMatch(/resume: operation\.resume,/);
  });

  it('reopens the same three presets, each with the names it exported with', async () => {
    const user = userEvent.setup();
    const { review: first, resume } = await exportedRecord(user, 'Site', 'Market/Place', 'Third');
    expect(first.presetRuns).toHaveLength(3);
    expect(resume.presets?.map(preset => [preset.id, preset.name])).toEqual([['site', 'Site'], ['market', 'Market/Place'], ['third', 'Third']]);

    const onConfirm = show(left, resume);
    for (const name of ['Site', 'Market/Place', 'Third']) {
      expect(screen.getByRole<HTMLInputElement>('checkbox', { name }).checked).toBe(true);
    }
    expect(goneLine()).toBeNull();
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 3));
    const review = await confirm(user, onConfirm);
    expect(review.destination).toEqual({ kind: 'zip' });
    expect(review.presetRuns?.map(run => run.presetId)).toEqual(['site', 'market', 'third']);
    expect(review.presetRuns?.map(run => run.folderName)).toEqual(first.presetRuns?.map(run => run.folderName));
    expect(review.presetRuns?.map(run => run.settings)).toEqual(first.presetRuns?.map(run => run.settings));
    // Numbered names stay those of the first run (Catalogue_002, not a fresh Catalogue_001 over what is left).
    expect(review.presetRuns?.map(run => run.names)).toEqual(first.presetRuns?.map(run => onlyLeft(run.names)));
    expect(review.presetRuns?.[0]?.names.map(entry => entry.fileName)).toEqual(['Catalogue_002.jpg', 'Catalogue_003.jpg']);
  });

  it('resumes the presets left after one was deleted, and says which is gone', async () => {
    const user = userEvent.setup();
    const { review: first, resume } = await exportedRecord(user, 'Site', 'Market/Place', 'Third');
    writeBatchExportPresets(presets.slice(0, 2));

    const onConfirm = show(left, resume);
    expect(goneLine()?.textContent).toBe(SEVERAL.resumeGone(['Third'], true));
    expect(goneLine()?.textContent).toBe('Third was deleted since this export started, so it is left out.');
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 2));
    const review = await confirm(user, onConfirm);
    expect(review.presetRuns?.map(run => run.presetId)).toEqual(['site', 'market']);
    expect(review.presetRuns?.map(run => run.names)).toEqual(first.presetRuns?.slice(0, 2).map(run => onlyLeft(run.names)));
  });

  it('with one preset left finishes as one export, as main does, and says which are gone', async () => {
    const user = userEvent.setup();
    const { resume } = await exportedRecord(user, 'Site', 'Market/Place', 'Third');
    writeBatchExportPresets(presets.slice(0, 1));
    const { presets: _recorded, ...withoutPresets } = resume;

    const plain = show(left, withoutPresets);
    const expected = await confirm(user, plain);
    cleanup();

    const onConfirm = show(left, resume);
    expect(goneLine()?.textContent).toBe(SEVERAL.resumeGone(['Market/Place', 'Third'], false));
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
    const review = await confirm(user, onConfirm);
    expect(review.presetRuns).toBeUndefined();
    expect(review).toEqual(expected);
  });

  it('when every recorded preset was deleted, names all deleted presets and finishes as one export', async () => {
    const user = userEvent.setup();
    const { resume } = await exportedRecord(user, 'Site', 'Market/Place');
    writeBatchExportPresets([]);

    const onConfirm = show(left, resume);
    expect(goneLine()?.textContent).toBe(SEVERAL.resumeGone(['Site', 'Market/Place'], false));
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
    const review = await confirm(user, onConfirm);
    expect(review.presetRuns).toBeUndefined();
    expect(review.settings).toEqual(resume.settings);
    expect(review.names).toEqual(onlyLeft(resume.names));
  });

  it('resuming a stopped folder export defaults Where to Folder, disables Downloads, and shows resumeFolderHelp even for 2 photos', async () => {
    const directory = { kind: 'directory', name: 'Out' } as unknown as FileSystemDirectoryHandle;
    vi.stubGlobal('showDirectoryPicker', vi.fn(async () => directory));
    try {
      const user = userEvent.setup();
      const { resume } = await exportedRecord(user, 'Site', 'Market/Place');
      const folderResume: BatchExportResume = { ...resume, destination: 'folder' };

      const onConfirm = show(left, folderResume);
      expect(screen.getByText(COPY.resumeFolderHelp)).toBeTruthy();
      const whereCombo = screen.getByRole('combobox', { name: COPY.whereLabel });
      expect(whereCombo.textContent).toContain(COPY.whereOptions.folder);
      await user.click(whereCombo);
      const downloads = await screen.findByRole('option', { name: SEVERAL.downloadsRefused });
      expect(downloads.getAttribute('aria-disabled')).toBe('true');
      await user.keyboard('{Escape}');
      expect(document.querySelector('[data-batch-export-conflict]')?.getAttribute('data-batch-export-conflict-surfaced')).toBe('true');

      const review = await confirm(user, onConfirm);
      expect(review.destination).toEqual({ kind: 'folder', directory });
      expect(review.presetRuns?.map(run => run.folderName)).toEqual(['Site', 'Market_Place']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('records without presets resume exactly as main', () => {
  it('an old record (no preset field) reopens with its settings and names, and no preset choice', async () => {
    const user = userEvent.setup();
    const { review: first, resume } = await exportedRecord(user);
    // The record main writes, field for field.
    const old: BatchExportResume = { settings: first.settings, names: first.names, destination: first.destination.kind };
    expect(JSON.stringify(resume)).toBe(JSON.stringify(old));

    const onConfirm = show(left, old);
    expect(goneLine()).toBeNull();
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
    expect(primary().textContent).toBe(COPY.zip(2));
    const review = await confirm(user, onConfirm);
    expect(review.presetRuns).toBeUndefined();
    expect(review.settings).toEqual(old.settings);
    expect(review.names).toEqual(onlyLeft(old.names));
  });

  it('a single-preset export records no presets and reopens exactly as main', async () => {
    const user = userEvent.setup();
    const { review: first, resume } = await exportedRecord(user, 'Site');
    expect(first.presetRuns).toBeUndefined();
    expect(Object.keys(resume)).toEqual(['settings', 'names', 'destination']);

    const onConfirm = show(left, resume);
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
    const review = await confirm(user, onConfirm);
    expect(review.presetRuns).toBeUndefined();
    expect(review.settings).toEqual(resume.settings);
    expect(review.names).toEqual(onlyLeft(resume.names));
  });
});

describe('a resumed preset writes into the folder it wrote before', () => {
  // "Web/1" and "Web:1" both become the folder stem Web_1, so the second preset wrote into "Web_1 (2)".
  const clashing: BatchExportPreset[] = [
    { id: 'a', name: 'Web/1', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png' } },
    { id: 'b', name: 'Web:1', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp' } },
    { id: 'c', name: 'Other', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
  ];
  const foldersOf = (review: ConfirmedBatchExportReview) => review.presetRuns?.map(run => [run.presetId, run.folderName]);

  async function stoppedClashingExport(user: User) {
    writeBatchExportPresets(clashing);
    const recorded = await exportedRecord(user, 'Web/1', 'Web:1', 'Other');
    expect(foldersOf(recorded.review)).toEqual([['a', 'Web_1'], ['b', 'Web_1 (2)'], ['c', 'Other']]);
    return recorded;
  }

  it('after a preset whose name made the same folder is deleted', async () => {
    const user = userEvent.setup();
    const { resume } = await stoppedClashingExport(user);
    writeBatchExportPresets(clashing.slice(1));
    const review = await confirm(user, show(left, resume));
    expect(foldersOf(review)).toEqual([['b', 'Web_1 (2)'], ['c', 'Other']]);
  });

  it('after the preset is renamed', async () => {
    const user = userEvent.setup();
    const { resume } = await stoppedClashingExport(user);
    writeBatchExportPresets([clashing[0]!, { ...clashing[1]!, name: 'Fresh' }, { ...clashing[2]!, name: 'Web_1 (2)' }]);
    const review = await confirm(user, show(left, resume));
    expect(foldersOf(review)).toEqual([['a', 'Web_1'], ['b', 'Web_1 (2)'], ['c', 'Other']]);
  });

  it('and a preset ticked on resume never takes a folder the stopped export wrote, a deleted preset\'s included', async () => {
    const user = userEvent.setup();
    const { resume } = await stoppedClashingExport(user);
    writeBatchExportPresets([...clashing.slice(1), { id: 'd', name: 'Web|1', settings: DEFAULT_BATCH_EXPORT_SETTINGS }]);
    const onConfirm = show(left, resume);
    await user.click(screen.getByRole('checkbox', { name: 'Web|1' }));
    const review = await confirm(user, onConfirm);
    expect(foldersOf(review)).toEqual([['b', 'Web_1 (2)'], ['c', 'Other'], ['d', 'Web_1 (3)']]);
  });
});
