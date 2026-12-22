// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIMARY, TINTED } from '@/ui/projects/projectButtonStyles';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand, type CatalogueBandHandlers } from './CatalogueBand';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

afterEach(cleanup);

const ready: ProjectWaiting = { label: '156 ready to keep', readyCount: 156, destination: { kind: 'review', jobId: 'run-7', section: 'ready' } };
const inputs: CatalogueStageInputs = {
  photoCount: 200, importing: null, importResult: null, exportRun: null, waiting: ready, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
  needYou: 8, setAside: 1, lookFirst: true, run: { ready: 155, held: 8, stopping: false, measured: 155 },
};
const BUSY = 'Unavailable while another action finishes';

function handlers() {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onDismissNewPhotos: vi.fn(), onKeepReady: vi.fn(), onLookThrough: vi.fn() } satisfies CatalogueBandHandlers;
}

describe('CatalogueBand: Look Through the Rest after a changed spot check', () => {
  it('fills Look Through the Rest and puts the quieter Keep beside it, each calling its own handler', () => {
    const spy = handlers();
    render(<CatalogueBand model={catalogueStage(inputs)} details={{}} handlers={spy} />);
    const look = screen.getByRole('button', { name: 'Look Through the Rest' });
    const keep = screen.getByRole('button', { name: 'Keep 155' });
    expect(look.dataset.catalogueBandPrimary).toBe('look-through');
    expect(look.className).toBe(PRIMARY);
    expect(keep.className).toBe(TINTED);
    expect(keep.hasAttribute('data-catalogue-band-keep-second')).toBe(true);
    expect(look.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('region').textContent).toContain('155 drafts ready · 1 set aside · 8 need you');

    fireEvent.click(look);
    expect(spy.onLookThrough).toHaveBeenCalledWith('run-7', look);
    expect(spy.onKeepReady).not.toHaveBeenCalled();
    fireEvent.click(keep);
    expect(spy.onKeepReady).toHaveBeenCalledWith('run-7', keep, 155);
    expect(spy.onLookThrough).toHaveBeenCalledTimes(1);
  });

  it('holds both with the page’s reason while it cannot keep', () => {
    const spy = handlers();
    render(<CatalogueBand model={catalogueStage(inputs)} details={{}} primaryDisabledReason={BUSY} handlers={spy} />);
    const look = document.querySelector<HTMLButtonElement>('[data-catalogue-band-primary="look-through"]')!;
    expect(look.getAttribute('aria-disabled')).toBe('true');
    expect(look.getAttribute('aria-label')).toContain(BUSY);
    const keep = document.querySelector<HTMLButtonElement>('[data-catalogue-band-keep-second]')!;
    // The second Keep stays focusable so its tooltip can open; it refuses the click itself.
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    expect(keep.hasAttribute('disabled')).toBe(false);
    expect(keep.getAttribute('aria-label')).toContain(BUSY);
    fireEvent.click(keep);
    expect(spy.onKeepReady).not.toHaveBeenCalled();
  });

  it('shows a tooltip only for the reason a held button gives, never the label again', async () => {
    const view = render(<CatalogueBand model={catalogueStage(inputs)} details={{}} handlers={handlers()} />);
    fireEvent.focus(screen.getByRole('button', { name: 'Keep 155' }));
    // A tooltip opens a moment after focus; none has by then.
    await new Promise(resolve => { setTimeout(resolve, 50); });
    expect(screen.queryAllByRole('tooltip')).toEqual([]);
    fireEvent.blur(screen.getByRole('button', { name: 'Keep 155' }));
    view.rerender(<CatalogueBand model={catalogueStage(inputs)} details={{}} primaryDisabledReason={BUSY} handlers={handlers()} />);
    fireEvent.focus(document.querySelector<HTMLButtonElement>('[data-catalogue-band-keep-second]')!);
    expect((await screen.findAllByRole('tooltip'))[0]!.textContent).toBe(BUSY);
  });

  it('draws one Keep, filled, without the changed spot check', () => {
    render(<CatalogueBand model={catalogueStage({ ...inputs, lookFirst: false })} details={{}} handlers={handlers()} />);
    expect(document.querySelector('[data-catalogue-band-keep-second]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Keep 155' }).className).toBe(PRIMARY);
  });
});

describe('CatalogueBand: the full-size note rides on Keep', () => {
  it('puts "Keep measures each one at full size" in Keep\'s title, off the results line, only when the pass could not load', () => {
    const when = { ...inputs, lookFirst: false, run: { ready: 155, held: 8, stopping: false, checkedWhenKept: true } };
    render(<CatalogueBand model={catalogueStage(when)} details={{}} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: /^Keep \d+$/ }).getAttribute('title')).toBe('Keep measures each one at full size');
    expect(screen.getByRole('region').textContent).not.toContain('Keep measures each one at full size');
    cleanup();
    render(<CatalogueBand model={catalogueStage({ ...when, run: { ready: 155, held: 8, stopping: false } })} details={{}} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: /^Keep \d+$/ }).hasAttribute('title')).toBe(false);
  });
});
