// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand, type CatalogueBandHandlers } from './CatalogueBand';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { EXPORT_HELD_SETTLE_MS } from './exportHeldUnderPointer';
import { START_HELD_AFTER_STOP_MS } from '@/ui/primitives/startHeldAfterStop';

// The browser look's H3: when Keep ends, Export lands in Keep's seat under a still pointer, so a second click meant
// for Keep would start an export. The band's own stages, in the order a Keep passes through them.

afterEach(() => { cleanup(); vi.useRealTimers(); });

const ready: ProjectWaiting = { label: '5 ready to keep', readyCount: 5, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const base: CatalogueStageInputs = {
  photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const readyBand = { ...base, waiting: ready, run: { ready: 5, held: 0, stopping: false, measured: 5 } };
const keepingBand = { ...base, waiting: ready, keeping: { done: 2, total: 5, stopping: false } };
// On the way out of a Keep the band passes through stages with no export (the look found in the record, no band).
const betweenBand = { ...base, photoCount: 0 };
const keptBand = { ...base, withLook: 5 };
const quick = { count: 6, summary: 'JPEG, full size, as a ZIP' };

function handlers(): { [K in keyof CatalogueBandHandlers]-?: ReturnType<typeof vi.fn> } {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onRetryExport: vi.fn(), onDismissNewPhotos: vi.fn(), onKeepReady: vi.fn(), onStopKeep: vi.fn(),
    onShowProposal: vi.fn(), onOpenLooks: vi.fn(), onQuickExport: vi.fn(), onPauseRun: vi.fn(), onStopRun: vi.fn(), onLookThrough: vi.fn() };
}
const primary = () => document.querySelector<HTMLButtonElement>('[data-catalogue-band-primary]')!;
const seats = () => primary().parentElement!.closest<HTMLElement>('span.flex')!;

function bandThroughKeep(spy: ReturnType<typeof handlers>, pointer: boolean) {
  const view = render(<CatalogueBand model={catalogueStage(readyBand)} details={{}} handlers={spy} />);
  if (pointer) fireEvent.pointerEnter(seats());
  fireEvent.click(primary());
  expect(spy.onKeepReady).toHaveBeenCalledTimes(1);
  view.rerender(<CatalogueBand model={catalogueStage(keepingBand)} details={{}} handlers={spy} />);
  view.rerender(<CatalogueBand model={catalogueStage(betweenBand)} details={{}} handlers={spy} />);
  view.rerender(<CatalogueBand model={catalogueStage(keptBand)} details={{}} quickExport={quick} handlers={spy} />);
  expect(primary().getAttribute('data-catalogue-band-quick-export')).toBe('true');
}

describe('CatalogueBand: Export that arrives in Keep\'s seat', () => {
  it('refuses a click while the pointer that pressed Keep has not left, then exports once it has', () => {
    const spy = handlers();
    bandThroughKeep(spy, true);
    expect(primary().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(primary());
    expect(spy.onQuickExport).not.toHaveBeenCalled();
    fireEvent.pointerLeave(seats());
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });
  it('goes live after a short settle under a still pointer', () => {
    vi.useFakeTimers();
    const spy = handlers();
    bandThroughKeep(spy, true);
    expect(primary().getAttribute('aria-disabled')).toBe('true');
    act(() => { vi.advanceTimersByTime(EXPORT_HELD_SETTLE_MS); });
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });
  it('holds nothing when Keep was pressed without the pointer on the buttons', () => {
    const spy = handlers();
    bandThroughKeep(spy, false);
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });
  it('holds nothing on an Export the person came to with the pointer', () => {
    const spy = handlers();
    render(<CatalogueBand model={catalogueStage(keptBand)} details={{}} quickExport={quick} handlers={spy} />);
    fireEvent.pointerEnter(seats());
    fireEvent.click(primary());
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });
});

describe('CatalogueBand: what arrives where Stop was', () => {
  const exporting = { ...base, withLook: 5, exportRun: { pending: true, stopping: false, label: 'Exporting 2 of 6…', problem: false } };
  const importing = { ...base, withLook: 5, importing: { label: 'Adding 2 of 6…', stopping: false, stopTitle: 'Stop' } };
  const exported = { ...base, withLook: 5, delivery: { when: 'just now', summary: '6 photos', changed: 0 } } as CatalogueStageInputs;
  const partly = { ...base, withLook: 5, exportRun: { pending: false, stopping: false, label: '3 photos not exported.', problem: true, canRetryRemaining: true } };
  const change = () => document.querySelector<HTMLButtonElement>('[data-catalogue-band-export-change]')!;

  it.each([['an export', exporting], ['an import', importing]] as const)('a late Stop after %s starts no export, by pointer or key', (_name, before) => {
    vi.useFakeTimers();
    const spy = handlers();
    const view = render(<CatalogueBand model={catalogueStage(before)} details={{}} handlers={spy} />);
    primary().focus();
    view.rerender(<CatalogueBand model={catalogueStage(exported)} details={{}} quickExport={quick} handlers={spy} />);
    expect(primary().getAttribute('data-catalogue-band-quick-export')).toBe('true');
    fireEvent.click(primary());
    expect(spy.onQuickExport).not.toHaveBeenCalled();
    // The seat Stop had, and the focus it had, go to the control that only opens the dialog.
    expect(document.activeElement).toBe(change());
    expect(primary().compareDocumentPosition(change()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS); });
    fireEvent.click(primary());
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });

  it('keeps Export Remaining Photos out of Stop Export’s seat too', () => {
    vi.useFakeTimers();
    const spy = handlers();
    const view = render(<CatalogueBand model={catalogueStage(exporting)} details={{}} handlers={spy} />);
    view.rerender(<CatalogueBand model={catalogueStage(partly)} details={{}} quickExport={quick} handlers={spy} />);
    fireEvent.click(primary());
    expect(spy.onRetryExport).not.toHaveBeenCalled();
    expect(change().textContent).toBe(COPY.exportPhotos);
    expect(primary().compareDocumentPosition(change()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(change());
    expect(spy.onExport).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS); });
    fireEvent.click(primary());
    expect(spy.onRetryExport).toHaveBeenCalledTimes(1);
  });
});

describe('CatalogueBand: Keep and Stop in one seat', () => {
  // The first photo is ready while the run goes on: the seat turns from Stop Export to Keep.
  const exporting = { ...readyBand, exportRun: { pending: true, stopping: false, label: 'Exporting 2 of 6…', problem: false } };
  it.each([
    ['a late Stop Export keeps nothing', exporting, readyBand, 'onKeepReady'],
    ['a late Stop does not keep the rest', keepingBand, readyBand, 'onKeepReady'],
  ] as const)('%s', (_name, before, after, handler) => {
    vi.useFakeTimers();
    const spy = handlers();
    const view = render(<CatalogueBand model={catalogueStage(before)} details={{}} handlers={spy} />);
    view.rerender(<CatalogueBand model={catalogueStage(after)} details={{}} handlers={spy} />);
    primary().focus();
    act(() => { vi.advanceTimersByTime(100); });
    expect(primary().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(primary());
    expect(spy[handler]).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(primary());
    act(() => { vi.advanceTimersByTime(700); });
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy[handler]).toHaveBeenCalledTimes(1);
  });
  it('a Stop pressed right after Keep stops at once', () => {
    const spy = handlers();
    const view = render(<CatalogueBand model={catalogueStage(readyBand)} details={{}} handlers={spy} />);
    view.rerender(<CatalogueBand model={catalogueStage(keepingBand)} details={{}} handlers={spy} />);
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy.onStopKeep).toHaveBeenCalledTimes(1);
  });
});
