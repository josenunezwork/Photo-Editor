// @vitest-environment jsdom
//
// P2-15: the Essentials menus leave out developer and specialist rows (Pro keeps them), and no menu label carries a
// parenthesised algorithm name. Rows that leave a menu stay registered, so the command catalog does not move.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { commandPaletteDisplayTitle } from '@/lib/command/commandPaletteCopy';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { DOCUMENT_TAB_STRIP_COPY } from '@/ui/layout/documentTabStripCopy';

interface CapturedItem { label: string; children?: CapturedItem[]; commandId?: string; disabledReason?: string; menuOnly?: boolean; onSelect?: () => void }
interface RegisteredCommand { id: string; title: string; group: string; run?: () => void }

const captured: Array<{ label: string; items: CapturedItem[] }> = [];
let registered: readonly RegisteredCommand[] = [];

function TestDropdown({ items, trigger }: { items: CapturedItem[]; trigger: React.ReactNode }) {
  const children = (trigger as { props?: { children?: unknown } } | null)?.props?.children;
  captured.push({ items, label: typeof children === 'string' ? children : '(unnamed)' });
  return <div />;
}

vi.mock('@/ui/primitives/ConfirmDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/ConfirmDialog')>()),
  ConfirmDialog: () => null,
}));
vi.mock('@/ui/primitives/Dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dialog')>()),
  Dialog: () => null,
}));
vi.mock('@/ui/primitives/dialogLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/dialogLayout')>()),
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/primitives/Dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: TestDropdown,
}));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn((commands: readonly RegisteredCommand[]) => {
      registered = commands;
      return { release: vi.fn() };
    }),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));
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
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';


function renderMenus(experienceMode: 'essentials' | 'pro') {
  useEditorStore.setState({ document: createDocument({ height: 48, name: 'Jargon', width: 64 }), experienceMode, hubOpen: false, showPanels: true });
  captured.length = 0;
  registered = [];
  render(<MenuBar />);
  const menus = new Map(captured.map((menu) => [menu.label, menu.items]));
  const labels: CapturedItem[] = [];
  const visit = (items: CapturedItem[]) => items.forEach((item) => { labels.push(item); if (item.children) visit(item.children); });
  for (const items of menus.values()) visit(items);
  return { rows: labels, labels: labels.map((item) => item.label), commands: registered.map((command) => command.id).sort() };
}

afterEach(() => cleanup());

describe('MenuBar workspace jargon', () => {

  it('keeps Essentials ▸ Edit to the everyday rows, with every row that left still registered', () => {
    const { rows, commands } = renderMenus('essentials');
    const edit = captured.filter((menu) => menu.label === 'Edit').at(-1)!.items.map((item) => item.label);
    expect(rows.length).toBeGreaterThan(0);
    expect(edit.map((label) => label.replace(/^(Undo|Redo) .+$/u, '$1'))).toEqual([
      'Search Commands…', '-', 'Undo', 'Redo', 'Clear History', '-', 'Cut Pixels', 'Copy Composite', 'Paste Photo', '-',
      'Content-Aware Fill', 'Smooth Fill', 'Remove Red-eye', '-', 'Free Transform', '-', 'Preferences…',
    ]);
    expect(commands).toEqual(expect.arrayContaining([
      'editor.edit.cut-pixels-at-50-percent', 'editor.edit.copy-composite-at-50-percent',
      'editor.edit.copy-editor-handoff-pack', 'editor.edit.clear-recent-colors',
    ]));
  });

  it('names the palette row Search Commands… and the checked mask row Quick Mask, keeping both registered ids', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels, mode).toEqual(expect.arrayContaining(['Search Commands…', 'Quick Mask']));
      expect(labels, mode).not.toContain('Command Palette…');
      expect(labels, mode).not.toContain('Toggle Quick Mask');
      expect(commands, mode).toContain('editor.select.toggle-quick-mask');
    }
  });

  it('calls the blank canvas New Canvas in File, Search Commands, Start and the tab strip, keeping the registered id', () => {
    const start = emptyCanvasActionMeta('new').label;
    expect(start).toBe('New Canvas…');
    expect(DOCUMENT_TAB_STRIP_COPY.newTab + '…').toBe(start);
    expect(commandPaletteDisplayTitle({ title: 'New' }) + '…').toBe(start);
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels, mode).toContain(start);
      expect(labels, mode).not.toContain('New…');
      expect(commands, mode).toContain('editor.file.new');
    }
  });

  // u-menuwords4: three filter names and the Handoff sample read plainly; titles and ids do not move. (The Image
  // rotate rows say Right and Left as the Layer rows do.)

  it('names the Handoff sample by what it shows in Pro, keeping the Try Sample prefix and its title', () => {
    const { rows } = renderMenus('pro');
    const commands = registered;
    const row = rows.find((item) => item.label === 'Try Sample: Text as Code');
    const command = commands.find((item) => item.title === 'Try Sample: Handoff');
    expect(row?.menuOnly).toBe(true);
    expect(command?.id).toBe('editor.file.try-sample-handoff');
    expect(row?.onSelect).toBe(command?.run);
  });
});
