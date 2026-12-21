// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

// The shipped Tooltip is a Radix portal that mounts only on hover, and
// MenuBar.test.tsx's stand-in drops `content` entirely. This one renders the
// content inline so the toggle's own lines can be read.
vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children, content }: { children: React.ReactNode; content: React.ReactNode }) => (
    <>
      {children}
      <div data-tooltip-content="true">{content}</div>
    </>
  ),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));

import { MenuBar } from './MenuBar';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const initialHubOpen = useEditorStore.getState().hubOpen;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ hubOpen: initialHubOpen });
});

describe('MenuBar workspace toggle', () => {
  it('is one Essentials | Pro segmented control whose segments each describe themselves', async () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false });
    render(<MenuBar />);
    const group = screen.getByLabelText('Workspace');
    const essentials = within(group).getByRole('radio', { name: 'Essentials' });
    const pro = within(group).getByRole('radio', { name: 'Pro' });

    expect(essentials.getAttribute('aria-checked')).toBe('true');
    expect(pro.getAttribute('aria-checked')).toBe('false');
    // No tooltip wraps the whole switch: hovering Essentials while in Essentials must not describe Pro.
    expect(group.parentElement?.getAttribute('data-tooltip-content')).toBeNull();
    fireEvent.focus(essentials);
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Layers, Inspector, History and Color. Hides Scopes, Navigator, Channels, Project and Automation.',
    );
    fireEvent.blur(essentials);
    fireEvent.focus(pro);
    expect((await screen.findAllByRole('tooltip')).map((tip) => tip.textContent)).toContain('Every panel and tool.');
  });

  it('switches workspace through the same handler and has no handoff icon or second palette launcher', () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false });
    render(<MenuBar />);

    fireEvent.click(screen.getByRole('radio', { name: 'Pro' }));
    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(screen.queryByRole('button', { name: /handoff/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Open Search Commands/ })).toHaveLength(1);
    useEditorStore.setState({ experienceMode: 'essentials' });
  });

  it('hides the Essentials | Pro switcher on Hub pages while keeping Search Commands', () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: true });
    render(<MenuBar />);

    expect(screen.queryByLabelText('Workspace')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Essentials' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Pro' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Open Search Commands/ })).toHaveLength(1);
  });
});

// UX11 B2: the top bar used to end in a "name @ zoom" chip. The document tab
// holds the name, the view bar the zoom, the window title both name and dirty
// marker, and the status bar the save state, so the chip said nothing of its
// own and is gone -- visibly and as its sr-only sentence.
describe('MenuBar top bar', () => {
  it('does not repeat the document name, zoom or save state', () => {
    useEditorStore.setState({ hubOpen: false });
    const { container } = render(<MenuBar />);
    const header = container.querySelector('header');

    expect(header).not.toBeNull();
    expect(header?.textContent).not.toContain('No document');
    expect(header?.textContent).not.toMatch(/ @ \d+%/u);
    expect(screen.queryByText(/^No document open\. Create, open, paste/u)).toBeNull();
    expect(screen.queryByText(/^Document .*, zoom \d+%$/u)).toBeNull();
  });

  it('does not repeat an open document\'s name or zoom either', () => {
    useEditorStore.setState({
      dirty: true,
      document: createBlankDocument(20, 10, 'Poster', 72),
      hubOpen: false,
      viewport: { panX: 0, panY: 0, zoom: 0.62 },
    });
    const { container } = render(<MenuBar />);
    const header = container.querySelector('header');

    expect(header?.textContent).not.toContain('Poster');
    expect(header?.textContent).not.toContain('62%');
    useEditorStore.setState({ dirty: false, document: null });
  });
});
