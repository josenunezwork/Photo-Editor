// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
afterEach(cleanup);
it('shows connection state while no worker is connected and supplies no invented duration', () => {
  const { container } = render(<GeneralImageSendCard goal="Remove an object" worker={null} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-engine-estimate]')?.textContent).toBe(ENGINE_CONNECTION_COPY.checking);
});
