// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
import { useEditorStore } from '@/state/editorStore';

const initialHubOpen = useEditorStore.getState().hubOpen;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ hubOpen: initialHubOpen });
});

describe('MenuBar workspace toggle', () => {

  it('hides the Essentials | Pro switcher on Hub pages while keeping Search Commands', () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: true });
    render(<MenuBar />);

    expect(screen.queryByLabelText('Workspace')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Essentials' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Pro' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Open Search Commands/ })).toHaveLength(1);
  });
});
