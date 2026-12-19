// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createRegionReviewControllerV1, type RegionReviewControllerOptionsV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { RegionReviewPanel } from './RegionReviewPanel';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

afterEach(cleanup);
function setup(overrides: Partial<RegionReviewControllerOptionsV1> = {}) {
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame', branchId: 'branch', graphDigest: 'graph', renderGeneration: 1, quality: 'exact',
    attempt: { sessionId: 'session', assignmentId: 'assignment', attemptId: 'attempt', intentRevision: 1, workEpoch: 1, parentBranchId: null, origin: 'local',
      source: { documentId: 'doc', revision: 1, replacementEpoch: 1, historyEpoch: 1, resourceGeneration: 1, rendererGeneration: 1,
        width: 4, height: 4, sourceDigest: 'source', sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } } };
  const adopt = vi.fn(async ({ region }: Parameters<Parameters<typeof createRegionReviewControllerV1>[0]['adoptRegion']>[0]) => ({ code: 'accepted' as const, region }));
  const controller = createRegionReviewControllerV1({ frame, retainedRegionCount: 0, allocateId: kind => kind, isFrameCurrent: () => true, adoptRegion: adopt, releaseRegion: vi.fn(), ...overrides });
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
  it('shows the brush as a solid size glyph and edge softness as a blur glyph, each a named slider', () => {
    const f = setup(); fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle }));
    fireEvent.click(screen.getByRole('button', { name: COPY.refine }));
    const size = screen.getByRole('slider', { name: COPY.brushSize });
    const softness = screen.getByRole('slider', { name: COPY.edgeSoftness });
    expect(size.closest('[data-radius-glyph="size"]')).not.toBeNull();
    expect(softness.closest('[data-radius-glyph="blur"]')).not.toBeNull();
    expect([size.getAttribute('aria-valuemin'), size.getAttribute('aria-valuemax')]).toEqual(['1', '256']);
    expect([softness.getAttribute('aria-valuemin'), softness.getAttribute('aria-valuemax')]).toEqual(['0', '100']);
    fireEvent.keyDown(size, { key: 'End' });
    fireEvent.keyDown(softness, { key: 'PageUp' });
    // Each write starts from the controller's current brush, so the second never undoes the first.
    expect(f.controller.getView().refinement?.settings).toMatchObject({ size: 256, softness: 60 });
    fireEvent.keyDown(softness, { key: 'Escape' });
    expect(f.controller.getView().refinement?.settings.softness).toBe(50);
  });
  it('controls a detached brush and local undo without introducing another acceptance step', async () => {
    const f = setup(); fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle }));
    const drawn = f.controller.getPreviewMask();
    fireEvent.click(screen.getByRole('button', { name: COPY.refine }));
    fireEvent.click(screen.getByRole('button', { name: COPY.subtract }));
    fireEvent.keyDown(screen.getByRole('slider', { name: COPY.brushSize }), { key: 'Home' });
    fireEvent.keyDown(screen.getByRole('slider', { name: COPY.edgeSoftness }), { key: 'Home' });
    expect(f.controller.getView().refinement?.settings).toEqual({ mode: 'subtract', size: 1, softness: 0 });
    act(() => { f.controller.beginStroke(-1, { x: 0.5, y: 0.5, pressure: 1 }, 'keyboard'); f.controller.endStroke(-1); });
    expect(f.controller.getPreviewMask()).not.toEqual(drawn);
    fireEvent.click(screen.getByRole('button', { name: COPY.undoBoundary }));
    expect(f.controller.getPreviewMask()).toEqual(drawn);
    fireEvent.click(screen.getByRole('button', { name: COPY.redoBoundary }));
    expect(f.adopt).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: COPY.useArea })).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.useArea })); });
    expect(f.onAccepted).toHaveBeenCalledWith(expect.objectContaining({ provenance: 'refined' }));
  });
  it('proposes honest local candidate labels without accepting on match or radio selection', async () => {
    const alpha8 = new Uint8Array(16); alpha8[0] = 255;
    const match = vi.fn<NonNullable<RegionReviewControllerOptionsV1['localMatcher']>['match']>(async () => ({
      code: 'matched', candidates: [{ kind: 'skin', alpha8, ringCoverageBps: 2500 }], suggested: null,
    }));
    const f = setup({ localMatcher: { match, dispose: vi.fn() } });
    fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle })); expect(match).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.findMatch })); });
    expect(screen.getByText(COPY.skinExplanation)).toBeTruthy(); expect(screen.getByText(COPY.noMatch)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: COPY.skin })); expect(f.adopt).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.useArea })); });
    expect(f.onAccepted).toHaveBeenCalledWith(expect.objectContaining({ provenance: 'local-match' }));
  });
  it('exposes the candidate radiogroup by name without wrapping it in an unnamed fieldset', async () => {
    const alpha8 = new Uint8Array(16); alpha8[0] = 255;
    const match = vi.fn<NonNullable<RegionReviewControllerOptionsV1['localMatcher']>['match']>(async () => ({
      code: 'matched', candidates: [{ kind: 'skin', alpha8, ringCoverageBps: 2500 }], suggested: null,
    }));
    setup({ localMatcher: { match, dispose: vi.fn() } });
    fireEvent.click(screen.getByRole('button', { name: COPY.previewRectangle }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.findMatch })); });
    const group = screen.getByRole('radiogroup', { name: COPY.candidateGroup });
    expect(group.closest('fieldset')).toBeNull();
  });
});
