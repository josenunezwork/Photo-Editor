// @vitest-environment jsdom
//
// Every checked menu item must be honest about whether it belongs to a group.
//
// `Dropdown` exposes a checked item as `menuitemradio` unless it declares
// `standaloneToggle`, because nearly all of them here really are one-of-N sets
// (adjustment scope, workspace mode, tool selection). That default is only safe
// while each undeclared checked item actually *has* alternatives to be one of:
// a lone radio option announces a group that does not exist, and tells a screen
// reader to expect arrow-key cycling between siblings that are not there.
//
// So this reads the real menu model and enforces the structural half of the
// contract the primitive cannot see: an item that stays a radio option must
// have at least one checked sibling in the same list. `Toggle Quick Mask` is
// the item that broke it — it sits alone between `Alpha to Selection` and a
// separator — and the rule keeps the next standalone toggle from repeating it.
//
// The command-catalog and menu-tree pins cannot cover this: neither serializes
// `standaloneToggle`, and neither knows what sits beside an item.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface CapturedItem {
  label: string;
  children?: CapturedItem[];
  checked?: boolean;
  standaloneToggle?: boolean;
}

interface CapturedMenu {
  label: string;
  items: CapturedItem[];
}

const captured: CapturedMenu[] = [];

/** Radix only mounts items while open, so the model is read as it is handed in. */
function TestDropdown({ items, trigger }: { items: CapturedItem[]; trigger: React.ReactNode }) {
  const node = trigger as { props?: { children?: unknown } } | null;
  const children = node?.props?.children;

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
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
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

interface CheckableRow {
  path: string;
  standaloneToggle: boolean;
  /** Checked siblings sharing this item's list, itself excluded. */
  checkedSiblings: number;
}

function collectCheckable(items: readonly CapturedItem[], path: string, rows: CheckableRow[]): void {
  const checkedHere = items.filter((item) => typeof item.checked === 'boolean').length;

  for (const item of items) {
    if (typeof item.checked === 'boolean') {
      rows.push({
        checkedSiblings: checkedHere - 1,
        path: `${path} ▸ ${item.label}`,
        standaloneToggle: item.standaloneToggle === true,
      });
    }

    if (item.children) collectCheckable(item.children, `${path} ▸ ${item.label}`, rows);
  }
}

/**
 * Both surfaces the checked items live on: the workspace-mode pair renders
 * everywhere, and `Toggle Quick Mask` needs a document to be enabled (it is in
 * the tree either way, which is the point — a disabled item is still narrated).
 */
function captureRows(): CheckableRow[] {
  const rows: CheckableRow[] = [];

  for (const apply of [
    () => useEditorStore.setState({ document: null, experienceMode: 'essentials', hubOpen: false, showPanels: true }),
    () => useEditorStore.setState({ document: createDocument({ height: 48, name: 'Roles', width: 64 }), experienceMode: 'pro', hubOpen: false, showPanels: true }),
  ]) {
    apply();
    captured.length = 0;
    render(<MenuBar />);
    cleanup();

    const byLabel = new Map<string, CapturedMenu>();

    for (const menu of captured) byLabel.set(menu.label, menu);
    for (const menu of byLabel.values()) collectCheckable(menu.items, menu.label, rows);
  }

  return rows;
}

afterEach(() => {
  cleanup();
});

describe('MenuBar checkable item semantics', () => {
  it('never leaves a checked item as the only radio option in its list', () => {
    const lonely = captureRows()
      .filter((row) => !row.standaloneToggle && row.checkedSiblings === 0)
      .map((row) => row.path);

    expect(
      [...new Set(lonely)],
      'These items are exposed as role="menuitemradio" but have no checked sibling to be\n'
      + 'mutually exclusive with, so assistive technology announces a one-of-N group that\n'
      + 'does not exist. A standalone on/off switch must set `standaloneToggle: true` on\n'
      + 'its DropdownItem, which renders it as role="menuitemcheckbox" instead.',
    ).toEqual([]);
  });

  it('still finds the genuine radio groups, so the rule above is not vacuous', () => {
    const rows = captureRows();

    expect(rows.filter((row) => !row.standaloneToggle && row.checkedSiblings > 0).length).toBeGreaterThan(0);
    expect(rows.filter((row) => row.standaloneToggle).length).toBeGreaterThan(0);
  });

  it('declares Quick Mask as a standalone toggle', () => {
    const quickMask = captureRows().filter((row) => row.path.endsWith('▸ Quick Mask'));

    expect(quickMask.length).toBeGreaterThan(0);
    expect(quickMask.every((row) => row.standaloneToggle)).toBe(true);
  });
});
