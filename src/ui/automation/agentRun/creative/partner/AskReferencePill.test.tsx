// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { act, cleanup, fireEvent, render as renderUnwrapped, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reads = vi.hoisted(() => ({ pending: [] as Array<(size: { width: number; height: number } | null) => void>, calls: 0 }));

vi.mock('./askReferenceAttachmentState', async importOriginal => {
  const actual = await importOriginal<typeof import('./askReferenceAttachmentState')>();
  return {
    ...actual,
    readAskReferenceImageDimensions: () => {
      reads.calls += 1;
      return new Promise<{ width: number; height: number } | null>(resolve => { reads.pending.push(resolve); });
    },
  };
});

import { AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_COPY } from './askCopy';
import { AskReferencePill, type AskReferencePillProps } from './AskReferencePill';
import { ASK_REFERENCE_ATTACHMENT_COPY, ASK_REFERENCE_ATTACHMENT_MAX_BYTES, peekAskReference, resetAskReferenceAttachmentState } from './askReferenceAttachmentState';
import { preloadAskReferenceSurfaces } from '@/ui/automation/agentRun/creative/partner/AskComposer';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskReferenceSurfaces()]));

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

function composerProps(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: true,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), documentId: 'doc-1', ...overrides };
}

function pillProps(overrides: Partial<AskReferencePillProps> = {}): AskReferencePillProps {
  return { state: 'ready', name: 'logo.png', previewUrl: 'blob:logo', width: 1200, height: 800, unused: false, disabled: false, onRemove: vi.fn(), ...overrides };
}

const readyPill = () => document.querySelector<HTMLElement>('[data-ask-reference-pill="true"]');
const readingPill = () => document.querySelector<HTMLElement>('[data-ask-reference-reading="true"]');
const refusal = () => document.querySelector<HTMLElement>('[data-ask-reference-unreadable="true"]');
const sizedFile = (name: string, bytes: number) => {
  const file = new File([new Uint8Array(24)], name, { type: 'image/png' });
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
};
function pick(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  fireEvent.change(input);
}
function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const animate = vi.fn((_keyframes: Keyframe[], _options?: KeyframeAnimationOptions) => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animate });
  return animate;
}

beforeEach(() => { reads.pending.length = 0; reads.calls = 0; });
afterEach(() => {
  cleanup();
  resetAskReferenceAttachmentState();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
});

describe('AskReferencePill', () => {
  it('shows a sheen tile with the name while reading, then the thumbnail, name and size once read', async () => {
    render(<AskComposer {...composerProps()} />);
    pick(sizedFile('northwind-badge.png', 2048));
    // At once, before the read settles: a pill that names the file but is not yet attached.
    expect(readingPill()?.textContent).toContain('northwind-badge.png');
    expect(readingPill()?.querySelector('[data-skeleton-sheen]')).not.toBeNull();
    expect(readyPill()).toBeNull();
    await act(async () => { reads.pending.shift()!({ width: 1200, height: 800 }); await Promise.resolve(); });
    expect(readingPill()).toBeNull();
    expect(readyPill()?.textContent).toContain('northwind-badge.png');
    expect(readyPill()?.textContent).toContain('1200 × 800');
    expect(readyPill()?.querySelector('[data-ask-reference-thumbnail]')?.getAttribute('title')).toBe('northwind-badge.png');
  });

  it('omits the size when it is unknown and keeps the full name as the title of a truncated label', () => {
    const long = 'a-very-long-reference-file-name-that-will-not-fit.png';
    render(<AskReferencePill {...pillProps({ name: long, width: 0, height: 0 })} />);
    expect(readyPill()!.textContent).not.toContain('×');
    const label = Array.from(readyPill()!.querySelectorAll('[title]')).find(node => node.textContent === long)!;
    expect(label.className).toContain('max-w-[132px]');
    expect(label.className).toContain('truncate');
  });

  it('keeps the remove button name in both states and removing while reading cancels the read', async () => {
    const view = render(<AskReferencePill {...pillProps({ state: 'reading', previewUrl: null })} />);
    expect(screen.getByRole('button', { name: ASK_REFERENCE_ATTACHMENT_COPY.remove('logo.png') })).not.toBeNull();
    view.rerender(<AskReferencePill {...pillProps()} />);
    expect(screen.getByRole('button', { name: ASK_REFERENCE_ATTACHMENT_COPY.remove('logo.png') }).getAttribute('data-ask-reference-remove')).toBe('true');
    cleanup();

    render(<AskComposer {...composerProps()} />);
    pick(sizedFile('logo.png', 2048));
    fireEvent.click(screen.getByRole('button', { name: ASK_REFERENCE_ATTACHMENT_COPY.remove('logo.png') }));
    expect(readingPill()).toBeNull();
    await act(async () => { reads.pending.shift()!({ width: 10, height: 10 }); await Promise.resolve(); });
    expect(readyPill()).toBeNull();
  });

  it('says a file over 32 MB is too large, without reading or attaching it', async () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...composerProps({ text: 'Put our logo here', onSubmit })} />);
    pick(sizedFile('huge-logo.png', 40 * 1024 * 1024));
    expect(reads.calls).toBe(0);
    expect(readingPill()).toBeNull();
    expect(readyPill()).toBeNull();
    expect(refusal()?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.tooLarge('huge-logo.png'));
    expect(refusal()?.textContent).toBe('huge-logo.png is over 32 MB. Attach a smaller image.');
    // A file exactly at the limit is still read, as before.
    pick(sizedFile('edge.png', ASK_REFERENCE_ATTACHMENT_MAX_BYTES));
    expect(reads.calls).toBe(1);
    expect(refusal()).toBeNull();
    await act(async () => { reads.pending.shift()!(null); await Promise.resolve(); });
    expect(refusal()?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unreadable('edge.png'));
    // Sending after a refusal sends the words alone.
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(peekAskReference('doc-1', 'Put our logo here')).toBeNull();
  });

  it('arrives with a scale and fade, and fades the thumbnail in when a read settles', () => {
    const animate = stubMotion(false);
    const view = render(<AskReferencePill {...pillProps({ state: 'reading', previewUrl: null })} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![0]).toEqual([{ transform: 'scale(0.9)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]);
    view.rerender(<AskReferencePill {...pillProps()} />);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.calls[1]![0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it('moves nothing under reduced motion: no arrival, no fade, and the unused line is open at once', () => {
    const animate = stubMotion(true);
    const view = render(<AskReferencePill {...pillProps({ state: 'reading', previewUrl: null })} />);
    view.rerender(<AskReferencePill {...pillProps({ unused: true })} />);
    expect(animate).not.toHaveBeenCalled();
    const row = document.querySelector<HTMLElement>('[data-ask-reference-unused-row]')!;
    expect(row.style.gridTemplateRows).toBe('1fr');
    expect(row.querySelector('[data-ask-reference-unused]')?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unused);
  });
});
