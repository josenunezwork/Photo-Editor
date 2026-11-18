import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { checkCatalogue } from './catalogueAnalysis';

const measurement = { width: 1000, height: 1000, brightness: 0.5, background: 0, clipped: null, busy: false,
  subjectReason: null, framing: null };
const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({ id, title: id, thumbnail: null, width: 1000, height: 1000, layerCount: 1,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id } })) };

it('stops at the next photo and resumes using completed measurements, then checks only a changed revision', async () => {
  const worker = { run: vi.fn().mockResolvedValue(measurement), close: vi.fn() };
  const controller = new AbortController();
  await expect(checkCatalogue(project, controller.signal, count => { if (count === 1) controller.abort(); }, worker)).rejects.toThrow();
  expect(worker.run).toHaveBeenCalledTimes(1);
  expect(worker.close).toHaveBeenCalledTimes(1);
  worker.run.mockClear();
  const progress = vi.fn();
  const { signal } = new AbortController();
  expect(await checkCatalogue(project, signal, progress, worker)).toEqual({ checked: 3, different: 0, findings: [] });
  expect(worker.run.mock.calls.map(([request]) => request.tileId)).toEqual(['b', 'c']);
  expect(progress.mock.calls).toEqual([[1, { checked: 1, different: 0, findings: [] }], [2], [3]]);

  worker.run.mockClear();
  const updated = { ...project, documents: project.documents.map(ref => ref.id === 'b' ? { ...ref, revisionAtAdd: 2 } : ref) };
  await checkCatalogue(updated, signal, progress, worker);
  expect(worker.run.mock.calls.map(([request]) => request.tileId)).toEqual(['b']);
});

it('keeps unreadable photos out of the match count and retries them on the next check', async () => {
  const worker = { run: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(measurement), close: vi.fn() };
  const unreadable = { ...project, id: 'unreadable' };
  const { signal } = new AbortController();
  expect((await checkCatalogue(unreadable, signal, vi.fn(), worker)).checked).toBe(2);
  expect((await checkCatalogue(unreadable, signal, vi.fn(), worker)).checked).toBe(3);
  expect(worker.run).toHaveBeenCalledTimes(4);
});
