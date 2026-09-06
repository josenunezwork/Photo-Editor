// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { CreativePlannerHostV1, CreativePlannerSharingReviewV1 } from './creativePlannerHost';
import { CreativePlannerPanel } from './CreativePlannerPanel';
import { CREATIVE_PLANNER_UI_COPY as COPY, creativePlannerPreviewLabel } from './creativePlannerUiCopy';

afterEach(cleanup);
const request: CreativePlanningRequestV1 = { version: 'creative-planning-request-v1', mode: 'initial', requestId: 'plan-1', sessionId: 'session-1', source: { documentId: 'doc-1', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot-1' }, referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 1, sequence: 1, admissionDigest: 'admission-1', goal: 'Make this an intimate evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo', images: [{ partId: 'current', role: 'current', candidateId: null, digest: 'digest-1', width: 2, height: 1 }] };
const presentation: CreativePlannerSharingReviewV1 = { review: { token: {}, provider: 'openai', model: 'fixture-model', request, requestDigest: 'request-digest' }, images: [{ partId: 'current', dataUrl: 'data:image/png;base64,fixture' }] };
const proposal = { version: 'creative-candidates-v1' as const, requestId: 'plan-1', candidates: [{ templateId: 'temperature-v1' as const, temperaturePermille: 180 }, { templateId: 'exposure-v1' as const, exposureMilliEv: 300 }] };
function fixture() {
  const host: CreativePlannerHostV1 = { prepareDirections: vi.fn(async () => presentation), prepareCritique: vi.fn(async () => null), send: vi.fn(async () => ({ code: 'proposed' as const, proposal })), select: vi.fn(async () => true), cancel: vi.fn(), dispose: vi.fn() };
  return host;
}
function presentImages(): void {
  for (const image of screen.getAllByRole('img')) {
    Object.defineProperties(image, { naturalWidth: { value: 2, configurable: true }, naturalHeight: { value: 1, configurable: true } });
    fireEvent.load(image);
  }
}

describe('creative planner explicit presentation gestures', () => {
  it('does nothing outbound on mount and shows exact review before Request Directions', async () => {
    const host = fixture(); render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    expect(host.prepareDirections).not.toHaveBeenCalled(); expect(host.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    expect(await screen.findByRole('region', { name: COPY.sharingTitle })).toBeTruthy();
    expect(screen.getByText(request.goal)).toBeTruthy(); expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(host.send).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: COPY.requestDirections }) as HTMLButtonElement).disabled).toBe(true);
    presentImages();
    fireEvent.click(screen.getByRole('button', { name: COPY.requestDirections }));
    expect(await screen.findByRole('region', { name: COPY.candidatesTitle })).toBeTruthy();
    expect(host.send).toHaveBeenCalledTimes(1);
  });
  it('selects by retained request/index and does not add another Keep action', async () => {
    const host = fixture(); render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    const requestButton = await screen.findByRole('button', { name: COPY.requestDirections });
    presentImages(); fireEvent.click(requestButton);
    fireEvent.click(await screen.findByRole('button', { name: creativePlannerPreviewLabel(proposal.candidates[1]!, 1) }));
    expect(await screen.findByText(COPY.selected)).toBeTruthy();
    expect(host.select).toHaveBeenCalledWith('plan-1', 1, expect.any(AbortSignal));
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
  });
  it('keeps both cards across own audition renders and clears them for a changed source', async () => {
    const host = fixture(); const view = render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    const button = await screen.findByRole('button', { name: COPY.requestDirections });
    presentImages(); fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: creativePlannerPreviewLabel(proposal.candidates[0]!, 0) }));
    await screen.findByText(COPY.selected);
    view.rerender(<CreativePlannerPanel host={host} contextKey="source-1" canPlan canReview />);
    fireEvent.click(screen.getByRole('button', { name: creativePlannerPreviewLabel(proposal.candidates[1]!, 1) }));
    await waitFor(() => expect(host.select).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('region', { name: COPY.candidatesTitle })).toBeTruthy();
    view.rerender(<CreativePlannerPanel host={host} contextKey="source-2" canPlan />);
    expect(screen.queryByRole('region', { name: COPY.candidatesTitle })).toBeNull();
  });
  it('replaces a stale sharing view without sending it when context changes', async () => {
    const host = fixture(); const view = render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    await screen.findByRole('button', { name: COPY.requestDirections });
    view.rerender(<CreativePlannerPanel host={host} contextKey="source-2" canPlan />);
    expect(screen.queryByRole('button', { name: COPY.requestDirections })).toBeNull();
    expect(host.cancel).toHaveBeenCalled(); expect(host.send).not.toHaveBeenCalled();
  });
  it('retains separate Review Result consent and labels the model judgment', async () => {
    const host = fixture();
    const reviewRequest = { version: 'creative-critique-request-v1' as const, requestId: 'review-1', sessionId: request.sessionId, source: request.source, referenceCandidateId: 'reference-1', candidateId: 'candidate-1', intentRevision: 1, sequence: 2, admissionDigest: 'review-admission', clauses: [{ clauseId: 'natural', text: 'Natural colors' }], images: [{ ...request.images[0]!, partId: 'before', role: 'reference' as const, candidateId: 'reference-1' }, { ...request.images[0]!, partId: 'after', role: 'candidate' as const, candidateId: 'candidate-1' }] };
    vi.mocked(host.prepareCritique).mockResolvedValue({ review: { ...presentation.review, request: reviewRequest }, images: reviewRequest.images.map((part) => ({ partId: part.partId, dataUrl: presentation.images[0]!.dataUrl })) });
    vi.mocked(host.send).mockResolvedValue({ code: 'reviewed', reply: { version: 'creative-critique-v1', requestId: 'review-1', judgments: [{ clauseId: 'natural', verdict: 'tradeoff', observation: 'The plate may be too warm' }] } });
    render(<CreativePlannerPanel host={host} contextKey="source-1" canReview />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareCritique }));
    const button = await screen.findByRole('button', { name: COPY.reviewResult });
    expect(host.send).not.toHaveBeenCalled(); expect(screen.getAllByRole('img')).toHaveLength(2);
    presentImages();
    fireEvent.click(button);
    expect(await screen.findByRole('region', { name: COPY.judgmentsTitle })).toBeTruthy();
    expect(screen.getByText(COPY.judgmentDetail)).toBeTruthy();
  });
  it('can stop a pending preparation and ignores its late response', async () => {
    const host = fixture(); let resolve!: (value: CreativePlannerSharingReviewV1) => void;
    vi.mocked(host.prepareDirections).mockImplementation(() => new Promise((done) => { resolve = done; }));
    render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
    resolve(presentation);
    await waitFor(() => expect(screen.getByText(COPY.cancelled)).toBeTruthy());
    expect(screen.queryByRole('button', { name: COPY.requestDirections })).toBeNull(); expect(host.send).not.toHaveBeenCalled();
  });
  it('refuses sending when a sharing image fails to display', async () => {
    const host = fixture(); render(<CreativePlannerPanel host={host} contextKey="source-1" canPlan />);
    fireEvent.click(screen.getByRole('button', { name: COPY.prepareDirections }));
    const button = await screen.findByRole('button', { name: COPY.requestDirections });
    fireEvent.error(screen.getByRole('img'));
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.imageUnavailable)).toBeTruthy();
    fireEvent.click(button); expect(host.send).not.toHaveBeenCalled();
  });
});
