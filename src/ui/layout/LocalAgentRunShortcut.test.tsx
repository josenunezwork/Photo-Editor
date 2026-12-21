// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const tooltipContentMock = vi.hoisted(() => ({ last: null as React.ReactNode, shortcut: undefined as string | undefined }));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content, shortcut }: { children: React.ReactNode; content: React.ReactNode; shortcut?: string }) => {
    tooltipContentMock.last = content;
    tooltipContentMock.shortcut = shortcut;
    return <>{children}</>;
  },
}));

import { LocalAgentRunShortcut } from './LocalAgentRunShortcut';
import { act } from '@testing-library/react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

afterEach(cleanup);

describe('LocalAgentRunShortcut energy', () => {
  afterEach(() => { act(() => { publishCanvasDraftPresence(false); useAgentWorkspaceStore.setState({ open: false, editorPanelsVisible: false }); }); });
  const energy = () => screen.getByRole('button', { name: ASK_ENTRY_COPY.open }).getAttribute('data-ask-button-energy');

  it('is grey at rest, and stays grey when a draft waits while Ask is showing', () => {
    render(<LocalAgentRunShortcut onOpen={vi.fn()} />);
    expect(energy()).toBe('rest');
    act(() => { useAgentWorkspaceStore.setState({ open: true, editorPanelsVisible: false }); publishCanvasDraftPresence(true); });
    expect(energy()).toBe('rest');
  });

  it('is lit when a draft waits and Ask is closed or hidden behind the editor panels', () => {
    render(<LocalAgentRunShortcut onOpen={vi.fn()} />);
    act(() => { publishCanvasDraftPresence(true); });
    expect(energy()).toBe('waiting');
    act(() => { useAgentWorkspaceStore.setState({ open: true, editorPanelsVisible: false }); });
    expect(energy()).toBe('rest');
    act(() => { useAgentWorkspaceStore.setState({ open: true, editorPanelsVisible: true }); });
    expect(energy()).toBe('waiting');
  });

  it('is lit while a lit energy primitive is mounted anywhere, and grey again when it leaves', () => {
    const view = render(<><LocalAgentRunShortcut onOpen={vi.fn()} /><EnergyEdge view={energyView('working')} /></>);
    expect(energy()).toBe('working');
    view.rerender(<><LocalAgentRunShortcut onOpen={vi.fn()} /><EnergyEdge view={energyView('drained')} /></>);
    expect(energy()).toBe('rest');
  });
});

describe('LocalAgentRunShortcut spark', () => {
  afterEach(() => { act(() => { publishCanvasDraftPresence(false); useAgentWorkspaceStore.setState({ open: false, editorPanelsVisible: false }); }); });
  const button = () => screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
  const spark = () => button().querySelector('svg[data-ask-mark-live="true"]')!;

  it('maps the button energy onto the spark and the state line', () => {
    const view = render(<LocalAgentRunShortcut onOpen={vi.fn()} />);
    expect(spark().getAttribute('data-ask-mark-waiting')).toBeNull();
    expect(spark().getAttribute('data-ask-mark-working')).toBeNull();
    expect(button().getAttribute('aria-description')).toBeNull();
    act(() => { publishCanvasDraftPresence(true); });
    expect(button().getAttribute('data-ask-button-energy')).toBe('waiting');
    expect(spark().getAttribute('data-ask-mark-waiting')).toBe('true');
    expect(button().getAttribute('aria-description')).toBe(ASK_ENTRY_COPY.waiting);
    // Ask showing: Keep is the lit control, so the entry spark rests.
    act(() => { useAgentWorkspaceStore.setState({ open: true, editorPanelsVisible: false }); });
    expect(spark().getAttribute('data-ask-mark-waiting')).toBeNull();
    act(() => { useAgentWorkspaceStore.setState({ open: true, editorPanelsVisible: true }); });
    expect(spark().getAttribute('data-ask-mark-waiting')).toBe('true');
    view.rerender(<><LocalAgentRunShortcut onOpen={vi.fn()} /><EnergyEdge view={energyView('working')} /></>);
    expect(spark().getAttribute('data-ask-mark-working')).toBe('true');
    expect(spark().getAttribute('data-ask-mark-waiting')).toBeNull();
    expect(button().getAttribute('aria-description')).toBe(ASK_ENTRY_COPY.working);
  });

  it('engages the spark on hover and focus', () => {
    render(<LocalAgentRunShortcut onOpen={vi.fn()} />);
    expect(spark().getAttribute('data-ask-mark-engaged')).toBeNull();
    fireEvent.pointerEnter(button());
    expect(spark().getAttribute('data-ask-mark-engaged')).toBe('true');
    fireEvent.pointerLeave(button());
    fireEvent.focus(button());
    expect(spark().getAttribute('data-ask-mark-engaged')).toBe('true');
    fireEvent.blur(button());
    expect(spark().getAttribute('data-ask-mark-engaged')).toBeNull();
  });
});

describe('LocalAgentRunShortcut', () => {
  it('exposes the Ask opener without changing the stable chrome marker', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<LocalAgentRunShortcut onOpen={onOpen} />);

    const shortcut = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    expect(shortcut.getAttribute('data-agent-run-topbar-shortcut')).not.toBeNull();
    expect(shortcut.getAttribute('aria-keyshortcuts')).toBe('Meta+/ Control+/');
    const tip = render(<>{tooltipContentMock.last}</>);
    // The key is the Tooltip's chip, not parentheses in the sentence.
    expect(tip.container.textContent).toContain('Open Ask');
    expect(tip.container.textContent).not.toContain('(');
    expect(tooltipContentMock.shortcut).toMatch(/^(⌘\/|Ctrl\+\/)$/);
    tip.unmount();
    await user.click(shortcut);

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('keeps compact chrome while reserving a 44px hit surface and the short-mobile label band', () => {
    render(<LocalAgentRunShortcut onOpen={vi.fn()} />);

    const shortcut = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;
    expect(shortcut).not.toBeNull();
    if (!shortcut) throw new Error('Expected the local Agent Run shortcut');
    expect(shortcut.className).toContain('h-7');
    expect(shortcut.className).toContain('w-7');
    expect(shortcut.className).toContain('mx-2');
    expect(shortcut.className).toContain('before:-inset-2');
    expect(shortcut.className).toContain("before:content-['']");
    expect(shortcut.className).toContain('min-[360px]:max-[479px]:w-auto');
    expect(shortcut.className).toContain('min-[1180px]:w-auto');

    const label = shortcut.querySelector('span');
    expect(label).not.toBeNull();
    if (!label) throw new Error('Expected the Agent Run label');
    expect(label.className).toContain('min-[360px]:max-[479px]:inline');
    expect(label.className).toContain('min-[1180px]:inline');
  });

  it('keeps a live legacy run from being displaced', async () => {
    const onOpen = vi.fn();
    render(<LocalAgentRunShortcut onOpen={onOpen} disabled />);
    // Refused with aria-disabled (the button stays focusable, so its tooltip still opens), and the
    // name carries the reason too.
    await userEvent.click(screen.getByRole('button', {
      name: ASK_ENTRY_COPY.open + '. ' + ASK_ENTRY_COPY.legacyBusy,
    }));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
