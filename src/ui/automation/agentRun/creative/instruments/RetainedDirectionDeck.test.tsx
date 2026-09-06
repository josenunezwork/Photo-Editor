// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeRetainedDirectionV1, CreativeRetainedDirectionsStateV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { RetainedDirectionDeck } from './RetainedDirectionDeck';
import { CREATIVE_DIRECTION_LABELS as labels, CREATIVE_RETAINED_DIRECTION_COPY as copy } from './retainedDirectionCopy';

afterEach(cleanup);
const offers: readonly CreativeRetainedDirectionV1[] = (['warm-color', 'tonal-contrast', 'soft-detail'] as const).map((directionId, sequence) => ({
  candidateId: `candidate-${sequence}`, referenceCandidateId: 'reference', parentCandidateId: 'reference', directionId, sequence,
}));
const empty: CreativeRetainedDirectionsStateV1 = { referenceCandidateId: 'reference', items: [], selectedCandidateId: null };
function props() {
  return { offers, state: empty, previewReadyCandidateId: null, onAudition: vi.fn(), onEvent: vi.fn(), onShowReference: vi.fn(), onUseAsReference: vi.fn() };
}

describe('retained direction deck', () => {
  it('auditions without retaining or replacing the reference; settled choice gates explicit actions', async () => {
    const args = props(); const user = userEvent.setup(); const mounted = render(<RetainedDirectionDeck {...args} />);
    await user.click(screen.getByRole('button', { name: labels['warm-color'] }));
    expect(args.onAudition).toHaveBeenCalledWith(offers[0]);
    expect(args.onEvent).not.toHaveBeenCalled(); expect(args.onUseAsReference).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: copy.retain }) as HTMLButtonElement).disabled).toBe(true);
    mounted.rerender(<RetainedDirectionDeck {...args} previewReadyCandidateId="candidate-0" />);
    await user.click(screen.getByRole('button', { name: copy.retain }));
    expect(args.onEvent).toHaveBeenCalledWith({ type: 'retain', direction: offers[0] });
    await user.click(screen.getByRole('button', { name: copy.useReference }));
    expect(args.onUseAsReference).toHaveBeenCalledWith(offers[0]);
  });
  it('keeps the original reference accessible and caps retention without silent eviction', async () => {
    const args = props(); const user = userEvent.setup();
    render(<RetainedDirectionDeck {...args} state={{ ...empty, items: offers, selectedCandidateId: 'candidate-0' }} previewReadyCandidateId="candidate-1" />);
    expect((screen.getByRole('button', { name: copy.retain }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(copy.capacity);
    await user.click(screen.getByRole('button', { name: copy.reference }));
    expect(args.onShowReference).toHaveBeenCalledOnce();
    expect(args.onEvent).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.removeName(labels['warm-color']) }));
    expect(args.onEvent).toHaveBeenCalledWith({ type: 'remove', candidateId: 'candidate-0' });
  });
  it('refuses foreign references and duplicate directions in the offer deck', () => {
    const args = props();
    render(<RetainedDirectionDeck {...args} offers={[{ ...offers[0]!, referenceCandidateId: 'foreign' }, ...offers,
      { ...offers[0]!, candidateId: 'duplicate-warm' }]} />);
    expect(screen.getAllByRole('button', { name: labels['warm-color'] })).toHaveLength(1);
    expect(screen.getByRole('button', { name: copy.reference })).toBeTruthy();
  });
});
