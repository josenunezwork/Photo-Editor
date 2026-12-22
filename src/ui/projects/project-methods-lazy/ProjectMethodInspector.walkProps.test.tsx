// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { MOTION_MS } from '@/ui/primitives/motion';
import { BUSY_FULL, KEY_CAP } from '@/ui/projects/projectButtonStyles';

// The pixels themselves are covered by the inspector's own tests; here only what is on screen matters.
vi.mock('./ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: () => <div data-testid="viewport" />,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));

const { ProjectMethodInspector } = await import('./ProjectMethodInspector');
const { PROJECT_METHOD_INSPECTOR_COPY: COPY } = await import('./projectMethodInspectorCopy');

afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (HTMLElement.prototype as { animate?: unknown }).animate; });

function rasters(result: ProjectMethodInspection['result'] | undefined): ProjectMethodReviewRasters {
  return {
    subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, prefetch: () => undefined, release: () => undefined,
    inspect: async (ordinal: number) => result ? { jobId: 'job-1', ordinal, payloadDigest: 'p', result } : undefined,
  } as unknown as ProjectMethodReviewRasters;
}
const fullResult = { kind: 'full', record: { candidate: { width: 4, height: 4 } } } as unknown as ProjectMethodInspection['result'];
const needsCheck = { kind: 'needs-check', receipt: { failures: [] } } as unknown as ProjectMethodInspection['result'];
const candidate = (deferred: boolean) => ({
  width: 8, height: 8, deferredRaster: deferred ? {} : undefined,
  preview: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) }, source: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) },
  transform: { scale: 1, translateX: 0, translateY: 0 },
}) as unknown as LocalMethodCandidate;

const base = { jobId: 'job-1', plan: {} as AutomationJobPlan, ordinal: 3, title: 'Mug', refresh: 0, ready: true, onClose: () => undefined,
  returnFocus: () => null, onHold: () => undefined };
const labels = { hold: 'Set Aside', held: 'Set aside', help: '→ Next · Esc Close' };
const keys = [{ cap: '→', does: 'Next' }, { cap: '←', does: 'Back' }, { cap: 'Enter', does: 'Keep' }, { cap: 'H', does: 'Set Aside' },
  { cap: 'B', does: 'Before' }, { cap: 'Esc', does: 'Close' }];
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
/** jsdom has no Web Animations: stands in for `Element.animate` and returns the spy. */
function stubAnimate() {
  const animate = vi.fn(() => ({ cancel: () => undefined }));
  (HTMLElement.prototype as { animate?: unknown }).animate = animate;
  return animate;
}

function textNodes(): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node.textContent ?? '');
  return out;
}

