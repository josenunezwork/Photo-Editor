import { describe, expect, it, vi } from 'vitest';

import {
  batchExportBaseName,
  planProjectExport,
  planUniqueExportNames,
  projectExportTone,
  runControlledProjectExport,
  summarizeProjectExport,
  type BatchExportSummary,
  type ProjectExportDeps,
  type ProjectExportWriter,
} from './batchExport';
import {
  BATCH_EXPORT_FAILURE_COPY,
  BatchExportRefusal,
  batchExportFirstFailureDetail,
} from './batchExportCopy';
import { planConfiguredBatchExportNames } from './batchExportNamePlanner';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from './batchExportSettings';
import type { LibraryDocumentRef } from './types';

/** An export nobody stops or edits underneath: every handoff stays current. */
const runProjectExport = async (documents: readonly LibraryDocumentRef[], deps: ProjectExportDeps) =>
  (await runControlledProjectExport(documents, deps, {
    current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {},
  })).summary;

function docRef(overrides: Partial<LibraryDocumentRef> & { id: string; title: string }): LibraryDocumentRef {
  return {
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${overrides.id}` },
    addedAt: 0,
    ...overrides,
  };
}

describe('batchExportBaseName', () => {
  it('strips a trailing extension and appends nothing else', () => {
    expect(batchExportBaseName('sunset.png')).toBe('sunset');
    expect(batchExportBaseName('archive.tar.gz')).toBe('archive.tar');
  });

  it('replaces path, control, and reserved characters with underscores while keeping hyphens and spaces', () => {
    expect(batchExportBaseName('a/b:c*?"<>|d')).toBe('a_b_c_d');
    expect(batchExportBaseName('4C-horizontal-mailbox_front-loading.jpg')).toBe('4C-horizontal-mailbox_front-loading');
    expect(batchExportBaseName('15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg'))
      .toBe('15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-');
    expect(batchExportBaseName('my cool photo.jpg')).toBe('my cool photo');
    expect(batchExportBaseName('CON.jpg')).toBe('_CON');
  });

  it('falls back to "document" for empty or symbol-only titles', () => {
    expect(batchExportBaseName('')).toBe('document');
    expect(batchExportBaseName('   ')).toBe('document');
    expect(batchExportBaseName('///')).toBe('document');
    expect(batchExportBaseName('...')).toBe('document');
  });

  it('trims leading and trailing dots and spaces and escapes dotted Windows device stems', () => {
    expect(batchExportBaseName('  ..67-band-room-2..  ')).toBe('67-band-room-2');
    expect(batchExportBaseName('  ..room2  ')).toBe('room2');
    expect(batchExportBaseName('.hidden.jpg')).toBe('hidden');
    expect(batchExportBaseName('PRN.v1.jpg')).toBe('_PRN.v1');
    expect(batchExportBaseName('COM0.jpg')).toBe('_COM0');
  });

  it('keeps an all-digit dotted suffix as part of the title (a version, not an extension)', () => {
    expect(batchExportBaseName('Look 1.5')).toBe('Look 1.5');
    expect(batchExportBaseName('Spring 2.0')).toBe('Spring 2.0');
    expect(batchExportBaseName('Shot 2.1.jpg')).toBe('Shot 2.1');
    expect(batchExportBaseName('clip.mp4')).toBe('clip');
    expect(['lamp.black', 'lamp.white.JPG', 'St.Moritz'].map(batchExportBaseName)).toEqual(['lamp.black', 'lamp.white', 'St.Moritz']);
    expect(batchExportBaseName('CON.1')).toBe('_CON.1');
  });
});

describe('planUniqueExportNames', () => {
  it('is exactly what planProjectExport does, bound to PNG', () => {
    // The DT7 delivery queue shares this helper for `.pdf` / `.svg`, so the two
    // must not drift into two collision rules.
    const documents = [
      docRef({ id: 'a', title: 'photo' }),
      docRef({ id: 'b', title: 'Photo' }),
      docRef({ id: 'c', title: 'photo' }),
    ];
    // Pinned against a hand-written expectation FIRST. Comparing the two
    // functions to each other is a tautology — `planProjectExport` is literally a
    // call to `planUniqueExportNames` — and would hold just as well if both were
    // broken in the same way.
    expect(planUniqueExportNames(documents, '.png')).toEqual([
      { id: 'a', title: 'photo', fileName: 'photo.png' },
      { id: 'b', title: 'Photo', fileName: 'Photo (2).png' },
      { id: 'c', title: 'photo', fileName: 'photo (3).png' },
    ]);
    // ...and only then that the PNG path still goes through it.
    expect(planProjectExport(documents)).toEqual(planUniqueExportNames(documents, '.png'));
  });

  it('de-collides under any extension, case-insensitively', () => {
    const plan = planUniqueExportNames(
      [{ id: 'a', title: 'poster' }, { id: 'b', title: 'POSTER' }],
      '.pdf',
    );
    expect(plan.map((entry) => entry.fileName)).toEqual(['poster.pdf', 'POSTER (2).pdf']);
  });

  it('keeps numbered versions apart instead of collapsing them into a collision', () => {
    const plan = planUniqueExportNames([{ id: 'a', title: 'Shot 2.1' }, { id: 'b', title: 'Shot 2.2' }], '.jpg');
    expect(plan.map((entry) => entry.fileName)).toEqual(['Shot 2.1.jpg', 'Shot 2.2.jpg']);
  });

  it('a resumed export keeps the names it saved before numbered titles kept their version', () => {
    // A plan saved by the old rule, which stripped `.1` / `.2` and de-collided the result.
    const subjects = [{ id: 'a', title: 'Shot 2.1' }, { id: 'b', title: 'Shot 2.2' }];
    const previous = {
      settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      names: [
        { id: 'a', title: 'Shot 2.1', fileName: 'Shot 2.png' },
        { id: 'b', title: 'Shot 2.2', fileName: 'Shot 2 (2).png' },
      ],
    };
    expect(planConfiguredBatchExportNames(subjects, 'Spring 2.0', DEFAULT_BATCH_EXPORT_SETTINGS, previous)
      .map((entry) => entry.fileName)).toEqual(['Shot 2.png', 'Shot 2 (2).png']);
    // Without the saved plan the same settings plan the new names, so the reuse above is what kept them.
    expect(planConfiguredBatchExportNames(subjects, 'Spring 2.0', DEFAULT_BATCH_EXPORT_SETTINGS)
      .map((entry) => entry.fileName)).not.toEqual(['Shot 2.png', 'Shot 2 (2).png']);
  });

  it('keeps a multi-part extension whole', () => {
    expect(planUniqueExportNames([{ id: 'a', title: 'tokens' }], '.tokens.json')[0]?.fileName)
      .toBe('tokens.tokens.json');
  });

  it('de-collides canonically equivalent Unicode forms case-insensitively', () => {
    const plan = planUniqueExportNames(
      [{ id: 'a', title: 'cafe\u0301.jpg' }, { id: 'b', title: 'CAF\u00c9.jpg' }],
      '.jpg',
    );
    expect(plan.map((entry) => entry.fileName)).toEqual(['cafe\u0301.jpg', 'CAF\u00c9 (2).jpg']);
  });
});

describe('planProjectExport', () => {
  it('preserves input order and assigns .png filenames', () => {
    const plan = planProjectExport([
      docRef({ id: 'a', title: 'first' }),
      docRef({ id: 'b', title: 'second' }),
    ]);

    expect(plan.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(plan.map((entry) => entry.fileName)).toEqual(['first.png', 'second.png']);
  });

  it('de-collides identical titles with numeric suffixes', () => {
    const plan = planProjectExport([
      docRef({ id: 'a', title: 'photo' }),
      docRef({ id: 'b', title: 'photo' }),
      docRef({ id: 'c', title: 'photo' }),
    ]);

    expect(plan.map((entry) => entry.fileName)).toEqual(['photo.png', 'photo (2).png', 'photo (3).png']);
  });

  it('treats collisions case-insensitively', () => {
    const plan = planProjectExport([
      docRef({ id: 'a', title: 'Photo' }),
      docRef({ id: 'b', title: 'photo' }),
    ]);

    expect(plan.map((entry) => entry.fileName)).toEqual(['Photo.png', 'photo (2).png']);
  });

  it('de-collides titles that only differ by extension', () => {
    const plan = planProjectExport([
      docRef({ id: 'a', title: 'shot.jpg' }),
      docRef({ id: 'b', title: 'shot.tif' }),
    ]);

    expect(plan.map((entry) => entry.fileName)).toEqual(['shot.png', 'shot (2).png']);
  });

  it('returns an empty plan for no documents', () => {
    expect(planProjectExport([])).toEqual([]);
  });
});

describe('summarizeProjectExport', () => {
  const summary = (over: Partial<BatchExportSummary>): BatchExportSummary => ({
    total: 0,
    succeeded: 0,
    failed: [],
    ...over,
  });

  it('reports an empty project', () => {
    expect(summarizeProjectExport(summary({}))).toBe('This project has no documents to export.');
  });

  it('reports a full success (singular and plural)', () => {
    expect(summarizeProjectExport(summary({ total: 1, succeeded: 1 }))).toBe('Exported 1 document.');
    expect(summarizeProjectExport(summary({ total: 3, succeeded: 3 }))).toBe('Exported all 3 documents.');
  });

  it('reports a total failure (singular and plural)', () => {
    expect(
      summarizeProjectExport(summary({ total: 1, failed: [{ id: 'a', title: 'x', reason: 'boom' }] })),
    ).toBe('Could not export the document. ' + batchExportFirstFailureDetail('x', 'boom'));
    expect(
      summarizeProjectExport(
        summary({
          total: 2,
          failed: [
            { id: 'a', title: 'x', reason: 'boom' },
            { id: 'b', title: 'y', reason: 'boom' },
          ],
        }),
      ),
    ).toBe('Could not export any of the 2 documents. ' + batchExportFirstFailureDetail('x', 'boom'));
  });

  it('reports a partial success', () => {
    expect(
      summarizeProjectExport(
        summary({ total: 3, succeeded: 2, failed: [{ id: 'c', title: 'z', reason: 'boom' }] }),
      ),
    ).toBe('Exported 2 of 3 documents. 1 could not be exported. ' + batchExportFirstFailureDetail('z', 'boom'));
  });
});

describe('projectExportTone', () => {
  it('maps outcomes to tones', () => {
    expect(projectExportTone({ total: 0, succeeded: 0, failed: [] })).toBe('info');
    expect(projectExportTone({ total: 2, succeeded: 2, failed: [] })).toBe('success');
    expect(
      projectExportTone({ total: 2, succeeded: 0, failed: [{ id: 'a', title: 'x', reason: 'e' }] }),
    ).toBe('error');
    expect(
      projectExportTone({ total: 2, succeeded: 1, failed: [{ id: 'a', title: 'x', reason: 'e' }] }),
    ).toBe('info');
  });
});

describe('runProjectExport', () => {
  it('prepares a bounded set ahead of delivery and writes in planned order', async () => {
    const documents = Array.from({ length: 5 }, (_, index) => ({
      id: String(index), title: `Photo ${index}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: null, addedAt: index, source: { kind: 'snapshot' as const, tileDocumentId: String(index) },
    }));
    const release = new Map<string, (file: File) => void>();
    const resolveFile = vi.fn((ref: LibraryDocumentRef) => new Promise<File>(resolve => release.set(ref.id, resolve)));
    const write = vi.fn<ProjectExportWriter['write']>(async () => true);
    const pending = runProjectExport(documents, {
      resolveFile,
      prepareAhead: true,
      delivery: { kind: 'folder', open: async () => ({ write }) },
    });
    await vi.waitFor(() => expect(resolveFile).toHaveBeenCalledTimes(3));
    const finish = (id: string) => release.get(id)!(new File([id], `Photo ${id}.png`));
    finish('2');
    finish('1');
    expect(write).not.toHaveBeenCalled();
    expect(resolveFile).toHaveBeenCalledTimes(3);
    finish('0');
    await vi.waitFor(() => expect(resolveFile).toHaveBeenCalledTimes(5));
    finish('4');
    finish('3');
    await expect(pending).resolves.toMatchObject({ succeeded: 5 });
    expect(write.mock.calls.map(call => call[1])).toEqual(documents.map(ref => `${ref.title}.png`));
  });

  it('discards prepared photos after Stop and reads no additional sources', async () => {
    const documents = Array.from({ length: 5 }, (_, index) => docRef({ id: String(index), title: `Photo ${index}` }));
    let current = true;
    const write = vi.fn<ProjectExportWriter['write']>(async () => { current = false; return true; });
    const resolveFile = vi.fn(async (ref: LibraryDocumentRef) => new File([ref.id], ref.title));
    const result = await runControlledProjectExport(documents, {
      resolveFile,
      prepareAhead: true,
      delivery: { kind: 'folder', open: async () => ({ write }) },
    }, { current: () => current, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn() });
    expect(resolveFile.mock.calls.map(([ref]) => ref.id)).toEqual(['0', '1', '2']);
    expect(write).toHaveBeenCalledOnce();
    expect(result.termination).toBe('stopped');
    expect(result.delivery?.written).toEqual(['0']);
  });

  function fakeFile(name: string): File {
    return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
  }

  it('downloads every document under its planned filename, in order', async () => {
    const documents = [
      docRef({ id: 'a', title: 'photo' }),
      docRef({ id: 'b', title: 'photo' }),
    ];
    const download = vi.fn();
    const resolveFile: ProjectExportDeps['resolveFile'] = (ref) => Promise.resolve(fakeFile(`${ref.id}.png`));

    const result = await runProjectExport(documents, { resolveFile, download });

    expect(result).toEqual({ total: 2, succeeded: 2, failed: [] });
    expect(download.mock.calls.map((call) => call[1])).toEqual(['photo.png', 'photo (2).png']);
  });

  it('records a failure when a file cannot be resolved but continues the batch', async () => {
    const documents = [
      docRef({ id: 'a', title: 'ok' }),
      docRef({ id: 'b', title: 'missing' }),
      docRef({ id: 'c', title: 'also-ok' }),
    ];
    const download = vi.fn();
    const resolveFile: ProjectExportDeps['resolveFile'] = (ref) =>
      Promise.resolve(ref.id === 'b' ? null : fakeFile(`${ref.id}.png`));

    const result = await runProjectExport(documents, { resolveFile, download });

    expect(result.total).toBe(3);
    expect(result.succeeded).toBe(2);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({ id: 'b', title: 'missing' });
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('collects a thrown error into the summary without aborting', async () => {
    const documents = [
      docRef({ id: 'a', title: 'boom' }),
      docRef({ id: 'b', title: 'fine' }),
    ];
    const download = vi.fn();
    const resolveFile: ProjectExportDeps['resolveFile'] = (ref) => {
      if (ref.id === 'a') {
        throw new Error('permission denied');
      }
      return Promise.resolve(fakeFile(`${ref.id}.png`));
    };

    const result = await runProjectExport(documents, { resolveFile, download });

    expect(result.succeeded).toBe(1);
    expect(result.failed).toEqual([{ id: 'a', title: 'boom', reason: 'permission denied' }]);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('handles an empty project', async () => {
    const download = vi.fn();
    const result = await runProjectExport([], { resolveFile: () => Promise.resolve(null), download });

    expect(result).toEqual({ total: 0, succeeded: 0, failed: [] });
    expect(download).not.toHaveBeenCalled();
  });
});

it('keeps the resolved original suffix after a linked item gets a saved snapshot head', async () => {
  const ref = docRef({ id: 'saved-linked', title: 'Photo', originalHandle: { kind: 'file', name: 'original.jpg' } as FileSystemFileHandle });
  const download = vi.fn();
  const original = new File(['original-jpeg'], 'original.jpg', { type: 'image/jpeg' });
  await runProjectExport([ref], { resolveFile: async () => original, download });
  expect(download).toHaveBeenCalledWith(original, 'Photo.jpg');
  const edited = new File(['edited-png'], 'original-edited.png', { type: 'image/png' });
  await runProjectExport([ref], { resolveFile: async () => edited, download });
  expect(download).toHaveBeenLastCalledWith(edited, 'Photo.png');

  const replaced = {
    ...ref,
    versions: [{ id: 'ver-rep', tileDocumentId: 'tile-old', savedAt: 5, estimatedBytes: 100, revisionAtSave: 1 }],
    replacedSource: { tileDocumentId: 'tile-new', archivedVersionId: 'ver-rep', priorVersionIds: ['ver-rep'] },
  };
  const replacedHeadPng = new File(['upgraded-png'], 'Photo.png', { type: 'image/png' });
  await runProjectExport([replaced], { resolveFile: async () => replacedHeadPng, download });
  expect(download).toHaveBeenLastCalledWith(replacedHeadPng, 'Photo.png');
});

it('reports no ZIP photo as written when the run fails before the ZIP is published', async () => {
  const documents = ['a', 'b', 'c'].map(id => docRef({ id, title: id }));
  const finish = vi.fn(async () => true);
  let published = 0;
  const result = await runControlledProjectExport(documents, {
    resolveFile: async ref => new File([ref.id], ref.title),
    delivery: { kind: 'zip', open: async () => ({ write: async () => true, finish }) },
  }, {
    current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Source changed',
    // Two calls per photo; the fourth is the one after the second photo was staged.
    progress: () => { published += 1; if (published === 4) throw new Error('The view failed.'); },
  });
  expect(finish).not.toHaveBeenCalled();
  expect(result.delivery?.written).toEqual([]);
  expect(result.summary).toMatchObject({ total: 3, succeeded: 0 });
  expect(result.summary.failed.map(failure => failure.id).sort()).toEqual(['a', 'b', 'c']);
  expect(result.unrequested).toBe(0);
});

it('counts a planned id with no document as processed, so a ZIP quota stop skips only what follows', async () => {
  const documents = ['a', 'b', 'c'].map(id => docRef({ id, title: id }));
  const names = ['ghost', 'a', 'b', 'c'].map(id => ({ id, title: id, fileName: `${id}.png` }));
  const written: string[] = [];
  const result = await runControlledProjectExport(documents, {
    planFileNames: () => names,
    resolveFile: async ref => new File([ref.id], ref.title),
    delivery: {
      kind: 'zip',
      open: async () => ({
        write: async (_file, name) => {
          if (name === 'b.png') throw new DOMException('full', 'QuotaExceededError');
          written.push(name);
          return true;
        },
        finish: async () => true,
      }),
    },
  }, { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {} });
  expect(written).toEqual(['a.png']);
  // b failed on the quota; only c, which never started, is skipped (not b a second time).
  expect(result.delivery?.skipped.map(item => item.id)).toEqual(['c']);
  expect(result.summary.failed.map(item => item.id).sort()).toEqual(['a', 'b']);
  expect(result.processed).toBe(3);
});

it('stops early on folder NotAllowedError without resolving remaining photos and preserves the authored reason', async () => {
  const documents = ['a', 'b', 'c', 'd', 'e'].map(id => docRef({ id, title: `Photo ${id}` }));
  const resolved: string[] = [];
  const finish = vi.fn(async () => true);
  const result = await runControlledProjectExport(documents, {
    resolveFile: async ref => {
      resolved.push(ref.id);
      return new File([ref.id], `${ref.id}.png`);
    },
    delivery: {
      kind: 'folder',
      open: async () => ({
        write: async (_file, name) => {
          if (name === 'Photo b.png') throw new DOMException('Permission revoked', 'NotAllowedError');
          return true;
        },
        finish,
      }),
    },
  }, { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {} });

  expect(resolved).toEqual(['a', 'b']);
  expect(finish).not.toHaveBeenCalled();
  expect(result.manifestIssue).toBe('failed');
  expect(result.delivery?.written).toEqual(['a']);
  expect(result.summary.succeeded).toBe(1);
  expect(result.summary.failed).toEqual([{
    id: 'b',
    title: 'Photo b',
    reason: BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied,
    authored: true,
  }]);
  expect(result.delivery?.skipped.map(entry => ({ id: entry.id, reason: entry.reason, authored: entry.authored }))).toEqual([
    { id: 'c', reason: BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied, authored: true },
    { id: 'd', reason: BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied, authored: true },
    { id: 'e', reason: BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied, authored: true },
  ]);
  expect(result.processed).toBe(2);
  expect(result.unrequested).toBe(3);
});

it('keeps authored refusals in batchExportFirstFailureDetail and uses destination-honest fallbacks for unknown errors', () => {
  const authored = new BatchExportRefusal('A folder named “a.jpg” is already there, so the photo was not saved.');
  expect(batchExportFirstFailureDetail('a.jpg', authored.message, false, 'folder', true))
    .toBe('“a.jpg” was not exported: a folder named “a.jpg” is already there, so the photo was not saved. Your photos are unchanged.');
  expect(batchExportFirstFailureDetail('a.jpg', 'Error: internal stack', false, 'folder', false))
    .toBe('“a.jpg” may not have been exported: the export request could not be confirmed. Check the chosen folder before trying again. Your photos are unchanged.');
  expect(batchExportFirstFailureDetail('a.jpg', 'Error: internal stack', false, 'zip', false))
    .toBe('“a.jpg” was not exported: the ZIP was not saved. Try again. Your photos are unchanged.');
  expect(batchExportFirstFailureDetail('a.jpg', 'Error: internal stack', false, undefined, false))
    .toBe(`“a.jpg” may not have been exported: t${BATCH_EXPORT_FAILURE_COPY.unconfirmed.slice(1)} Your photos are unchanged.`);
});

it('says an unreadable photo was not exported and that the photos are unchanged, in one word for the failure', () => {
  expect(batchExportFirstFailureDetail('mug', BATCH_EXPORT_FAILURE_COPY.unreadablePixels, false, 'folder', true))
    .toBe('“mug” was not exported: the photo could not be read. Your photos are unchanged.');
  // A reason that already says the photo is unchanged is not told so twice; a name's capitals stay.
  const storage = 'Storage is full, so this file was not exported. Your photo is unchanged.';
  expect(batchExportFirstFailureDetail('mug', storage, true)).toBe(`“mug” was not exported: s${storage.slice(1)}`);
  expect(batchExportFirstFailureDetail('mug', 'PNG encoding failed.', false, undefined, true)).toBe('“mug” was not exported: PNG encoding failed. Your photos are unchanged.');
});
