// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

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
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({ clearCommands: vi.fn(), registerCommands: vi.fn() }),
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
import { useEditorStore } from '@/state/editorStore';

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
