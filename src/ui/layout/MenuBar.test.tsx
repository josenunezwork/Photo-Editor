// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    copyCompositeToClipboard: (scale?: number) => Promise<void>;
    cutPixelsToClipboard: (scale?: number) => Promise<void>;
  },
}));

type TestDropdownItem = {
  children?: TestDropdownItem[];
  commandId?: string;
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  onSelect?: () => unknown;
};

function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button
          aria-label={item.disabledReason ? `${item.label}. ${item.disabledReason}` : item.label}
          data-command-id={item.commandId}
          disabled={item.disabled}
          onClick={() => item.onSelect?.()}
          type="button"
        >
          {item.label}
        </button>
        {item.children ? renderItems(item.children) : null}
      </div>
    )
  ));

  return <div>{trigger}{renderItems(items)}</div>;
}

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  ConfirmDialog: () => null,
  Dialog: () => null,
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Dropdown: TestDropdown,
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
vi.mock('@/ui/automation/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));
vi.mock('@/ui/dialogs/DocumentSizeDialog', () => ({ DocumentSizeDialog: () => null }));
vi.mock('@/ui/dialogs/ExportDialog', () => ({ ExportDialog: () => null }));
vi.mock('@/ui/dialogs/NewLayerDialog', () => ({ NewLayerDialog: () => null }));
vi.mock('@/ui/dialogs/NewGroupDialog', () => ({ NewGroupDialog: () => null }));
vi.mock('@/ui/dialogs/DuplicateLayerDialog', () => ({ DuplicateLayerDialog: () => null }));
vi.mock('@/ui/dialogs/RenameLayerDialog', () => ({ RenameLayerDialog: () => null }));
vi.mock('@/ui/dialogs/TextLayerDialog', () => ({ TextLayerDialog: () => null }));
vi.mock('@/ui/dialogs/SizeOnlyDialog', () => ({ SizeOnlyDialog: () => null }));
vi.mock('@/ui/dialogs/NewGuideDialog', () => ({ NewGuideDialog: () => null }));
vi.mock('@/ui/dialogs/RecentFilesDialog', () => ({ RecentFilesDialog: () => null }));
vi.mock('@/ui/dialogs/SelectionAdjustDialog', () => ({ SelectionAdjustDialog: () => null }));

import { MenuBar } from './MenuBar';
import { AUTOMATION_PANEL_COMMAND_EVENT } from '@/lib/panelDock';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

afterEach(() => {
  canvasActionsMock.current = null;
  cleanup();
  vi.clearAllMocks();
});

describe('image clipboard scale commands', () => {
  it('keeps native copy and cut as the defaults and routes each scale to both clipboard paths', async () => {
    const copyCompositeToClipboard = vi.fn(async (_scale?: number) => undefined);
    const cutPixelsToClipboard = vi.fn(async (_scale?: number) => undefined);
    canvasActionsMock.current = { copyCompositeToClipboard, cutPixelsToClipboard };
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Clipboard scale'),
      hubOpen: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.click(screen.getByRole('button', { name: 'Copy to Clipboard' }));
    await user.click(screen.getByRole('button', { name: 'Copy to Clipboard at 75%' }));
    await user.click(screen.getByRole('button', { name: 'Copy Composite at 50%' }));
    await user.click(screen.getByRole('button', { name: 'Cut Pixels' }));
    await user.click(screen.getByRole('button', { name: 'Cut Pixels at 25%' }));

    expect(copyCompositeToClipboard.mock.calls).toEqual([
      [],
      [0.75],
      [0.5],
    ]);
    expect(cutPixelsToClipboard.mock.calls).toEqual([
      [],
      [0.25],
    ]);
  });
});

describe('Agent Run menu behavior', () => {
  it('exposes the local Agent Run command with stable metadata and routes selection to focused Automation', async () => {
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, showPanels: false });
    const received: string[] = [];
    const receive = (event: Event) => received.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    const agentRun = screen.getByRole('button', { name: 'Agent Run…' });
    expect(agentRun.getAttribute('data-command-id')).toBe('editor.window.agent-run');
    await user.click(agentRun);

    expect(useEditorStore.getState().showPanels).toBe(true);
    expect(received).toContain('focus');
    window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
  });

  it('keeps unavailable document commands disabled with their user-facing reason', () => {
    useEditorStore.setState({ document: null, hubOpen: false });
    render(<MenuBar />);

    const save = screen.getAllByRole('button', { name: /save.*open or create a document/i })[0];
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(save.getAttribute('aria-label')).toMatch(/open or create a document/i);
  });
});

describe('Agent Run topbar shortcut', () => {
  it('moves Essentials to Pro, reveals panels, and sends the focused Automation command', async () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false, showPanels: false });
    const commands: string[] = [];
    const receive = (event: Event) => commands.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.click(await screen.findByRole('button', { name: 'Open Agent Run' }));

    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().showPanels).toBe(true);
    expect(commands).toEqual(['focus']);
    window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
  });

  it('keeps Pro active and emits the focus command that collapses other Pro panels in the dock host', async () => {
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, showPanels: false });
    const commands: string[] = [];
    const receive = (event: Event) => commands.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.click(await screen.findByRole('button', { name: 'Open Agent Run' }));

    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().showPanels).toBe(true);
    expect(commands).toEqual(['focus']);
    window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
  });

  it('does not expose the editor shortcut while the Project Hub is open', () => {
    useEditorStore.setState({ hubOpen: true, showPanels: true });
    render(<MenuBar />);

    expect(screen.queryByRole('button', { name: 'Open Agent Run' })).toBeNull();
  });
});
