// @vitest-environment jsdom
import { Component, Suspense, type ReactNode } from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { render as renderReact } from '@testing-library/react';
import { retryableSurface, LazySurfaceBoundary, LazySurfaceFailure, SeparateSuspense, SurfaceGroup } from './LazySurfaceBoundary';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { registerRecoveryCheckpointWriter, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';

const render = (node: ReactNode) => {
  const result = renderReact(<TooltipProvider>{node}</TooltipProvider>);
  return { ...result, rerender: (next: ReactNode) => result.rerender(<TooltipProvider>{next}</TooltipProvider>) };
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const failure = () => new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js');

describe('retryable lazy surfaces', () => {
  it('makes exactly one fresh import on click and retains the requested open state', async () => {
    const load = vi.fn().mockRejectedValueOnce(failure()).mockResolvedValue({ default: ({ open }: { open: boolean }) => <p>{open ? 'Open export' : 'Closed export'}</p> });
    const Export = retryableSurface<{ open: boolean; onOpenChange?: (open: boolean) => void }>(load, 'Export');
    const view = () => <><textarea defaultValue="Unsaved" /><Suspense fallback={null}><Export open /></Suspense></>;
    const rendered = render(view());
    const document = screen.getByRole('textbox');
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.message('Export'));
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event('online'));
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: COPY.unsafeReload })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    await screen.findByText('Open export');
    rendered.rerender(view());
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('textbox')).toBe(document);
  });

  it('keeps a closed latched dialog quiet and closes the active failed dialog with Escape', async () => {
    const load = vi.fn().mockRejectedValue(failure());
    const Export = retryableSurface<{ open: boolean; onOpenChange?: (open: boolean) => void }>(load, 'Export');
    const close = vi.fn();
    const view = render(<Suspense fallback={null}><Export open={false} onOpenChange={close} /></Suspense>);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).toBeNull();
    view.rerender(<Suspense fallback={null}><Export open onOpenChange={close} /></Suspense>);
    const dialog = await screen.findByRole('dialog');
    // The dialog listens for Escape from the same effects pass that moves
    // focus into it. Finding the node only proves the commit, and under load
    // the key could be sent before that pass ran; focus arriving proves it did.
    await waitFor(() => expect(dialog.contains(globalThis.document.activeElement)).toBe(true));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(close).toHaveBeenCalledWith(false);
  });

  it('hides a settled import failure until its seat becomes active', () => {
    function Missing(): never { throw failure(); }
    const view = render(<LazySurfaceBoundary visible={false} name="Export"><Missing /></LazySurfaceBoundary>);
    expect(screen.queryByRole('alert')).toBeNull();
    view.rerender(<LazySurfaceBoundary visible name="Export"><Missing /></LazySurfaceBoundary>);
    expect(screen.getByRole('alert').textContent).toBe(COPY.message('Export'));
  });

  it('offers an honest reload after two failures without retrying or reloading automatically', async () => {
    const load = vi.fn().mockRejectedValue(failure());
    const Surface = retryableLazy(load);
    const reload = vi.fn();
    render(<LazySurfaceBoundary name="Export" onRetry={Surface.retry} reload={reload}><Suspense fallback={null}><Surface /></Suspense></LazySurfaceBoundary>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.retry }));
    const button = await screen.findByRole('button', { name: COPY.unsafeReload });
    expect(await screen.findByText(COPY.loss)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(button);
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('keeps Try Again and offline wording across repeated offline retries, then switches to back-online wording on reconnect', async () => {
    let online = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    const load = vi.fn()
      .mockRejectedValueOnce(failure())
      .mockRejectedValueOnce(failure())
      .mockRejectedValueOnce(failure())
      .mockResolvedValue({ default: () => <p>Export ready</p> });
    const Surface = retryableLazy(load);
    const checkpoint = vi.fn().mockResolvedValue({ ok: true, saved: 1, failed: [] });
    const reload = vi.fn();
    const close = vi.fn();
    render(
      <LazySurfaceBoundary name="Export" onRetry={Surface.retry} onClose={close} checkpoint={checkpoint} reload={reload}>
        <Suspense fallback={null}><Surface /></Suspense>
      </LazySurfaceBoundary>,
    );

    expect((await screen.findByRole('alert')).textContent).toBe(COPY.offline('Export'));
    expect(screen.getByRole('button', { name: COPY.retry }).className).toContain('bg-action');
    expect(screen.getByRole('button', { name: COPY.close })).toBeTruthy();

    // Two offline retries must never escalate to Reload to Update or run a recovery checkpoint.
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.offline('Export'));

    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.offline('Export'));
    expect(screen.queryByRole('button', { name: COPY.reloadToUpdate })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.unsafeReload })).toBeNull();
    expect(checkpoint).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // Reconnecting updates the prompt without auto-retrying or pushing a reload.
    online = true;
    fireEvent(window, new Event('online'));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.backOnline('Export'));
    expect(screen.getByRole('button', { name: COPY.retry }).className).toContain('bg-action');
    expect(screen.queryByRole('button', { name: COPY.reloadToUpdate })).toBeNull();
    expect(checkpoint).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(await screen.findByText('Export ready')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps Try Again without calling checkpoint when LazySurfaceFailure receives offerReload while offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const checkpoint = vi.fn().mockResolvedValue({ ok: true, saved: 1, failed: [] });
    const onRetry = vi.fn();
    render(<LazySurfaceFailure name="Ask" offerReload onRetry={onRetry} checkpoint={checkpoint} reload={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toBe(COPY.offline('Ask'));
    expect(screen.getByRole('button', { name: COPY.retry })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.reloadToUpdate })).toBeNull();
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it('keeps a lone Try Again and Close in the quiet fill, and only a Close beside the filled Try Again takes the ghost', () => {
    const { unmount } = render(<LazySurfaceFailure name="Ask" offerReload={false} onRetry={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: COPY.retry }).className).toContain('bg-button-fill');
    expect(screen.getByRole('button', { name: COPY.close }).className).toContain('bg-button-fill');
    expect(screen.getByRole('button', { name: COPY.retry }).className).not.toBe(BUTTON_GHOST_LARGE);
    unmount();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<LazySurfaceFailure name="Ask" offerReload={false} onRetry={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: COPY.retry }).className).toBe(BUTTON_PRIMARY_LARGE);
    expect(screen.getByRole('button', { name: COPY.close }).className).toBe(BUTTON_GHOST_LARGE);
  });

  it('uses typographic apostrophes in lazy surface copy', () => {
    expect(COPY.message('Export')).toContain('Couldn’t');
    expect(COPY.stillFailing('Export')).toContain('couldn’t');
    expect(COPY.offline('Export')).toContain('You’re');
    expect(COPY.backOnline('Export')).toContain('You’re');
  });

  it.each([true, false])('rechecks saved work on click and never reloads a newly failed save, success=%s', async (success) => {
    let settle!: (value: RecoveryCheckpointResult) => void;
    const confirmed = { ok: true, saved: 1, failed: [] };
    const checkpoint = vi.fn().mockResolvedValueOnce(confirmed)
      .mockImplementationOnce(() => new Promise<RecoveryCheckpointResult>((resolve) => { settle = resolve; }));
    const reload = vi.fn();
    function Missing(): never { throw new TypeError('Failed to fetch dynamically imported module: 404 /assets/export-Abcdef12.js'); }
    render(<LazySurfaceBoundary name="Export" checkpoint={checkpoint} reload={reload}><Missing /></LazySurfaceBoundary>);
    expect(screen.getByText(COPY.updated)).toBeTruthy();
    const button = await screen.findByRole('button', { name: COPY.reloadToUpdate });
    expect(screen.getByText(COPY.saved)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(checkpoint).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: COPY.saving }).getAttribute('aria-disabled')).toBe('true');
    settle({ ok: success, saved: success ? 1 : 0, failed: success ? [] : ['Portrait'] });
    if (success) await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    else {
      await screen.findByRole('button', { name: COPY.unsafeReload });
      expect(screen.getByText(COPY.failed(['Portrait']))).toBeTruthy();
      expect(screen.queryByText(COPY.saved)).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    }
  });

  it.each([
    [{ ok: true, saved: 1, failed: [] }, 'reloadToUpdate'],
    [{ ok: false, saved: 0, failed: ['Portrait'] }, 'unsafeReload'],
  ] as const)('cuts a stale download to what happened, what is safe and one reload (%j)', async (result, primaryKey) => {
    function Missing(): never { throw new TypeError('Failed to fetch dynamically imported module: 404 /assets/export-Abcdef12.js'); }
    render(<LazySurfaceBoundary name="Export" checkpoint={vi.fn().mockResolvedValue(result)} reload={vi.fn()} onRetry={() => undefined} onClose={() => undefined}><Missing /></LazySurfaceBoundary>);
    const primary = await screen.findByRole('button', { name: COPY[primaryKey] });
    const frame = screen.getByRole('region', { name: 'Export' });
    expect(frame.querySelectorAll('p')).toHaveLength(2);
    expect(frame.textContent).not.toMatch(/8-bit|precision/u);
    expect(within(frame).getAllByRole('button').map((button) => button.textContent)).toEqual([COPY[primaryKey], COPY.close]);
    expect(primary.className).toContain('bg-action');
    expect(primary.className).toBe(BUTTON_PRIMARY_LARGE);
    expect(within(frame).getByRole('button', { name: COPY.close }).className).toBe(BUTTON_GHOST_LARGE);
  });

  it('uses the mounted canvas writer and awaits even an explicitly accepted unsafe reload', async () => {
    let settle!: (value: RecoveryCheckpointResult) => void;
    const checkpoint = vi.fn().mockResolvedValueOnce({ ok: false, saved: 1, failed: ['Sky'] })
      .mockImplementationOnce(() => new Promise<RecoveryCheckpointResult>((resolve) => { settle = resolve; }));
    const unregister = registerRecoveryCheckpointWriter(checkpoint);
    const reload = vi.fn();
    function Missing(): never { throw new TypeError('Failed to fetch dynamically imported module: 404 /assets/export-Abcdef12.js'); }
    try {
      render(<LazySurfaceBoundary name="Export" reload={reload}><Missing /></LazySurfaceBoundary>);
      fireEvent.click(await screen.findByRole('button', { name: COPY.unsafeReload }));
      expect(reload).not.toHaveBeenCalled();
      settle({ ok: false, saved: 1, failed: ['Sky'] });
      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    } finally { unregister(); }
  });

  class Outer extends Component<{ children: ReactNode }, { error: Error | null }> {
    state = { error: null as Error | null };
    static getDerivedStateFromError(error: Error) { return { error }; }
    render() { return this.state.error ? <p data-testid="outer">{this.state.error.message}</p> : this.props.children; }
  }

  it.each(['inline', 'seat-below', 'seat-above', 'page', 'corner'] as const)('keeps a defect in a surface with no Close at its %s seat and draws it again on Try Again', (presentation) => {
    let broken = true;
    const onRetry = vi.fn();
    function Bar() { if (broken) throw new Error('broken render'); return <p>Bar ready</p>; }
    render(<Outer><textarea defaultValue="Unsaved" /><LazySurfaceBoundary name="Status Bar" presentation={presentation} onRetry={onRetry}><Bar /></LazySurfaceBoundary></Outer>);
    const editor = screen.getByRole('textbox');
    const notice = screen.getByRole('region', { name: 'Status Bar' });
    expect(within(notice).getByRole('alert').textContent).toBe(COPY.stopped('Status Bar'));
    expect(within(notice).getAllByRole('button').map((button) => button.textContent)).toEqual([COPY.retry]);
    expect(screen.queryByTestId('outer')).toBeNull();
    broken = false;
    fireEvent.click(within(notice).getByRole('button', { name: COPY.retry }));
    expect(screen.getByText('Bar ready')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBe(editor);
    // The code had arrived; fetching it again could only add a second way to fail.
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('offers a reload that saves first once a bar breaks twice, and only Try Again for a small inline part', async () => {
    function Broken(): never { throw new Error('broken render'); }
    const checkpoint = vi.fn().mockResolvedValue({ ok: true, saved: 1, failed: [] });
    const reload = vi.fn();
    const { unmount } = render(<LazySurfaceBoundary name="Toolbar" presentation="seat-below" checkpoint={checkpoint} reload={reload}><Broken /></LazySurfaceBoundary>);
    expect(checkpoint).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(screen.getByRole('alert').textContent).toBe(COPY.stillBroken('Toolbar'));
    const button = await screen.findByRole('button', { name: COPY.reload });
    expect(screen.getByText(COPY.saved)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(checkpoint).toHaveBeenCalledTimes(2);
    unmount();

    render(<LazySurfaceBoundary name="Remembered" checkpoint={checkpoint}><Broken /></LazySurfaceBoundary>);
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(screen.getByRole('alert').textContent).toBe(COPY.stopped('Remembered'));
    expect(checkpoint).toHaveBeenCalledTimes(2);
  });

  it('never calls unsaved work safe when a broken bar could not be saved', async () => {
    function Broken(): never { throw new Error('broken render'); }
    render(<LazySurfaceBoundary name="Toolbar" presentation="seat-below" checkpoint={vi.fn().mockResolvedValue({ ok: false, saved: 0, failed: ['Portrait'] })}><Broken /></LazySurfaceBoundary>);
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(await screen.findByRole('button', { name: COPY.unsafeReload })).toBeTruthy();
    expect(screen.getByText(COPY.failed(['Portrait']))).toBeTruthy();
  });

  it('promises no restored work when nothing open was unsaved', async () => {
    function Broken(): never { throw new Error('broken render'); }
    render(<LazySurfaceBoundary catches="defects" name="Projects" presentation="page" checkpoint={vi.fn().mockResolvedValue({ ok: true, saved: 0, failed: [] })}><Broken /></LazySurfaceBoundary>);
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(await screen.findByText(COPY.nothingUnsaved)).toBeTruthy();
    expect(screen.queryByText(COPY.saved)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.reload })).toBeTruthy();
  });

  it('hands up the failures it was told not to keep', () => {
    function Defect(): never { throw new Error('broken render'); }
    function Missing(): never { throw failure(); }
    const { unmount } = render(<Outer><LazySurfaceBoundary name="Automation" catches="loads"><Defect /></LazySurfaceBoundary></Outer>);
    expect(screen.getByTestId('outer').textContent).toBe('broken render');
    unmount();
    render(<Outer><LazySurfaceBoundary name="Menu Bar" catches="defects"><Missing /></LazySurfaceBoundary></Outer>);
    expect(screen.getByTestId('outer').textContent).toBe(failure().message);
  });

  it('shows one notice for surfaces that share a missing file and brings them all back with one Try Again', async () => {
    let missing = true;
    const group = new SurfaceGroup('Editing Tools');
    const surface = (name: string) => retryableSurface<object>(async () => {
      if (missing) throw failure();
      return { default: () => <p>{name} ready</p> };
    }, name, 'seat-below', false, { group });
    const Tools = surface('Toolbar');
    const Tabs = surface('Document Tabs');
    render(<><Suspense fallback={null}><Tools /></Suspense><Suspense fallback={null}><Tabs /></Suspense></>);
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.message('Editing Tools'));
    await waitFor(() => expect(document.querySelectorAll('[data-surface-seat="failed"]')).toHaveLength(2));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    missing = false;
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(await screen.findByText('Toolbar ready')).toBeTruthy();
    expect(await screen.findByText('Document Tabs ready')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('passes the shared notice on when the surface showing it goes away', async () => {
    const group = new SurfaceGroup('Editing Tools');
    const surface = (name: string) => retryableSurface<object>(() => Promise.reject(failure()), name, 'seat-below', false, { group });
    const First = surface('Toolbar');
    const Second = surface('Document Tabs');
    const view = (first: boolean) => <>{first ? <Suspense fallback={null}><First /></Suspense> : null}<Suspense fallback={null}><Second /></Suspense></>;
    const rendered = render(view(true));
    await waitFor(() => expect(document.querySelectorAll('[data-surface-seat="failed"]')).toHaveLength(2));
    rendered.rerender(view(false));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('keeps a rendering defect inside its closeable dialog and tries again when it is reopened', async () => {
    let broken = true;
    function Export({ open }: { open: boolean; onOpenChange?: (open: boolean) => void }) {
      if (open && broken) throw new Error('broken render');
      return <p>{open ? 'Open export' : 'Closed export'}</p>;
    }
    const Surface = retryableSurface<{ open: boolean; onOpenChange?: (open: boolean) => void }>(async () => ({ default: Export }), 'Export');
    await Surface.preload();
    const close = vi.fn();
    const view = (open: boolean) => <><textarea defaultValue="Unsaved" /><Suspense fallback={null}><Surface open={open} onOpenChange={close} /></Suspense></>;
    const rendered = render(view(true));
    // The failed dialog is modal, so the editor behind it is hidden from role queries but must stay mounted.
    const editor = rendered.container.querySelector('textarea');
    expect(editor).not.toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(COPY.broken('Export'));
    expect(screen.queryByRole('button', { name: COPY.retry })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.unsafeReload })).toBeNull();
    fireEvent.click(screen.getByText(COPY.close, { selector: 'button' }));
    expect(close).toHaveBeenCalledWith(false);
    rendered.rerender(view(false));
    expect(screen.queryByRole('alert')).toBeNull();
    broken = false;
    rendered.rerender(view(true));
    expect(screen.getByText('Open export')).toBeTruthy();
    expect(rendered.container.querySelector('textarea')).toBe(editor);
  });

  it('renders a preloaded surface synchronously without showing its Suspense fallback', async () => {
    const load = vi.fn().mockResolvedValue({
      default: ({ label }: { label: string }) => <p>{label}</p>,
    });
    const ToolbarSurface = retryableSurface<{ label: string }>(load, 'Toolbar', 'inline');
    await ToolbarSurface.preload();
    expect(load).toHaveBeenCalledTimes(1);

    render(
      <Suspense fallback={<p>Skeleton fallback</p>}>
        <ToolbarSurface label="Ready tools" />
      </Suspense>,
    );
    expect(screen.getByText('Ready tools')).toBeTruthy();
    expect(screen.queryByText('Skeleton fallback')).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('surfaces mounted together', () => {
  const ready = () => retryableSurface<{ open: boolean }>(async () => ({ default: ({ open }) => open ? <p>Ready dialog</p> : null }), 'Ready');

  it('opens one while another is still downloading', async () => {
    const Ready = ready();
    const Held = retryableSurface<{ open: boolean }>(() => new Promise(() => {}), 'Held');
    render(<SeparateSuspense><Held open={false} />{null}<Ready open /></SeparateSuspense>);
    expect(await screen.findByText('Ready dialog')).toBeTruthy();
  });

  it('opens one when another could not load, and says nothing about the closed one', async () => {
    const Ready = ready();
    const Failed = retryableSurface<{ open: boolean }>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), 'Failed');
    render(<SeparateSuspense><Failed open={false} /><Ready open /></SeparateSuspense>);
    expect(await screen.findByText('Ready dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
