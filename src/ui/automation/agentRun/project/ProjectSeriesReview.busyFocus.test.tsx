// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectSeriesReview, type ProjectSeriesReviewProps } from './ProjectSeriesReview';
import { PROJECT_SERIES_REVIEW_COPY as COPY } from './projectSeriesCopy';

const { comparison } = vi.hoisted(() => ({ comparison: vi.fn<(id: string) => Promise<string | null>>() }));
vi.mock('./projectSeriesRehearsalAdapter', () => ({ loadProjectSeriesComparisonUrlV1: comparison }));
function fixture() {
  const item = { jobId: 'job', ordinal: 0, attachmentId: 'a0', documentRefId: 'r0', status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
    libraryVersion: { version: 1, state: 'committed', versionId: 'v0', priorTileId: 'before0', currentTileId: 'after0', alternateVersionId: null, projectUpdatedAt: 10, at: 2 },
    criticReceipt: { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [] } } as unknown as AutomationJobItem;
  const project = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 12,
    documents: [{ id: 'r0', title: 'Photo 0', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 3, source: { kind: 'snapshot', tileDocumentId: 'after0' }, versions: [{ id: 'v0', tileDocumentId: 'before0', revisionAtSave: 2, savedAt: 10, estimatedBytes: 1 }] }] } as unknown as LibraryProject;
  const loadItems = vi.fn(async () => ({ items: [item], corruptCount: 0 }));
  const readProject = vi.fn(() => project);
  let finish = () => {};
  const onDecision = vi.fn<ProjectSeriesReviewProps['onDecision']>(() => new Promise(done => { finish = () => done({ status: 'updated' }); }));
  return { loadItems, readProject, onDecision, finish: () => finish() };
}
beforeEach(() => { comparison.mockReset().mockImplementation(async (id) => `blob:${id}`); vi.stubGlobal('URL', { revokeObjectURL: vi.fn() }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps Put back focused and inert while the decision saves, and a second click decides once', async () => {
  const f = fixture();
  render(<ProjectSeriesReview jobId="job" {...f} />);
  const putBack = await screen.findByRole('button', { name: COPY.putBack }) as HTMLButtonElement;
  await waitFor(() => expect(putBack.disabled).toBe(false));
  await waitFor(() => expect(putBack.getAttribute('aria-disabled')).toBeNull());
  putBack.focus();
  fireEvent.click(putBack);
  await waitFor(() => expect(putBack.getAttribute('aria-disabled')).toBe('true'));
  expect(document.activeElement).toBe(putBack);
  expect(putBack.disabled).toBe(false);
  const keep = screen.getByRole('button', { name: COPY.saving }) as HTMLButtonElement;
  expect(keep.getAttribute('aria-disabled')).toBe('true');
  const refresh = screen.getByRole('button', { name: COPY.refresh }) as HTMLButtonElement;
  expect(refresh.disabled).toBe(false);
  expect(refresh.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(putBack); fireEvent.click(keep); fireEvent.click(refresh);
  expect(f.onDecision).toHaveBeenCalledTimes(1);
  expect(f.loadItems).toHaveBeenCalledTimes(1);
  f.finish();
  await waitFor(() => expect(f.loadItems).toHaveBeenCalledTimes(2));
});
