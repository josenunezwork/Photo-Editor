// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GeneralImageReconnect } from './GeneralImageReconnect';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY, ENGINE_RECHECK_AFTER_COPY_MS } from './generalImageConnectionCopy';
import { GENERAL_IMAGE_SETUP_COPY as COPY } from './generalImageSetupCopy';

let discover: ReturnType<typeof vi.spyOn>;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  discover = vi.spyOn(generalImageConnection, 'discover').mockResolvedValue(undefined);
  writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tone = (container: HTMLElement) => container.querySelector('[data-engine-connection-tone]')?.getAttribute('data-engine-connection-tone');

it('copies the start command in one click and looks for the engine once a moment later, then on focus', async () => {
  vi.useFakeTimers();
  const onReconnect = vi.fn();
  render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={onReconnect} />);
  // The sentence keeps the command inline; the button copies it without printing it a second time.
  expect(screen.getAllByText(COPY.engineStart.command)).toHaveLength(1);
  const copy = screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.copy });
  await act(async () => { fireEvent.click(copy); });
  expect(writeText).toHaveBeenCalledWith(COPY.engineStart.command);
  expect(copy.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon')).toBe('check');
  act(() => vi.advanceTimersByTime(ENGINE_RECHECK_AFTER_COPY_MS - 1));
  expect(discover).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(discover).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(60_000));
  expect(discover).toHaveBeenCalledOnce();
  fireEvent.focus(window);
  expect(discover).toHaveBeenCalledTimes(2);
  // Discovery only: pairing waits for the person's own Reconnect press.
  expect(onReconnect).not.toHaveBeenCalled();
});

it('does not look for the engine before anything is copied', () => {
  vi.useFakeTimers();
  render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={vi.fn()} />);
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(60_000));
  expect(discover).not.toHaveBeenCalled();
});

it('offers the restart command with its own Copy button when the engine refuses this address', async () => {
  render(<GeneralImageReconnect phase="origin-refused" reconnecting={false} onReconnect={vi.fn()} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.copyRestart })); });
  expect(writeText).toHaveBeenCalledWith(ENGINE_CONNECTION_COPY.command);
  // The sentence says to restart with the command below, so the command and its Copy come before Reconnect.
  const copy = screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.copyRestart });
  expect(copy.compareDocumentPosition(screen.getByRole('button', { name: COPY.engineReconnect })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('shows the header signal: warning arcs while lost, arcs lighting in turn while reconnecting, with the button still focusable', () => {
  const onReconnect = vi.fn();
  const rendered = render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={onReconnect} />);
  expect(tone(rendered.container)).toBe('action');
  expect(rendered.container.querySelector('[data-engine-signal-arc]')?.getAttribute('opacity')).toBe('0.45');
  expect(rendered.container.querySelector('[data-engine-signal-bang]')).toBeTruthy();
  const button = screen.getByRole('button', { name: COPY.engineReconnect });
  expect(button.querySelector('[data-busy-mark]')).toBeNull();
  rendered.rerender(<GeneralImageReconnect phase="interrupted" reconnecting onReconnect={onReconnect} />);
  expect(tone(rendered.container)).toBe('checking');
  expect(screen.getByRole('status').textContent).toBe(COPY.engineReconnecting);
  const busy = screen.getByRole('button', { name: COPY.engineReconnect });
  expect(busy).toBe(button);
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  expect(busy.hasAttribute('disabled')).toBe(false);
  expect(busy.querySelector('[data-busy-mark]')).not.toBeNull();
  busy.focus();
  expect(document.activeElement).toBe(busy);
  fireEvent.click(busy);
  expect(onReconnect).not.toHaveBeenCalled();
});

it('draws the still form under reduced motion while reconnecting', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const rendered = render(<GeneralImageReconnect phase="interrupted" reconnecting onReconnect={vi.fn()} />);
  const signal = rendered.container.querySelector('[data-engine-connection-tone]')!;
  expect(signal.getAttribute('data-engine-signal-motion')).toBe('still');
  expect(signal.querySelector('animate')).toBeNull();
});
