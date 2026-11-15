// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageConnectionStatus } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

const absent = vi.hoisted(() => ({ phase: 'absent' }));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  subscribe: () => () => undefined,
  get: () => absent,
} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('explains the optional engine and reports clipboard failure with a next step', async () => {
  const writeText = vi.fn(async () => { throw new Error('clipboard unavailable'); });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.absent)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
  expect(await screen.findByText(COPY.copyFailed)).toBeTruthy();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(COPY.command);
});
