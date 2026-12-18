// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EngineCopyCommand } from './EngineCopyCommand';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const press = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy' })); }); };
const icon = () => document.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon');

it('reports one outcome per press: copied when the clipboard takes the command, failed only when it refuses', async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const onOutcome = vi.fn();
  render(<EngineCopyCommand command="run engine" label="Copy" onOutcome={onOutcome} />);
  await press();
  expect(writeText).toHaveBeenCalledWith('run engine');
  expect(onOutcome.mock.calls).toEqual([['copied']]);
  expect(icon()).toBe('check');
  await press();
  expect(onOutcome.mock.calls).toEqual([['copied'], ['failed']]);
  expect(icon()).toBe('copy');
  expect(screen.getByRole('status').textContent).toBe(COPY.copyFailed);
});

it('keeps the command on one line and lets it scroll, so it never breaks inside a word', () => {
  render(<EngineCopyCommand command="cd some-long-folder && run engine" label="Copy" onOutcome={vi.fn()} />);
  const code = screen.getByText('cd some-long-folder && run engine');
  expect(code.className).toContain('whitespace-pre');
  expect(code.className).toContain('overflow-x-auto');
  expect(code.className).not.toContain('break-words');
});
