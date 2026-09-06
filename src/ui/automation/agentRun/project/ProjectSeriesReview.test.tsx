// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectSeriesReview, type ProjectSeriesReviewProps } from './ProjectSeriesReview';
import { PROJECT_SERIES_REVIEW_COPY as COPY, PROJECT_SERIES_CATEGORY_COPY } from './projectSeriesCopy';
import { projectSeriesReviewRowsV1 } from './projectSeriesReviewModel';

const { comparison } = vi.hoisted(() => ({ comparison: vi.fn<(id: string) => Promise<string | null>>() }));
vi.mock('./projectSeriesRehearsalAdapter', () => ({ loadProjectSeriesComparisonUrlV1: comparison }));
function fixture(count = 1) {
  const items: AutomationJobItem[] = Array.from({ length: count }, (_, ordinal) => ({
    jobId: 'job', ordinal, attachmentId: `a${ordinal}`, documentRefId: `r${ordinal}`, status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
    libraryVersion: { version: 1, state: 'committed', versionId: `v${ordinal}`, priorTileId: `before${ordinal}`, currentTileId: `after${ordinal}`, alternateVersionId: null, projectUpdatedAt: 10, at: 2 },
    criticReceipt: { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [] },
  }));
  const project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 12,
    documents: items.map((item) => ({ id: item.documentRefId!, title: `Photo ${item.ordinal}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 3,
      source: { kind: 'snapshot', tileDocumentId: `after${item.ordinal}` }, versions: [{ id: `v${item.ordinal}`, tileDocumentId: `before${item.ordinal}`, revisionAtSave: 2, savedAt: 10, estimatedBytes: 256 }] })),
  };
  const loadItems = vi.fn(async () => ({ items, corruptCount: 0 }));
  const readProject = vi.fn(() => project);
  const onDecision = vi.fn<ProjectSeriesReviewProps['onDecision']>(async () => ({ status: 'updated' }));
  return { items, project, loadItems, readProject, onDecision };
}
beforeEach(() => { comparison.mockReset().mockImplementation(async (id) => `blob:${id}`); vi.stubGlobal('URL', { revokeObjectURL: vi.fn() }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
async function ready() { await waitFor(() => expect(button(COPY.putBack).disabled).toBe(false)); }

describe('series review projection and explicit decisions', () => {
  it('shows every result beyond eight and puts incomplete checks first without changing the ledger', async () => {
    const f = fixture(12);
    f.items[11] = { ...f.items[11], criticReceipt: undefined };
    f.items[10] = { ...f.items[10], criticReceipt: { ...f.items[10].criticReceipt!, deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 10 }] } };
    render(<ProjectSeriesReview jobId="job" {...f} />);
    await ready();
    const rows = within(screen.getByRole('list', { name: COPY.results })).getAllByRole('button');
    expect(rows).toHaveLength(12);
    expect(rows[0].textContent).toContain(PROJECT_SERIES_CATEGORY_COPY['not-fully-measured']);
    expect(rows[1].textContent).toContain(PROJECT_SERIES_CATEGORY_COPY.clipping);
    expect(f.items.map((item) => item.ordinal)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(f.onDecision).not.toHaveBeenCalled();
    fireEvent.click(button(COPY.inspect('Photo 9')));
    await waitFor(() => expect(screen.getByAltText(COPY.after).getAttribute('src')).toBe('blob:after9'));
  });
  it('sends the exact inspected preimage even if the live project changes before the click', async () => {
    const f = fixture();
    render(<ProjectSeriesReview jobId="job" {...f} />); await ready();
    f.readProject.mockReturnValue({ ...f.project, updatedAt: 99, documents: [{ ...f.project.documents[0], source: { kind: 'snapshot', tileDocumentId: 'manual' } }] });
    fireEvent.click(button(COPY.putBack));
    await waitFor(() => expect(f.onDecision).toHaveBeenCalledOnce());
    expect(f.onDecision.mock.calls[0]).toEqual([{ jobId: 'job', ordinal: 0, decision: 'put-back', expectedReceipt: f.items[0].libraryVersion,
      expectedLibrary: { expectedProjectUpdatedAt: 12, expectedHeadTileDocumentId: 'after0', expectedHeadRevisionAtAdd: 3, expectedVersionTileDocumentId: 'before0', expectedVersionRevisionAtSave: 2, expectedVersionSavedAt: 10 } }]);
    await waitFor(() => expect(button(COPY.putBack).disabled).toBe(true));
  });
  it('requires both saved comparison faces and does not infer Keep from no findings', async () => {
    comparison.mockImplementation(async (id) => id.startsWith('after') ? null : `blob:${id}`);
    const f = fixture(); render(<ProjectSeriesReview jobId="job" {...f} />);
    await screen.findByText(COPY.previewUnavailable);
    expect(button(COPY.keep).disabled).toBe(true); expect(button(COPY.putBack).disabled).toBe(true);
    expect(f.onDecision).not.toHaveBeenCalled();
  });
  it('refuses later manual work and missing previous versions before a decision', async () => {
    const f = fixture(); f.project.documents[0].source = { kind: 'snapshot', tileDocumentId: 'manual' };
    render(<ProjectSeriesReview jobId="job" {...f} />);
    await screen.findByText(COPY.laterWork);
    expect(button(COPY.putBack).disabled).toBe(true); expect(f.onDecision).not.toHaveBeenCalled();
  });
  it('latches unknown outcomes until an explicit refresh succeeds', async () => {
    const f = fixture(); f.onDecision.mockRejectedValue(new Error('storage closed'));
    render(<ProjectSeriesReview jobId="job" {...f} />); await ready();
    fireEvent.click(button(COPY.putBack)); fireEvent.click(button(COPY.putBack));
    await screen.findByText(COPY.uncertain);
    expect(f.onDecision).toHaveBeenCalledOnce(); expect(button(COPY.putBack).disabled).toBe(true);
    fireEvent.click(button(COPY.refresh)); await ready();
  });
  it.each(['intent', 'conflict', 'uncertain'] as const)('locks a %s restore journal until reconciliation', async (state) => {
    const f = fixture(); f.items[0] = { ...f.items[0], libraryReviewJournal: { version: 1, operationId: 'restore', state, expectedReceipt: f.items[0].libraryVersion!, expectedProjectUpdatedAt: 12, expectedHeadRevisionAtAdd: 3, expectedVersionRevisionAtSave: 2, expectedVersionSavedAt: 10, savedAt: 20 } };
    render(<ProjectSeriesReview jobId="job" {...f} />); await screen.findByText(COPY.recovery);
    expect(button(COPY.putBack).disabled).toBe(true); expect(button(COPY.keep).disabled).toBe(true);
    expect(f.onDecision).not.toHaveBeenCalled();
  });
  it('reports corrupt records without presenting the series as clear', async () => {
    const f = fixture(); f.loadItems.mockResolvedValue({ items: f.items, corruptCount: 2 });
    render(<ProjectSeriesReview jobId="job" {...f} />); await screen.findByText(COPY.corrupt(2));
    expect(f.onDecision).not.toHaveBeenCalled();
  });
  it('refuses a foreign job payload', async () => {
    const f = fixture(); f.items[0] = { ...f.items[0], jobId: 'foreign' };
    render(<ProjectSeriesReview jobId="job" {...f} />); await screen.findByText(COPY.failed);
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  });
  it('keeps the rollout comparison available after Put Back without offering another swap', () => {
    const f = fixture(); f.items[0] = { ...f.items[0], libraryVersion: { ...f.items[0].libraryVersion!, state: 'put-back', currentTileId: 'before0', alternateVersionId: 'saved-rollout' } };
    f.project.documents[0].versions = [{ id: 'saved-rollout', tileDocumentId: 'after0', savedAt: 20, revisionAtSave: 3, estimatedBytes: 256 }];
    const [row] = projectSeriesReviewRowsV1(f.items, f.project);
    expect(row.beforeTileId).toBe('before0'); expect(row.afterTileId).toBe('after0'); expect(row.expectation).toBeNull();
  });
});

it.each(['pending', 'skipped', 'running', 'uncertain'] as const)('labels an uncommitted %s row without inventing an after result or later manual work', async (status) => {
  const f = fixture(); f.items[0] = { ...f.items[0], status, libraryVersion: undefined, criticReceipt: undefined };
  render(<ProjectSeriesReview jobId="job" {...f} />);
  await screen.findByText(status === 'pending' ? COPY.pending : status === 'skipped' ? COPY.skipped : COPY.unconfirmed);
  expect(screen.queryByRole('group', { name: COPY.comparison })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.putBack })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(screen.queryByText(COPY.laterWork)).toBeNull();
  expect(screen.queryByText(COPY.previewUnavailable)).toBeNull();
  expect(f.onDecision).not.toHaveBeenCalled();
});
