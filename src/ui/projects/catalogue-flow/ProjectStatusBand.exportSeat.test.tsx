// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { ProjectStatusBand, type ProjectStatusBandHandlers } from './ProjectStatusBand';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

// The browser look's H3: when Keep ends, Export lands in Keep's seat under a still pointer, so a second click meant
// for Keep would start an export. The band's own stages, in the order a Keep passes through them.

afterEach(() => { cleanup(); vi.useRealTimers(); });

const ready: ProjectWaiting = { label: '5 ready to keep', readyCount: 5, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const base: CatalogueStageInputs = {
  photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, keptCount: 0, delivery: null, canChooseLook: true,
};
const readyBand = { ...base, waiting: ready, run: { ready: 5, held: 0, stopping: false, measured: 5 } };
const keepingBand = { ...base, waiting: ready, keeping: { done: 2, total: 5, stopping: false } };

function handlers(): { [K in keyof ProjectStatusBandHandlers]-?: ReturnType<typeof vi.fn> } {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onShowTodo: vi.fn(), onRetryExport: vi.fn(), onDismissNewPhotos: vi.fn(), onKeepReady: vi.fn(), onStopKeep: vi.fn(),
    onShowProposal: vi.fn(), onOpenLooks: vi.fn(), onQuickExport: vi.fn(), onPauseRun: vi.fn(), onStopRun: vi.fn(), onLookThrough: vi.fn() };
}
const primary = () => document.querySelector<HTMLButtonElement>('[data-catalogue-band-primary]')!;

describe('ProjectStatusBand: Keep and Stop in one seat', () => {
  // The first photo is ready while the run goes on: the seat turns from Stop Export to Keep.
  const exporting = { ...readyBand, exportRun: { pending: true, stopping: false, label: 'Exporting 2 of 6…', problem: false } };
  it.each([
    ['a late Stop Export keeps nothing', exporting, readyBand, 'onKeepReady'],
    ['a late Stop does not keep the rest', keepingBand, readyBand, 'onKeepReady'],
  ] as const)('%s', (_name, before, after, handler) => {
    vi.useFakeTimers();
    const spy = handlers();
    const view = render(<ProjectStatusBand model={catalogueStage(before)} details={{}} handlers={spy} />);
    view.rerender(<ProjectStatusBand model={catalogueStage(after)} details={{}} handlers={spy} />);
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
    const view = render(<ProjectStatusBand model={catalogueStage(readyBand)} details={{}} handlers={spy} />);
    view.rerender(<ProjectStatusBand model={catalogueStage(keepingBand)} details={{}} handlers={spy} />);
    expect(primary().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(primary());
    expect(spy.onStopKeep).toHaveBeenCalledTimes(1);
  });
});
