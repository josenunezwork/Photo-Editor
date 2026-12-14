// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATCH_COLOR_COPY as COPY } from '@/ui/canvas/hooks/matchColorCopy';
import type { MatchColorReference, MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import { MatchColorDialog } from './MatchColorDialog';

vi.mock('@/lib/layer/lutEffect', () => ({
  buildLutEffect: () => ({ after: { revision: 1 }, node: { id: 'node-1' } }),
}));
vi.mock('@/lib/matchColor', () => ({ createMatchColorCube: () => ({}) }));
vi.mock('@/model/LutAsset', () => ({ createLutAsset: async (id: string) => ({ id }) }));

beforeAll(() => {
  // jsdom has none of these; Radix Select reads them on pointer events.
  for (const name of ['scrollIntoView', 'hasPointerCapture', 'setPointerCapture', 'releasePointerCapture']) {
    Object.defineProperty(Element.prototype, name, { configurable: true, value: () => false });
  }
});
afterEach(cleanup);

const reference = { kind: 'layer', key: 'layer:a', name: 'Ref A', layer: {} } as unknown as MatchColorReference;
const review = { source: { revision: 1 }, target: { id: 't' }, references: [reference] } as unknown as MatchColorReview;

function setup() {
  const sample = vi.fn(async () => ({ target: {}, reference: {} }) as never);
  const preview = vi.fn(() => ({ code: 'shown', leaseToken: 'lease' }) as never);
  render(<MatchColorDialog review={review} sample={sample} preview={preview} keep={() => true} close={() => {}} />);
  return screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement;
}

describe('Match Color Keep names why it is disabled', () => {
  it('asks for a reference on first render and ties Keep to that reason', () => {
    const keep = setup();
    expect(keep.disabled).toBe(true);
    const status = screen.getByText(COPY.keepNeedsReference);
    expect(keep.getAttribute('aria-describedby')).toBe(status.id);
  });

  it('names zero strength after a preview loads, and clears it at 50%', async () => {
    const keep = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Ref A' }));
    await waitFor(() => expect(keep.disabled).toBe(false));
    expect(keep.hasAttribute('aria-describedby')).toBe(false);
    const slider = screen.getByRole('slider');
    slider.focus();
    await user.keyboard('{Home}');
    expect(keep.disabled).toBe(true);
    const status = screen.getByText(COPY.keepZeroStrength);
    expect(keep.getAttribute('aria-describedby')).toBe(status.id);
    await user.keyboard('{PageUp}{PageUp}{PageUp}{PageUp}{PageUp}');
    await waitFor(() => expect(keep.disabled).toBe(false));
    expect(screen.queryByText(COPY.keepZeroStrength)).toBeNull();
    expect(keep.hasAttribute('aria-describedby')).toBe(false);
  });
});
