// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { ProjectStatusBand, type ProjectStatusBandHandlers } from './ProjectStatusBand';
import { PROJECT_STATUS_BAND_COPY as COPY } from './projectStatusBandCopy';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

afterEach(cleanup);

const base: CatalogueStageInputs = {
  photoCount: 14, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, keptCount: 11, delivery: null, canChooseLook: true,
};
const current = { when: 'Just now', summary: 'ZIP sent to Downloads · 8 photos', changed: 0 };
const quick = { count: 12, summary: 'JPEG, full size, as a ZIP' };

function handlers(): { [K in keyof ProjectStatusBandHandlers]-?: ReturnType<typeof vi.fn> } {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onShowTodo: vi.fn(), onRetryExport: vi.fn(), onDismissNewPhotos: vi.fn(), onKeepReady: vi.fn(), onStopKeep: vi.fn(),
    onShowProposal: vi.fn(), onOpenLooks: vi.fn(), onQuickExport: vi.fn(), onPauseRun: vi.fn(), onStopRun: vi.fn(), onLookThrough: vi.fn() };
}

describe('ProjectStatusBand: export where the work ends', () => {
  it.each([
    ['all settled and not exported', {}, COPY.exportNow(12), 'onExport'],
    ['exported and current', { delivery: current }, COPY.exportAgainNow, 'onExport'],
    ['exported with changes since', { delivery: { ...current, changed: 3 } }, COPY.exportChangedNow(3), 'onExportChanged'],
  ] as const)('%s: one click exports with the remembered settings; Change… opens the dialog', (_name, patch, label, dialog) => {
    const spy = handlers();
    const delivery = (patch as { delivery?: { changed: number } }).delivery;
    const count = delivery?.changed ? delivery.changed : quick.count;
    render(<ProjectStatusBand model={catalogueStage({ ...base, ...patch })} details={{}} quickExport={{ ...quick, count }} handlers={spy} />);
    const button = screen.getByRole('button', { name: COPY.exportNowLabel(label, quick.summary) });
    expect(button.textContent).toBe(label);
    expect(document.querySelectorAll('[data-catalogue-band-primary]')).toHaveLength(1);
    expect(screen.getByText(quick.summary).hasAttribute('data-catalogue-band-export-summary')).toBe(true);
    fireEvent.click(button);
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
    expect(spy[dialog]).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.exportChangeLabel }));
    expect(spy[dialog]).toHaveBeenCalledTimes(1);
    expect(spy.onQuickExport).toHaveBeenCalledTimes(1);
  });

  it('gives the one-click export a tooltip only for a held reason, never its own label again', async () => {
    const reason = 'Unavailable while another action finishes';
    const view = render(<ProjectStatusBand model={catalogueStage(base)} details={{}} quickExport={quick} handlers={handlers()} />);
    const quickButton = () => document.querySelector<HTMLButtonElement>('[data-catalogue-band-quick-export]')!;
    fireEvent.focus(quickButton());
    // A tooltip opens a moment after focus; none has by then.
    await new Promise(resolve => { setTimeout(resolve, 50); });
    expect(screen.queryAllByRole('tooltip')).toEqual([]);
    fireEvent.blur(quickButton());
    view.rerender(<ProjectStatusBand model={catalogueStage(base)} details={{}} quickExport={quick} primaryDisabledReason={reason} handlers={handlers()} />);
    fireEvent.focus(quickButton());
    expect((await screen.findAllByRole('tooltip'))[0]!.textContent).toBe(reason);
  });

  it('keeps the dialog button until the remembered settings are read', () => {
    const spy = handlers();
    render(<ProjectStatusBand model={catalogueStage(base)} details={{}} handlers={spy} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.exportPhotos }));
    expect(spy.onExport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: COPY.exportChangeLabel })).toBeNull();
  });

  it('sends a failed export back through the dialog, never one click', () => {
    const spy = handlers();
    render(<ProjectStatusBand model={catalogueStage({ ...base, exportRun: { pending: false, stopping: false, label: '2 failed', problem: true } })}
      details={{}} quickExport={quick} handlers={spy} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.exportPhotos }));
    expect(spy.onExport).toHaveBeenCalledTimes(1);
    expect(spy.onQuickExport).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: COPY.exportChangeLabel })).toBeNull();
  });

  it('offers Export Remaining Photos when retryable photos remain and routes clicks to onRetryExport', () => {
    const spy = handlers();
    const retryModel = catalogueStage({
      ...base,
      exportRun: { pending: false, stopping: false, label: '1 photo to check', problem: true, canRetryRemaining: true },
    });
    const view = render(<ProjectStatusBand model={retryModel} details={{}} quickExport={quick} handlers={spy} />);
    const retryButton = screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.resume });
    expect(retryButton.getAttribute('data-catalogue-band-retry-export')).toBe('true');
    expect(screen.queryByRole('button', { name: COPY.exportChangeLabel })).toBeNull();
    fireEvent.click(retryButton);
    expect(spy.onRetryExport).toHaveBeenCalledTimes(1);
    expect(spy.onExport).not.toHaveBeenCalled();
    expect(spy.onQuickExport).not.toHaveBeenCalled();

    // Without onRetryExport wired, the same button falls back to onExport.
    const { onRetryExport: _omitted, ...withoutRetry } = spy;
    view.rerender(<ProjectStatusBand model={retryModel} details={{}} quickExport={quick} handlers={withoutRetry} />);
    fireEvent.click(screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.resume }));
    expect(spy.onExport).toHaveBeenCalledTimes(1);
  });

  it('offers Export Remaining Photos (not one-click ZIP) after an interrupted export, and treats Skip it as a clean finish', () => {
    const spy = handlers();
    const interruptedModel = catalogueStage({
      ...base,
      delivery: { when: 'Just now', summary: 'Export interrupted · at least 86 of 250 photos saved', changed: null, interrupted: true },
    });
    const view = render(<ProjectStatusBand model={interruptedModel} details={{}} quickExport={quick} handlers={spy} />);
    const resume = screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.resume });
    expect(document.querySelector('[data-catalogue-band-quick-export]')).toBeNull();
    fireEvent.click(resume);
    expect(spy.onRetryExport).toHaveBeenCalledTimes(1);

    const skippedModel = catalogueStage({
      ...base,
      exportRun: { pending: false, stopping: false, label: '155 saved · 95 were already there', problem: false, skippedExisting: 95 },
    });
    view.rerender(<ProjectStatusBand model={skippedModel} details={{}} handlers={spy} />);
    expect(document.querySelector('[data-catalogue-band="delivered"]')?.textContent).toContain('155 saved · 95 were already there');
    expect(screen.queryByText(COPY.exportProblem)).toBeNull();
    expect(screen.queryByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.resume })).toBeNull();
  });

  it('offers no one-click export when nothing would be exported', () => {
    render(<ProjectStatusBand model={catalogueStage(base)} details={{}} quickExport={{ ...quick, count: 0 }} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: COPY.exportPhotos })).toBeTruthy();
  });

  it('follows the page’s busy state for both buttons', () => {
    render(<ProjectStatusBand model={catalogueStage(base)} details={{}} quickExport={quick} primaryDisabledReason="Unavailable while another action finishes" handlers={handlers()} />);
    const reason = ' — Unavailable while another action finishes';
    expect(screen.getByRole('button', { name: COPY.exportNowLabel(COPY.exportNow(12), quick.summary) + reason }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: COPY.exportChangeLabel + reason }).getAttribute('aria-disabled')).toBe('true');
  });

  it('never offers export over a run that is still working', () => {
    const live = { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } } as const;
    render(<ProjectStatusBand model={catalogueStage({ ...base, waiting: live })} details={{}} quickExport={quick} handlers={handlers()} />);
    expect(document.querySelector('[data-catalogue-band-quick-export]')).toBeNull();
  });

  it('offers Show Changed on changed-since-export and toggles to Show All when active', () => {
    const onToggle = vi.fn();
    const changedModel = catalogueStage({ ...base, delivery: { ...current, changed: 2 } });
    const view = render(
      <ProjectStatusBand model={changedModel} details={{}} quickExport={{ ...quick, count: 2 }}
        showChanged={{ active: false, onToggle }} handlers={handlers()} />,
    );
    const showChangedBtn = screen.getByRole('button', { name: COPY.showChanged });
    expect(showChangedBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(showChangedBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);

    view.rerender(
      <ProjectStatusBand model={changedModel} details={{}} quickExport={{ ...quick, count: 2 }}
        showChanged={{ active: true, onToggle }} handlers={handlers()} />,
    );
    const showAllBtn = screen.getByRole('button', { name: COPY.showAll });
    expect(showAllBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(showAllBtn);
    expect(onToggle).toHaveBeenCalledTimes(2);

    // Hidden on other stages (such as delivered / up to date).
    view.rerender(
      <ProjectStatusBand model={catalogueStage({ ...base, delivery: current })} details={{}} quickExport={quick}
        showChanged={{ active: false, onToggle }} handlers={handlers()} />,
    );
    expect(screen.queryByRole('button', { name: COPY.showChanged })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.showAll })).toBeNull();
  });

  it('shows Show Them (toggling to Show All) and Export Photos… without Show Changed when every remaining photo is still to do', () => {
    const spy = handlers();
    const onToggle = vi.fn();
    const todoModel = catalogueStage({ ...base, delivery: { ...current, changed: 19, untouched: 19 } });
    const view = render(
      <ProjectStatusBand model={todoModel} details={{}} quickExport={null}
        showChanged={{ active: false, onToggle }} showingTodo={false} handlers={spy} />,
    );
    expect(screen.getByText('19 photos still to do')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.showChanged })).toBeNull();
    const showThem = screen.getByRole('button', { name: COPY.showThem });
    expect(showThem.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(showThem);
    expect(spy.onShowTodo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: COPY.exportPhotos }));
    expect(spy.onExport).toHaveBeenCalledTimes(1);

    view.rerender(
      <ProjectStatusBand model={todoModel} details={{}} quickExport={null}
        showChanged={{ active: false, onToggle }} showingTodo handlers={spy} />,
    );
    const showAll = screen.getByRole('button', { name: COPY.showAll });
    expect(showAll.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(showAll);
    expect(spy.onShowTodo).toHaveBeenCalledTimes(2);
  });
});

it.each([['export-problem', 'bg-ask'], ['delivered', 'bg-primary']] as const)('marks the export row of Details for the %s stage', (stage, tone) => {
  render(<ProjectStatusBand model={{ ...catalogueStage(base), stage, headline: 'Export', details: ['export-run'] }}
    details={{ 'export-run': <p>Results</p> }} handlers={handlers()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Project status details' }));
  expect(document.querySelector('[data-catalogue-band-detail="export-run"] > span')!.className).toContain(tone);
});
