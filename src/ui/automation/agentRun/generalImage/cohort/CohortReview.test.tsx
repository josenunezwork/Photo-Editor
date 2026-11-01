// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCohortSnapshot, GeneralImageCohortStorePort } from '@/lib/automation/generalImage/cohortStoreTypes';
import { CohortPolicyHistory, CohortBlobImage, CohortInspection, CohortReview, cohortReviewItems } from './CohortReview';
import { COHORT_COPY as COPY } from './cohortCopy';

const original = new Blob(['original']);
const result = new Blob(['result']);
function snapshot(): GeneralImageCohortSnapshot {
  return { fence: { projectId: 'project', cohortId: 'cohort' }, manifest: { routingPolicy: { plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1' }, goal: 'Blue', method: { version: 2, contentDigest: 'digest', definition: { name: 'Recolor' } }, visualRequirements: [{ id: 'keep', text: 'Keep the lettering' }], items: [{ itemId: 'b', invocation: { parameters: [{ name: 'color', value: 'blue' }] } }, { itemId: 'a', invocation: { parameters: [] } }, { itemId: 'c', invocation: { parameters: [] } }, { itemId: 'd', invocation: { parameters: [] } }] }, items: [{ itemId: 'a', revision: 1, name: 'Ready.png', state: 'ready', thumbnail: original, resultThumbnail: result }, { itemId: 'b', revision: 1, name: 'Failed.png', state: 'needs-repair', reason: 'Review failed', thumbnail: original, resultThumbnail: result }, { itemId: 'c', revision: 1, name: 'Queued.png', state: 'queued' }, { itemId: 'd', revision: 1, name: 'Working.png', state: 'working' }] } as unknown as GeneralImageCohortSnapshot;
}
function store() {
  return { readSource: vi.fn(async () => original), readReadyResult: vi.fn(async () => ({ png: result, revision: 1, fence: snapshot().fence })), isReadyResultCurrent: vi.fn(async () => true), readRepairSource: vi.fn(async () => ({ png: original })), isRepairSourceCurrent: vi.fn(async () => true) };
}
beforeEach(() => { let serial = 0; vi.stubGlobal('URL', { createObjectURL: vi.fn(() => `blob:${++serial}`), revokeObjectURL: vi.fn() }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('cohort review', () => {
  it('labels historical OpenAI records without inventing an adapter revision', () => {
    const current = snapshot();
    const history = { ...current, manifest: { ...current.manifest, routingPolicy: {} } } as unknown as GeneralImageCohortSnapshot;
    const view = render(<CohortPolicyHistory snapshot={history} />);
    expect(screen.getByText(COPY.historicalPolicy)).toBeTruthy();
    view.rerender(<CohortPolicyHistory snapshot={current} />);
    expect(screen.queryByText(COPY.historicalPolicy)).toBeNull();
  });
  it('uses manifest order and counts only queued photos as not run', () => {
    const set = snapshot();
    expect(cohortReviewItems(set, 'all').map(item => item.itemId)).toEqual(['b', 'a', 'c', 'd']);
    expect(cohortReviewItems(set, 'notRun').map(item => item.itemId)).toEqual(['c']);
    expect(cohortReviewItems(set, 'attention').map(item => item.itemId)).toEqual(['b']);
  });
  it('keeps selection across filters without launching any work', () => {
    const set = snapshot(); const subset = vi.fn();
    render(<CohortReview snapshot={set} store={store() as unknown as GeneralImageCohortStorePort} active={false} busy={false} canRepair={false} canOpen={false} onRepair={vi.fn()} onOpen={vi.fn()} onSubset={subset} />);
    fireEvent.click(screen.getByLabelText(COPY.selectOriginal('Failed.png')));
    fireEvent.click(screen.getByRole('button', { name: COPY.filterCount(COPY.filterNames.ready, 1) }));
    expect(screen.queryByText('Failed.png')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.createSelected }));
    expect(subset).toHaveBeenCalledWith(['b']);
  });
  it('checks ready currentness before displaying full-size pixels', async () => {
    const set = snapshot(); const port = store(); port.isReadyResultCurrent.mockResolvedValue(false);
    render(<CohortInspection snapshot={set} item={set.items[0]} store={port as unknown as GeneralImageCohortStorePort} />);
    await screen.findByText(COPY.unavailablePreview);
    expect(screen.queryByRole('img')).toBeNull();
    expect(port.isReadyResultCurrent).toHaveBeenCalled();
  });
  it('shows only original pixels and the reason for failed items', async () => {
    const set = snapshot(); const port = store();
    render(<CohortInspection snapshot={set} item={set.items[1]} store={port as unknown as GeneralImageCohortStorePort} />);
    await screen.findByRole('img', { name: COPY.original });
    expect(screen.queryByRole('img', { name: COPY.result })).toBeNull();
    expect(screen.getByText('Review failed')).toBeTruthy();
    expect(port.readReadyResult).not.toHaveBeenCalled();
  });
  it('rejects a late preview from an earlier selection', async () => {
    const set = snapshot(); const port = store(); let resolve!: (value: { png: Blob; revision: number; fence: typeof set.fence }) => void;
    port.readReadyResult.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<CohortInspection snapshot={set} item={set.items[0]} store={port as unknown as GeneralImageCohortStorePort} />);
    view.rerender(<CohortInspection snapshot={set} item={set.items[1]} store={port as unknown as GeneralImageCohortStorePort} />);
    await screen.findByRole('img', { name: COPY.original });
    await act(async () => resolve({ png: result, revision: 1, fence: set.fence }));
    expect(screen.queryByRole('img', { name: COPY.result })).toBeNull();
  });
  it('revokes object URLs on replacement and unmount', async () => {
    const view = render(<CohortBlobImage blob={original} alt={COPY.original} />);
    await screen.findByRole('img');
    view.rerender(<CohortBlobImage blob={result} alt={COPY.result} />);
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1'));
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2');
  });
});
