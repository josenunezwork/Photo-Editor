// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GeneralImageReconnect } from './GeneralImageReconnect';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY, ENGINE_RECHECK_AFTER_COPY_MS } from './generalImageConnectionCopy';
import { ENGINE_DOOR_COPY as DOOR_COPY } from './engineDoorCopy';
import { engineDoorDisplayedCommand } from './engineDoorView';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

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

it('a lost pairing is one Reconnect button and no Terminal command; only the person’s press pairs', () => {
  const onReconnect = vi.fn();
  render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={onReconnect} />);
  expect(screen.getByText(DOOR_COPY.sentence.reconnect)).toBeTruthy();
  expect(document.querySelector('[data-engine-command]')).toBeNull();
  expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: DOOR_COPY.action.reconnect }));
  expect(onReconnect).toHaveBeenCalledOnce();
  expect(discover).not.toHaveBeenCalled();
});

it('does not look for the engine before anything is copied', () => {
  vi.useFakeTimers();
  render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={vi.fn()} />);
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(60_000));
  expect(discover).not.toHaveBeenCalled();
});

it('a full engine copies the restart command (folder elided on screen), then looks once a moment later and on focus', async () => {
  vi.useFakeTimers();
  const onReconnect = vi.fn();
  // (A refused page on this test's localhost address is fixed by opening 127.0.0.1 instead; a full engine by a restart.)
  render(<GeneralImageReconnect phase="capacity" reconnecting={false} onReconnect={onReconnect} />);
  expect(document.querySelector('[data-engine-command]')?.textContent).toBe(engineDoorDisplayedCommand(ENGINE_CONNECTION_COPY.command));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: DOOR_COPY.action.copyRestart })); });
  expect(writeText).toHaveBeenCalledWith(ENGINE_CONNECTION_COPY.command);
  expect(screen.getByText(DOOR_COPY.waiting)).toBeTruthy();
  act(() => vi.advanceTimersByTime(ENGINE_RECHECK_AFTER_COPY_MS - 1));
  expect(discover).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(discover).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(60_000));
  fireEvent.focus(window);
  expect(discover).toHaveBeenCalledTimes(2);
  // Discovery only: pairing waits for the person's own Reconnect press.
  expect(onReconnect).not.toHaveBeenCalled();
});

it('shows the header signal: warning arcs while lost, arcs lighting in turn while reconnecting, with the button still focusable', () => {
  const onReconnect = vi.fn();
  const rendered = render(<GeneralImageReconnect phase="interrupted" reconnecting={false} onReconnect={onReconnect} />);
  expect(tone(rendered.container)).toBe('action');
  expect(rendered.container.querySelector('[data-engine-signal-arc]')?.getAttribute('opacity')).toBe('0.45');
  expect(rendered.container.querySelector('[data-engine-signal-bang]')).toBeTruthy();
  const button = screen.getByRole('button', { name: DOOR_COPY.action.reconnect });
  expect(button.querySelector('[data-busy-mark]')).toBeNull();
  rendered.rerender(<GeneralImageReconnect phase="interrupted" reconnecting onReconnect={onReconnect} />);
  expect(tone(rendered.container)).toBe('checking');
  expect(screen.getByText(DOOR_COPY.sentence.reconnecting)).toBeTruthy();
  const busy = screen.getByRole('button', { name: DOOR_COPY.action.reconnect });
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

it('takes the focus its task holds as a whole to Reconnect, and leaves a box being typed in alone', () => {
  const door = (key: string) => <div data-testid="turn" tabIndex={-1}><input aria-label="Box" />{key === 'none' ? null
    : <GeneralImageReconnect key={key} focusWhenShown phase="interrupted" reconnecting={false} onReconnect={vi.fn()} />}</div>;
  const view = render(door('none'));
  screen.getByTestId('turn').focus();
  view.rerender(door('first'));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: DOOR_COPY.action.reconnect }));
  screen.getByLabelText('Box').focus();
  view.rerender(door('second'));
  expect(document.activeElement).toBe(screen.getByLabelText('Box'));
});
