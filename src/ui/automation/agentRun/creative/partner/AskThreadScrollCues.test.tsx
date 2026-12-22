// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskThreadScrollCues } from './AskThreadScrollCues';
import { ASK_THREAD_SCROLL_COPY } from './askThreadScrollCopy';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function metrics(el: HTMLElement, m: { top: number; height: number; client: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => m.height });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => m.client });
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: m.top });
}

function mount(m: { top: number; height: number; client: number }, active = true) {
  const view = render(<div data-testid="scroller"><AskThreadScrollCues active={active} /></div>);
  const scroller = screen.getByTestId('scroller');
  metrics(scroller, m);
  act(() => { scroller.dispatchEvent(new Event('scroll')); });
  return { scroller, ...view };
}

const pill = () => document.querySelector<HTMLElement>('[data-ask-latest-pill]');

describe('AskThreadScrollCues', () => {
  it('fades the top only when more is above', () => {
    const { scroller } = mount({ top: 200, height: 1000, client: 400 });
    expect(scroller.getAttribute('data-ask-thread-above')).toBe('true');
    metrics(scroller, { top: 4, height: 1000, client: 400 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(scroller.hasAttribute('data-ask-thread-above')).toBe(false);
  });

  it('shows the pill only when the newest turn is out of sight', () => {
    const { scroller } = mount({ top: 600, height: 1000, client: 400 });
    expect(pill()).toBeNull();
    metrics(scroller, { top: 100, height: 1000, client: 400 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(pill()?.getAttribute('aria-label')).toBe(ASK_THREAD_SCROLL_COPY.latest);
    expect(document.querySelector('[data-ask-latest-dot]')).toBeNull();
  });

  it('looks again once gliding rows are at rest, so the pill does not stay over buttons that moved under it', async () => {
    let land: () => void = () => {};
    const finished = new Promise<void>(resolve => { land = resolve; });
    const { scroller } = mount({ top: 0, height: 735, client: 451 });
    scroller.getBoundingClientRect = () => new DOMRect(0, 124, 360, 451);
    Object.defineProperty(scroller, 'getAnimations', { value: () => [
      { finished, effect: { getComputedTiming: () => ({ endTime: 200 }) } },
      { finished: new Promise(() => {}), effect: { getComputedTiming: () => ({ endTime: Infinity }) } },
    ] });
    let top = 700;
    const row = document.createElement('div');
    row.setAttribute('data-ask-pill-avoid', 'true');
    row.getBoundingClientRect = () => new DOMRect(0, top, 300, 56);
    await act(async () => { scroller.prepend(row); await Promise.resolve(); });
    expect(pill()?.getAttribute('data-state')).toBe('open');
    top = 507;
    await act(async () => { land(); await finished; await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(pill()?.getAttribute('data-state')).not.toBe('open');
  });

  it('keeps a reader at the bottom there when the scroller shrinks under a taller composer, and leaves one who scrolled up', () => {
    let resized: (() => void) | null = null;
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly callback: () => void) {} observe(target: Element) { if (target.hasAttribute('data-testid')) resized = this.callback; } disconnect() {} });
    const { scroller } = mount({ top: 600, height: 1000, client: 400 });
    // A mark's chip grows the composer: the scroller is 60 px shorter and the newest row's controls fall below its edge.
    metrics(scroller, { top: 600, height: 1000, client: 340 });
    act(() => { resized!(); });
    expect(scroller.scrollTop).toBe(660);
    expect(pill()).toBeNull();
    // Scrolled up to read: a resize leaves the place, and the pill offers the way back.
    metrics(scroller, { top: 100, height: 1000, client: 340 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    metrics(scroller, { top: 100, height: 1000, client: 300 });
    act(() => { resized!(); });
    expect(scroller.scrollTop).toBe(100);
    expect(pill()?.getAttribute('data-state')).toBe('open');
  });

  it('offers no pill in a thread that hardly scrolls, and takes it away when the rows shrink under it', () => {
    let rowsResized: (() => void) | null = null;
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly callback: () => void) {} observe(target: Element) { if (!target.hasAttribute('data-testid')) rowsResized = this.callback; } disconnect() {} });
    const { scroller } = mount({ top: 0, height: 480, client: 400 });
    expect(pill()).toBeNull();
    metrics(scroller, { top: 0, height: 1000, client: 400 });
    act(() => { rowsResized!(); });
    expect(pill()?.getAttribute('data-state')).toBe('open');
    // A card closes: everything fits, with no scroll event to say so.
    metrics(scroller, { top: 0, height: 400, client: 400 });
    act(() => { rowsResized!(); });
    expect(pill()?.getAttribute('data-state')).toBe('closed');
  });

  it('shows no cue when inactive', () => {
    const { scroller } = mount({ top: 100, height: 1000, client: 400 }, false);
    expect(pill()).toBeNull();
    expect(scroller.hasAttribute('data-ask-thread-above')).toBe(false);
  });

  it('marks an added row as unseen while away, and clears at the bottom', async () => {
    const { scroller } = mount({ top: 100, height: 1000, client: 400 });
    const row = document.createElement('li');
    row.setAttribute('data-ask-row-id', 'm2');
    await act(async () => { scroller.appendChild(row); await Promise.resolve(); });
    expect(document.querySelector('[data-ask-latest-dot]')).not.toBeNull();
    expect(pill()?.getAttribute('aria-label')).toBe(ASK_THREAD_SCROLL_COPY.latestUnseen);
    metrics(scroller, { top: 600, height: 1000, client: 400 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(pill()?.getAttribute('data-state')).toBe('closed');
    metrics(scroller, { top: 100, height: 1000, client: 400 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(document.querySelector('[data-ask-latest-dot]')).toBeNull();
  });

  it('ignores a row added at the bottom', async () => {
    const { scroller } = mount({ top: 600, height: 1000, client: 400 });
    const row = document.createElement('li');
    row.setAttribute('data-ask-reply', 'true');
    await act(async () => { scroller.appendChild(row); await Promise.resolve(); });
    metrics(scroller, { top: 100, height: 1000, client: 400 });
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(document.querySelector('[data-ask-latest-dot]')).toBeNull();
  });

  it('stands aside while a marked action row (the Send card\'s buttons) crosses its place, and returns once it has passed', () => {
    const { scroller } = mount({ top: 100, height: 1000, client: 400 });
    const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    scroller.getBoundingClientRect = () => rect(0, 400);
    const actions = document.createElement('div');
    actions.setAttribute('data-ask-pill-avoid', 'true');
    // The Send card's buttons sit at the scroller's foot, where the pill would be drawn.
    actions.getBoundingClientRect = () => rect(340, 400);
    act(() => { scroller.appendChild(actions); scroller.dispatchEvent(new Event('scroll')); });
    expect(pill()?.getAttribute('data-state')).not.toBe('open');
    // Scrolled so the buttons are higher up the panel: the pill's place is clear again.
    actions.getBoundingClientRect = () => rect(200, 260);
    act(() => { scroller.dispatchEvent(new Event('scroll')); });
    expect(pill()?.getAttribute('data-state')).toBe('open');
  });

  it('scrolls to the bottom smoothly on click, and instantly under reduced motion', () => {
    const { scroller, unmount } = mount({ top: 100, height: 1000, client: 400 });
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
    fireEvent.click(pill()!);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    unmount();
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const again = mount({ top: 100, height: 1000, client: 400 });
    const scrollTo2 = vi.fn();
    again.scroller.scrollTo = scrollTo2 as unknown as typeof again.scroller.scrollTo;
    fireEvent.click(pill()!);
    expect(scrollTo2).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
  });
});
