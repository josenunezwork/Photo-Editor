// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { agentRunKeyTargetKind } from '@/lib/automation/agent/run/agentRunKeymap';
import { AgentWorkspaceModalFrame } from './AgentWorkspaceModalFrame';

afterEach(cleanup);

function Frame({ children, modalActive = true }: { children: ReactNode; modalActive?: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  return (
    <AgentWorkspaceModalFrame
      frameRef={frameRef}
      modalActive={modalActive}
      returnFocusRef={returnFocusRef}
    >
      <span id="agent-workspace-modal-title">Agent Run</span>
      {children}
    </AgentWorkspaceModalFrame>
  );
}

describe('AgentWorkspaceModalFrame', () => {
  it('marks the owning dialog as the Agent keymap surface while nested dialogs still refuse', () => {
    render(
      <Frame>
        <button type="button">Prepare preview</button>
        <div role="dialog"><button type="button">Nested decision</button></div>
      </Frame>,
    );

    const frame = screen.getByRole('dialog', { name: 'Agent Run' });
    expect(frame.getAttribute('data-agent-workspace-sheet')).toBe('open');
    expect(agentRunKeyTargetKind(screen.getByRole('button', { name: 'Prepare preview' }))).toBe('surface');
    expect(agentRunKeyTargetKind(screen.getByRole('button', { name: 'Nested decision' }))).toBe('modal');
  });

  it('keeps one dialog node and hands loading focus to the ready goal', async () => {
    const view = render(<Frame><button type="button">Cancel loading</button></Frame>);
    const frame = screen.getByRole('dialog', { name: 'Agent Run' });
    const cancel = screen.getByRole('button', { name: 'Cancel loading' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    view.rerender(<Frame><textarea aria-label="Ready goal" id="agent-run-goal" /></Frame>);

    expect(screen.getByRole('dialog', { name: 'Agent Run' })).toBe(frame);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Ready goal' })));
  });

  it('promotes an untouched loading fallback to a composer that arrives after the shell', async () => {
    const view = render(<Frame><button type="button">Cancel loading</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel loading' })));

    view.rerender(<Frame><button type="button">Open Autopilot</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Autopilot' })));

    view.rerender(
      <Frame>
        <button type="button">Open Autopilot</button>
        <textarea aria-label="Autopilot task" data-creative-session-composer="true" />
      </Frame>,
    );

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Autopilot task' })));
  });

  it('does not promote a later composer after the user operates the automatic fallback', async () => {
    const view = render(<Frame><button type="button">Cancel loading</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel loading' })));

    view.rerender(
      <Frame>
        <button type="button">Cancel loading</button>
        <button type="button">Open Autopilot</button>
      </Frame>,
    );
    const fallback = screen.getByRole('button', { name: 'Cancel loading' });
    fallback.focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    fireEvent.pointerDown(fallback);

    view.rerender(
      <Frame>
        <button type="button">Cancel loading</button>
        <button type="button">Open Autopilot</button>
        <textarea aria-label="Autopilot task" data-creative-session-composer="true" />
      </Frame>,
    );

    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(fallback);
  });

  it('keeps another in-sheet control focused when the composer arrives', async () => {
    const view = render(
      <Frame>
        <button type="button">Cancel loading</button>
        <button type="button">Keep working</button>
      </Frame>,
    );
    const otherControl = screen.getByRole('button', { name: 'Keep working' });
    otherControl.focus();

    view.rerender(
      <Frame>
        <button type="button">Cancel loading</button>
        <button type="button">Keep working</button>
        <textarea aria-label="Autopilot task" data-creative-session-composer="true" />
      </Frame>,
    );

    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(otherControl);
  });

  it('allows explicit navigation to the composer after fallback interaction', async () => {
    const view = render(<Frame><button type="button">Cancel loading</button></Frame>);
    const fallback = screen.getByRole('button', { name: 'Cancel loading' });
    await waitFor(() => expect(document.activeElement).toBe(fallback));
    fireEvent.keyDown(fallback, { key: 'Enter' });

    view.rerender(
      <Frame>
        <button type="button">Cancel loading</button>
        <textarea aria-label="Autopilot task" data-creative-session-composer="true" />
      </Frame>,
    );
    const composer = screen.getByRole('textbox', { name: 'Autopilot task' });
    composer.focus();

    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(composer);
  });

  it('prefers the ready sheet decision over a generic goal', async () => {
    render(
      <Frame>
        <textarea aria-label="Ready goal" id="agent-run-goal" />
        <h2 data-agent-run-sheet-focus-target="true" tabIndex={-1}>Review decision</h2>
      </Frame>,
    );

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Review decision' })));
  });

  it('does not steal focus from an open marked portal when a column becomes a sheet', async () => {
    const portal = document.createElement('div');
    portal.dataset.gimpshopFocusLayer = 'true';
    portal.dataset.state = 'open';
    const portalButton = document.createElement('button');
    portal.append(portalButton);
    document.body.append(portal);

    const view = render(<Frame modalActive={false}><button type="button">Workspace action</button></Frame>);
    portalButton.focus();
    view.rerender(<Frame><button type="button">Workspace action</button></Frame>);

    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(portalButton);
    portal.remove();
  });

  it('wraps Tab around controls that Chrome can reach and skips a closed-details child', async () => {
    render(
      <Frame>
        <button type="button">First action</button>
        <button type="button">Last visible action</button>
        <details>
          <summary>More</summary>
          <button type="button">Hidden detail action</button>
        </details>
      </Frame>,
    );
    const frame = screen.getByRole('dialog', { name: 'Agent Run' });
    const first = screen.getByRole('button', { name: 'First action' });
    const last = screen.getByRole('button', { name: 'Last visible action' });
    const summary = screen.getByText('More').closest('summary');
    const hidden = screen.getByRole('button', { name: 'Hidden detail action', hidden: true });
    for (const element of [frame, first, last, summary, hidden]) {
      Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => ({ length: 1 }) });
    }
    Object.defineProperty(hidden, 'checkVisibility', { configurable: true, value: () => false });

    // Summary is Chrome's actual final Tab stop; the hidden child follows it in DOM order.
    summary?.focus();
    fireEvent.keyDown(summary!, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(summary);
  });

  it('does not restore an old sheet opener after the frame becomes nonmodal', async () => {
    const opener = document.createElement('button');
    const hubControl = document.createElement('button');
    document.body.append(opener, hubControl);
    opener.focus();

    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));
    view.rerender(<Frame modalActive={false}><button type="button">Peek action</button></Frame>);
    hubControl.focus();
    view.unmount();
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(document.activeElement).toBe(hubControl);
    expect(document.activeElement).not.toBe(opener);
    opener.remove();
    hubControl.remove();
  });

  it('does not query a fallback from the next tree after its captured target disconnects', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open Agent Run';
    const capturedFallback = document.createElement('button');
    capturedFallback.dataset.agentRunTopbarShortcut = '';
    document.body.append(opener, capturedFallback);
    opener.focus();
    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));

    opener.remove();
    view.unmount();
    capturedFallback.remove();
    const staleFallback = document.createElement('button');
    staleFallback.dataset.agentRunTopbarShortcut = '';
    const claimed = document.createElement('button');
    claimed.textContent = 'Next tree control';
    document.body.append(staleFallback, claimed);
    claimed.focus();
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(claimed);
    } finally {
      staleFallback.remove();
      claimed.remove();
    }
  });

  it('preserves deliberate focus while its captured fallback remains connected', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open Agent Run';
    const fallback = document.createElement('button');
    fallback.dataset.agentRunTopbarShortcut = '';
    const claimed = document.createElement('button');
    claimed.textContent = 'Next tree control';
    document.body.append(opener, fallback, claimed);
    opener.focus();
    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));

    opener.remove();
    view.unmount();
    claimed.focus();
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(claimed);
    } finally {
      fallback.remove();
      claimed.remove();
    }
  });

  it('does not restore an inert captured fallback', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open Agent Run';
    const fallback = document.createElement('button');
    fallback.dataset.agentRunTopbarShortcut = '';
    document.body.append(opener, fallback);
    opener.focus();
    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));

    opener.remove();
    view.unmount();
    fallback.setAttribute('inert', '');
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(document.body);
    } finally {
      fallback.remove();
    }
  });

  it('restores an opener that leaves its inert branch before the cleanup frame', async () => {
    const openerBranch = document.createElement('div');
    const opener = document.createElement('button');
    opener.textContent = 'Open Agent Run';
    const fallback = document.createElement('button');
    fallback.dataset.agentRunTopbarShortcut = '';
    openerBranch.append(opener);
    document.body.append(openerBranch, fallback);
    opener.focus();
    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));

    openerBranch.setAttribute('inert', '');
    view.unmount();
    openerBranch.removeAttribute('inert');
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(opener);
    } finally {
      openerBranch.remove();
      fallback.remove();
    }
  });

  it('restores the fallback captured while the closing frame still owns the document', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Removed opener';
    const fallback = document.createElement('button');
    fallback.dataset.agentRunTopbarShortcut = '';
    document.body.append(opener, fallback);
    opener.focus();
    const view = render(<Frame><button type="button">Sheet action</button></Frame>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sheet action' })));

    opener.remove();
    view.unmount();
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(fallback);
    } finally {
      fallback.remove();
    }
  });
});
