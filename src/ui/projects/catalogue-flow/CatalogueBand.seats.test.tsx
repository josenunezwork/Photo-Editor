// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIMARY } from '@/ui/projects/projectButtonStyles';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_NOTICE_FADE_MS, CATALOGUE_NOTICE_HOLD_MS, CatalogueBand } from './CatalogueBand';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
  else delete (window as { matchMedia?: unknown }).matchMedia;
});

const base: CatalogueStageInputs = {
  photoCount: 14, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 3, delivery: null, canChooseLook: true,
};
const ready: ProjectWaiting = { label: '8 ready to keep', readyCount: 8, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const handlers = () => ({ onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
  onExportChanged: vi.fn(), onDismissNewPhotos: vi.fn() });

/** The band for three kept photos, rendered with the throttled sr-only live region and no below-row seats. */
const BEFORE_SEATS = '<section aria-label="Project status: 3 photos kept, not exported yet" tabindex="-1" class="focus-ring mt-2 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary" data-catalogue-band="settled" data-project-method-band="true">'
  + '<span aria-hidden="true" class="inline-flex shrink-0" data-catalogue-band-dot="true" data-tone="quiet" data-glyph="check"><svg viewBox="0 0 16 16" width="14" height="14" focusable="false">'
  + '<circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></circle>'
  + '<path d="M5.2 8.3l2 2 3.6-4" fill="none" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path></svg></span>'
  + '<p class="min-w-0 truncate flex-1" title="3 photos kept, not exported yet"><span>3 photos kept, not exported yet</span></p>'
  + `<span class="flex shrink-0 items-center gap-1"><button type="button" class="${PRIMARY}" aria-label="Export Photos…" data-catalogue-band-primary="export" data-state="closed">Export Photos…</button></span>`
  + '<span aria-atomic="true" aria-live="polite" class="sr-only" role="status">3 photos kept, not exported yet</span></section>';

describe('CatalogueBand: lines mounted under the row', () => {
  it('puts them inside the band, after the row', () => {
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={<p>A line from away</p>} />);
    const band = screen.getByRole('region');
    const below = band.querySelector<HTMLElement>('[data-catalogue-band-below]')!;
    expect(below.textContent).toBe('A line from away');
    expect(below.parentElement).toBe(band);
    const row = band.firstElementChild!;
    expect(row).not.toBe(below);
    expect(row.querySelector('[data-catalogue-band-primary="export"]')).not.toBeNull();
    expect(row.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lines the seat up with the headline row and lets it arrive', () => {
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={<p>A line from away</p>} />);
    const below = screen.getByRole('region').querySelector<HTMLElement>('[data-catalogue-band-below]')!;
    const classes = below.className.split(' ');
    expect(classes).toContain('pr-1');
    expect(classes).not.toContain('pr-3');
    expect(classes).toContain('mo-reveal');
  });

  it('draws exactly today’s band without them', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} />);
    expect(container.querySelector('section')!.outerHTML).toBe(BEFORE_SEATS);
    cleanup();
    const nulled = render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={null} />);
    expect(nulled.container.querySelector('section')!.outerHTML).toBe(BEFORE_SEATS);
  });
});

