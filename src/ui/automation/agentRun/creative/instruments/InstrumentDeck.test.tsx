// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeLightBalanceIntentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { InstrumentDeck } from './InstrumentDeck';
import { CREATIVE_INSTRUMENT_COPY as copy } from './instrumentCopy';

beforeEach(() => vi.stubGlobal('ResizeObserver', class {
  observe() {}
  disconnect() {}
  unobserve() {}
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const value: CreativeLightBalanceIntentV1 = { kind: 'light-balance', target: 'both-regions', balanceMillistops: 0, liftMillistops: 0,
  semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'reference' };

describe('creative instrument deck', () => {
  it('lets keyboard changes address either axis without altering its binding or committing', async () => {
    const onChange = vi.fn(); const user = userEvent.setup();
    render(<InstrumentDeck value={value} onChange={onChange} />);
    screen.getByRole('slider', { name: copy.balance }).focus();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith({ ...value, balanceMillistops: 10 });
    screen.getByRole('slider', { name: copy.lift }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith({ ...value, liftMillistops: -10 });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(copy.scope)).toBeTruthy();
  });
  it('blocks unavailable controls and announces unfinished preview work', async () => {
    const onChange = vi.fn(); const user = userEvent.setup();
    const mounted = render(<InstrumentDeck value={value} onChange={onChange} pending />);
    expect(screen.getByRole('status').textContent).toBe(copy.preparing);
    mounted.rerender(<InstrumentDeck value={value} onChange={onChange} disabled />);
    screen.getByRole('slider', { name: copy.balance }).focus(); await user.keyboard('{ArrowRight}');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(copy.unavailable);
  });
});
