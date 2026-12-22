// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand, catalogueBatchFromModel, type CatalogueBandHandlers } from './CatalogueBand';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';
import { PRIMARY } from '@/ui/projects/projectButtonStyles';
import { NotLookedAfter, RunSummary, type RunDetailsInput } from './RunDetails';

afterEach(cleanup);

const base: CatalogueStageInputs = {
  photoCount: 14, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const ready: ProjectWaiting = { label: '8 ready to keep', destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const live: ProjectWaiting = { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } };
const checks: ProjectWaiting = { label: '3 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } };
const fresh: ProjectWaiting = { label: '3 photos waiting to try “White”',
  destination: { kind: 'new-photos', methodId: 'look', photoIds: ['a', 'b', 'c'], signature: 's', arrivals: false } };
const BUSY = 'Unavailable while another action finishes';
const current = { when: 'Just now', summary: 'ZIP sent to Downloads · 8 photos', changed: 0 };

function handlers(): { [K in keyof CatalogueBandHandlers]: ReturnType<typeof vi.fn> } {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onDismissNewPhotos: vi.fn(), onKeepReady: vi.fn() };
}

describe('CatalogueBand: energy', () => {
  const dot = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-catalogue-band-dot]')!;

  it('turns the dot into the energy mark while a run works, filling with its share', () => {
    const { container } = render(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...live, progress: 0.5 } })} details={{}} handlers={handlers()} />);
    expect(dot(container).dataset.catalogueBandDot).toBe('work');
    const mark = dot(container).querySelector<HTMLElement>('.energy-mark')!;
    expect(mark.dataset.energyProgress).toBe('known');
    expect(mark.style.getPropertyValue('--energy-arc')).toBe('0.5');
  });

  it('draws the rest dot as a status glyph, grey where it used to be accent, and keeps import and attention colours', () => {
    const tone = (inputs: Partial<CatalogueStageInputs>) => {
      const { container, unmount } = render(<CatalogueBand model={catalogueStage({ ...base, ...inputs })} details={{}} handlers={handlers()} />);
      const className = dot(container).dataset.tone!;
      expect(container.querySelector('.energy-mark')).toBeNull();
      unmount();
      return className;
    };
    expect(tone({ waiting: ready })).toBe('quiet');
    expect(tone({ firstRun: true })).toBe('quiet');
    expect(tone({ importing: { label: 'Adding 3 of 14…', stopping: false } })).toBe('active');
    expect(tone({ waiting: checks })).toBe('attention');
  });
});

it('shows no band beside the suggested look, which speaks for itself', () => {
  render(<CatalogueBand model={catalogueStage({ ...base, proposal: 'showing' })} details={{}} handlers={handlers()} />);
  expect(document.querySelector('[data-catalogue-band]')).toBeNull();
});