describe('ProjectMethodInspector walk props', () => {
  it('uses the given words for the hold control and the key help, and draws the position', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} position="Spot check 4 of 13" />);
    expect(await screen.findByRole('button', { name: 'Set Aside' })).toBeTruthy();
    expect(screen.getByText('Spot check 4 of 13')).toBeTruthy();
    // The dialog itself takes focus when the result under it changes; it draws no ring round the whole look-through.
    expect(screen.getByRole('dialog').className.split(' ')).toContain('outline-none');
    expect(screen.getAllByText(labels.help).length).toBeGreaterThan(0);
    expect(textNodes().filter(text => /Hold/.test(text))).toEqual([]);
  });

  it('keeps its own words and draws no position without the props', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} />);
    expect(await screen.findByRole('button', { name: COPY.hold })).toBeTruthy();
    expect(document.querySelector('[data-inspector-position]')).toBeNull();
    expect(document.querySelector('[data-inspector-key-help]')).toBeNull();
    expect(screen.getByText(COPY.help)).toBeTruthy();
  });

  it('draws the key help as six key caps when given the keys, and keeps the sentence for a screen reader', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={{ ...labels, keys }} />);
    await screen.findByTestId('viewport');
    const footer = document.querySelector<HTMLElement>('[data-inspector-key-help]')!;
    expect(footer.getAttribute('aria-hidden')).toBe('true');
    const caps = [...footer.querySelectorAll('kbd')];
    expect(caps.map(cap => cap.textContent)).toEqual(['→', '←', 'Enter', 'H', 'B', 'Esc']);
    for (const cap of caps) expect(cap.className).toBe(KEY_CAP);
    expect(caps.map(cap => cap.parentElement!.textContent)).toEqual(['→Next', '←Back', 'EnterKeep', 'HSet Aside', 'BBefore', 'EscClose']);
    // The run-on sentence is no longer drawn under the photo; it is still the dialog's description.
    expect(footer.textContent).not.toContain(labels.help);
    expect(document.getElementById('method-inspector-help')?.textContent).toBe(labels.help);
  });

  it('puts Previous and Next as icon-only chevrons either side of the position counter, and ends the right cell with Keep', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} onHold={vi.fn()} onKeep={vi.fn()} position="Spot check 4 of 13" />);
    await screen.findByTestId('viewport');
    const position = document.querySelector('[data-inspector-position]')!;
    const left = position.parentElement!;
    const previous = button(COPY.previous);
    const next = button(COPY.next);
    for (const control of [previous, next]) {
      expect(left.contains(control)).toBe(true);
      expect(control.textContent).toBe('');
      expect(control.getAttribute('aria-label')).toBe(control === previous ? COPY.previous : COPY.next);
    }
    expect(previous.compareDocumentPosition(position) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(position.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const right = button(COPY.keep).parentElement!;
    expect(right.contains(previous)).toBe(false);
    expect(right.lastElementChild).toBe(button(COPY.keep));
  });

  it('keeps Previous, Next, Hold and Keep focusable when they cannot act, and refuses the press', async () => {
    const onHold = vi.fn(), onKeep = vi.fn(), previous = vi.fn(), next = vi.fn();
    // The Review dialog's inspector (no labels) at the first result, while nothing may be held or kept.
    const view = render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onHold={onHold} holdDisabled onKeep={onKeep} keepDisabled />);
    await screen.findByTestId('viewport');
    expect(document.querySelector('[data-inspector-key-help]')).toBeNull();
    for (const name of [COPY.previous, COPY.next, COPY.hold, COPY.keep]) {
      const control = button(name);
      expect(control.getAttribute('aria-disabled'), name).toBe('true');
      expect(control.hasAttribute('disabled'), name).toBe(false);
      control.focus();
      fireEvent.click(control);
      expect(document.activeElement, name).toBe(control);
    }
    expect([onHold, onKeep, previous, next].map(spy => spy.mock.calls.length)).toEqual([0, 0, 0, 0]);
    // Not keeping: Keep is refused with its word on it and no ring.
    expect(button(COPY.keep).getAttribute('aria-busy')).toBeNull();
    expect(document.querySelector('[data-busy-mark]')).toBeNull();

    view.rerender(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onHold={onHold} onKeep={onKeep} previous={previous} next={next} />);
    for (const name of [COPY.previous, COPY.next, COPY.hold, COPY.keep]) {
      expect(button(name).getAttribute('aria-disabled'), name).toBeNull();
      fireEvent.click(button(name));
    }
    expect([onHold, onKeep, previous, next].map(spy => spy.mock.calls.length)).toEqual([1, 1, 1, 1]);
    expect(onHold).toHaveBeenCalledWith(3);
    expect(onKeep).toHaveBeenCalledWith(3);
  });

  it('shows Keep keeping: a ring over the unseen word, the same name, and busy', async () => {
    const view = render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onKeep={() => undefined} />);
    await screen.findByTestId('viewport');
    const keep = button(COPY.keep);
    const word = keep.querySelector('span')!;
    expect(word.textContent).toBe(COPY.keep);
    expect(word.className).toBe('');
    view.rerender(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onKeep={() => undefined} keepDisabled keeping />);
    expect(button(COPY.keep)).toBe(keep);
    expect(keep.getAttribute('aria-busy')).toBe('true');
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    // Busy and refused at once: the recipe would dim it and the ring with it, so it carries the full-strength exception.
    expect(keep.className).toContain(BUSY_FULL);
    // The word stays in the button, unseen, so the button is as wide as before; the ring is the 12 px one for a filled button.
    expect(word.isConnected).toBe(true);
    expect(word.className).toBe('invisible');
    expect(keep.textContent).toBe(COPY.keep);
    const ring = keep.querySelector<HTMLElement>('[data-busy-mark]')!;
    expect(ring.style.width).toBe('12px');
    // The ring takes the filled button's own text color.
    expect(ring.style.color).toBe('inherit');
    expect(keep.className.split(' ')).toContain('relative');
    // Kept, and on to the next photo: the word is back and the ring is gone.
    view.rerender(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onKeep={() => undefined} ordinal={4} />);
    expect(keep.getAttribute('aria-busy')).toBeNull();
    expect(keep.querySelector('[data-busy-mark]')).toBeNull();
    expect(word.className).toBe('');
  });

  it('after a Keep moves on, a second click or Enter does not keep the next photo; paging by hand holds nothing', async () => {
    const onKeep = vi.fn();
    const shown = (ordinal: number, keeping = false) => <ProjectMethodInspector {...base} rasters={rasters(fullResult)} onKeep={onKeep} ordinal={ordinal} keeping={keeping} keepDisabled={keeping} />;
    const view = render(shown(3));
    await screen.findByTestId('viewport');
    vi.useFakeTimers();
    try {
      // Held down, Enter keeps nothing: only its first press does.
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', repeat: true });
      expect(onKeep).not.toHaveBeenCalled();
      fireEvent.click(button(COPY.keep));
      view.rerender(shown(3, true));
      view.rerender(shown(4));
      act(() => { vi.advanceTimersByTime(100); });
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button(COPY.keep));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
      expect(onKeep.mock.calls).toEqual([[3]]);
      act(() => { vi.advanceTimersByTime(700); });
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(button(COPY.keep));
      expect(onKeep.mock.calls).toEqual([[3], [4]]);
      view.rerender(shown(5));
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('settles the next result in over swap in the look-through, once per photo and by opacity only', async () => {
    const animate = stubAnimate();
    const view = render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} />);
    await screen.findByTestId('viewport');
    const layer = document.querySelector<HTMLElement>('[data-inspector-arriving]')!;
    expect(layer.contains(screen.getByTestId('viewport'))).toBe(true);
    // The layer takes the viewport's place in the dialog's column and is never drawn hidden: only the animation fades it.
    expect(layer.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'min-h-0', 'flex-1', 'flex-col']));
    expect(layer.style.opacity).toBe('');
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(layer);
    const [frames, timing] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(timing.duration).toBe(MOTION_MS.swap);
    expect(timing.easing).toMatch(/^cubic-bezier\(/);
    expect(timing.delay).toBeUndefined();
    // The same photo drawn again (a refresh) does not fade again; the next photo does.
    view.rerender(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} refresh={1} />);
    await screen.findByTestId('viewport');
    expect(animate).toHaveBeenCalledTimes(1);
    view.rerender(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} refresh={1} ordinal={4} />);
    await screen.findByTestId('viewport');
    expect(animate).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-inspector-arriving]')).not.toBe(layer);
  });

  it('moves nothing under reduced motion, and never in the Review dialog', async () => {
    const animate = stubAnimate();
    const view = render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} />);
    await screen.findByTestId('viewport');
    expect(document.querySelector('[data-inspector-arriving]')).toBeNull();
    view.unmount();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined }));
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} />);
    await screen.findByTestId('viewport');
    expect(document.querySelector('[data-inspector-arriving]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('reports full-size only when the raster result is full', async () => {
    const onShown = vi.fn();
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    await waitFor(() => expect(onShown).toHaveBeenCalledWith(3, 'full-size'));
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('reports draft for a drafted result and full-size for one that was never a draft', async () => {
    const onShown = vi.fn();
    const { unmount } = render(<ProjectMethodInspector {...base} rasters={null} readDraft={async () => candidate(true)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    expect(onShown.mock.calls).toEqual([[3, 'draft']]);
    unmount();
    onShown.mockClear();
    render(<ProjectMethodInspector {...base} rasters={null} readDraft={async () => candidate(false)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    expect(onShown.mock.calls).toEqual([[3, 'full-size']]);
  });

  it('reports nothing for the needs-a-look message or while loading', async () => {
    const onShown = vi.fn();
    const { unmount } = render(<ProjectMethodInspector {...base} rasters={rasters(needsCheck)} onShown={onShown} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).not.toBe(COPY.loading));
    unmount();
    const pending = { ...rasters(fullResult), inspect: () => new Promise<never>(() => undefined) } as unknown as ProjectMethodReviewRasters;
    render(<ProjectMethodInspector {...base} rasters={pending} onShown={onShown} />);
    expect(await screen.findByText(COPY.loading)).toBeTruthy();
    expect(onShown).not.toHaveBeenCalled();
  });
});
