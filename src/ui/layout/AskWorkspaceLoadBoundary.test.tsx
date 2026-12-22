// @vitest-environment jsdom
import { Suspense, useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskWorkspaceLoadBoundary, retryableLazy } from './AskWorkspaceLoadBoundary';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { ASK_WORKSPACE_LOAD_COPY as COPY } from './askWorkspaceLoadCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Ask optional workspace load recovery', () => {
  it('preserves an existing editor and unsaved words after a real lazy rejection, then restores focus', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const FailedWorkspace = retryableLazy<object>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /agent-lazy/missing.js')));
    function Harness() {
      const [open, setOpen] = useState(true);
      const returnFocusRef = useRef<HTMLButtonElement>(null);
      return <><button ref={returnFocusRef} onClick={() => setOpen(true)}>Editor launcher</button>
        <textarea aria-label="Unsaved editor notes" defaultValue="Keep these words" />
        {open && <AskWorkspaceLoadBoundary onRetry={FailedWorkspace.retry} onReturnToEditor={() => setOpen(false)} returnFocusRef={returnFocusRef}>
          <Suspense fallback={<p>Loading test workspace</p>}><FailedWorkspace /></Suspense>
        </AskWorkspaceLoadBoundary>}</>;
    }
    render(<Harness />);
    const editor = screen.getByRole('textbox');
    const back = await screen.findByRole('button', { name: COPY.returnToEditor });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.retry })));
    expect(screen.getByRole('alert').textContent).toContain(LAZY_SURFACE_COPY.message('Ask'));
    expect(screen.getByRole('button', { name: COPY.retry })).toBeTruthy();
    fireEvent.click(back);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editor launcher' })));
    expect(screen.getByRole('textbox')).toBe(editor);
    expect((editor as HTMLTextAreaElement).value).toBe('Keep these words');
    fireEvent.click(screen.getByRole('button', { name: 'Editor launcher' }));
    expect(await screen.findByRole('button', { name: COPY.returnToEditor })).toBeTruthy();
  });

  it('retries a failed import in place and keeps a fulfilled module on rerender', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: ask'))
      .mockResolvedValue({ default: () => <p>Workspace ready</p> });
    const Workspace = retryableLazy(load);
    const view = () => <><textarea aria-label="Document" defaultValue="Unsaved" /><AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary></>;
    const rendered = render(view());
    const document = screen.getByRole('textbox');
    fireEvent.click(await screen.findByRole('button', { name: COPY.retry }));
    expect(await screen.findByText('Workspace ready')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBe(document);
    expect(load).toHaveBeenCalledTimes(2);
    rendered.rerender(view());
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('never retries on reconnect, before failure or after returning to the editor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn().mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: ask'));
    const Workspace = retryableLazy(load);
    const onRetry = vi.fn(Workspace.retry);
    const rendered = render(<AskWorkspaceLoadBoundary onRetry={onRetry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    await screen.findByRole('alert');
    fireEvent(window, new Event('online'));
    expect(onRetry).not.toHaveBeenCalled();
    rendered.unmount();
    fireEvent(window, new Event('online'));
    expect(onRetry).not.toHaveBeenCalled();
    render(<AskWorkspaceLoadBoundary onRetry={onRetry} onReturnToEditor={vi.fn()}><p>Already loaded</p></AskWorkspaceLoadBoundary>);
    fireEvent(window, new Event('online'));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('treats a canceled preload as failure and permits a successful retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({ default: () => <p>Workspace ready</p> });
    const Workspace = retryableLazy(load);
    render(<AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.retry }));
    expect(await screen.findByText('Workspace ready')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('lets Escape leave a failed Ask sheet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Missing(): never { throw new TypeError('Failed to fetch dynamically imported module: ask'); }
    const close = vi.fn();
    render(<AskWorkspaceLoadBoundary presentation="sheet" onReturnToEditor={close}><Missing /></AskWorkspaceLoadBoundary>);
    fireEvent.keyDown(await screen.findByRole('alert'), { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
  });

  it('offers reload after a second failed import without changing the editor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn().mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: ask'));
    const Workspace = retryableLazy(load);
    const reload = vi.fn();
    render(<><textarea aria-label="Document" defaultValue="Unsaved" />
      <AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()} reload={reload}>
        <Suspense fallback={null}><Workspace /></Suspense>
      </AskWorkspaceLoadBoundary></>);
    const document = screen.getByRole('textbox');
    expect(screen.queryByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: COPY.retry }));
    await screen.findByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBe(document);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('offers only the supplied project navigation and never navigates automatically', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function MissingModule(): never { throw new Error('Error loading dynamically imported module: /agent-lazy/ask-workspace.js'); }
    const onOpenHub = vi.fn(), onReturnToEditor = vi.fn();
    render(<AskWorkspaceLoadBoundary onOpenHub={onOpenHub} onReturnToEditor={onReturnToEditor}><MissingModule /></AskWorkspaceLoadBoundary>);
    expect(onOpenHub).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: COPY.openHub }));
    expect(onOpenHub).toHaveBeenCalledOnce();
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('keeps a rendering fault inside Ask, says what may be lost, and draws Ask again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let broken = true;
    const onRetry = vi.fn(), close = vi.fn();
    function Ask() { if (broken) throw new Error('invalid document state'); return <p>Ask ready</p>; }
    render(<><textarea aria-label="Document" defaultValue="Unsaved" />
      <AskWorkspaceLoadBoundary onRetry={onRetry} onReturnToEditor={close}><Ask /></AskWorkspaceLoadBoundary></>);
    const editor = screen.getByRole('textbox');
    expect(screen.getByRole('heading').textContent).toBe(COPY.brokenTitle);
    expect(screen.getByRole('alert').textContent).toBe(COPY.brokenBody);
    fireEvent.click(screen.getByRole('button', { name: COPY.returnToEditor }));
    expect(close).toHaveBeenCalledOnce();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(screen.getByText('Ask ready')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBe(editor);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('keeps offline retries on Try Again and resets automatically when hidden and reopened after reconnect', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let online = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    const load = vi.fn(() => (
      online
        ? Promise.resolve({ default: () => <p>Ask back online</p> })
        : Promise.reject(new TypeError('Failed to fetch dynamically imported module: /agent-lazy/ask.js'))
    ));
    const Workspace = retryableLazy(load);

    function PreservedAskHarness() {
      const [visible, setVisible] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setVisible((v) => !v)}>Toggle Ask</button>
          <AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={() => setVisible(false)} visible={visible}>
            <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
          </AskWorkspaceLoadBoundary>
        </>
      );
    }

    render(<PreservedAskHarness />);
    expect((await screen.findByRole('alert')).textContent).toBe(LAZY_SURFACE_COPY.offline('Ask'));
    expect(screen.queryByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload })).toBeNull();

    // Clicking Try Again while still offline must not escalate to Reload.
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect((await screen.findByRole('alert')).textContent).toBe(LAZY_SURFACE_COPY.offline('Ask'));
    expect(screen.queryByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload })).toBeNull();

    // Close Ask while keeping the boundary mounted, reconnect, then reopen Ask.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Ask' }));
    expect(screen.queryByRole('alert')).toBeNull();

    online = true;
    fireEvent(window, new Event('online'));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Ask' }));

    expect(await screen.findByText('Ask back online')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