describe('CatalogueBand: one band, one primary, the old strips’ handlers', () => {
  const cases: [string, Partial<CatalogueStageInputs>, keyof CatalogueBandHandlers][] = [
    ['importing', { importing: { label: 'Adding 3 of 14…', stopping: false, stopTitle: 'Stop adding files' } }, 'onStopImport'],
    ['live run', { waiting: live }, 'onOpenWaiting'],
    ['ready unkept', { waiting: { ...ready, readyCount: 8 } }, 'onKeepReady'],
    ['needs a check', { waiting: checks, withLook: 8 }, 'onOpenWaiting'],
    ['new photos', { waiting: fresh }, 'onOpenWaiting'],
    ['all settled and not exported', { withLook: 11 }, 'onExport'],
    ['exported with changes since', { withLook: 11, delivery: { ...current, changed: 3 } }, 'onExportChanged'],
    ['exported and current', { withLook: 11, delivery: current }, 'onExport'],
    ['exporting', { exportRun: { pending: true, stopping: false, label: '3 of 8 photos processed', problem: false } }, 'onStopExport'],
  ];
  it.each(cases)('%s', (_name, patch, handler) => {
    const spy = handlers();
    const model = catalogueStage({ ...base, ...patch });
    render(<CatalogueBand model={model} details={{}} handlers={spy} />);
    expect(document.querySelectorAll('[data-catalogue-band]')).toHaveLength(1);
    const primaries = document.querySelectorAll('[data-catalogue-band-primary]');
    expect(primaries).toHaveLength(1);
    fireEvent.click(primaries[0]!);
    expect(spy[handler]).toHaveBeenCalledTimes(1);
    for (const [name, fn] of Object.entries(spy)) if (name !== handler) expect(fn).not.toHaveBeenCalled();
    const band = screen.getByRole('region', { name: new RegExp(`^${COPY.region}: `) });
    expect(band.textContent).toContain(model.headline);
    // cat1-rungrid hands focus to the band after Apply Look closes the dialog.
    expect(band.matches('[data-project-method-band][tabindex="-1"]')).toBe(true);
  });

  it('leaves Review off the band once results are on the grid: Full Review is in Details', async () => {
    const spy = handlers();
    render(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 } })}
      details={{ 'full-review': <p>Full Review…</p> }} handlers={spy} />);
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(within(panel).getByText('Full Review…')).toBeTruthy();
  });

  it('leads Details with what the run did and what is not looked after, above Full Review, and Keep stays on the band', async () => {
    const details: RunDetailsInput = { photos: 14, ready: 8, measured: null, needYou: 3, kept: 0, decided: 0, leftAlone: 3, results: 11, evidence: [] };
    render(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 }, needYou: 3, runSummary: true })} handlers={handlers()}
      details={{ 'this-run': <RunSummary input={details} />, 'not-looked-after': <NotLookedAfter input={details} />, 'full-review': <p>Full Review…</p> }} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect([...panel.querySelectorAll<HTMLElement>('[data-catalogue-band-detail]')].map(row => row.dataset.catalogueBandDetail))
      .toEqual(['this-run', 'not-looked-after', 'full-review']);
    expect(within(panel).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([COPY.runSection, COPY.notLookedAfterSection]);
    expect(within(panel).getByText('14 photos · 8 ready · 3 need you · 3 left as they were')).toBeTruthy();
    // No stored rows: nothing is said about where the results were made.
    expect(panel.textContent).not.toContain('Nothing was sent');
    await userEvent.tab();
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Show' }));
    expect(document.querySelector('[data-catalogue-band-primary="keep-ready"]')?.textContent).toBe(COPY.keepReady(8));
  });

  it('names neither run section in Details until the page says the run has results', async () => {
    const details: RunDetailsInput = { photos: 14, ready: 8, measured: null, needYou: 3, kept: 0, decided: 0, leftAlone: 3, results: 11, evidence: [] };
    render(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 }, needYou: 3 })} handlers={handlers()}
      details={{ 'this-run': <RunSummary input={details} />, 'not-looked-after': <NotLookedAfter input={details} />, 'full-review': <p>Full Review…</p> }} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(panel.querySelectorAll('[data-catalogue-band-detail]')).toHaveLength(1);
    expect(within(panel).queryByRole('heading')).toBeNull();
  });

  it('counts drafts and measured on the band and offers no Keep while nothing is measured', () => {
    const run = { ready: 8, held: 3, stopping: false };
    const view = render(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 }, needYou: 3, run: { ...run, measured: 5 } })}
      details={{}} handlers={handlers()} />);
    expect(screen.getByRole('region', { name: `${COPY.region}: 8 drafts · 5 measured at full size · 3 need you · ${COPY.nothingChangedYet}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.keepReady(5) })).toBeTruthy();
    view.rerender(<CatalogueBand model={catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 }, needYou: 3, run: { ...run, measured: 0 } })}
      details={{}} handlers={handlers()} />);
    expect(document.querySelector('[data-catalogue-band-primary]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Keep/ })).toBeNull();
  });

  it('says how many are left alone on the line beside an export', () => {
    render(<CatalogueBand model={catalogueStage({ ...base, withLook: 11, leftAlone: 3 })} details={{}} handlers={handlers()} />);
    expect(screen.getByRole('region', { name: `${COPY.region}: ${COPY.settled(11)} · 3 left as they were` })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.exportPhotos })).toBeTruthy();
  });

  it('renders nothing for an empty project with nothing to report', () => {
    render(<CatalogueBand model={catalogueStage({ ...base, photoCount: 0 })} details={{}} handlers={handlers()} />);
    expect(document.querySelector('[data-catalogue-band]')).toBeNull();
  });

  it('blocks export actions while the page is busy, but never Stop', () => {
    const { rerender } = render(<CatalogueBand model={catalogueStage({ ...base, withLook: 3 })} details={{}} primaryDisabledReason={BUSY} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: `${COPY.exportPhotos} — ${BUSY}` }).getAttribute('aria-disabled')).toBe('true');
    rerender(<CatalogueBand model={catalogueStage({ ...base, exportRun: { pending: true, stopping: false, label: 'x', problem: false } })}
      details={{}} primaryDisabledReason={BUSY} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: COPY.stopExport }).hasAttribute('aria-disabled')).toBe(false);
  });

  it('names the reason on the held export button and leaves a live one plain', () => {
    const view = render(<CatalogueBand model={catalogueStage({ ...base, withLook: 3 })} details={{}} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: COPY.exportPhotos })).toBeTruthy();
    view.rerender(<CatalogueBand model={catalogueStage({ ...base, withLook: 3 })} details={{}} primaryDisabledReason={BUSY} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: `${COPY.exportPhotos} — ${BUSY}` }).getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps import refusals and the export receipt in Details', async () => {
    const model = catalogueStage({ ...base, withLook: 8, delivery: current, importResult: { needsLook: true },
      exportRun: { pending: false, stopping: false, label: 'ok', problem: false } });
    render(<CatalogueBand model={model} handlers={handlers()} details={{
      import: <p>2 files were skipped</p>, 'export-run': <p>Saved 8 photos</p>, delivery: <p>Last export receipt</p>,
    }} />);
    expect(screen.queryByText('2 files were skipped')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(within(panel).getByText('2 files were skipped')).toBeTruthy();
    expect(within(panel).getByText('Saved 8 photos')).toBeTruthy();
    expect(within(panel).getByText('Last export receipt')).toBeTruthy();
  });

  it.each([[true, 'bg-warn'], [false, 'bg-success']])('marks the export row in Details by how it went (problem %s)', async (problem, tone) => {
    const model = catalogueStage({ ...base, withLook: 8, exportRun: { pending: false, stopping: false, label: 'line', problem } });
    render(<CatalogueBand model={model} handlers={handlers()} details={{ 'export-run': <p>Export result</p> }} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(panel.querySelector('[data-detail-dot="export-run"]')?.className).toContain(tone);
  });

  it('shows no Details button when there is nothing behind it', () => {
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} />);
    expect(screen.queryByRole('button', { name: COPY.detailsLabel })).toBeNull();
  });

  it('offers Looks… as the filled band step in the no-look stage and runs the page’s Looks handler', async () => {
    const onOpenLooks = vi.fn();
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={{ ...handlers(), onOpenLooks }} />);
    const looks = screen.getByRole('button', { name: 'Looks…' });
    expect(looks.getAttribute('data-catalogue-band-primary')).toBe('open-looks');
    expect(looks.className).toBe(PRIMARY);
    expect(screen.getByRole('region', { name: new RegExp(`^${COPY.region}: `) }).textContent)
      .toContain(`${COPY.noLookYet} · ${COPY.noLookDetail}`);
    await userEvent.click(looks);
    expect(onOpenLooks).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: COPY.detailsLabel })).toBeNull();
  });

  it('shows no Details button when every section the stage names is empty', () => {
    const model = catalogueStage({ ...base, withLook: 8, delivery: current, importResult: { needsLook: true } });
    expect(model.details.length).toBeGreaterThan(0);
    render(<CatalogueBand model={model} details={{ import: null, delivery: null }} handlers={handlers()} />);
    expect(screen.queryByRole('button', { name: COPY.detailsLabel })).toBeNull();
  });

  it('lays Details out as one list of equal rows, each with its own body', async () => {
    const model = catalogueStage({ ...base, withLook: 8, delivery: current, importResult: { needsLook: true } });
    render(<CatalogueBand model={model} handlers={handlers()} details={{ import: <p>a</p>, delivery: <p>b</p> }} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(panel.className).toContain('w-[min(460px');
    const rows = panel.querySelectorAll('[data-catalogue-band-detail]');
    expect(rows).toHaveLength(2);
    for (const row of rows) { expect(row.className).toContain('px-3 py-2'); expect(row.querySelector('[data-detail-body]')).not.toBeNull(); }
  });

  it('keeps the new-photos dismiss beside the primary', () => {
    const spy = handlers();
    render(<CatalogueBand model={catalogueStage({ ...base, waiting: fresh })} details={{}} handlers={spy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss photos to try reminder' }));
    expect(spy.onDismissNewPhotos).toHaveBeenCalledTimes(1);
  });
});

describe('CatalogueBand: Keep All Ready and checks on the page', () => {
  const readyRun: ProjectWaiting = { ...ready, readyCount: 8 };
  function keepHandlers() { return { ...handlers(), onKeepReady: vi.fn(), onStopKeep: vi.fn() }; }

  it('keeps the ready results from the one primary; Review and the checks wait in Details', () => {
    const spy = keepHandlers();
    render(<CatalogueBand model={catalogueStage({ ...base, waiting: readyRun, secondaryWaiting: checks, needYou: 3 })}
      details={{ 'full-review': <p>Full Review…</p>, 'secondary-waiting': <p>{checks.label}</p> }} handlers={spy} />);
    expect(document.querySelectorAll('[data-catalogue-band-primary]')).toHaveLength(1);
    const keep = screen.getByRole('button', { name: COPY.keepReady(8) });
    fireEvent.click(keep);
    expect(spy.onKeepReady).toHaveBeenCalledWith('run', keep, 8);
    expect(spy.onOpenWaiting).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.detailsLabel })).toBeTruthy();
    expect(screen.getByRole('region', { name: `${COPY.region}: ${COPY.results(8, 3)} · ${COPY.nothingChangedYet}` })).toBeTruthy();
  });

  it('shows the running Keep with its Stop, and follows the page’s busy state', () => {
    const spy = keepHandlers();
    const view = render(<CatalogueBand model={catalogueStage({ ...base, waiting: readyRun, canKeepReady: true, keeping: { done: 2, total: 8, stopping: false } })} details={{}} handlers={spy} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.stopKeep }));
    expect(spy.onStopKeep).toHaveBeenCalledTimes(1);
    view.rerender(<CatalogueBand model={catalogueStage({ ...base, waiting: readyRun, canKeepReady: true })} details={{}} handlers={spy} primaryDisabledReason={BUSY} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: `${COPY.keepReady(8)} — ${BUSY}` }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('CatalogueBand: batch track', () => {
  const importing = (done: number, total: number): CatalogueStageInputs => ({ ...base, importing: { label: `Adding ${done} of ${total}…`, stopping: false, stopTitle: 'Stop' } });
  const segs = (container: HTMLElement, state: string) => container.querySelectorAll(`[data-segment="${state}"]`).length;

  it('reads the count the words already carry', () => {
    expect(catalogueBatchFromModel(catalogueStage(importing(3, 14)))).toEqual({ done: 3, total: 14 });
    expect(catalogueBatchFromModel(catalogueStage({ ...base, waiting: live }))).toEqual({ done: 3, total: 11 });
    // The words group the thousands; the track still draws the whole count.
    expect(catalogueBatchFromModel(catalogueStage(importing(1200, 12_000)))).toEqual({ done: 1200, total: 12_000 });
    expect(catalogueBatchFromModel(catalogueStage({ ...base, waiting: ready }))).toBeNull();
  });

  it('draws one segment per photo up to 16: finished filled, one live, the rest empty, and no second count', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(importing(5, 12))} details={{}} handlers={handlers()} />);
    expect(container.querySelector('[data-catalogue-band-batch]')!.getAttribute('data-catalogue-band-batch')).toBe('segments');
    expect(segs(container, 'done')).toBe(5);
    expect(segs(container, 'live')).toBe(1);
    expect(segs(container, 'todo')).toBe(6);
    expect(container.querySelector('[data-catalogue-band-count]')).toBeNull();
    expect(container.querySelector('[data-catalogue-band-track]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('marks failed photos warn when the page names them', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(importing(5, 10))} details={{}} batch={{ done: 5, total: 10, failedAt: [1, 3] }} handlers={handlers()} />);
    expect(segs(container, 'failed')).toBe(2);
    expect(segs(container, 'done')).toBe(3);
  });

  it('switches to one bar with a 1px gap every 10% past 16 photos', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(importing(30, 120))} details={{}} handlers={handlers()} />);
    expect(container.querySelector('[data-catalogue-band-batch]')!.getAttribute('data-catalogue-band-batch')).toBe('bar');
    expect(container.querySelectorAll('mask [data-tick]')).toHaveLength(9);
    expect(container.querySelectorAll('[data-segment="todo"]')).toHaveLength(0);
  });

  it('takes the row own tone: accent for import and export, the Ask hue for prepare and keep', () => {
    const fillOf = (inputs: Partial<CatalogueStageInputs>) => {
      const { container, unmount } = render(<CatalogueBand model={catalogueStage({ ...base, ...inputs })} details={{}} handlers={handlers()} />);
      const value = container.querySelector<SVGElement>('[data-segment="done"]')!.style.fill;
      unmount();
      return value;
    };
    expect(fillOf({ importing: { label: 'Adding 3 of 10…', stopping: false } })).toBe('var(--accent)');
    // A live look run draws its own split bar (CatalogueBand.run.test.tsx); a Keep still takes the Ask hue.
    expect(fillOf({ waiting: { ...ready, readyCount: 8 }, keeping: { done: 3, total: 8, stopping: false } })).toBe('var(--ask)');
  });

  it('draws no track without a count, or at rest', () => {
    const { container } = render(<CatalogueBand model={catalogueStage({ ...base, waiting: ready })} details={{}} handlers={handlers()} />);
    expect(container.querySelector('[data-catalogue-band-track]')).toBeNull();
  });

  it('sweeps once when the batch reaches its last photo, then settles and leaves', () => {
    vi.useFakeTimers();
    try {
      const view = render(<CatalogueBand model={catalogueStage(importing(13, 14))} details={{}} handlers={handlers()} />);
      expect(view.container.querySelector('[data-catalogue-band-sweep]')).toBeNull();
      view.rerender(<CatalogueBand model={catalogueStage({ ...base, withLook: 3 })} details={{}} handlers={handlers()} />);
      expect(view.container.querySelector('[data-catalogue-band-track="done"]')).not.toBeNull();
      expect(view.container.querySelectorAll('[data-segment="done"]')).toHaveLength(14);
      expect(view.container.querySelectorAll('[data-catalogue-band-sweep]')).toHaveLength(1);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(view.container.querySelector('[data-catalogue-band-track]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('does not sweep a batch that was stopped early, or under reduced motion', () => {
    const early = render(<CatalogueBand model={catalogueStage(importing(4, 14))} details={{}} handlers={handlers()} />);
    early.rerender(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} />);
    expect(early.container.querySelector('[data-catalogue-band-track]')).toBeNull();
    early.unmount();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const still = render(<CatalogueBand model={catalogueStage(importing(13, 14))} details={{}} handlers={handlers()} />);
      expect(still.container.querySelector('animate')).toBeNull();
      still.rerender(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} />);
      expect(still.container.querySelector('[data-catalogue-band-track]')).toBeNull();
    } finally { window.matchMedia = original; }
  });

  it('shimmers the live segment only while motion is allowed', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(importing(2, 6))} details={{}} handlers={handlers()} />);
    expect(container.querySelectorAll('animate')).toHaveLength(1);
  });

  it('keeps the dot a check at rest once everything is finished, and an alert when it needs a look', () => {
    const glyph = (inputs: Partial<CatalogueStageInputs>) => {
      const { container, unmount } = render(<CatalogueBand model={catalogueStage({ ...base, ...inputs })} details={{}} handlers={handlers()} />);
      const value = container.querySelector<HTMLElement>('[data-catalogue-band-dot]')!.dataset.glyph;
      unmount();
      return value;
    };
    expect(glyph({ withLook: 11 })).toBe('check');
    expect(glyph({ waiting: checks, withLook: 8 })).toBe('alert');
    expect(glyph({ waiting: ready })).toBe('dot');
  });
});

describe('CatalogueBand: Details keeps its seat', () => {
  // A press aimed at Details must not land on what the stage put in its place: Details is always the band's last control,
  // whether the stage before it offers Keep and Before or a one-click export with its settings.
  const last = () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-catalogue-band] button')];
    return buttons.at(-1);
  };
  it('stays the last control from Keep to the one-click export', () => {
    const readyWithCount = { ...ready, readyCount: 6 };
    const details = { 'full-review': <span />, 'this-run': <span />, 'not-looked-after': <span /> };
    const { rerender } = render(<CatalogueBand model={catalogueStage({ ...base, waiting: readyWithCount, withLook: 0 })} details={details}
      handlers={handlers()} />);
    expect(document.querySelector('[data-catalogue-band-primary="keep-ready"]')).not.toBeNull();
    expect(last()?.dataset.catalogueBandDetails).toBe('true');
    rerender(<CatalogueBand model={catalogueStage({ ...base, withLook: 6, runSummary: true })} details={details}
      quickExport={{ count: 6, summary: 'JPEG, full size, as a ZIP' }} handlers={{ ...handlers(), onQuickExport: vi.fn() }} />);
    expect(document.querySelector('[data-catalogue-band-quick-export]')).not.toBeNull();
    expect(last()?.dataset.catalogueBandDetails).toBe('true');
  });
});

it('words its untouched photos as "left as they were"', () => {
  expect(COPY.exportProblem).toBe('The last export needs a look');
  expect(COPY.leftAlone(3)).toBe('3 left as they were');
  expect(COPY.leftAloneExported(3, true)).toBe('3 left as they were, exported as originals');
  expect(COPY.leftAloneExported(1, false)).toBe('1 left as they were, exported without the look');
});
