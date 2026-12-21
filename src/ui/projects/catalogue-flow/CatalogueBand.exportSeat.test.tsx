// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand, type CatalogueBandHandlers } from './CatalogueBand';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';
import { EXPORT_HELD_SETTLE_MS } from './exportHeldUnderPointer';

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
