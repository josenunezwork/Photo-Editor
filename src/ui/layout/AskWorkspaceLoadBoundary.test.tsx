// @vitest-environment jsdom
import { Component, Suspense, useRef, useState, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskWorkspaceLoadBoundary, namedLazyModule, retryableLazy, ASK_WORKSPACE_RETRY_COPY as COPY } from './AskWorkspaceLoadBoundary';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Ask optional workspace load recovery', () => {
  it('selects direct and bundled component exports and refuses missing or malformed ones', () => {
    const component = () => <p>Workspace</p>;
    expect(namedLazyModule({ AgentWorkspaceShell: component }, 'AgentWorkspaceShell').default).toBe(component);
    expect(namedLazyModule({ a: { AgentWorkspaceShell: component }, b: () => null }, 'AgentWorkspaceShell').default).toBe(component);
    expect(() => namedLazyModule({ a: {} }, 'AgentWorkspaceShell')).toThrow('missing component export');
    expect(() => namedLazyModule({ AgentWorkspaceShell: 'not a component' }, 'AgentWorkspaceShell')).toThrow('missing component export');
  });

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
    expect(screen.getByRole('alert').textContent).toContain(COPY.message);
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

  it('explains offline failure and retries once on reconnect without looping after another failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let rejectRetry: (error: Error) => void = () => undefined;
    const load = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: ask'))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRetry = reject; }))
      .mockResolvedValue({ default: () => <p>Workspace ready</p> });
    const Workspace = retryableLazy(load);
    render(<AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    expect((await screen.findByRole('alert')).textContent).toContain(COPY.offline);
    expect(load).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', COPY.reconnecting);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    rejectRetry(new TypeError('Failed to fetch dynamically imported module: ask'));
    expect((await screen.findByRole('alert')).textContent).toContain(COPY.message);
    fireEvent(window, new Event('online'));
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: COPY.retry }));
    expect(await screen.findByText('Workspace ready')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not subscribe to reconnect before failure or after returning to the editor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn().mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: ask'));
    const Workspace = retryableLazy(load);
    const onRetry = vi.fn(Workspace.retry);
    const rendered = render(<AskWorkspaceLoadBoundary onRetry={onRetry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    await screen.findByRole('alert');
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

  it.each([{ sameOrigin: true, online: true }, { sameOrigin: false, online: true }, { sameOrigin: true, online: false }])('retries a failed module URL only on the same origin while online (%j)', async ({ sameOrigin, online }) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
    const origin = sameOrigin ? window.location.origin : 'https://foreign.test';
    const load = vi.fn().mockRejectedValue(new TypeError(`Failed to fetch dynamically imported module: ${origin}/agent-lazy/ask.js`));
    const recover = vi.fn().mockResolvedValue({ default: () => <p>Recovered module</p> });
    const Workspace = retryableLazy(load, recover);
    render(<AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.retry }));
    if (sameOrigin && online) {
      expect(await screen.findByText('Recovered module')).toBeTruthy();
      expect(recover).toHaveBeenCalledWith(`${origin}/agent-lazy/ask.js#ask-retry=1`);
      expect(load).toHaveBeenCalledOnce();
    } else {
      await screen.findByRole('alert');
      expect(recover).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledTimes(2);
    }
  });

  it('announces a reconnect retry only until the workspace loads', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let resolve: (value: { default: () => ReactNode }) => void = () => undefined;
    const load = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: unavailable offline'))
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const Workspace = retryableLazy(load);
    render(<AskWorkspaceLoadBoundary onRetry={Workspace.retry} onReturnToEditor={vi.fn()}>
      <Suspense fallback={<p>Loading</p>}><Workspace /></Suspense>
    </AskWorkspaceLoadBoundary>);
    await screen.findByRole('alert');
    fireEvent(window, new Event('online'));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', COPY.reconnecting);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    resolve({ default: () => <p>Loaded after reconnect</p> });
    await screen.findByText('Loaded after reconnect');
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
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

  it('leaves ordinary rendering faults with the application error boundary', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    class ApplicationBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
      state: { error: Error | null } = { error: null };
      static getDerivedStateFromError(error: Error) { return { error }; }
      render() { return this.state.error ? <p role="alert">{this.state.error.message}</p> : this.props.children; }
    }
    function InvalidRender(): never { throw new Error('invalid document state'); }
    render(<ApplicationBoundary><AskWorkspaceLoadBoundary onReturnToEditor={() => undefined}><InvalidRender /></AskWorkspaceLoadBoundary></ApplicationBoundary>);
    expect((await screen.findByRole('alert')).textContent).toBe('invalid document state');
    expect(screen.queryByRole('button', { name: COPY.returnToEditor })).toBeNull();
  });
});
