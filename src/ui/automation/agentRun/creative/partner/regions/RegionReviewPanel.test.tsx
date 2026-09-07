// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createRegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { RegionReviewPanel } from './RegionReviewPanel';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

afterEach(cleanup);
function setup() {
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame', branchId: 'branch', graphDigest: 'graph', renderGeneration: 1, quality: 'exact',
    attempt: { sessionId: 'session', assignmentId: 'assignment', attemptId: 'attempt', intentRevision: 1, workEpoch: 1, parentBranchId: null, origin: 'local',
      source: { documentId: 'doc', revision: 1, replacementEpoch: 1, historyEpoch: 1, resourceGeneration: 1, rendererGeneration: 1,
        width: 4, height: 4, sourceDigest: 'source', sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } } };
  const adopt = vi.fn(async ({ region }: Parameters<Parameters<typeof createRegionReviewControllerV1>[0]['adoptRegion']>[0]) => ({ code: 'accepted' as const, region }));
  const controller = createRegionReviewControllerV1({ frame, retainedRegionCount: 0, allocateId: kind => kind, isFrameCurrent: () => true, adoptRegion: adopt, releaseRegion: vi.fn() });
  const onAccepted = vi.fn(); const onCancel = vi.fn();
  render(<RegionReviewPanel controller={controller} onAccepted={onAccepted} onCancel={onCancel} />);
  return { controller, adopt, onAccepted, onCancel };
}
describe('detached area decision', () => {
  it('previews numeric geometry without accepting and offers exactly one acceptance button', async () => {
    const f = setup();
    expect((screen.getByRole('button', { name: COPY.useArea }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle }));
    expect(f.adopt).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: COPY.useArea })).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.useArea })); });
    expect(f.onAccepted).toHaveBeenCalledTimes(1);
    expect(f.adopt).toHaveBeenCalledTimes(1);
  });
  it('requires a fresh preview after numeric changes and Enter cannot accept geometry', () => {
    const f = setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle }));
    const width = screen.getByRole('spinbutton', { name: COPY.width });
    fireEvent.change(width, { target: { value: '3' } });
    fireEvent.keyDown(width, { key: 'Enter' });
    expect((screen.getByRole('button', { name: COPY.useArea }) as HTMLButtonElement).disabled).toBe(true);
    expect(f.adopt).not.toHaveBeenCalled();
  });
  it('Escape cancels the review and does not bubble into an outer Stop action', () => {
    const f = setup(); const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: COPY.width }), { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(f.onCancel).toHaveBeenCalledTimes(1);
    expect(f.controller.getView().phase).toBe('cancelled');
    expect(outer).not.toHaveBeenCalled();
    expect(f.adopt).not.toHaveBeenCalled();
  });
});
