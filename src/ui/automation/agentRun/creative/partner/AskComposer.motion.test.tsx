// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { act, cleanup, fireEvent, render as renderUnwrapped, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./askReferenceAttachmentState', async importOriginal => {
  const actual = await importOriginal<typeof import('./askReferenceAttachmentState')>();
  return { ...actual, readAskReferenceImageDimensions: () => Promise.resolve({ width: 1200, height: 800 }) };
});

import { AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_COPY } from './askCopy';
import { resetAskReferenceAttachmentState } from './askReferenceAttachmentState';
import { AskAreaChip } from './area/AskAreaChip';

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: false,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), ...overrides };
}

const prototype = Element.prototype as { animate?: unknown };
const animate = vi.fn(() => ({ addEventListener: () => undefined, cancel: () => undefined }));

function setReduced(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

const wordsGhost = () => document.querySelector('[data-ask-composer-words-ghost]');

beforeEach(() => {
  animate.mockClear();
  prototype.animate = animate;
  setReduced(false);
  resetAskReferenceAttachmentState();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(prototype, 'animate');
});

describe('AskComposer motion', () => {
  it('sends in the same tick as the words lift out, and the lift is only a drawing', () => {
    let ghostAtSend: Element | null = null;
    const onSubmit = vi.fn(() => { ghostAtSend = wordsGhost(); });
    render(<AskComposer {...props({ text: 'make the mug warmer', canSubmit: true, onSubmit })} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // The copy already exists when the send goes: nothing waited for it.
    expect(ghostAtSend).not.toBeNull();
    expect(ghostAtSend!.getAttribute('aria-hidden')).toBe('true');
    expect(ghostAtSend!.textContent).toBe('make the mug warmer');
  });

  it('makes no words copy under reduced motion and still sends', () => {
    setReduced(true);
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: 'warmer', canSubmit: true, onSubmit })} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(wordsGhost()).toBeNull();
  });

  it('shows the clear button only with unsent words: out of reach during its fade out, then gone', async () => {
    const view = render(<AskComposer {...props()} />);
    expect(document.querySelector(`button[aria-label="${ASK_COPY.clearUnsentWords}"]`)).toBeNull();
    view.rerender(<AskComposer {...props({ text: 'warmer' })} />);
    const clear = screen.getByRole('button', { name: ASK_COPY.clearUnsentWords });
    expect(clear.style.visibility).toBe('visible');
    expect(clear.tabIndex).toBe(0);
    view.rerender(<AskComposer {...props()} />);
    // The same node stays for the exit beat, faded, unfocusable and out of the accessibility tree.
    const leaving = document.querySelector<HTMLButtonElement>(`button[aria-label="${ASK_COPY.clearUnsentWords}"]`);
    expect(leaving).toBe(clear);
    expect(leaving!.style.visibility).toBe('hidden');
    expect(leaving!.style.opacity).toBe('0');
    expect(leaving!.tabIndex).toBe(-1);
    expect(leaving!.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: ASK_COPY.clearUnsentWords })).toBeNull();
    await waitFor(() => { expect(document.querySelector(`button[aria-label="${ASK_COPY.clearUnsentWords}"]`)).toBeNull(); });
  });

  it('draws the attach button as an add-reference glyph, and as a used reference once a file is attached', async () => {
    render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    const attach = document.querySelector('[data-ask-attach-reference]')!;
    expect(attach.querySelector('[data-ask-glyph]')?.getAttribute('data-ask-glyph')).toBe('referenceAdd');
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(24)], 'logo.png', { type: 'image/png' })] });
    await act(async () => { fireEvent.change(input); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[data-ask-reference-pill="true"]')).not.toBeNull();
    expect(attach.querySelector('[data-ask-glyph]')?.getAttribute('data-ask-glyph')).toBe('referenceUsed');
  });
});

describe('AskAreaChip area mark', () => {
  const chip = (marking: boolean) => <AskAreaChip mask={null} width={24} height={24} source="selection" marking={marking} onRemove={() => undefined} />;

  it('marches the area mark only while a marking tool is on', () => {
    const view = render(chip(false));
    const mark = () => document.querySelector('[data-ask-area-chip] [data-ask-glyph="area"]');
    expect(mark()).not.toBeNull();
    expect(mark()?.hasAttribute('data-ask-glyph-live')).toBe(false);
    expect(animate.mock.calls.some(call => (call as unknown as [Keyframe[], KeyframeAnimationOptions])[1]?.iterations === Infinity)).toBe(false);
    view.rerender(chip(true));
    expect(mark()?.getAttribute('data-ask-glyph-live')).toBe('true');
    expect(animate.mock.calls.some(call => (call as unknown as [Keyframe[], KeyframeAnimationOptions])[1]?.iterations === Infinity)).toBe(true);
  });

  it('stays still under reduced motion even while marking', () => {
    setReduced(true);
    render(chip(true));
    expect(document.querySelector('[data-ask-area-chip] [data-ask-glyph="area"]')).not.toBeNull();
    expect(animate.mock.calls.some(call => (call as unknown as [Keyframe[], KeyframeAnimationOptions])[1]?.iterations === Infinity)).toBe(false);
  });
});
