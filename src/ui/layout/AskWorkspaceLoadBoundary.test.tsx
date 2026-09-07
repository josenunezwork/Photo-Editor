// @vitest-environment jsdom
import { Component, lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskWorkspaceLoadBoundary } from './AskWorkspaceLoadBoundary';
import { ASK_WORKSPACE_LOAD_COPY as COPY } from './askWorkspaceLoadCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Ask optional workspace load recovery', () => {
  it('preserves an existing editor and unsaved words after a real lazy rejection, then restores focus', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const FailedWorkspace = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /agent-lazy/missing.js')));
    function Harness() {
      const [open, setOpen] = useState(true);
      const returnFocusRef = useRef<HTMLButtonElement>(null);
      return <><button ref={returnFocusRef} onClick={() => setOpen(true)}>Editor launcher</button>
        <textarea aria-label="Unsaved editor notes" defaultValue="Keep these words" />
        {open && <AskWorkspaceLoadBoundary onReturnToEditor={() => setOpen(false)} returnFocusRef={returnFocusRef}>
          <Suspense fallback={<p>Loading test workspace</p>}><FailedWorkspace /></Suspense>
        </AskWorkspaceLoadBoundary>}</>;
    }
    render(<Harness />);
    const editor = screen.getByRole('textbox');
    const back = await screen.findByRole('button', { name: COPY.returnToEditor });
    await waitFor(() => expect(document.activeElement).toBe(back));
    expect(screen.getByRole('alert').textContent).toContain(COPY.message);
    expect(screen.queryByRole('button', { name: /reload|retry/i })).toBeNull();
    fireEvent.click(back);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editor launcher' })));
    expect(screen.getByRole('textbox')).toBe(editor);
    expect((editor as HTMLTextAreaElement).value).toBe('Keep these words');
    fireEvent.click(screen.getByRole('button', { name: 'Editor launcher' }));
    expect(await screen.findByRole('button', { name: COPY.returnToEditor })).toBeTruthy();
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
