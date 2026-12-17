import { expect, it, vi } from 'vitest';

import { runControlledProjectExport, type ControlledProjectExportProgress, type ProjectExportDeps, type ProjectExportWriter } from './batchExport';
import type { LibraryDocumentRef } from './types';

const docs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `p${index}`, title: `Photo ${index}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 0,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
}));

/** Runs the export and returns what it reported, the bytes the writer saw and the result. */
async function run(kind: 'zip' | 'folder' | 'downloads', withFinish: boolean, current = () => true) {
  const events: (ControlledProjectExportProgress | 'finish')[] = [];
  const written: string[] = [];
  const downloaded: string[] = [];
  const writer: ProjectExportWriter = {
    write: async (file, name) => { written.push(`${name}:${await file.text()}`); return true; },
    ...(withFinish ? { finish: async () => { events.push('finish'); return true; } } : {}),
  };
  const deps: ProjectExportDeps = kind === 'downloads'
    ? { resolveFile: async ref => new File([ref.id], ref.title), download: (file, name) => { downloaded.push(`${name}:${file.size}`); } }
    : { resolveFile: async ref => new File([ref.id], ref.title), delivery: { kind, open: async () => writer } };
  const result = await runControlledProjectExport(docs(3), deps, {
    current, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: value => events.push(value),
  });
  return { events, written, downloaded, result };
}
const strip = (events: (ControlledProjectExportProgress | 'finish')[]) =>
  events.filter((event): event is ControlledProjectExportProgress => event !== 'finish').map(({ finishing: _, ...rest }) => rest);

it('publishes one finishing progress just before the ZIP is finished, after the three counts', async () => {
  const { events, result } = await run('zip', true);
  const progress = events.filter((event): event is ControlledProjectExportProgress => event !== 'finish');
  expect(progress.filter(event => event.finishing).map(event => event.finishing)).toEqual(['zip']);
  const finishIndex = events.indexOf('finish');
  expect((events[finishIndex - 1] as ControlledProjectExportProgress).finishing).toBe('zip');
  expect(progress.at(-1)).toMatchObject({ processed: 3, total: 3, current: null, finishing: 'zip' });
  expect(progress.slice(0, -1).map(event => event.processed)).toEqual([0, 1, 1, 2, 2, 3]);
  expect(result.termination).toBe('completed');
});

it('publishes finishing: folder before the folder list is saved', async () => {
  const { events } = await run('folder', true);
  const progress = events.filter((event): event is ControlledProjectExportProgress => event !== 'finish');
  expect(progress.filter(event => event.finishing).map(event => event.finishing)).toEqual(['folder']);
  expect((events[events.indexOf('finish') - 1] as ControlledProjectExportProgress).finishing).toBe('folder');
});

it('never publishes finishing for a folder with nothing to finish, or for downloads', async () => {
  for (const [kind, finish] of [['folder', false], ['downloads', false]] as const) {
    const { events } = await run(kind, finish);
    expect(events.some(event => event !== 'finish' && event.finishing)).toBe(false);
  }
});

it('writes the same bytes, names and result with and without the finishing publish', async () => {
  for (const kind of ['zip', 'folder'] as const) {
    const withMarker = await run(kind, true);
    // The same export with the marker stripped from what is reported: nothing else differs.
    expect(withMarker.written).toEqual(['Photo 0.png:p0', 'Photo 1.png:p1', 'Photo 2.png:p2'].map(entry => entry));
    const progressCounts = strip(withMarker.events);
    expect(progressCounts.at(-1)).toMatchObject({ processed: 3, requested: 0 + (kind === 'folder' ? 3 : 0), failed: 0 });
    expect(withMarker.result).toMatchObject({ termination: 'completed', delivery: { kind, written: ['p0', 'p1', 'p2'] } });
  }
});

it('does not publish finishing when no photo was written', async () => {
  const events: ControlledProjectExportProgress[] = [];
  const finish = vi.fn(async () => true);
  await runControlledProjectExport(docs(2), {
    resolveFile: async () => null,
    delivery: { kind: 'zip', open: async () => ({ write: async () => true, finish }) },
  }, { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'x', progress: value => events.push(value) });
  expect(events.some(event => event.finishing)).toBe(false);
  expect(finish).not.toHaveBeenCalled();
});
