// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { PROJECT_METHOD_RUNNING_COPY as RUN_COPY } from '@/ui/projects/project-methods-lazy/projectMethodRunningCopy';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand, type CatalogueBandHandlers } from './CatalogueBand';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, RUNNING_STALL_MS, type CatalogueStageInputs } from './catalogueStage';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const base: CatalogueStageInputs = {
  photoCount: 120, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const live = (done: number, total = 120): ProjectWaiting => ({ label: `Preparing ${done} of ${total}…`, progress: done / total,
  destination: { kind: 'review', jobId: 'run-1', section: 'progress' } });
const model = (done: number, ready: number, held: number, stopping = false) =>
  catalogueStage({ ...base, waiting: live(done), run: { ready, held, stopping, done, total: 120 } });

function handlers(extra: Partial<CatalogueBandHandlers> = {}): CatalogueBandHandlers {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(), onExportChanged: vi.fn(),
    onDismissNewPhotos: vi.fn(), ...extra };
}
const grow = (container: HTMLElement) => Object.fromEntries([...container.querySelectorAll<HTMLElement>('[data-split-part]')]
  .map(part => [part.dataset.splitPart, Number(part.style.flexGrow)]));

describe('CatalogueBand: the running screen', () => {
  it('counts in words, draws the ready / need-you split in place of the plain track, and lights the mark', () => {
    const { container } = render(<CatalogueBand model={model(40, 31, 6)} details={{}} handlers={handlers({ onStopRun: vi.fn() })} />);
    expect(screen.getByText(COPY.runCount(40, 120))).toBeTruthy();
    expect(screen.getByText(/31 ready · 6 need you/u, { selector: 'p > span' })).toBeTruthy();
    expect(grow(container)).toEqual({ ready: 31, held: 6, settled: 3, todo: 80 });
    expect(container.querySelector('[data-catalogue-band-split]')!.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[data-catalogue-band-track]')).toBeNull();
    expect(container.querySelector('[data-catalogue-band-dot="work"] .energy-mark')).not.toBeNull();
  });

  it('stops the run from the band and never opens Review', () => {
    const spy = handlers({ onStopRun: vi.fn() });
    const { container } = render(<CatalogueBand model={model(40, 31, 6)} details={{}} handlers={spy} />);
    const stop = screen.getByRole('button', { name: COPY.stopRun });
    expect(stop.getAttribute('data-catalogue-band-primary')).toBe('stop');
    expect(container.querySelector('[data-project-method-review-open]')).toBeNull();
    fireEvent.click(stop);
    expect(spy.onStopRun).toHaveBeenCalledWith('run-1', stop);
    expect(spy.onOpenWaiting).not.toHaveBeenCalled();
  });

  it('refuses a second Stop once the stop was asked for, and leaves the keyboard on it', () => {
    const spy = handlers({ onStopRun: vi.fn() });
    const { rerender } = render(<CatalogueBand model={model(40, 31, 6)} details={{}} handlers={spy} />);
    const stop = screen.getByRole('button', { name: COPY.stopRun });
    stop.focus();
    rerender(<CatalogueBand model={model(40, 31, 6, true)} details={{}} handlers={spy} />);
    expect(within(document.querySelector<HTMLElement>('[data-catalogue-band]')!).getByText(COPY.stoppingRun)).toBeTruthy();
    expect(stop.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(stop);
    fireEvent.click(stop);
    expect(spy.onStopRun).not.toHaveBeenCalled();
  });

  it('speaks a run that starts while no band is shown, from the region that was already there', () => {
    const idle = catalogueStage({ ...base, photoCount: 0 });
    const { rerender } = render(<CatalogueBand model={idle} details={{}} handlers={handlers({ onStopRun: vi.fn() })} />);
    expect(document.querySelector('[data-catalogue-band]')).toBeNull();
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    const running = model(40, 31, 6);
    rerender(<CatalogueBand model={running} details={{}} handlers={handlers({ onStopRun: vi.fn() })} />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toContain(running.headline);
  });

  it('keeps the old View button on a page that wires no stop', () => {
    const spy = handlers();
    render(<CatalogueBand model={model(40, 31, 6)} details={{}} handlers={spy} />);
    expect(screen.queryByRole('button', { name: COPY.stopRun })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_CARD_COPY.viewWaiting }));
    expect(spy.onOpenWaiting).toHaveBeenCalledWith(live(40).destination, expect.anything());
  });

  it('puts the run body the page hands over behind Details', () => {
    render(<CatalogueBand model={model(40, 31, 6)} details={{ run: <p>Why photos need a check so far</p> }} handlers={handlers({ onStopRun: vi.fn() })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    expect(document.querySelector('[data-catalogue-band-detail="run"]')!.textContent).toBe('Why photos need a check so far');
  });

  it('leaves the pace slot empty until there is a number, then shows the pace; never the estimating sentence', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const props = { details: {}, handlers: handlers({ onStopRun: vi.fn() }) };
    const { container, rerender } = render(<CatalogueBand model={model(10, 8, 1)} {...props} />);
    const pace = () => container.querySelector('[data-catalogue-band-pace]');
    expect(pace()).toBeNull();
    for (const [at, done] of [[1_000, 11], [1_200, 12], [1_400, 13]] as const) {
      vi.setSystemTime(at);
      rerender(<CatalogueBand model={model(done, 8, 1)} {...props} />);
      expect(pace()).toBeNull();
    }
    expect(screen.queryByText(RUN_COPY.estimating)).toBeNull();
    vi.setSystemTime(1_600);
    rerender(<CatalogueBand model={model(14, 8, 1)} {...props} />);
    // 200 ms a photo: 300 a minute, 106 left take about 21 s.
    expect(pace()!.textContent).toBe(RUN_COPY.pace(300, 21.2));
    act(() => { vi.advanceTimersByTime(RUNNING_STALL_MS); });
    expect(pace()!.textContent).toContain(RUN_COPY.stillOnNext);
  });

  it('says the run is starting before the first photo, and drops the pace when the run is no longer live', () => {
    const props = { details: {}, handlers: handlers({ onStopRun: vi.fn() }) };
    const { container, rerender } = render(<CatalogueBand model={model(0, 0, 0)} {...props} />);
    expect(container.querySelector('[data-catalogue-band-pace]')!.textContent).toBe(RUN_COPY.starting);
    rerender(<CatalogueBand model={catalogueStage({ ...base, withLook: 3 })} {...props} />);
    expect(container.querySelector('[data-catalogue-band-pace]')).toBeNull();
    expect(container.querySelector('[data-catalogue-band-split]')).toBeNull();
  });

  it('jumps the split under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    const { container } = render(<CatalogueBand model={model(40, 31, 6)} details={{}} handlers={handlers({ onStopRun: vi.fn() })} />);
    expect([...container.querySelectorAll<HTMLElement>('[data-split-part]')].every(part => part.style.transition === 'none')).toBe(true);
    expect(grow(container)).toEqual({ ready: 31, held: 6, settled: 3, todo: 80 });
  });

  it('shows a quiet Pause button beside Stop when onPauseRun is wired and refuses it as Pausing… while pending', () => {
    const onPauseRun = vi.fn();
    const { rerender } = render(
      <CatalogueBand model={model(40, 31, 6)} details={{}} handlers={handlers({ onStopRun: vi.fn(), onPauseRun })} />,
    );
    const pause = screen.getByRole<HTMLButtonElement>('button', { name: COPY.pauseRun });
    expect(pause.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(pause);
    expect(onPauseRun).toHaveBeenCalledWith('run-1', pause);

    const pausingModel = catalogueStage({ ...base, waiting: live(40), run: { ready: 31, held: 6, stopping: false, pausing: true, done: 40, total: 120 } });
    rerender(<CatalogueBand model={pausingModel} details={{}} handlers={handlers({ onStopRun: vi.fn(), onPauseRun })} />);
    const pausing = document.querySelector<HTMLButtonElement>('[data-catalogue-band-pause-run]')!;
    expect(pausing.textContent).toBe(COPY.pausingRun);
    expect(pausing.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(pausing);
    expect(onPauseRun).toHaveBeenCalledTimes(1);
  });
});