describe('CatalogueBand: Details seats', () => {
  const ready8 = { ...base, withLook: 0, waiting: ready, runSummary: true } as const;

  it('heads the spot checks section in its own words', async () => {
    render(<CatalogueBand model={catalogueStage(ready8)} details={{ 'spot-checks': <p>x</p>, away: <p>y</p> }} handlers={handlers()} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(within(panel).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual(['Your spot checks', 'While you were away']);
    expect([...panel.querySelectorAll<HTMLElement>('[data-catalogue-band-detail]')].map(row => row.dataset.catalogueBandDetail))
      .toEqual(['spot-checks', 'away']);
  });

  it('names no such section without its content', async () => {
    render(<CatalogueBand model={catalogueStage(ready8)} details={{ 'full-review': <p>Full Review…</p> }} handlers={handlers()} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(panel.textContent).not.toContain('Your spot checks');
    expect(within(panel).queryByRole('heading')).toBeNull();
  });
});

describe('CatalogueBand: throttled live announcements', () => {
  const runModel = (done: number, total = 300, stopping = false) => catalogueStage({
    ...base,
    photoCount: total,
    withLook: 0,
    waiting: {
      label: `Preparing ${done} of ${total}…`,
      progress: done / total,
      destination: { kind: 'review', jobId: 'run-300', section: 'progress' },
    },
    run: { ready: done, held: 0, stopping, done, total },
  });

  it('throttles a 300-photo Look run from 301 announcements to 5 while visible text ticks every photo', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const visibleUpdates: string[] = [];
    const announcedUpdates: string[] = [];
    const record = (container: HTMLElement) => {
      const visible = container.querySelector('section p')!.textContent ?? '';
      if (visibleUpdates.at(-1) !== visible) visibleUpdates.push(visible);
      const live = screen.getByRole('status').textContent ?? '';
      if (announcedUpdates.at(-1) !== live) announcedUpdates.push(live);
    };

    const props = { details: {}, handlers: { ...handlers(), onStopRun: vi.fn() } };
    const { container, rerender } = render(<CatalogueBand model={runModel(1)} {...props} />);
    expect(container.querySelector('section p')!.hasAttribute('aria-live')).toBe(false);
    record(container);

    for (let done = 2; done <= 300; done += 1) {
      vi.setSystemTime((done - 1) * 10);
      rerender(<CatalogueBand model={runModel(done)} {...props} />);
      record(container);
    }

    vi.setSystemTime(3_000);
    rerender(<CatalogueBand model={catalogueStage({
      ...base,
      photoCount: 300,
      withLook: 0,
      waiting: { label: '300 ready to keep', readyCount: 300, destination: { kind: 'review', jobId: 'run-300', section: 'ready' } },
    })} {...props} />);
    record(container);

    expect(visibleUpdates).toHaveLength(301);
    expect(announcedUpdates).toEqual([
      'Preparing 1 of 300 photos · 1 ready',
      'Preparing 75 of 300 photos · 75 ready',
      'Preparing 150 of 300 photos · 150 ready',
      'Preparing 225 of 300 photos · 225 ready',
      `300 drafts ready · ${COPY.nothingChangedYet}`,
    ]);
    expect(announcedUpdates).toHaveLength(5);
  });

  it('announces stopping immediately without waiting for the throttle window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const props = { details: {}, handlers: { ...handlers(), onStopRun: vi.fn() } };
    const { rerender } = render(<CatalogueBand model={runModel(1)} {...props} />);
    expect(screen.getByRole('status').textContent).toBe('Preparing 1 of 300 photos · 1 ready');

    vi.setSystemTime(200);
    rerender(<CatalogueBand model={runModel(5)} {...props} />);
    expect(screen.getByRole('status').textContent).toBe('Preparing 1 of 300 photos · 1 ready');

    vi.setSystemTime(300);
    rerender(<CatalogueBand model={runModel(5, 300, true)} {...props} />);
    expect(screen.getByRole('status').textContent).toBe(`${COPY.stoppingRun} · 5 ready`);
  });
});

describe('CatalogueBand: inline notice', () => {
  const ready8 = { ...base, withLook: 0, waiting: ready } as const;
  const stubReducedMotion = (reduced: boolean) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: reduced && query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  };

  it('renders the notice inside the status row before Before / Keep / Details, right-aligned, truncated, polite, and reserves no node when empty', () => {
    const { rerender } = render(
      <CatalogueBand
        model={catalogueStage(ready8)}
        before={{ held: false, onHold: vi.fn() }}
        details={{ 'full-review': <p>Full Review…</p> }}
        handlers={handlers()}
        notice="Earlier ratings and flags restored."
        noticeKey={1}
      />,
    );
    const band = screen.getByRole('region');
    const noticeEl = band.querySelector<HTMLElement>('[data-catalogue-band-notice="shown"]')!;
    expect(noticeEl).not.toBeNull();
    expect(noticeEl.textContent).toBe('Earlier ratings and flags restored.');
    expect(noticeEl.getAttribute('aria-live')).toBe('polite');
    expect(noticeEl.getAttribute('aria-atomic')).toBe('true');
    expect(noticeEl.className).toContain('text-secondary');
    expect(noticeEl.className).toContain('truncate');
    expect(noticeEl.className).toContain('text-right');
    expect(noticeEl.className).toContain('min-w-0');
    expect(noticeEl.className).toContain('max-w-[45%]');
    const beforeBtn = band.querySelector<HTMLElement>('[data-catalogue-band-before]')!;
    const keepBtn = band.querySelector<HTMLElement>('[data-catalogue-band-primary="keep-ready"]')!;
    const detailsBtn = band.querySelector<HTMLElement>('[data-catalogue-band-details]')!;
    expect(noticeEl.compareDocumentPosition(beforeBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(noticeEl.compareDocumentPosition(keepBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(noticeEl.compareDocumentPosition(detailsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Single role="status" remains the sr-only band announcer.
    expect(screen.getAllByRole('status')).toHaveLength(1);

    rerender(
      <CatalogueBand
        model={catalogueStage(ready8)}
        before={{ held: false, onHold: vi.fn() }}
        details={{ 'full-review': <p>Full Review…</p> }}
        handlers={handlers()}
        notice={null}
      />,
    );
    expect(band.querySelector('[data-catalogue-band-notice]')).toBeNull();
  });

  it('fades out after 4 seconds, removes itself after the fade, and resets the timer on a new noticeKey with identical text', () => {
    vi.useFakeTimers();
    stubReducedMotion(false);
    const onDone = vi.fn();
    const { rerender } = render(
      <CatalogueBand
        model={catalogueStage(ready8)}
        details={{}}
        handlers={handlers()}
        notice="Earlier ratings and flags restored."
        noticeKey={1}
        onNoticeDone={onDone}
      />,
    );
    act(() => { vi.advanceTimersByTime(CATALOGUE_NOTICE_HOLD_MS - 1); });
    expect(document.querySelector('[data-catalogue-band-notice]')?.getAttribute('data-catalogue-band-notice')).toBe('shown');
    expect(onDone).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    const fading = document.querySelector<HTMLElement>('[data-catalogue-band-notice="fading"]')!;
    expect(fading).not.toBeNull();
    expect(fading.className).toContain('opacity-0');
    expect(onDone).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(CATALOGUE_NOTICE_FADE_MS); });
    expect(document.querySelector('[data-catalogue-band-notice]')).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);

    rerender(
      <CatalogueBand
        model={catalogueStage(ready8)}
        details={{}}
        handlers={handlers()}
        notice="Earlier ratings and flags restored."
        noticeKey={2}
        onNoticeDone={onDone}
      />,
    );
    act(() => { vi.advanceTimersByTime(3000); });
    rerender(
      <CatalogueBand
        model={catalogueStage(ready8)}
        details={{}}
        handlers={handlers()}
        notice="Earlier ratings and flags restored."
        noticeKey={3}
        onNoticeDone={onDone}
      />,
    );
    act(() => { vi.advanceTimersByTime(3000); });
    expect(document.querySelector('[data-catalogue-band-notice]')?.getAttribute('data-catalogue-band-notice')).toBe('shown');
    expect(onDone).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(1000 + CATALOGUE_NOTICE_FADE_MS); });
    expect(document.querySelector('[data-catalogue-band-notice]')).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('removes the notice immediately at 4 seconds with no fade step under prefers-reduced-motion: reduce', () => {
    vi.useFakeTimers();
    stubReducedMotion(true);
    const onDone = vi.fn();
    render(
      <CatalogueBand
        model={catalogueStage(ready8)}
        details={{}}
        handlers={handlers()}
        notice="Earlier ratings and flags restored."
        noticeKey={1}
        onNoticeDone={onDone}
      />,
    );
    act(() => { vi.advanceTimersByTime(CATALOGUE_NOTICE_HOLD_MS - 1); });
    expect(document.querySelector('[data-catalogue-band-notice]')?.getAttribute('data-catalogue-band-notice')).toBe('shown');
    act(() => { vi.advanceTimersByTime(1); });
    expect(document.querySelector('[data-catalogue-band-notice]')).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
