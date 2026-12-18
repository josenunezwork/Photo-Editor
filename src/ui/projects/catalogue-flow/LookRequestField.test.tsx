// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { LOOK_REQUEST_ECHO_MS, LookRequestField } from './LookRequestField';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Harness({ onSubmit, echo = null }: { readonly onSubmit: (words: string) => void; readonly echo?: { readonly reply: string } | null }) {
  const [words, setWords] = useState('');
  return <LookRequestField echo={echo} inputRef={createRef<HTMLInputElement>()} onSubmit={onSubmit} onWords={setWords} words={words} />;
}

const reduceMotion = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: on && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));

it('turns the send button on only with words, and it sends exactly what Enter sends', () => {
  const onSubmit = vi.fn();
  render(<Harness onSubmit={onSubmit} />);
  const field = screen.getByRole('textbox', { name: COPY.wordsLabel });
  const send = screen.getByRole('button', { name: COPY.wordsSend }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  expect(send.className).not.toContain('bg-ask-action');
  fireEvent.change(field, { target: { value: '   ' } });
  expect(send.disabled).toBe(true);
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'light grey background' } });
  expect(send.disabled).toBe(false);
  expect(send.className).toContain('bg-ask-action');
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.click(send);
  expect(onSubmit.mock.calls).toEqual([['light grey background'], ['light grey background']]);
  // The field reads as Ask: its spark inside the edge, the drawn send glyph, and Ask's focus ring.
  expect(field.parentElement!.querySelector('[data-ask-mark]')).not.toBeNull();
  expect(send.querySelector('svg[data-look-request-send]')!.getAttribute('aria-hidden')).toBe('true');
  expect(field.classList.contains('ask-focus-ring')).toBe(true);
});

it('shows a typed change’s answer under the field for a few seconds, hidden from assistive tech, then lets it go', () => {
  vi.useFakeTimers();
  const { rerender } = render(<Harness onSubmit={vi.fn()} />);
  expect(document.querySelector('[data-look-request-echo]')).toBeNull();
  rerender(<Harness echo={{ reply: 'Background white → light grey.' }} onSubmit={vi.fn()} />);
  const echo = document.querySelector<HTMLElement>('[data-look-request-echo]')!;
  expect(echo.textContent).toBe('Background white → light grey.');
  expect(echo.getAttribute('aria-hidden')).toBe('true');
  expect(echo.dataset.lookRequestEcho).toBe('shown');
  expect(echo.className).toContain('animate-slide-up-fade');
  // It sits in its own fixed-height line, never floating over the chips below.
  const line = document.querySelector<HTMLElement>('[data-look-request-echo-line]')!;
  expect(line.contains(echo)).toBe(true);
  expect(line.className).toContain('h-4');
  expect(echo.className).not.toMatch(/\babsolute\b/u);
  act(() => { vi.advanceTimersByTime(LOOK_REQUEST_ECHO_MS); });
  expect(document.querySelector<HTMLElement>('[data-look-request-echo]')!.dataset.lookRequestEcho).toBe('leaving');
  act(() => { vi.advanceTimersByTime(120); });
  expect(document.querySelector('[data-look-request-echo]')).toBeNull();
  expect(document.querySelector('[data-look-request-echo-line]')).not.toBeNull();
});

it('under reduced motion the answer and the button do not move: the answer is simply there, then gone', () => {
  reduceMotion(true);
  vi.useFakeTimers();
  render(<Harness echo={{ reply: 'Margin 25% → 30%.' }} onSubmit={vi.fn()} />);
  const echo = document.querySelector<HTMLElement>('[data-look-request-echo]')!;
  expect(echo.dataset.lookRequestEcho).toBe('shown');
  expect(echo.className).not.toContain('animate-');
  expect(screen.getByRole('button', { name: COPY.wordsSend }).className).not.toContain('scale-');
  expect(document.querySelector('[data-look-request-send] path[class]')).toBeNull();
  act(() => { vi.advanceTimersByTime(LOOK_REQUEST_ECHO_MS); });
  expect(document.querySelector('[data-look-request-echo]')).toBeNull();
});
