// @vitest-environment jsdom
import { APP_NAME } from '@/lib/brand';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { smartObjectPreviewCopy } from '@/ui/canvas/hooks/smartObjectPreviewCopy';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { createSelectionFromMask } from '@/model/Selection';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { savedPaletteReceiptMessage } from '@/lib/shell/savedColors';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstActiveResultIndex, rankPaletteCommands } from '@/lib/command/commandPalette';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { HISTOGRAM_COPY } from '@/lib/shell/autoEnhanceCopy';
import type { ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { forgetProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { clearRecentCommands, loadRecentCommands, RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { forgetFullResolutionUpgrade, fullResolutionBlockReason, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { RECOVERY_NONE_WAITING } from '@/ui/canvas/recoverySessionCopy';
import { publishHubFileMenuCommands } from '@/ui/hub/hubFileMenuCommands';
import { publishProjectUndoMenu } from '@/ui/projects/projectUndoMenu';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { clearProjectChanges, recordedWrite, takeBackProjectChange } from '@/state/projectUndoStack';


// The palette registration MenuBar hands the command registry: the one place
// a command's `group` is observable, and `group` is the top-level menu label
// regardless of how deeply the row is nested.
const registeredCommands = vi.hoisted(() => ({
  current: [] as PaletteCommand[],
}));
const searchCommands = vi.hoisted(() => ({ current: [] as readonly PaletteCommand[] }));

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    copyCompositeToClipboard?: (scale?: number) => Promise<void>;
    cutPixelsToClipboard?: (scale?: number) => Promise<void>;
    commitSmartObjectContents?: () => Promise<'parent-source-changed' | void>;
    hasInlineTextDraft?: (documentId: string) => boolean;
    openFilePicker?: () => Promise<void>;
    openSamSelection?: () => void;
    previewSelectionOverlay?: (selection: unknown) => void;
    previewLookPreset?: (request: unknown) => boolean;
    readProjectSaveDestination?: () => Pick<ProjectSaveDestination, 'kind'>;
    reviewRecoveryCheckpoints?: () => void;
    saveProject?: () => Promise<boolean>;
    saveCurrentDocument?: () => Promise<boolean>;
    showToast?: (message: string, tone?: string) => void;
  },
}));

type TestDropdownItem = {
  checked?: boolean;
  children?: TestDropdownItem[];
  commandId?: string;
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  managesFocusOnClose?: boolean;
  onSelect?: () => unknown;
  preview?: { show: () => boolean };
  shortcut?: string;
  sideEffect?: string;
  standaloneToggle?: boolean;
};

// Radix only mounts menu rows while the menu is open, and this stand-in
// flattens children into siblings so a leaf stays clickable by name. Nesting is
// therefore invisible in the DOM, so the model handed to the primitive is
// recorded here for the tests that assert menu structure rather than behavior.
const capturedMenus = new Map<string, TestDropdownItem[]>();

function menuTriggerLabel(trigger: React.ReactNode): string {
  const node = trigger as { props?: { children?: unknown } } | null;
  const children = node?.props?.children;

  return typeof children === 'string' ? children : '(unnamed)';
}

function capturedMenu(label: string): TestDropdownItem[] {
  const items = capturedMenus.get(label);

  if (!items) {
    throw new Error(`No menu named "${label}" was rendered. Saw: ${[...capturedMenus.keys()].join(', ')}`);
  }

  return items;
}

function TestDropdown({
  beforeSelect,
  items,
  trigger,
}: {
  beforeSelect?: (item: TestDropdownItem) => boolean;
  items: TestDropdownItem[];
  trigger: React.ReactNode;
}) {
  capturedMenus.set(menuTriggerLabel(trigger), items);

  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button
          aria-label={item.disabledReason ? `${item.label}. ${item.disabledReason}` : item.label}
          data-command-id={item.commandId}
          data-manages-focus-on-close={item.managesFocusOnClose}
          data-shortcut={item.shortcut}
          disabled={item.disabled}
          onClick={() => {
            if (beforeSelect?.(item) === false) return;
            item.onSelect?.();
          }}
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

function TestConfirmDialog({
  body,
  cancelLabel = 'Cancel',
  confirmLabel,
  onConfirm,
  onOpenChange,
  open,
  title,
}: {
  body: string;
  cancelLabel?: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  if (!open) return null;

  return (
    <div role="alertdialog">
      <h2>{title}</h2>
      <p>{body}</p>
      {error ? <p role="alert">{error}</p> : null}
      <button onClick={() => onOpenChange(false)} type="button">{cancelLabel}</button>
      <button
        disabled={confirming}
        onClick={() => {
          void (async () => {
            setConfirming(true);
            setError(null);
            try {
              await onConfirm();
              onOpenChange(false);
            } catch (confirmationError) {
              setError(confirmationError instanceof Error ? confirmationError.message : 'Could not complete this action. Try again.');
            } finally {
              setConfirming(false);
            }
          })();
        }}
        type="button"
      >
        {confirmLabel}
      </button>
    </div>
  );
}

vi.mock('@/ui/primitives/ConfirmDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/ConfirmDialog')>()),
  ConfirmDialog: TestConfirmDialog,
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
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
const recoveryInventory = vi.hoisted(() => ({ read: vi.fn(async (): Promise<unknown> => ({ status: 'read', sessions: [] })) }));
vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/sessionRecovery')>()),
  readRecoveryInventory: recoveryInventory.read,
}));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [...registeredCommands.current].reverse(),
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn((commands: readonly PaletteCommand[]) => {
      registeredCommands.current.push(...commands);
      return { release: vi.fn() };
    }),
  }),
}));

it('keeps the primary file save when the document has an opened project file', () => {
  useEditorStore.setState({ document: createBlankDocument(64, 48, 'Photo'), hubOpen: false });
  const saveCurrentDocument = vi.fn().mockResolvedValue(true);
  canvasActionsMock.current = { saveCurrentDocument, readProjectSaveDestination: () => ({ kind: 'opened-file' }) };
  render(<MenuBar />);

  const save = screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveOpenedProjectFile });
  expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.saveToProjects })).toBeNull();
  expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.saveProjectFile })).toBeNull();
  expect(save.getAttribute('data-command-id')).toBe('editor.file.save-project');
  fireEvent.click(save);
  expect(saveCurrentDocument).toHaveBeenCalledExactlyOnceWith();
  expect([...registeredCommands.current].reverse().find(command => command.id === 'editor.file.save-project'))
    .toMatchObject({ title: 'Save Project', automation: { requiresConfirmation: true } });
});

it('offers configurable image export in File with its existing automation identity', () => {
  useEditorStore.setState({ document: createBlankDocument(64, 48, 'Photo'), hubOpen: false });
  render(<MenuBar />);

  expect(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.menu }).getAttribute('data-command-id'))
    .toBe('editor.file.export-as');
  expect([...registeredCommands.current].reverse().find(command => command.id === 'editor.file.export-as'))
    .toMatchObject({ title: 'Export for Web', automation: { requiresConfirmation: true, requiresInput: true } });
});

it('routes operator Save to the project while registering the file writer under the existing bridge id', async () => {
  const document = createBlankDocument(64, 48, 'Photo');
  useEditorStore.setState({ document, hubOpen: false });
  rememberProjectDocumentLink(document.id, { projectId: 'catalogue', refId: 'photo' });
  const saveProject = vi.fn().mockResolvedValue(true);
  const saveCurrentDocument = vi.fn().mockResolvedValue(true);
  canvasActionsMock.current = { saveProject, saveCurrentDocument };
  const view = render(<MenuBar />);
  try {
    fireEvent.click(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveMenu }));
    expect(saveCurrentDocument).toHaveBeenCalledOnce();
    expect(saveProject).not.toHaveBeenCalled();
    const bridgeCommand = [...registeredCommands.current].reverse().find(command => command.id === 'editor.file.save-project');
    expect(bridgeCommand).toMatchObject({ title: 'Save Project', automation: { requiresConfirmation: true } });
    await bridgeCommand!.run();
    expect(saveProject).toHaveBeenCalledExactlyOnceWith();
    expect(saveCurrentDocument).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    forgetProjectDocumentLink(document.id);
  }
});

it('offers a standalone photo a primary Projects save and a separate file download', async () => {
  useEditorStore.setState({ document: createBlankDocument(64, 48, 'Photo'), hubOpen: false });
  const saveProject = vi.fn().mockResolvedValue(true);
  const saveCurrentDocument = vi.fn().mockResolvedValue(true);
  canvasActionsMock.current = { saveProject, saveCurrentDocument };
  render(<MenuBar />);

  const projects = screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveToProjects });
  const file = screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveProjectFile });
  expect(projects.getAttribute('data-shortcut')).toBeTruthy();
  expect(file.hasAttribute('data-shortcut')).toBe(false);
  fireEvent.click(projects);
  expect(saveCurrentDocument).toHaveBeenCalledOnce();
  expect(saveProject).not.toHaveBeenCalled();
  fireEvent.click(file);
  expect(saveProject).toHaveBeenCalledExactlyOnceWith();
  expect(saveCurrentDocument).toHaveBeenCalledOnce();
});
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands, onOpenChange, onReturnFocus }: {
    commands: readonly PaletteCommand[];
    onOpenChange: (open: boolean) => void;
    onReturnFocus?: () => void;
  }) => {
    searchCommands.current = commands;
    return (
      <div>
        <input aria-label="Command palette search" autoFocus />
        <button onClick={() => { onReturnFocus?.(); onOpenChange(false); }} type="button">Close command palette</button>
      </div>
    );
  },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
// The file the strip's mount loads from also holds every panel; only the mount matters here.
vi.mock('@/ui/layout/lazyEditorChrome', async () => ({
  NextStepsStripMount: (await import('@/ui/canvas/overlay/NextStepsStripMount')).NextStepsStripMount,
}));
vi.mock('@/ui/canvas/overlay/NextStepsStrip', () => ({
  // The strip itself belongs to another surface; what MenuBar owns is the
  // collapsed state it hands over and the write-through when that changes.
  NextStepsStrip: ({ collapsed, onCollapsedChange }: { collapsed: boolean; onCollapsedChange: (next: boolean) => void }) => (
    <button
      data-collapsed={collapsed ? 'true' : 'false'}
      onClick={() => onCollapsedChange(!collapsed)}
      type="button"
    >
      Contextual actions
    </button>
  ),
}));
vi.mock('@/ui/dialogs/DocumentSizeDialog', () => ({ DocumentSizeDialog: () => null }));
vi.mock('@/ui/dialogs/info/DocumentInfoDialog', () => ({
  DocumentInfoDialog: ({ open }: { open: boolean }) => open ? <div data-info-sheet="true" /> : null,
}));
vi.mock('@/ui/dialogs/ExportDialog', () => ({ ExportDialog: () => null }));
vi.mock('@/ui/dialogs/NewLayerDialog', () => ({ NewLayerDialog: () => null }));
vi.mock('@/ui/dialogs/NewGroupDialog', () => ({ NewGroupDialog: () => null }));
vi.mock('@/ui/dialogs/DuplicateLayerDialog', () => ({ DuplicateLayerDialog: () => null }));
vi.mock('@/ui/dialogs/RenameLayerDialog', () => ({ RenameLayerDialog: () => null }));
vi.mock('@/ui/dialogs/TextLayerDialog', () => ({ TextLayerDialog: () => null }));
vi.mock('@/ui/dialogs/SizeOnlyDialog', () => ({ SizeOnlyDialog: () => null }));
vi.mock('@/ui/dialogs/NewGuideDialog', () => ({
  NewGuideDialog: ({ onSubmit, open }: { onSubmit: (position: number) => void; open: boolean }) => (
    open ? <button onClick={() => onSubmit(10)} type="button">Submit the guide</button> : null
  ),
}));
vi.mock('@/ui/dialogs/RecentFilesDialog', () => ({
  RecentFilesDialog: ({ onClear, open }: { onClear: () => void; open: boolean }) => (
    open ? <button onClick={onClear} type="button">Clear recent files</button> : null
  ),
}));
vi.mock('@/ui/dialogs/SelectionAdjustDialog', () => ({ SelectionAdjustDialog: () => null }));
vi.mock('@/ui/dialogs/ColorRangeDialog', () => ({ ColorRangeDialog: () => null }));

import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/canvasCornerSeats';
import { MenuBar } from './MenuBar';
import { LazySurfaceFailure } from './LazySurfaceBoundary';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { opDefinitionsByCategory } from '@/engine/ops/registry';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { publishCanvasDraftHistory } from '@/lib/shell/canvasDraftHistory';
import { endDocumentRedoForCommand, noteCanvasDraft, registerCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { SHORTCUTS, shortcutDisplayLabel } from '@/lib/shell/keymap';
import { AUTOMATION_PANEL_COMMAND_EVENT } from '@/lib/shell/panelDock';
import { clearProPanelDockSplitPercent, persistAutomationPanelCollapsed, persistProPanelDockSplitPercent } from '@/lib/shell/panelDockView';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createSmartObjectContent, createTextContent, type Layer } from '@/model/Layer';
import { layerMaskCreateOptions } from '@/lib/layer/layerMaskActions';
import { BAKED_FILTER_SOURCE_COPY, DENOISE_FILTER_COPY } from '@/lib/wholeLayerFilterCopy';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { MENU_BAR_SELECTION_COPY } from './menuBarSelectionCopy';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { geometryEditNotReadyMessage } from '@/ui/canvas/geometryEditCopy';
import { RECENT_FILES_COPY } from './menuBar/recentFilesCopy';
import { MENU_BAR_COPY } from './menuBarCopy';

afterEach(() => {
  capturedMenus.clear();
  registeredCommands.current = [];
  searchCommands.current = [];
  canvasActionsMock.current = null;
  useAgentWorkspaceStore.setState({ open: false, hubAskProjectId: null });
  useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
  useCreativeStudioLayoutStore.setState({ open: false, returnFocus: null });
  cleanup();
  clearRecentCommands();
  vi.clearAllMocks();
});

describe('image clipboard scale commands', () => {
  it('keeps native copy and cut as the defaults and routes each scale to both clipboard paths', async () => {
    const copyCompositeToClipboard = vi.fn(async (_scale?: number) => undefined);
    const cutPixelsToClipboard = vi.fn(async (_scale?: number) => undefined);
    canvasActionsMock.current = { copyCompositeToClipboard, cutPixelsToClipboard, previewSelectionOverlay: vi.fn() };
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Clipboard scale'),
      experienceMode: 'pro', // Essentials leaves the At Scale submenus to Search Commands.
      hubOpen: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    // File's copy rows are palette-only: Edit ▸ Copy Merged is the same action in the menus.
    expect(capturedMenu('File').some((item) => item.label.startsWith('Copy to Clipboard'))).toBe(false);
    const paletteRun = (id: string) => act(() => { void registeredCommands.current.find((command) => command.id === id)?.run(); });
    paletteRun('editor.file.copy-to-clipboard');
    paletteRun('editor.file.copy-to-clipboard-at-75-percent');
    await user.click(screen.getByRole('button', { name: 'Copy Merged at 50%' }));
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

describe('history commands', () => {
  function findRow(items: readonly TestDropdownItem[], match: (item: TestDropdownItem) => boolean): TestDropdownItem | undefined {
    for (const item of items) {
      if (match(item)) return item;
      const nested = item.children ? findRow(item.children, match) : undefined;
      if (nested) return nested;
    }
    return undefined;
  }

  it('names and steps an unfinished canvas draft in Undo and Redo, then goes back to the document', () => {
    const { undo: nativeUndo, redo: nativeRedo } = useEditorStore.getState();
    const undo = vi.fn(), redo = vi.fn(), step = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft'), experienceMode: 'pro', hubOpen: false, undo, redo });
    const row = (id: string) => findRow(capturedMenu('Edit'), (item) => item.commandId === id);
    const rows = () => ['editor.edit.undo', 'editor.edit.redo'].map((id) => [row(id)?.label, row(id)?.disabled]);
    try {
      render(<MenuBar />);
      const documentRows = rows();
      act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Pen anchor', canUndo: true, canRedo: false, step } }));
      expect(rows()).toEqual([['Undo Pen anchor', false], ['Redo', true]]);
      act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Pen anchor', canUndo: true, canRedo: true, step } }));
      expect(rows()).toEqual([['Undo Pen anchor', false], ['Redo Pen anchor', false]]);
      act(() => { row('editor.edit.undo')?.onSelect?.(); row('editor.edit.redo')?.onSelect?.(); });
      expect(step.mock.calls).toEqual([['undo'], ['redo']]);
      expect([undo, redo].map((call) => call.mock.calls.length)).toEqual([0, 0]);
      act(() => useCanvasDraftHistoryStore.setState({ draft: null }));
      expect(rows()).toEqual(documentRows);
    } finally {
      useCanvasDraftHistoryStore.setState({ draft: null });
      useEditorStore.setState({ undo: nativeUndo, redo: nativeRedo });
    }
  });

  it('sends Undo, Redo, Step Backward and Step Forward as presses, so ones made while a step loads wait their turn', () => {
    const { undo: nativeUndo, redo: nativeRedo } = useEditorStore.getState();
    const undo = vi.fn(), redo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'History presses'), experienceMode: 'pro', hubOpen: false, undo, redo });
    try {
      render(<MenuBar />);
      const edit = capturedMenu('Edit');
      for (const match of [
        (item: TestDropdownItem) => item.commandId === 'editor.edit.undo',
        (item: TestDropdownItem) => item.commandId === 'editor.edit.redo',
      ]) {
        const row = findRow(edit, match);
        expect(row?.onSelect).toBeTypeOf('function');
        act(() => { row?.onSelect?.(); });
      }
      // The two Step rows left the menu for the palette, same handlers, same command ids.
      expect(findRow(edit, (item) => item.label === 'Step Backward')).toBeUndefined();
      expect(findRow(edit, (item) => item.label === 'Step Forward')).toBeUndefined();
      for (const id of ['editor.edit.step-backward', 'editor.edit.step-forward']) {
        const command = registeredCommands.current.find((entry) => entry.id === id);
        expect(command, id).toBeDefined();
        act(() => { void command?.run(); });
      }

      expect(undo.mock.calls).toEqual([['press'], ['press']]);
      expect(redo.mock.calls).toEqual([['press'], ['press']]);
    } finally {
      useEditorStore.setState({ undo: nativeUndo, redo: nativeRedo });
    }
  });
});

describe('Undo in the menu and the palette over an unfinished canvas draft', () => {
  it('names and takes the draft step while it is the newest, then the document edit; automation keeps to the document', () => {
    const nativeUndo = useEditorStore.getState().undo;
    const undo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft undo'), experienceMode: 'pro', hubOpen: false, undo });
    let points = [{}, {}];
    const read = () => (points.length ? { kind: 'pen', label: 'Pen anchor', points } : null);
    const release = registerCanvasDraftUndo({ read, stepBack: () => { points = points.slice(0, -1); } });
    const edit = { label: 'Layer Opacity', do: () => undefined, undo: () => undefined };
    const push = () => act(() => useEditorStore.setState(({ history }) => ({ history: { ...history, undoStack: [...history.undoStack, edit] } })));
    const row = () => capturedMenu('Edit').find((item) => item.commandId === 'editor.edit.undo')!;
    const automationCommand = (id: string) => [...registeredCommands.current].reverse().find((command) => command.id === id);
    try {
      render(<MenuBar />);
      act(() => noteCanvasDraft(read()));
      expect(row()).toMatchObject({ label: 'Undo Pen anchor', disabled: false });
      // Automation sees only the document, which has nothing to undo yet.
      expect(automationCommand('editor.edit.undo')).toMatchObject({ title: 'Undo', enabled: false });

      push();
      expect(row().label).toBe('Undo Layer Opacity');
      // The step's own words never make Undo a command that needs a yes.
      act(() => useEditorStore.setState(({ history }) => ({ history: { ...history, undoStack: [{ ...edit, label: 'Save selection' }] } })));
      expect(automationCommand('editor.edit.undo')?.automation).toMatchObject({ requiresConfirmation: false, sideEffect: 'reversible-edit' });
      act(() => { row().onSelect?.(); });
      expect([undo.mock.calls, points.length]).toEqual([[['press']], 2]);

      act(() => useEditorStore.setState(({ history }) => ({ history: { ...history, undoStack: [] } })));
      act(() => { row().onSelect?.(); });
      expect([undo.mock.calls.length, points.length]).toEqual([1, 1]);
      act(() => { void automationCommand('editor.edit.step-backward')?.run(); });
      expect([undo.mock.calls.length, points.length]).toEqual([2, 1]);
      act(() => { row().onSelect?.(); });
      expect(row()).toMatchObject({ label: 'Undo', disabled: true });
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
      useEditorStore.setState({ undo: nativeUndo });
    }
  });
});

describe('a box the canvas closed', () => {
  it('is named and brought back by Redo in the menu before any document step', () => {
    const nativeRedo = useEditorStore.getState().redo;
    const redo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft redo'), experienceMode: 'pro', hubOpen: false, redo });
    let box = { kind: 'crop', label: 'Crop box', mark: 'a' } as { kind: string; label: string; mark: string } | null;
    const release = registerCanvasDraftUndo({
      read: () => box,
      stepBack: () => { const closed = box; box = null; return () => { box = closed; return true; }; },
    });
    const row = () => capturedMenu('Edit').find((item) => item.commandId === 'editor.edit.redo')!;
    try {
      render(<MenuBar />);
      act(() => { noteCanvasDraft(box); undoCanvasDraft(); });
      expect([box, row().label, row().disabled]).toEqual([null, 'Redo Crop box', false]);
      act(() => { row().onSelect?.(); });
      expect([box?.mark, row().label, redo.mock.calls.length]).toEqual(['a', 'Redo', 0]);
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
      useEditorStore.setState({ redo: nativeRedo });
    }
  });

  it('REVIEW 3: automation Redo keeps to the document while a box the person closed waits', () => {
    const nativeRedo = useEditorStore.getState().redo;
    const redo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft redo'), experienceMode: 'pro', hubOpen: false, redo });
    let box = { kind: 'crop', label: 'Crop box', mark: 'a' } as { kind: string; label: string; mark: string } | null;
    const release = registerCanvasDraftUndo({ read: () => box, stepBack: () => { const closed = box; box = null; return () => { box = closed; return true; }; } });
    const automationCommand = (id: string) => [...registeredCommands.current].reverse().find((command) => command.id === id);
    try {
      render(<MenuBar />);
      act(() => { noteCanvasDraft(box); undoCanvasDraft(); });
      expect(automationCommand('editor.edit.redo')?.title).toBe('Redo');
      act(() => { void automationCommand('editor.edit.redo')?.run(); });
      expect(box).toBeNull();
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
      useEditorStore.setState({ redo: nativeRedo });
    }
  });

  it('REVIEW 3: Redo never runs a document step under the name of a box that cannot come back', () => {
    const nativeRedo = useEditorStore.getState().redo;
    const redo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft redo'), experienceMode: 'pro', hubOpen: false, redo });
    let box = { kind: 'crop', label: 'Crop box', mark: 'a' } as { kind: string; label: string; mark: string } | null;
    const release = registerCanvasDraftUndo({ read: () => box, stepBack: () => { box = null; return () => false; } });
    const row = () => capturedMenu('Edit').find((item) => item.commandId === 'editor.edit.redo')!;
    try {
      render(<MenuBar />);
      act(() => { noteCanvasDraft(box); undoCanvasDraft(); });
      expect(row().label).toBe('Redo Crop box');
      act(() => { row().onSelect?.(); });
      expect(redo).not.toHaveBeenCalled();
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
      useEditorStore.setState({ redo: nativeRedo });
    }
  });

  it('automation Redo and Step Forward keep to the document, name and disable from History, and refuse while text is open', () => {
    const nativeRedo = useEditorStore.getState().redo;
    const redo = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Draft redo'), experienceMode: 'pro', hubOpen: false, redo });
    let box = { kind: 'crop', label: 'Crop box', mark: 'a' } as { kind: string; label: string; mark: string } | null;
    const release = registerCanvasDraftUndo({
      read: () => box,
      stepBack: () => {
        const closed = box;
        box = null;
        return {
          canRestore: () => useEditorStore.getState().activeTool === 'crop',
          restore: () => { box = closed; return true; },
        };
      },
    });
    const automationCommand = (id: string) => [...registeredCommands.current].reverse().find((command) => command.id === id);
    const edit = { label: 'Brush', do: () => undefined, undo: () => undefined };
    const row = () => capturedMenu('Edit').find((item) => item.commandId === 'editor.edit.redo')!;
    try {
      act(() => useEditorStore.getState().setActiveTool('crop'));
      render(<MenuBar />);
      act(() => { noteCanvasDraft(box); undoCanvasDraft(); });
      expect(automationCommand('editor.edit.redo')).toMatchObject({ title: 'Redo', enabled: false, disabledReason: 'Nothing to redo' });
      expect(automationCommand('editor.edit.step-forward')).toMatchObject({ enabled: false, disabledReason: 'Nothing to redo' });
      expect(row().label).toBe('Redo Crop box');

      // A document Redo exists alongside a newer closed crop box: automation sees the document; switching tools refreshes the menu.
      act(() => { row().onSelect?.(); });
      expect(box?.mark).toBe('a');
      act(() => useEditorStore.setState(({ history }) => ({ history: { ...history, redoStack: [edit] } })));
      act(() => { undoCanvasDraft(); });
      expect(row().label).toBe('Redo Crop box');
      expect(automationCommand('editor.edit.redo')).toMatchObject({ title: 'Redo Brush', enabled: true });
      act(() => { void automationCommand('editor.edit.step-forward')?.run(); });
      expect([redo.mock.calls, box]).toEqual([[['press']], null]);

      act(() => useEditorStore.getState().setActiveTool('move'));
      expect(row().label).toBe('Redo Brush');
      act(() => useEditorStore.getState().setActiveTool('crop'));
      expect(row().label).toBe('Redo Crop box');

      // Open text refuses automation Redo and Step Forward.
      const refused = vi.fn();
      const releaseText = publishCanvasDraftHistory({ stepLabel: 'Text edit', canUndo: false, canRedo: true, step: vi.fn(), refuseDocumentUndo: refused });
      try {
        act(() => { void automationCommand('editor.edit.redo')?.run(); });
        act(() => { void automationCommand('editor.edit.step-forward')?.run(); });
        expect([redo.mock.calls.length, refused.mock.calls.length]).toEqual([1, 2]);
      } finally {
        act(releaseText);
      }

      // Ending Redo after editing a reopened Ask draft disables Edit > Redo, Clear History, and automation Redo.
      act(() => useEditorStore.getState().setActiveTool('move'));
      const clearRow = () => capturedMenu('Edit').find((item) => item.label === 'Clear History')!;
      expect(clearRow().disabled).toBe(false);
      act(() => { endDocumentRedoForCommand(edit); });
      expect(row().disabled).toBe(true);
      expect(clearRow().disabled).toBe(true);
      expect(automationCommand('editor.edit.redo')).toMatchObject({ title: 'Redo', enabled: false, disabledReason: 'Nothing to redo' });
      expect(automationCommand('editor.edit.step-forward')).toMatchObject({ enabled: false, disabledReason: 'Nothing to redo' });
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
      useEditorStore.setState({ redo: nativeRedo });
    }
  });

  it.each([false, true])('closing Search Commands with a path open leaves focus on something usable (Hub open: %s)', async (hubOpen) => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Palette focus'), experienceMode: 'pro', hubOpen });
    // CanvasView makes the canvas inert while the Hub covers it.
    render(<><section id="canvas-workspace" tabIndex={-1} ref={(node) => { if (node) node.inert = hubOpen; }} /><MenuBar /></>);
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    act(() => noteCanvasDraft({ kind: 'pen', label: 'Pen anchor', points: [{}, {}] }));
    try {
      fireEvent.keyDown(window, { key: 'k', metaKey: true });
      fireEvent.click(await screen.findByRole('button', { name: 'Close command palette' }));
      const active = globalThis.document.activeElement as HTMLElement;
      // jsdom focuses inert elements; a browser does not and leaves focus on the page.
      expect({ canvas: active.id === 'canvas-workspace', inert: Boolean(active.inert) }).toEqual({ canvas: !hubOpen, inert: false });
    } finally { act(() => noteCanvasDraft(null)); rects.mockRestore(); useEditorStore.setState({ hubOpen: false }); }
  });

  it('gives the keyboard back to the Transform Selection box when the palette closes over it', async () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Palette focus'), experienceMode: 'pro', hubOpen: false });
    render(<><section id="canvas-workspace"><div data-testid="selection-box" data-transform-selection="box" tabIndex={0} /></section><MenuBar /></>);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Close command palette' }));
    expect(globalThis.document.activeElement).toBe(screen.getByTestId('selection-box'));
  });
});

describe('explicit panel focus commands (Go to Panel)', () => {
  it.each(['pro', 'essentials'] as const)('can refocus an already-selected Inspector in %s', async (experienceMode) => {
    const previous = useEditorStore.getState();
    useEditorStore.setState({
      document: createBlankDocument(16, 8, 'Panel focus'),
      experienceMode,
      hubOpen: false,
      panelDockFocusRequest: null,
      showPanels: true,
    });
    useEditorStore.getState().focusPanel('properties');
    const user = userEvent.setup();
    render(<MenuBar />);

    try {
      const command = screen.getByRole('button', { name: 'Go to Adjust Panel' });
      expect((command as HTMLButtonElement).disabled).toBe(false);
      expect(command.getAttribute('data-manages-focus-on-close')).toBe('true');
      await user.click(command);
      const firstRequest = useEditorStore.getState().panelDockFocusRequest;
      expect(firstRequest?.panel).toBe('properties');
      await user.click(command);
      expect(useEditorStore.getState().panelDockFocusRequest?.generation).toBeGreaterThan(firstRequest?.generation ?? 0);
    } finally {
      cleanup();
      useEditorStore.setState({
        activeEssentialPanel: previous.activeEssentialPanel,
        collapsedPanels: previous.collapsedPanels,
        document: previous.document,
        experienceMode: previous.experienceMode,
        hubOpen: previous.hubOpen,
        panelDockFocusRequest: null,
        showPanels: previous.showPanels,
      });
    }
  });
});

describe('named tone adjustments', () => {
  it.each([
    { type: 'levels', entry: 'auditioned menu', experienceMode: 'essentials', askSeat: 'rail' },
    { type: 'curves', entry: 'menu', experienceMode: 'pro', askSeat: 'column' },
    { type: 'levels', entry: 'shortcut', experienceMode: 'pro', askSeat: 'closed' },
    { type: 'curves', entry: 'shortcut', experienceMode: 'essentials', askSeat: 'closed' },
  ] as const)('opens the $type editor directly in $experienceMode from the $entry', ({ type, entry, experienceMode, askSeat }) => {
    const previous = useEditorStore.getState();
    const previousAsk = useAgentWorkspaceStore.getState();
    const definition = opDefinitionsByCategory().find(group => group.category === 'Tone')!.ops.find(op => op.type === type)!;
    const document = createBlankDocument(64, 48, 'Tone entry');
    useEditorStore.setState({
      document, activeLayerId: document.activeLayerId, selectedEffectId: null, hubOpen: false, experienceMode,
      activeEssentialPanel: 'layers', collapsedPanels: { ...previous.collapsedPanels, layers: false, properties: true },
      showPanels: false, panelDockFocusRequest: null,
    });
    useAgentWorkspaceStore.setState({
      open: askSeat !== 'closed', surface: 'ask', sharedRowAvailable: askSeat === 'rail',
      askDockExpanded: false, editorPanelsVisible: false,
    });
    useEditorStore.getState().clearHistory();
    canvasActionsMock.current = { previewLookPreset: () => true };
    const view = render(<MenuBar />);

    try {
      const item = capturedMenu('Filter').find(row => row.label === 'Light')!.children!.find(row => row.label === definition.label)!;
      if (entry === 'auditioned menu') {
        expect(item.preview?.show()).toBe(true);
        expect(useEditorStore.getState().document).toBe(document);
        expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
        expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
      }
      expect(item.managesFocusOnClose).toBe(true);
      if (entry === 'shortcut') {
        fireEvent.keyDown(window.document.body, { key: type === 'levels' ? 'l' : 'm', ctrlKey: true });
      } else {
        act(() => item.onSelect?.());
      }

      const state = useEditorStore.getState();
      expect(state.experienceMode).toBe(experienceMode);
      expect(state.showPanels).toBe(true);
      if (experienceMode === 'essentials') expect(state.activeEssentialPanel).toBe('properties');
      else expect(state.collapsedPanels).toMatchObject({ layers: false, properties: false });
      expect(useAgentWorkspaceStore.getState()).toMatchObject({
        open: askSeat !== 'closed', askDockExpanded: askSeat === 'rail', editorPanelsVisible: askSeat === 'column',
      });
      expect(state.history.undoStack).toHaveLength(1);
      expect(state.document?.layers[0]?.effects).toEqual([expect.objectContaining({ type, id: state.selectedEffectId })]);
      expect(state.panelDockFocusRequest).toMatchObject({
        panel: 'properties',
        target: { kind: 'effect', documentId: document.id, layerId: document.activeLayerId, nodeId: state.selectedEffectId, firstControl: true },
      });
      act(() => state.undo());
      expect(useEditorStore.getState().document?.layers[0]?.effects).toEqual([]);
    } finally {
      view.unmount();
      useEditorStore.setState(previous);
      useAgentWorkspaceStore.setState(previousAsk);
    }
  });

  it.each([
    { menu: 'Filter', group: 'Light', label: 'Exposure', type: 'exposure' },
    { menu: 'Filter', group: 'Color', label: 'White Balance', type: 'color-temperature' },
    { menu: 'Filter', group: 'Color', label: 'Hue-Saturation', type: 'hue-saturation' },
    { menu: 'Filter', group: 'Color', label: 'Color Balance', type: 'color-balance' },
    { menu: 'Filter', group: 'Sharp and Soft', label: 'Gaussian Blur', type: 'gaussian-blur' },
    { menu: 'Filter', group: 'Sharp and Soft', label: 'Sharpen', type: 'sharpen' },
  ] as const)('reveals Inspector and reuses an untouched $label node instead of stacking duplicates', ({ menu, group, label, type }) => {
    const previous = useEditorStore.getState();
    const document = createBlankDocument(64, 48, 'Menu effect entry');
    useEditorStore.setState({
      document, activeLayerId: document.activeLayerId, selectedEffectId: null, hubOpen: false,
      experienceMode: 'essentials', activeEssentialPanel: 'layers',
      collapsedPanels: { ...previous.collapsedPanels, layers: false, properties: true },
      showPanels: false, panelDockFocusRequest: null,
    });
    useEditorStore.getState().clearHistory();
    const previewRequests: unknown[] = [];
    canvasActionsMock.current = {
      previewLookPreset: (request) => { previewRequests.push(request); return true; },
    };
    const view = render(<MenuBar />);

    try {
      const findItem = () => {
        const rows = capturedMenu(menu);
        const direct = rows.find((row) => row.label === label && !row.children);
        if (direct) return direct;
        return rows.find((row) => row.label === group)!.children!.find((row) => row.label === label)!;
      };
      const firstItem = findItem();
      expect(firstItem.managesFocusOnClose).toBe(true);
      act(() => firstItem.onSelect?.());

      const afterFirst = useEditorStore.getState();
      expect(afterFirst.showPanels).toBe(true);
      expect(afterFirst.activeEssentialPanel).toBe('properties');
      expect(afterFirst.history.undoStack).toHaveLength(1);
      expect(afterFirst.document?.layers[0]?.effects.map((node) => node.type)).toEqual([type]);
      const nodeId = afterFirst.selectedEffectId!;
      expect(afterFirst.panelDockFocusRequest).toMatchObject({
        panel: 'properties',
        target: { kind: 'effect', documentId: document.id, layerId: document.activeLayerId, nodeId, firstControl: true },
      });

      // Collapse back to Layers, hover-preview the same item, then click it again: reopens without stacking.
      act(() => useEditorStore.setState({ activeEssentialPanel: 'layers', panelDockFocusRequest: null }));
      const secondItem = findItem();
      expect(secondItem.preview?.show()).toBe(true);
      act(() => secondItem.onSelect?.());

      const afterSecond = useEditorStore.getState();
      expect(afterSecond.document?.layers[0]?.effects.map((node) => node.type)).toEqual([type]);
      expect(afterSecond.history.undoStack).toHaveLength(1);
      expect(afterSecond.selectedEffectId).toBe(nodeId);
      expect(afterSecond.activeEssentialPanel).toBe('properties');
      expect(afterSecond.panelDockFocusRequest).toMatchObject({
        panel: 'properties',
        target: { kind: 'effect', documentId: document.id, layerId: document.activeLayerId, nodeId, firstControl: true },
      });
      expect(previewRequests.at(-1)).toMatchObject({ kind: 'hide' });
    } finally {
      view.unmount();
      useEditorStore.setState(previous);
    }
  });

  it('keeps Invert as an instant command without forcing Inspector open', () => {
    const previous = useEditorStore.getState();
    const document = createBlankDocument(64, 48, 'Instant invert');
    useEditorStore.setState({
      document, activeLayerId: document.activeLayerId, selectedEffectId: null, hubOpen: false,
      experienceMode: 'essentials', activeEssentialPanel: 'layers',
      collapsedPanels: { ...previous.collapsedPanels, layers: false, properties: true },
      showPanels: false, panelDockFocusRequest: null,
    });
    useEditorStore.getState().clearHistory();
    const view = render(<MenuBar />);

    try {
      const invert = capturedMenu('Filter').find((row) => row.label === 'Color')!.children!.find((row) => row.label === 'Invert')!;
      expect(invert.managesFocusOnClose).toBeUndefined();
      act(() => invert.onSelect?.());

      const state = useEditorStore.getState();
      expect(state.document?.layers[0]?.effects.map((node) => node.type)).toEqual(['invert-perceptual']);
      expect(state.showPanels).toBe(false);
      expect(state.activeEssentialPanel).toBe('layers');
      expect(state.panelDockFocusRequest).toBeNull();
    } finally {
      view.unmount();
      useEditorStore.setState(previous);
    }
  });

});

describe('Window panel commands under the Essentials focus dock', () => {
  it('refuses Collapse All Panels and Expand All Panels with one byte-identical sentence', () => {
    // Both rows are disabled by the same `essentialsFocusDock` boolean and used
    // to state it in two vocabularies, 210px and 230px against Dropdown's 200px
    // chip - the only two truncations in the Window menu.
    const previous = useEditorStore.getState();
    useEditorStore.setState({
      document: createBlankDocument(16, 8, 'Focus dock'),
      experienceMode: 'essentials',
      hubOpen: false,
    });
    render(<MenuBar />);

    try {
      const window = capturedMenu('Window');
      const collapse = window.find((item) => item.label === 'Collapse All Panels');
      const expand = window.find((item) => item.label === 'Expand All Panels');

      expect(collapse?.disabled).toBe(true);
      expect(expand?.disabled).toBe(true);
      expect(collapse?.disabledReason).toBe(menuCommandsCopy.essentialsFocusesOnePanel);
      expect(expand?.disabledReason).toBe(collapse?.disabledReason);
      expect(menuCommandsCopy.essentialsFocusesOnePanel.length).toBeLessThanOrEqual(33);
    } finally {
      cleanup();
      useEditorStore.setState({
        document: previous.document,
        experienceMode: previous.experienceMode,
        hubOpen: previous.hubOpen,
      });
    }
  });
});

describe('File on the Project Hub', () => {
  function renderHubFile(importFolder: (() => void) | null) {
    const previous = useEditorStore.getState();
    const newProject = vi.fn();
    const unpublish = publishHubFileMenuCommands({ newProject, importFolder });
    useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: true });
    render(<MenuBar />);
    return {
      newProject,
      restore: () => {
        cleanup();
        unpublish();
        useEditorStore.setState({ document: previous.document, experienceMode: previous.experienceMode, hubOpen: previous.hubOpen });
      },
    };
  }

  it('leaves Import Folder out where Start hides it, and both rows out of the editor', () => {
    const hub = renderHubFile(null);
    try {
      expect(capturedMenu('File').slice(0, 3).map(item => item.label)).toEqual(['New Project…', '-', 'New Canvas…']);
    } finally {
      hub.restore();
    }
    useEditorStore.setState({ hubOpen: false });
    const unpublish = publishHubFileMenuCommands({ newProject: vi.fn(), importFolder: vi.fn() });
    render(<MenuBar />);
    try {
      const labels = capturedMenu('File').map(item => item.label);
      expect(labels).not.toContain('New Project…');
      expect(labels).not.toContain('Import Folder…');
    } finally {
      cleanup();
      unpublish();
    }
  });
});

describe('Edit on a project page', () => {
  it('names what Undo and Redo act on, runs the page’s own handlers, and goes with the page', async () => {
    const previous = useEditorStore.getState();
    const undo = vi.fn(), redo = vi.fn();
    const unpublish = publishProjectUndoMenu({ projectId: 'menu-undo', createdAt: 1, busy: false, undo, redo });
    useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: true });
    render(<MenuBar />);
    const rows = () => capturedMenu('Edit').map(item => [item.label, Boolean(item.disabled)]);
    try {
      expect(rows()).toEqual([['Undo', true], ['Redo', true], ['-', false], ['Preferences…', false]]);
      const change: ProjectChange = { projectId: 'menu-undo', createdAt: 1, field: 'rating', changes: [{ id: 'a', before: null, after: 3 }] };
      await act(async () => { await recordedWrite('menu-undo', async () => null, () => change); });
      expect(rows().slice(0, 2)).toEqual([['Undo Rating', false], ['Redo', true]]);
      capturedMenu('Edit')[0]!.onSelect!();
      expect(undo).toHaveBeenCalledTimes(1);
      act(() => takeBackProjectChange(change));
      expect(rows().slice(0, 2)).toEqual([['Undo', true], ['Redo Rating', false]]);
      capturedMenu('Edit')[1]!.onSelect!();
      expect(redo).toHaveBeenCalledTimes(1);
      let unpublishBusy = () => undefined as void;
      act(() => { unpublishBusy = publishProjectUndoMenu({ projectId: 'menu-undo', createdAt: 1, busy: true, undo, redo }); });
      expect(rows().slice(0, 2)).toEqual([['Undo', true], ['Redo Rating', true]]);
      expect(capturedMenu('Edit')[1]!.disabledReason).toBe(menuCommandsCopy.projectBusy);
      act(() => unpublishBusy());
      expect(rows()).toEqual([['Preferences…', false]]);
    } finally {
      cleanup();
      unpublish();
      clearProjectChanges('menu-undo');
      useEditorStore.setState({ document: previous.document, experienceMode: previous.experienceMode, hubOpen: previous.hubOpen });
    }
  });
});

describe('commands during a canvas text draft', () => {
  function renderTextCommands() {
    const previous = useEditorStore.getState();
    const document = createBlankDocument(120, 60, 'Canvas text');
    const layer = {
      ...createRasterLayer({ name: 'Headline', width: 40, height: 20, offset: { x: 13, y: 5 } }),
      text: { ...createTextContent(40, 20), content: 'Headline' },
    };
    useEditorStore.getState().setDocument({ ...document, activeLayerId: layer.id, layers: [...document.layers, layer] });
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false });
    const before = useEditorStore.getState();
    const hasInlineTextDraft = vi.fn((documentId: string) => documentId === document.id);
    const showToast = vi.fn();
    canvasActionsMock.current = { hasInlineTextDraft, showToast };
    const view = render(<MenuBar />);
    return { before, hasInlineTextDraft, showToast, close: () => { view.unmount(); useEditorStore.setState(previous, true); } };
  }

  it.each([
    'Rasterize Text Layer',
    'Align Layer Left',
    'Snap Layer to Canvas Bottom Right',
    'Flip Layer Horizontal',
    'Center Text in Canvas',
    'Fit Text to Canvas',
  ])('guards the Layer menu action %s', (label) => {
    const { before, hasInlineTextDraft, showToast, close } = renderTextCommands();
    try {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(hasInlineTextDraft).toHaveBeenCalledExactlyOnceWith(before.document?.id);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(showToast).toHaveBeenCalledExactlyOnceWith(textPlacementCopy.finishCanvasDraft, 'info', undefined, undefined,
        expect.objectContaining({ ending: { kind: 'condition', key: 'inline-text-draft' } }));

      if (label === 'Rasterize Text Layer') {
        hasInlineTextDraft.mockReturnValue(false);
        fireEvent.click(screen.getByRole('button', { name: label }));
        expect(useEditorStore.getState().document?.layers.find(layer => layer.id === before.activeLayerId)?.text).toBeUndefined();
        expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
      }
    } finally {
      close();
    }
  });

  it.each(['Rasterize Text Layer', 'Apply Hero Type Style', 'Apply Soft Shadow FX'])(
    'guards the Command Palette action %s', async (title) => {
      const { before, hasInlineTextDraft, showToast, close } = renderTextCommands();
      try {
        await userEvent.setup().keyboard('{Meta>}k{/Meta}');
        await screen.findByRole('textbox', { name: 'Command palette search' });
        const command = searchCommands.current.find(candidate => candidate.title === title);
        expect(command?.enabled).toBe(true);
        act(() => { command?.run(); });
        expect(hasInlineTextDraft).toHaveBeenCalledExactlyOnceWith(before.document?.id);
        expect(useEditorStore.getState().document).toBe(before.document);
        expect(useEditorStore.getState().history).toBe(before.history);
        expect(showToast).toHaveBeenCalledExactlyOnceWith(textPlacementCopy.finishCanvasDraft, 'info', undefined, undefined,
          expect.objectContaining({ ending: { kind: 'condition', key: 'inline-text-draft' } }));
      } finally {
        close();
      }
    },
  );
});

describe('Layer effects presets in the Command Palette', () => {
  it.each([
    ['adjustment', "Adjustment layers can't show layer styles. Select a pixel or text layer."],
    ['group', "Groups can't show layer styles. Select a pixel or text layer."],
    ['raster', undefined],
  ] as const)('gates Apply Soft Shadow FX on a %s layer with the store refusal', async (kind, reason) => {
    const previous = useEditorStore.getState();
    const base = createBlankDocument(64, 48, 'FX presets');
    const layer = kind === 'adjustment'
      ? createAdjustmentLayer({ name: 'Tone', width: 64, height: 48, effects: [] })
      : kind === 'group'
        ? createGroupLayer({ name: 'Group', width: 64, height: 48 })
        : createRasterLayer({ name: 'Pixels', width: 64, height: 48 });
    useEditorStore.getState().setDocument({ ...base, activeLayerId: layer.id, layers: [...base.layers, layer] });
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false });
    const view = render(<MenuBar />);
    try {
      await userEvent.setup().keyboard('{Meta>}k{/Meta}');
      await screen.findByRole('textbox', { name: 'Command palette search' });
      const command = searchCommands.current.find(candidate => candidate.title === 'Apply Soft Shadow FX');
      expect([command?.enabled, command?.disabledReason]).toEqual([reason === undefined, reason]);
    } finally {
      view.unmount();
      useEditorStore.setState(previous, true);
    }
  });
});

describe('lazy command palette launcher', () => {
  it.each([false, true])('routes exact Histogram search to the Inspector readout ahead of edits (Ask open: %s)', async (askOpen) => {
    const previous = useEditorStore.getState();
    const previousAsk = useAgentWorkspaceStore.getState();
    const photo = createBlankDocument(64, 48, 'Palette');
    useEditorStore.getState().setDocument(photo);
    useEditorStore.setState({
      activeEssentialPanel: 'layers', experienceMode: 'essentials', hubOpen: false, showPanels: askOpen, zenMode: false,
    });
    useAgentWorkspaceStore.setState({ open: askOpen, sharedRowAvailable: askOpen, askDockExpanded: false, editorPanelsVisible: false });
    const before = useEditorStore.getState();
    const user = userEvent.setup();
    const view = render(<MenuBar />);

    try {
      await user.keyboard('{Meta>}k{/Meta}');
      await screen.findByRole('textbox', { name: 'Command palette search' });
      await waitFor(() => expect(searchCommands.current.find(command => command.title === 'Levels')?.keywords).toContain('histogram'));

      const matches = rankPaletteCommands(searchCommands.current, HISTOGRAM_COPY.title);
      const best = matches[firstActiveResultIndex(matches)]?.command;
      expect(best).toMatchObject({ title: HISTOGRAM_COPY.title, enabled: true, managesFocusOnClose: true });
      expect(matches.slice(1).map(match => match.command.title)).toEqual(expect.arrayContaining(['New Levels Adjustment Layer', 'Levels', 'Equalize']));
      expect(registeredCommands.current.some(command => command.id === best?.id)).toBe(false);

      act(() => { best?.run(); });
      const after = useEditorStore.getState();
      expect(after).toMatchObject({
        activeEssentialPanel: 'properties', showPanels: true,
        panelDockFocusRequest: { panel: 'properties', target: { kind: 'disclosure', id: 'histogram', documentId: photo.id, layerId: photo.activeLayerId } },
      });
      expect(after.document).toBe(before.document);
      expect(after.history).toBe(before.history);
      expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: askOpen, askDockExpanded: askOpen });

      act(() => useEditorStore.getState().setDocument(null));
      const emptyMatches = rankPaletteCommands(searchCommands.current, HISTOGRAM_COPY.title);
      expect(emptyMatches[firstActiveResultIndex(emptyMatches)]?.command).toMatchObject({
        title: HISTOGRAM_COPY.title, enabled: false, disabledReason: menuCommandsCopy.openOrCreateDocument,
      });
    } finally {
      view.unmount();
      useEditorStore.setState(previous);
      useAgentWorkspaceStore.setState(previousAsk);
    }
  });

  it('opens synchronously from Cmd/Ctrl+K, focuses the loaded search, and restores the launcher on close', async () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Palette'), hubOpen: false });
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.keyboard('{Meta>}k{/Meta}');
    const search = await screen.findByRole('textbox', { name: 'Command palette search' });
    expect(document.activeElement).toBe(search);

    await user.click(screen.getByRole('button', { name: 'Close command palette' }));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: new RegExp(`^Open ${ASK_ENTRY_COPY.searchTitle},`) }));
  });
});

it('offers Preferences and View Appearance in the Start menu and keeps Hub-safe commands enabled in the catalog before a document opens', () => {
  useEditorStore.setState({ document: null, hubOpen: true });
  render(<MenuBar />);

  expect(capturedMenu('Edit').map((item) => item.label)).toEqual(['Preferences…']);
  expect(capturedMenu('View').map((item) => item.label)).toEqual(['Appearance']);
  expect(registeredCommands.current.find((command) => command.id === 'editor.edit.preferences'))
    .toMatchObject({ title: 'Preferences', group: 'Edit', enabled: true, automation: { requiresInput: true } });
  expect(registeredCommands.current.find((command) => command.title === 'Try Sample'))
    .toMatchObject({ enabled: true });
  expect(registeredCommands.current.find((command) => command.title === 'Paste Photo'))
    .toMatchObject({ enabled: true });
  expect(registeredCommands.current.find((command) => command.id === 'editor.window.agent-run'))
    .toMatchObject({ enabled: true });
  expect(registeredCommands.current.find((command) => command.id === 'editor.view.toggle-theme'))
    .toMatchObject({ enabled: true });
  expect(registeredCommands.current.find((command) => command.title === 'Undo'))
    .toMatchObject({ enabled: false });
});

it('handles Cmd/Ctrl+O on the Hub by opening the file picker', () => {
  const openFilePicker = vi.fn(async () => undefined);
  canvasActionsMock.current = { openFilePicker };
  useEditorStore.setState({ document: null, hubOpen: true });
  render(<MenuBar />);

  expect(fireEvent.keyDown(window, { key: 'o', metaKey: true })).toBe(false);
  expect(openFilePicker).toHaveBeenCalledTimes(1);
  expect(fireEvent.keyDown(window, { key: 'o', ctrlKey: true })).toBe(false);
  expect(openFilePicker).toHaveBeenCalledTimes(2);
});

it('leaves the Hub into Ask from Command Search on Start and opens project-scoped Ask on a project page', () => {
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
  render(<MenuBar />);

  const askCommand = registeredCommands.current.find((command) => command.id === 'editor.window.agent-run');
  expect(askCommand?.enabled).toBe(true);
  act(() => {
    void askCommand?.run();
  });
  expect(useEditorStore.getState().hubOpen).toBe(false);
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: null });

  useAgentWorkspaceStore.setState({ open: false, hubAskProjectId: null });
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'project-1' });
  act(() => {
    void askCommand?.run();
  });
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ hubAskProjectId: 'project-1' });
});

it('moves focus into the Ask request box on Cmd+/ beside a project page, even when the box mounts a moment later', async () => {
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'project-1' });
  render(<><button type="button">Projects</button><MenuBar /></>);
  const projects = screen.getByRole('button', { name: 'Projects' });
  projects.focus();

  fireEvent.keyDown(window, { key: '/', metaKey: true });
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ hubAskProjectId: 'project-1' });
  expect(globalThis.document.activeElement).toBe(projects);

  const box = globalThis.document.createElement('textarea');
  box.setAttribute('data-ask-composer', 'true');
  box.placeholder = 'Describe a change';
  setTimeout(() => globalThis.document.body.append(box), 60);
  await waitFor(() => expect(globalThis.document.activeElement).toBe(box));

  // Already open: the shortcut pulls focus back into the box.
  projects.focus();
  fireEvent.keyDown(window, { key: '/', metaKey: true });
  await waitFor(() => expect(globalThis.document.activeElement).toBe(box));
  box.remove();
});

describe('app title button', () => {

  it('stops promising to open the Project Hub while the user is standing in it', () => {
    // On the hub the wordmark is the one disabled control on the landing with
    // no reason attached, and it kept offering the destination the reader is
    // already at. `aria-current` states where they are instead.
    useEditorStore.setState({ document: null, hubOpen: true });
    render(<MenuBar />);

    const hub = screen.getByText(APP_NAME).closest('button');

    expect(hub?.getAttribute('aria-disabled')).toBe('true');
    expect(hub?.getAttribute('aria-current')).toBe('page');
    expect(hub?.getAttribute('aria-label')).toBe(`${APP_NAME}, Projects`);

    cleanup();
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Titled'), hubOpen: false });
    render(<MenuBar />);

    const editorHub = screen.getByText(APP_NAME).closest('button');

    // Six Playwright call sites click this button from the editor by the
    // hub-closed sentence, and `aria-current` is the hub state only.
    expect(editorHub?.getAttribute('aria-label')).toBe(`${APP_NAME}, open Projects`);
    expect(editorHub?.getAttribute('aria-current')).toBeNull();
  });
});

describe('layer multi-selection command compatibility', () => {
  it('keeps pinned singular commands active-only and exposes explicit batch command IDs', async () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 16, height: 12 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 16, height: 12 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 16, height: 12 });
    const document = createDocument({
      name: 'Command selection', width: 16, height: 12, layers: [bottom, middle, top], activeLayerId: top.id,
    });
    useEditorStore.setState({
      activeLayerId: top.id,
      document,
      hubOpen: false,
      selectedLayerIds: [middle.id, top.id],
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    const expectedBatchCommands = [
      ['editor.layer.duplicate-selected-layers', 'Duplicate Selected Layers'],
      ['editor.layer.delete-selected-layers', 'Delete Selected Layers'],
      ['editor.layer.toggle-selected-layers', 'Hide Selected Layers'],
      ['editor.layer.toggle-selected-layer-locks', 'Lock Selected Layers'],
      ['editor.layer.group-selected-layers', 'Group Selected Layers'],
    ] as const;
    for (const [commandId, label] of expectedBatchCommands) {
      const command = globalThis.document.querySelector<HTMLElement>(`[data-command-id="${commandId}"]`);
      expect(command?.textContent).toBe(label);
      if (commandId === 'editor.layer.group-selected-layers') {
        expect(command?.getAttribute('data-shortcut')).toBe(SHORTCUTS.groupLayer);
      }
    }

    const singularVisibility = screen.getByRole('button', { name: 'Hide Layer' });
    expect(singularVisibility.getAttribute('data-command-id')).toBe('editor.layer.toggle-layer');
    await user.click(singularVisibility);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.visible).toBe(false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.visible).toBe(true);
  });

  it('routes the explicit selected-layer visibility command to the whole set', async () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 16, height: 12 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 16, height: 12 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 16, height: 12 });
    const document = createDocument({
      name: 'Batch command selection', width: 16, height: 12, layers: [bottom, middle, top], activeLayerId: top.id,
    });
    useEditorStore.setState({
      activeLayerId: top.id,
      document,
      hubOpen: false,
      selectedLayerIds: [middle.id, top.id],
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    const batchVisibility = globalThis.document.querySelector<HTMLElement>('[data-command-id="editor.layer.toggle-selected-layers"]');
    expect(batchVisibility).not.toBeNull();
    expect(batchVisibility?.textContent).toBe('Hide Selected Layers');
    if (!batchVisibility) {
      throw new Error('Expected the selected-layer visibility command.');
    }
    expect(batchVisibility.getAttribute('data-command-id')).toBe('editor.layer.toggle-selected-layers');
    await user.click(batchVisibility);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === top.id)?.visible).toBe(false);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === middle.id)?.visible).toBe(false);
  });

  it('refuses every multi-selection command with one shared sentence the reason chip can show whole', () => {
    // Five commands share `selectedLayerIds.length <= 1` and used to explain it
    // in five different 52-59 character sentences; four of them are adjacent
    // rows, so the truncated half was the only half that differed.
    const only = createRasterLayer({ id: 'only', name: 'Only', width: 16, height: 12 });
    const document = createDocument({
      name: 'Single selection', width: 16, height: 12, layers: [only], activeLayerId: only.id,
    });
    useEditorStore.setState({
      activeLayerId: only.id,
      document,
      hubOpen: false,
      selectedLayerIds: [only.id],
    });
    render(<MenuBar />);

    const rowsByCommandId = new Map<string, TestDropdownItem>();
    const collect = (items: readonly TestDropdownItem[]): void => {
      for (const item of items) {
        if (item.commandId) rowsByCommandId.set(item.commandId, item);
        if (item.children) collect(item.children);
      }
    };
    collect(capturedMenu('Layer'));

    const multiSelectionCommandIds = [
      'editor.layer.duplicate-selected-layers',
      'editor.layer.delete-selected-layers',
      'editor.layer.toggle-selected-layers',
      'editor.layer.toggle-selected-layer-locks',
      'editor.layer.group-selected-layers',
    ] as const;

    for (const commandId of multiSelectionCommandIds) {
      const command = registeredCommands.current.find((entry) => entry.id === commandId);

      expect(command?.enabled).toBe(false);
      expect(command?.disabledReason).toBe(menuCommandsCopy.selectMultipleLayers);
    }

    // Dropdown.tsx:105-111 sizes the reason chip at max-w-[200px] truncate,
    // which shows about 33 characters; a longer sentence cannot be read whole.
    expect(menuCommandsCopy.selectMultipleLayers.length).toBeLessThanOrEqual(33);
  });

  it('keeps the multi-selection commands inside the Layer group for the palette and for agents', () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 16, height: 12 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 16, height: 12 });
    const document = createDocument({
      name: 'Nested selection', width: 16, height: 12, layers: [bottom, top], activeLayerId: top.id,
    });
    useEditorStore.setState({ activeLayerId: top.id, document, hubOpen: false, selectedLayerIds: [bottom.id, top.id] });
    render(<MenuBar />);

    const groupsAndMerge = capturedMenu('Layer').find((item) => item.label === 'Groups & Merge');
    const multiIds = [
      'editor.layer.duplicate-selected-layers',
      'editor.layer.delete-selected-layers',
      'editor.layer.toggle-selected-layers',
      'editor.layer.toggle-selected-layer-locks',
      'editor.layer.merge-exposure-fusion',
      'editor.layer.focus-stack',
      'editor.layer.take-people-away',
      'editor.layer.less-noise',
    ];

    expect(groupsAndMerge?.children?.map((child) => child.commandId).filter((id): id is string => id !== undefined && multiIds.includes(id))).toEqual(multiIds);
    expect(groupsAndMerge?.onSelect).toBeUndefined();

    for (const id of ['editor.layer.duplicate-selected-layers', 'editor.layer.focus-stack']) {
      const registered = registeredCommands.current.filter((command) => command.id === id);

      // MenuBar re-registers the whole catalog whenever the memo re-runs, so
      // what is pinned here is the group every registration carries, not a count.
      expect(registered.length).toBeGreaterThan(0);
      expect([...new Set(registered.map((command) => command.group))]).toEqual(['Layer']);
    }
  });
});

describe('Agent Run menu behavior', () => {
  it('exposes the local Agent Run command with stable metadata and opens the dedicated workspace without touching the dock', async () => {
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, showPanels: false });
    const received: string[] = [];
    const receive = (event: Event) => received.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    const agentRun = screen.getByRole('button', { name: ASK_ENTRY_COPY.menu });
    expect(agentRun.getAttribute('data-command-id')).toBe('editor.window.agent-run');
    await user.click(agentRun);

    // IMP30 lane A: Agent Run has its own workspace, so opening it opens
    // exactly that and nothing else. It used to force the panel dock visible
    // and emit the Automation panel's focus command as a side effect.
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });
    expect(useEditorStore.getState().showPanels).toBe(false);
    expect(received).toEqual([]);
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

describe('Creative Studio menu behavior', () => {
  it('retains the stable Window trigger as the workspace focus-return target', async () => {
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Studio focus'),
      hubOpen: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    const windowTrigger = screen.getByRole('menuitem', { name: /^Window$/ });
    await user.click(screen.getByRole('button', { name: 'Creative Studio' }));

    const studio = useCreativeStudioLayoutStore.getState();
    expect(studio.open).toBe(true);
    expect(studio.returnFocus).toBe(windowTrigger);
    expect(studio.returnFocus?.isConnected).toBe(true);
  });
});

describe('Agent Run topbar shortcut', () => {
  it('leaves Essentials in Essentials and opens the Agent workspace instead of rewriting the experience mode', async () => {
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false, showPanels: false });
    const commands: string[] = [];
    const receive = (event: Event) => commands.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.click(await screen.findByRole('button', { name: ASK_ENTRY_COPY.open }));

    // The whole point of the IMP30 entry-point fix: an Essentials user who
    // opens Agent Run is still an Essentials user afterwards. Their dock
    // visibility is theirs too.
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });
    expect(useEditorStore.getState().experienceMode).toBe('essentials');
    expect(useEditorStore.getState().showPanels).toBe(false);
    expect(commands).toEqual([]);
    window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
  });

  it('keeps Pro active and leaves the Pro dock exactly as the person left it', async () => {
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, showPanels: false });
    const commands: string[] = [];
    const receive = (event: Event) => commands.push((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.click(await screen.findByRole('button', { name: ASK_ENTRY_COPY.open }));

    // The dock's own panels are no longer collapsed on the agent's behalf:
    // the agent does not live in the dock any more.
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });
    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().showPanels).toBe(false);
    expect(commands).toEqual([]);
    window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, receive);
  });

  it('does not expose the editor shortcut while the Project Hub is open', () => {
    useEditorStore.setState({ hubOpen: true, showPanels: true });
    render(<MenuBar />);

    expect(screen.queryByRole('button', { name: ASK_ENTRY_COPY.open })).toBeNull();
  });
});

describe('recent file clearing', () => {
  // The first import of every menu dialog can outlast a query's own wait; the test is about the answer, not the load.
  beforeAll(async () => { await import('@/ui/dialogs/menuBarDialogs'); });

  it('keeps the confirmation open and preserves the retry path when durable recent assets cannot be erased', async () => {
    const originalClearRecentFiles = useEditorStore.getState().clearRecentFiles;
    const clearRecentFiles = vi.fn(async () => false);
    useEditorStore.setState({
      clearRecentFiles,
      hubOpen: false,
      recentFiles: [{ id: 'image:private.png', kind: 'image', name: 'private.png', timestamp: 1 }],
    });
    const user = userEvent.setup();

    try {
      render(<MenuBar />);
      await user.click(screen.getByRole('button', { name: 'Open Recent…' }));
      // The dialog mounts through a lazy import, so its control arrives a tick after the menu click.
      await user.click(await screen.findByRole('button', { name: 'Clear recent files' }));
      expect(screen.getByRole('alertdialog').textContent).toContain('Clear Recent Files');

      await user.click(screen.getByRole('button', { name: 'Clear Recent' }));
      expect((await screen.findByRole('alert')).textContent).toBe(RECENT_FILES_COPY.clearFailure);
      expect(screen.getByRole('alertdialog').textContent).toContain('Clear Recent Files');
      expect(clearRecentFiles).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: 'Clear Recent' }));
      await screen.findByRole('alert');
      expect(clearRecentFiles).toHaveBeenCalledTimes(2);
    } finally {
      useEditorStore.setState({ clearRecentFiles: originalClearRecentFiles, recentFiles: [] });
    }
  });

  it('does not submit a second erase while the first is pending, then closes only after a confirmed erase', async () => {
    const originalClearRecentFiles = useEditorStore.getState().clearRecentFiles;
    const pendingClear: { resolve: ((value: boolean) => void) | null } = { resolve: null };
    const clearRecentFiles = vi.fn(() => new Promise<boolean>((resolve) => { pendingClear.resolve = resolve; }));
    useEditorStore.setState({
      clearRecentFiles,
      hubOpen: false,
      recentFiles: [{ id: 'image:pending.png', kind: 'image', name: 'pending.png', timestamp: 1 }],
    });
    const user = userEvent.setup();

    try {
      render(<MenuBar />);
      await user.click(screen.getByRole('button', { name: 'Open Recent…' }));
      await user.click(await screen.findByRole('button', { name: 'Clear recent files' }));
      const clearButton = screen.getByRole('button', { name: 'Clear Recent' });

      await user.click(clearButton);
      expect(clearRecentFiles).toHaveBeenCalledTimes(1);
      expect(clearButton).toHaveProperty('disabled', true);
      await user.click(clearButton);
      expect(clearRecentFiles).toHaveBeenCalledTimes(1);

      pendingClear.resolve?.(true);
      await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).toBeNull();
      });
    } finally {
      useEditorStore.setState({ clearRecentFiles: originalClearRecentFiles, recentFiles: [] });
    }
  });
});

describe('menu load recovery controls', () => {
  it('uses a neutral explicit risk label for a reload without confirmed recovery', async () => {
    render(<LazySurfaceFailure name="Search Commands" offerReload onClose={() => undefined} />);
    const reload = await screen.findByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload });
    expect(reload.className.split(' ')).toContain('focus-ring');
    expect(reload.className.split(' ')).not.toContain('bg-danger-action');
    expect(screen.getByText(LAZY_SURFACE_COPY.loss)).toBeTruthy();
  });

  it('keeps a non-destructive close control alongside reload', async () => {
    render(<LazySurfaceFailure name="Search Commands" offerReload onClose={() => undefined} />);
    const close = screen.getByRole('button', { name: LAZY_SURFACE_COPY.close });
    expect(close.className.split(' ')).toContain('focus-ring');
    expect(close.className.split(' ')).not.toContain('bg-danger-action');
    expect(await screen.findByRole('button', { name: LAZY_SURFACE_COPY.unsafeReload })).toBeTruthy();
  });
});

describe('remembered suggestion-bar dismissal', () => {
  function renderEssentialsWithSuggestions(): void {
    const portal = document.createElement('div');
    portal.id = NEXT_STEPS_STRIP_PORTAL_ID;
    document.body.appendChild(portal);
    useEditorStore.setState({
      activeTool: 'move',
      document: createBlankDocument(64, 48, 'Suggestions'),
      experienceMode: 'essentials',
      hubOpen: false,
      zenMode: false,
    });
    render(<MenuBar />);
  }

  afterEach(() => {
    localStorage.clear();
    document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID)?.remove();
  });

  it('opens expanded on a fresh profile', async () => {
    renderEssentialsWithSuggestions();

    expect((await screen.findByRole('button', { name: 'Contextual actions' })).getAttribute('data-collapsed')).toBe('false');
  });

  it('opens hidden once the person has hidden it, and writes the choice through', async () => {
    const user = userEvent.setup();
    renderEssentialsWithSuggestions();

    await user.click(await screen.findByRole('button', { name: 'Contextual actions' }));
    expect(screen.getByRole('button', { name: 'Contextual actions' }).getAttribute('data-collapsed')).toBe('true');
    expect(localStorage.getItem('gimpshop:contextualActionBarCollapsed')).toBe('true');

    cleanup();
    document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID)?.remove();
    renderEssentialsWithSuggestions();

    expect(screen.getByRole('button', { name: 'Contextual actions' }).getAttribute('data-collapsed')).toBe('true');
  });

  it('stands under Crop and Free Transform only while something is selected', async () => {
    renderEssentialsWithSuggestions();
    await screen.findByRole('button', { name: 'Contextual actions' });

    for (const activeTool of ['crop', 'transform'] as const) {
      act(() => useEditorStore.setState({ activeTool }));
      expect(screen.queryByRole('button', { name: 'Contextual actions' })).toBeNull();
      act(() => useEditorStore.getState().selectAll());
      expect(screen.getByRole('button', { name: 'Contextual actions' })).toBeTruthy();
      act(() => useEditorStore.getState().selectNone());
    }
  });
});

describe('menu bar row overflow', () => {
  /** jsdom has no layout, so the row's three measurements are installed by hand. */
  function measureMenuRow(nav: HTMLElement, metrics: { clientWidth: number; scrollLeft: number; scrollWidth: number }) {
    Object.defineProperty(nav, 'clientWidth', { configurable: true, get: () => metrics.clientWidth });
    Object.defineProperty(nav, 'scrollWidth', { configurable: true, get: () => metrics.scrollWidth });
    Object.defineProperty(nav, 'scrollLeft', { configurable: true, get: () => metrics.scrollLeft });
    const scrollBy = vi.fn();
    Object.defineProperty(nav, 'scrollBy', { configurable: true, value: scrollBy });

    return { metrics, scrollBy };
  }

  it('shows the row navigation only when a menu is off-screen, and pages toward it', async () => {
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Menu overflow'),
      experienceMode: 'pro',
      hubOpen: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    // A row that fits offers nothing: an affordance for an impossible move is
    // its own small lie.
    expect(screen.queryByRole('button', { name: MENU_BAR_COPY.earlierMenus })).toBeNull();
    expect(screen.queryByRole('button', { name: MENU_BAR_COPY.laterMenus })).toBeNull();

    const nav = screen.getByRole('navigation', { name: 'Application menus' });
    const row = measureMenuRow(nav, { clientWidth: 190, scrollLeft: 0, scrollWidth: 460 });
    fireEvent.scroll(nav);

    const earlier = screen.getByRole('button', { name: MENU_BAR_COPY.earlierMenus });
    const later = screen.getByRole('button', { name: MENU_BAR_COPY.laterMenus });
    expect((earlier as HTMLButtonElement).disabled).toBe(true);
    expect((later as HTMLButtonElement).disabled).toBe(false);

    await user.click(later);
    expect(row.scrollBy).toHaveBeenCalledWith({ behavior: 'smooth', left: 160 });

    row.metrics.scrollLeft = 270;
    fireEvent.scroll(nav);
    expect((screen.getByRole('button', { name: MENU_BAR_COPY.earlierMenus }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: MENU_BAR_COPY.laterMenus }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('menu information architecture', () => {
  function renderMenusWithDocument(document = createBlankDocument(64, 48, 'Menu shape')): void {
    useEditorStore.setState({
      document,
      experienceMode: 'pro',
      hubOpen: false,
    });
    render(<MenuBar />);
  }

  it('gives Denoise and Dither one menu home each and keeps the other reachable from the palette', () => {
    renderMenusWithDocument();
    const rows = (menu: string): string[] => {
      const out: string[] = [];
      const walk = (items: readonly TestDropdownItem[], path: string): void => {
        for (const item of items) {
          if (item.children) walk(item.children, path + item.label + ' > ');
          else out.push(path + item.label);
        }
      };
      walk(capturedMenu(menu), menu + ' > ');
      return out;
    };
    const all = ['Image', 'Filter'].flatMap(rows);

    // The menu row shows the plain 'Denoise…'; the algorithm name stays on the registered command below.
    expect(all.filter((row) => /denoise \(non-local/i.test(row))).toEqual([]);
    expect(all.filter((row) => /^Filter > Clean Up > Denoise…$/.test(row))).toEqual(['Filter > Clean Up > Denoise…']);
    expect(all.filter((row) => /dither/i.test(row))).toEqual(['Filter > Texture & Pixels > Dither']);
    // The rows that left a menu still register, under their old ids, for the palette and recipes.
    const byTitle = (title: string) => [...new Set(registeredCommands.current.filter((command) => command.title === title).map((command) => command.id))];
    expect(byTitle(DENOISE_FILTER_COPY.title)).toEqual(['editor.image.denoise-non-local-means']);
    expect(byTitle('Dither (Floyd–Steinberg)')).toEqual(['editor.image.dither-floyd-steinberg']);
  });

  it('asks for an explicit flatten-and-commit before closing layered Smart Object contents', async () => {
    const tabs = useDocumentTabsStore.getState();
    const commitSmartObjectContents = vi.fn(async () => undefined);
    canvasActionsMock.current = { commitSmartObjectContents };
    const child = { ...createEmptyDocumentTab('child'), smartObjectEdit: {
      parentTabId: 'parent', parentDocumentId: 'parent-photo', layerId: 'object', layerName: 'Product',
      parentSourceMatches: () => true,
    } };
    useDocumentTabsStore.setState({ tabs: [child], activeTabId: child.id });
    try {
      renderMenusWithDocument();
      const command = registeredCommands.current.find(candidate => candidate.id === 'editor.layer.commit-contents');
      act(() => { void command?.run(); });
      expect(commitSmartObjectContents).not.toHaveBeenCalled();
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      const confirm = () => fireEvent.click(screen.getByRole('button', { name: smartObjectPreviewCopy.commitConfirm }));
      act(() => useEditorStore.setState({ document: { ...useEditorStore.getState().document! } }));
      confirm();
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(smartObjectPreviewCopy.changed));
      expect(commitSmartObjectContents).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      act(() => { void command?.run(); });
      confirm();
      await waitFor(() => expect(commitSmartObjectContents).toHaveBeenCalledTimes(1));
    } finally { useDocumentTabsStore.setState(tabs); }
  });

  it('asks for a separate decision when flattening would overwrite a newer Smart Object source', async () => {
    const tabs = useDocumentTabsStore.getState();
    const commitSmartObjectContents = vi.fn(async () => 'parent-source-changed' as const);
    canvasActionsMock.current = { commitSmartObjectContents };
    const child = { ...createEmptyDocumentTab('child'), smartObjectEdit: {
      parentTabId: 'parent', parentDocumentId: 'parent-photo', layerId: 'object', layerName: 'Product',
      parentSourceMatches: () => false,
    } };
    useDocumentTabsStore.setState({ tabs: [child], activeTabId: child.id });
    try {
      renderMenusWithDocument();
      const command = registeredCommands.current.find(candidate => candidate.id === 'editor.layer.commit-contents');
      act(() => { void command?.run(); });
      fireEvent.click(screen.getByRole('button', { name: smartObjectPreviewCopy.commitConfirm }));
      expect(await screen.findByText(smartObjectPreviewCopy.conflictTitle)).toBeTruthy();
      expect(screen.getByText(smartObjectPreviewCopy.conflictBody('Product'))).toBeTruthy();
      expect(screen.queryByRole('button', { name: smartObjectPreviewCopy.commitConfirm })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: smartObjectPreviewCopy.conflictKeepEditing }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(useDocumentTabsStore.getState().activeTabId).toBe(child.id);
      expect(commitSmartObjectContents).toHaveBeenCalledOnce();
    } finally { useDocumentTabsStore.setState(tabs); }
  });

  it('exposes the grounded contact shadow as a separate layer command', () => {
    renderMenusWithDocument();
    expect(capturedMenu('Layer').find(item => item.label === 'Add to Photo')?.children?.find(item => item.commandId === 'editor.layer.add-contact-shadow'))
      .toMatchObject({ disabled: false, sideEffect: 'reversible-edit' });
  });

  it.each([
    ['editor.layer.new-exposure-adjustment-layer', 'exposure'],
    ['editor.layer.new-hue-saturation-adjustment-layer', 'hue-saturation'],
    ['editor.layer.new-white-balance-adjustment-layer', 'color-temperature'],
  ])('creates a dedicated adjustment layer for %s', (id, type) => {
    renderMenusWithDocument();
    const command = registeredCommands.current.find(candidate => candidate.id === id);
    expect(command).toBeDefined();
    act(() => { void command?.run(); });
    expect(useEditorStore.getState().document?.layers.at(-1)).toMatchObject({ type: 'adjustment', effects: [{ type }] });
  });

  it.each<[keyof typeof BAKED_FILTER_SOURCE_COPY, Pick<Layer, 'text' | 'vector' | 'smartObject'>]>([
    ['text', { text: { ...createTextContent(64, 48), content: 'AVAILABILITY\nDELIVERIES' } }],
    ['vector', { vector: { shapes: [] } }],
    ['smartObject', { smartObject: createSmartObjectContent('Embedded photo') }],
  ])('refuses baked filters on editable %s layers', (kind, source) => {
    const document = createBlankDocument(64, 48, 'Editable layer over a photo');
    const layer = createRasterLayer({ name: 'Filter target', width: 64, height: 48 });
    const rasterDocument = { ...document, activeLayerId: layer.id, layers: [...document.layers, layer] };
    renderMenusWithDocument({ ...rasterDocument, layers: [...document.layers, { ...layer, ...source }] });

    const bakedFilterLabels = new Set([
      'Even Out Light…', 'Local Contrast…', 'Dehaze…', 'Equalize',
      'Surface Blur…', 'Smooth, Keep Edges…',
      'Denoise…', 'Smooth Out Noise…', 'Median…',
      'Brush Painting…', 'Ink Sketch…', 'Crosshatch…', 'Pen Dots…', 'Color Halftone…', 'Low Poly…', 'Cell Mosaic…', 'Fewer Colors…',
      'Pixel Art…', 'Pixel Sort…', 'Thin Outlines…', 'Normal Map…',
    ]);
    const bakedFilterRows = () => capturedMenu('Filter').flatMap((item) =>
      item.children?.filter((child) => bakedFilterLabels.has(child.label)) ?? []);
    // Both add an adjustment, so they work on these layers too.
    const matchColorRows = () => capturedMenu('Filter').find((item) => item.label === 'Color')
      ?.children?.filter((item) => item.label === MATCH_COLOR_COPY.menu || item.label === 'Match Color to Layer Below') ?? [];
    const cannyInPalette = () => [...registeredCommands.current].reverse()
      .find((command) => command.id === 'editor.image.canny-edges');

    const blocked = bakedFilterRows();
    const disabledReason = BAKED_FILTER_SOURCE_COPY[kind];
    expect(blocked).toHaveLength(21);
    for (const row of blocked) expect(row, row.label).toMatchObject({ disabled: true, disabledReason });
    expect(cannyInPalette()).toMatchObject({ enabled: false, disabledReason });
    expect(matchColorRows().map(({ label, disabled }) => [label, disabled])).toEqual([[MATCH_COLOR_COPY.menu, false], ['Match Color to Layer Below', false]]);

    act(() => useEditorStore.setState({ document: rasterDocument }));
    for (const row of bakedFilterRows()) expect(row.disabled, row.label).toBe(false);
    expect(cannyInPalette()).toMatchObject({ enabled: true });
  });

  it('reports two evictions from a full saved palette and lets the menu undo the exact replacement', () => {
    const showToast = vi.fn();
    const original = Array.from({ length: 24 }, (_value, index) => '#' + (index + 1).toString(16).padStart(6, '0'));
    canvasActionsMock.current = { showToast };
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Palette receipt'),
      experienceMode: 'pro',
      hubOpen: false,
      recentColors: ['#aa0001', '#aa0002'],
      savedColors: original,
      savedPaletteUndo: null,
    });
    render(<MenuBar />);

    const colorPalette = capturedMenu('Edit').find((item) => item.label === 'Color Palette')?.children ?? [];
    act(() => {
      colorPalette.find((item) => item.label === 'Save Recent to Palette')?.onSelect?.();
    });

    expect(showToast).toHaveBeenLastCalledWith(savedPaletteReceiptMessage({
      added: ['#aa0001', '#aa0002'],
      evicted: original.slice(22),
      retained: ['#aa0001', '#aa0002', ...original.slice(0, 22)],
    }), 'success');
    expect(useEditorStore.getState().savedColors).toEqual(['#aa0001', '#aa0002', ...original.slice(0, 22)]);

    const undo = (capturedMenu('Edit').find((item) => item.label === 'Color Palette')?.children ?? [])
      .find((item) => item.label === 'Undo Saved Palette Change');
    expect(undo?.disabled).toBe(false);
    act(() => {
      undo?.onSelect?.();
    });

    expect(useEditorStore.getState().savedColors).toEqual(original);
    expect(showToast).toHaveBeenLastCalledWith('Restored the previous saved palette', 'success');
  });

  it('keeps the handoff pack’s shortcut chord on its row inside the submenu', () => {
    renderMenusWithDocument();

    const handoff = capturedMenu('Edit').find((item) => item.label === 'Share Details');
    const pack = handoff?.children?.find((item) => item.label === 'Copy Full Editor Report');

    expect(pack?.shortcut).toBe(SHORTCUTS.copyEditorHandoffPack);
  });

  it('leaves every grouping wrapper in Filter, Image and Edit openable and free of command metadata', () => {
    renderMenusWithDocument();

    const wrappers = [...capturedMenu('Filter'), ...capturedMenu('Image')]
      .filter((item) => item.children)
      .concat(capturedMenu('Edit').filter((item) => item.label === 'Share Details' || item.label === 'Color Palette'));

    expect(wrappers.length).toBeGreaterThan(0);

    for (const wrapper of wrappers) {
      expect(wrapper.onSelect).toBeUndefined();
      expect(wrapper.commandId).toBeUndefined();
      expect(wrapper.disabled).toBeUndefined();
      expect(wrapper.disabledReason).toBeUndefined();
    }
  });

  it('keeps all Text-to-Selection and Layer-Bounds commands registered once on a masked text layer, and keeps Commit Contents visible on text layers while editing Smart Object contents', () => {
    const maskedText = {
      ...createRasterLayer({
        hasMask: true,
        height: 48,
        id: 'masked-text',
        name: 'Title',
        width: 64,
      }),
      text: { ...createTextContent(64, 48), content: 'Hello' },
    };
    const doc = {
      ...createDocument({
        activeLayerId: maskedText.id,
        height: 48,
        layers: [maskedText],
        name: 'Masked text',
        width: 64,
      }),
      selection: createSelectionFromMask(64, 48, new Float32Array(64 * 48).fill(1)),
    };
    const tabs = useDocumentTabsStore.getState();
    const child = {
      ...createEmptyDocumentTab('so-child'),
      smartObjectEdit: {
        parentTabId: 'parent', parentDocumentId: 'parent-photo', layerId: 'object', layerName: 'Product',
        parentSourceMatches: () => true,
      },
    };
    useDocumentTabsStore.setState({ tabs: [child], activeTabId: child.id });
    try {
      renderMenusWithDocument(doc);
      const ids = registeredCommands.current.map((command) => command.id);
      for (const id of [
        'editor.layer.text-to-selection',
        'editor.layer.add-text-to-selection',
        'editor.layer.subtract-text-from-selection',
        'editor.layer.intersect-text-with-selection',
        'editor.layer.layer-bounds-to-selection',
        'editor.layer.add-layer-bounds-to-selection',
        'editor.layer.subtract-layer-bounds-from-selection',
        'editor.layer.intersect-layer-bounds-with-selection',
      ]) {
        expect(ids.filter((candidate) => candidate === id), id).toHaveLength(1);
      }
      const masks = capturedMenu('Layer').find((item) => item.label === 'Masks')?.children ?? [];
      expect(masks.some((item) => item.label === 'Text to Selection')).toBe(true);
      const smartObjects = capturedMenu('Layer').find((item) => item.label === 'Smart Objects & Text')?.children ?? [];
      expect(smartObjects.some((item) => item.commandId === 'editor.layer.commit-contents')).toBe(true);
      const align = capturedMenu('Layer').filter((item) => item.label.startsWith('Align & Snap')).flatMap((item) => item.children ?? []);
      for (const label of ['Center Layer in Canvas', 'Center Layer in Selection', 'Snap Layer to Canvas Top Left', 'Snap Layer to Selection Top Left']) {
        expect(align.some((item) => item.label === label), label).toBe(true);
      }
    } finally {
      useDocumentTabsStore.setState(tabs);
    }
  });

  it('keeps Layer at six submenus on an adjustment layer', () => {
    const base = createRasterLayer({ height: 48, id: 'base', name: 'Photo', width: 64 });
    const adj = createAdjustmentLayer({ effects: [], height: 48, id: 'adj', name: 'Curves', width: 64 });
    renderMenusWithDocument(createDocument({ activeLayerId: adj.id, height: 48, layers: [base, adj], name: 'Adj', width: 64 }));
    const submenus = capturedMenu('Layer').filter((item) => item.children?.length);
    expect(submenus.length).toBeLessThanOrEqual(6);
    const visibility = capturedMenu('Layer').find((item) => item.label === 'Visibility & Label')?.children ?? [];
    expect(visibility.some((item) => item.label === 'Backdrop')).toBe(true);
  });
});

describe('View and Window on/off rows show their state as a checkmark', () => {
  function render_(state: Partial<ReturnType<typeof useEditorStore.getState>>): void {
    useEditorStore.setState({ document: createBlankDocument(16, 12, 'Toggles'), experienceMode: 'pro', hubOpen: false, ...state });
    render(<MenuBar />);
  }
  const leaves = (menu: string): TestDropdownItem[] => {
    const out: TestDropdownItem[] = [];
    const walk = (items: readonly TestDropdownItem[]): void => {
      for (const item of items) {
        if (item.children) walk(item.children);
        else out.push(item);
      }
    };
    walk(capturedMenu(menu));
    return out;
  };
  const title = (id: string) => [...registeredCommands.current].reverse().find((command) => command.id === id)?.title;

  it('shows guides again when New Guide adds one while they are hidden', async () => {
    render_({ showGuides: false });
    fireEvent.click(screen.getByRole('button', { name: 'New Guide…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit the guide' }));
    expect(useEditorStore.getState().document?.guides).toMatchObject([{ orientation: 'vertical', position: 10 }]);
    expect(useEditorStore.getState().showGuides).toBe(true);
  });

  it('leaves no Show/Hide or Enable/Disable text pair in View, and checks Window panel rows', () => {
    render_({});
    const pairs = leaves('View').filter((item) => /^(Show|Hide|Enable|Disable) /.test(item.label) && typeof item.checked !== 'boolean');
    expect(pairs.map((item) => item.label)).toEqual([]);
    const panelRows = leaves('Window').filter((item) => /^editor\.window\.toggle-.+-panel$/.test(item.commandId ?? ''));
    expect(panelRows.length).toBeGreaterThan(0);
    for (const item of panelRows) {
      expect(item.label, item.commandId).not.toMatch(/^(Show|Hide) /);
      expect(typeof item.checked, item.commandId).toBe('boolean');
      expect(title(item.commandId ?? ''), item.commandId).toBe((item.checked ? 'Hide ' : 'Show ') + item.label + ' Panel');
    }
  });
});

describe('disabled selection and mask commands name their own blocker', () => {
  // The premise this round started from — that these rows say only
  // "unavailable" — was false: the dispatcher at the bottom of the menus memo
  // already hands every reasonless disabled row a `paletteDisabledReason(…)`.
  // Two rows were answered wrongly by it, and those are what these cases pin.
  function renderWith(layer: ReturnType<typeof createRasterLayer> | null): void {
    const layers = layer ? [layer] : [];
    const document = createDocument({
      activeLayerId: layer?.id ?? null,
      height: 12,
      layers,
      name: 'Reasons',
      width: 16,
    });

    useEditorStore.setState({
      activeLayerId: layer?.id ?? null,
      document,
      hubOpen: false,
    });
    render(<MenuBar />);
  }

  function menuRow(menu: string, path: readonly string[]): TestDropdownItem {
    let items = capturedMenu(menu);
    let row: TestDropdownItem | undefined;

    for (const label of path) {
      row = items.find((item) => item.label === label);

      if (!row) {
        throw new Error(`No row named "${label}" in ${menu}. Saw: ${items.map((item) => item.label).join(', ')}`);
      }

      items = row.children ?? [];
    }

    if (!row) {
      throw new Error(`Empty path for ${menu}`);
    }

    return row;
  }

  /** A row Layer ▸ Masks leaves out for this layer still answers in Search Commands, with the same reason. */
  function hiddenMaskRow(title: string) {
    expect(capturedMenu('Layer').find((item) => item.label === 'Masks')?.children?.some((item) => item.label === title), title).toBe(false);
    const command = registeredCommands.current.find((item) => item.title === title);
    if (!command) throw new Error(`"${title}" is not registered`);
    return { disabled: !command.enabled, disabledReason: command.disabledReason };
  }

  it('tells Luminosity to pick a pixel layer instead of claiming no document is open', () => {
    // The Select menu's catch-all answers every reasonless row with the
    // document sentence, but Luminosity is gated on the ACTIVE LAYER's type —
    // so with a document open the menu stated something false.
    renderWith(null);

    const row = menuRow('Select', ['Luminosity']);

    expect(row.disabled).toBe(true);
    expect(row.disabledReason).toBe('Select a pixel layer first');
    expect(row.disabledReason).not.toContain('Open or create a document');
  });

  it('keeps the document sentence for Luminosity when there really is no document', () => {
    useEditorStore.setState({ document: null, hubOpen: false });
    render(<MenuBar />);

    expect(menuRow('Select', ['Luminosity']).disabledReason).toBe('Open or create a document first');
  });

  it('gives Mask to Selection the same sentence as Delete Layer Mask', () => {
    // 'Mask to Selection' is the one row in this submenu whose title says
    // "Mask" without "Layer Mask", so it missed the dispatcher's mask branch
    // and fell through to the Layer-menu generic.
    renderWith(createRasterLayer({ height: 12, id: 'plain', name: 'Plain', width: 16 }));

    const maskToSelection = hiddenMaskRow('Mask to Selection');
    const deleteMask = hiddenMaskRow('Delete Layer Mask');

    expect(maskToSelection.disabled).toBe(true);
    expect(maskToSelection.disabledReason).toBe('Add a layer mask first');
    expect(maskToSelection.disabledReason).toBe(deleteMask.disabledReason);
    expect(maskToSelection.disabledReason).not.toBe('Unavailable in the current document state');
  });

  it('names the mask a layer already has rather than asking for a selection that would not help', () => {
    // Read from `layerMaskCreateOptions`, the same function the Layers panel
    // reads, so the menu and the panel cannot state different blockers.
    const masked = createRasterLayer({ hasMask: true, height: 12, id: 'masked', name: 'Masked', width: 16 });
    renderWith(masked);

    const fromSelection = hiddenMaskRow('Reveal Selection');
    const expected = layerMaskCreateOptions(masked, false).find((option) => option.fill === 'selection');

    expect(fromSelection.disabled).toBe(true);
    expect(fromSelection.disabledReason).toBe('Active layer already has a mask');
    expect(fromSelection.disabledReason).toBe(expected?.disabledReason);
  });

  it.each([
    ['a locked layer', false, 'Unlock the layer first'],
    ['a layer inside a locked group', true, 'Unlock the group first'],
  ] as const)('refuses every mask edit on %s and keeps view and read rows open', (_name, lockGroup, reason) => {
    const group = createGroupLayer({ height: 12, id: 'locked-group', locked: lockGroup, name: 'Group', width: 16 });
    const masked = createRasterLayer({ hasMask: true, height: 12, id: 'masked', locked: !lockGroup, name: 'Masked', parentId: group.id, width: 16 });
    useEditorStore.setState({ activeLayerId: masked.id, hubOpen: false,
      document: createDocument({ activeLayerId: masked.id, height: 12, layers: [group, masked], name: 'Locked', width: 16 }) });
    render(<MenuBar />);

    for (const label of ['Feather Mask…', 'Mask Density…', 'Disable Layer Mask', 'Invert Mask', 'Unlink Mask', 'Delete Layer Mask', 'Add Mask']) {
      const row = label === 'Add Mask' ? hiddenMaskRow(label) : menuRow('Layer', ['Masks', label]);
      expect(row.disabled, label).toBe(true);
      expect(row.disabledReason, label).toBe(reason);
    }
    for (const label of ['Mask to Selection', 'Copy Mask', 'Show Mask Alone', 'Show Mask Overlay']) {
      expect(menuRow('Layer', ['Masks', label]).disabled, label).toBe(false);
    }
  });

  it('keeps Paste Mask and Copy Mask to Layer off layers inside a locked group', () => {
    const group = createGroupLayer({ height: 12, id: 'locked-group', locked: true, name: 'Group', width: 16 });
    const child = createRasterLayer({ height: 12, id: 'child', name: 'Child', parentId: group.id, width: 16 });
    const source = createRasterLayer({ hasMask: true, height: 12, id: 'source', name: 'Source', width: 16 });
    const clipboard = { selection: createSelectionFromMask(16, 12, new Float32Array(16 * 12).fill(1)), properties: undefined, enabled: true };
    useEditorStore.setState({ activeLayerId: child.id, hubOpen: false, maskClipboard: clipboard,
      document: createDocument({ activeLayerId: child.id, height: 12, layers: [group, child, source], name: 'Locked', width: 16 }) });
    const first = render(<MenuBar />);
    expect(menuRow('Layer', ['Masks', 'Paste Mask']).disabled).toBe(true);
    expect(menuRow('Layer', ['Masks', 'Paste Mask']).disabledReason).toBe('Unlock the group first');
    first.unmount();

    useEditorStore.setState({ activeLayerId: source.id, maskClipboard: null,
      document: createDocument({ activeLayerId: source.id, height: 12, layers: [group, child, source], name: 'Locked', width: 16 }) });
    render(<MenuBar />);
    expect(menuRow('Layer', ['Masks', 'Copy Mask to Layer…']).disabled).toBe(true);
  });

  it('greys out Ungroup on a locked group with the plain reason', () => {
    const group = createGroupLayer({ height: 12, id: 'locked-group', locked: true, name: 'Group', width: 16 });
    const child = createRasterLayer({ height: 12, id: 'child', name: 'Child', parentId: group.id, width: 16 });
    useEditorStore.setState({ activeLayerId: group.id, hubOpen: false,
      document: createDocument({ activeLayerId: group.id, height: 12, layers: [group, child], name: 'Locked', width: 16 }) });
    render(<MenuBar />);

    const ungroup = menuRow('Layer', ['Groups & Merge', 'Ungroup Layer']);
    expect(ungroup.disabled).toBe(true);
    expect(ungroup.disabledReason).toBe('Unlock the group first');
  });

  it('names the real blocker on every disabled menu row, never the generic fallback', () => {
    // Swept across the layer states the menus change with; the fallback sentence lives at the
    // end of `paletteDisabledReason` and should only ever answer a row nobody has described.
    const states: Array<[string, () => void]> = [
      ['no document', () => { useEditorStore.setState({ document: null, hubOpen: false }); render(<MenuBar />); }],
      ['no layer', () => renderWith(null)],
      ['adjustment layer', () => renderWith(createAdjustmentLayer({ effects: [], height: 12, id: 'adj', name: 'Curves', width: 16 }))],
      ['one raster', () => renderWith(createRasterLayer({ height: 12, id: 'p1', name: 'P1', width: 16 }))],
      ['locked', () => renderWith(createRasterLayer({ height: 12, id: 'p2', locked: true, name: 'P2', width: 16 }))],
      ['two-top', () => { const a = createRasterLayer({ height: 12, id: 'a', name: 'A', width: 16 }); const b = createRasterLayer({ height: 12, id: 'b', name: 'B', width: 16 }); useEditorStore.setState({ activeLayerId: 'b', document: createDocument({ activeLayerId: 'b', height: 12, layers: [a, b], name: 'R', width: 16 }), hubOpen: false }); render(<MenuBar />); }],
      ['two-bottom', () => { const a = createRasterLayer({ height: 12, id: 'a', name: 'A', width: 16 }); const b = createRasterLayer({ height: 12, id: 'b', name: 'B', width: 16 }); useEditorStore.setState({ activeLayerId: 'a', document: createDocument({ activeLayerId: 'a', height: 12, layers: [a, b], name: 'R', width: 16 }), hubOpen: false }); render(<MenuBar />); }],
      ['group', () => { const g = createGroupLayer({ id: 'g', name: 'G' } as never); useEditorStore.setState({ activeLayerId: 'g', document: createDocument({ activeLayerId: 'g', height: 12, layers: [g], name: 'R', width: 16 }), hubOpen: false }); render(<MenuBar />); }],
    ];
    const out: string[] = [];
    for (const [name, arrange] of states) {
      cleanup(); capturedMenus.clear(); arrange();
      const walk = (items: readonly TestDropdownItem[], path: string): void => {
        for (const item of items) {
          if (item.children) { walk(item.children, path + item.label + ' > '); continue; }
          if (item.label !== '-' && item.disabled && (!item.disabledReason || item.disabledReason === 'Not available right now')) out.push(name + ' | ' + path + item.label);
        }
      };
      for (const menu of ['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter', 'View', 'Window', 'Help']) walk(capturedMenu(menu), menu + ' > ');
    }
    expect(out).toEqual([]);
  });

  it.each([
    ['with a document', () => renderWith(createRasterLayer({ height: 12, id: 'guard', name: 'Guard', width: 16 }))],
    ['without a document', () => { useEditorStore.setState({ document: null, hubOpen: false }); render(<MenuBar />); }],
  ])('leaves every disabled command %s with a reason, and none of them ending in a period', (_name, arrange) => {
    // A class guard, not a citation list: `dropdownItemDisabledMeta` folds the
    // reason into "label, unavailable: reason", where a trailing period reads
    // as a second sentence that never arrives. Both surfaces are swept because
    // the document-less one is where most of these rows are disabled at all.
    arrange();

    const offenders: string[] = [];
    const walk = (items: readonly TestDropdownItem[]): void => {
      for (const item of items) {
        if (item.children) {
          walk(item.children);
          continue;
        }

        if (item.label !== '-' && item.disabled && item.onSelect) {
          if (!item.disabledReason) {
            offenders.push(`${item.label}: no reason`);
          } else if (item.disabledReason.endsWith('.')) {
            offenders.push(`${item.label}: "${item.disabledReason}"`);
          }
        }
      }
    };

    for (const menu of capturedMenus.keys()) {
      walk(capturedMenu(menu));
    }

    expect(offenders).toEqual([]);
  });
});

describe('the Paste row names a key the device actually has', () => {
  // f4 — `shortcut: 'Cmd+V'` was the only hard-coded Cmd chord in src/ui and
  // src/lib. On Windows and Linux it named a key the keyboard does not have, in
  // the menu row, in the palette result, and in the palette option's aria-label
  // — while the cheat sheet's row for the same action already read Ctrl+V.
  function pasteShortcut(): string | undefined {
    useEditorStore.setState({
      document: createBlankDocument(16, 12, 'Paste row'),
      experienceMode: 'pro',
      hubOpen: false,
    });
    render(<MenuBar />);

    return capturedMenu('Edit').find((item) => item.label === 'Paste')?.shortcut;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads Ctrl+V on a Windows host', () => {
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });

    expect(pasteShortcut()).toBe(shortcutDisplayLabel('Cmd+V', 'Win32'));
    expect(pasteShortcut()).toBe('Ctrl+V');
  });

  it('still reads Cmd+V on a Mac host', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' });

    expect(pasteShortcut()).toBe(shortcutDisplayLabel('Cmd+V', 'MacIntel'));
    expect(pasteShortcut()).toBe('Cmd+V');
  });
});

describe('whole-document flip and rotate without a geometry host', () => {
  // cf-f1 — `flipDocument` and `rotateDocument` end in `geometryHost?.(…)`, so
  // with no resource bridge all four items were a complete no-op: no work, no
  // History entry, no sentence, while the items stay enabled on `hasDocument`.
  const original = {
    flipDocument: useEditorStore.getState().flipDocument,
    rotateDocument: useEditorStore.getState().rotateDocument,
  };

  afterEach(() => {
    useEditorStore.setState({ ...original, resourceBridge: null });
  });

  function renderWithBridge(bridge: LayerResourceBridge | null): {
    flipDocument: ReturnType<typeof vi.fn>;
    rotateDocument: ReturnType<typeof vi.fn>;
    showToast: ReturnType<typeof vi.fn>;
  } {
    const showToast = vi.fn();
    const flipDocument = vi.fn();
    const rotateDocument = vi.fn();
    canvasActionsMock.current = { showToast };
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Geometry'),
      experienceMode: 'pro',
      flipDocument,
      hubOpen: false,
      resourceBridge: bridge,
      rotateDocument,
    });
    render(<MenuBar />);

    return { flipDocument, rotateDocument, showToast };
  }

  it('says the geometry change is not ready instead of doing nothing', async () => {
    const user = userEvent.setup();
    const { flipDocument, rotateDocument, showToast } = renderWithBridge(null);

    for (const label of ['Flip Image Horizontal', 'Flip Image Vertical', 'Rotate Image 90° Right', 'Rotate Image 90° Left']) {
      await user.click(screen.getByRole('button', { name: label }));
    }

    // The sentence comes from the constant the other five geometry commands
    // already refuse with, so the two paths cannot drift.
    expect(showToast.mock.calls.map(call => call.slice(0, 2))).toEqual(Array.from({ length: 4 }, () => [geometryEditNotReadyMessage, 'refused']));
    expect(flipDocument).not.toHaveBeenCalled();
    expect(rotateDocument).not.toHaveBeenCalled();
  });

  it('leaves the working path byte-for-byte unchanged when the host exists', async () => {
    const user = userEvent.setup();
    const bridge = { executeManualDocumentGeometry: vi.fn() } as unknown as LayerResourceBridge;
    const { flipDocument, rotateDocument, showToast } = renderWithBridge(bridge);

    await user.click(screen.getByRole('button', { name: 'Flip Image Horizontal' }));
    await user.click(screen.getByRole('button', { name: 'Rotate Image 90° Left' }));

    expect(flipDocument.mock.calls).toEqual([['horizontal']]);
    expect(rotateDocument.mock.calls).toEqual([[false]]);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('selection commands that can legitimately find nothing', () => {
  // f8-2 — Mask to Selection and Luminosity used to commit an empty result:
  // the existing selection vanished, the HUD went with it, a History entry
  // appeared, and nothing was said. The store now refuses and says which
  // precondition failed (pinned in editorStore.test.ts); what is pinned here is
  // that the menu — the only surface that can speak, since the store never
  // toasts — turns each of those answers into a sentence.
  const original = {
    selectFromActiveLayerMask: useEditorStore.getState().selectFromActiveLayerMask,
    selectLuminosity: useEditorStore.getState().selectLuminosity,
    alphaToSelection: useEditorStore.getState().alphaToSelection,
  };

  afterEach(() => {
    useEditorStore.setState(original);
  });

  function renderWithResult(
    result: Awaited<ReturnType<ReturnType<typeof useEditorStore.getState>['selectLuminosity']>>,
  ): ReturnType<typeof vi.fn> {
    const showToast = vi.fn();
    canvasActionsMock.current = { showToast };

    const layer = createRasterLayer({ height: 1, id: 'masked', name: 'Masked', width: 2 });
    useEditorStore.setState({
      activeLayerId: layer.id,
      document: createDocument({
        activeLayerId: layer.id,
        height: 1,
        layers: [{ ...layer, hasMask: true }],
        name: 'Refusals',
        width: 2,
      }),
      experienceMode: 'pro',
      hubOpen: false,
      selectFromActiveLayerMask: async () => result,
      selectLuminosity: async () => result,
      alphaToSelection: async () => result,
    });
    render(<MenuBar />);

    return showToast;
  }

  /**
   * Both rows exist under labels that recur elsewhere in the tree ('Luminosity'
   * is also a blend mode), so they are reached through the model handed to the
   * primitive rather than by an accessible name.
   */
  async function runSelectCommand(label: string): Promise<void> {
    const maskToSelection = capturedMenu('Layer')
      .find((item) => item.label === 'Masks')?.children
      ?.find((item) => item.label === label);
    const selectRow = capturedMenu('Select').find((item) => item.label === label);
    const row = maskToSelection ?? selectRow;

    if (!row?.onSelect) {
      throw new Error(`No selectable row named "${label}"`);
    }

    await row.onSelect();
  }

  it('says an all-black mask has nothing to select rather than wiping the selection', async () => {
    const showToast = renderWithResult('empty');

    await runSelectCommand('Mask to Selection');

    expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
  });

  it.each([
    'Add Mask to Selection',
    'Subtract Mask from Selection',
    'Intersect Mask with Selection',
  ])('reports empty and unavailable mask outcomes for %s', async (label) => {
    const emptyToast = renderWithResult('empty');
    await runSelectCommand(label);
    expect(emptyToast).toHaveBeenCalledExactlyOnceWith(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');

    cleanup();
    const unavailableToast = renderWithResult('unavailable');
    await runSelectCommand(label);
    expect(unavailableToast).toHaveBeenCalledExactlyOnceWith(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error');

    cleanup();
    const appliedToast = renderWithResult('applied');
    await runSelectCommand(label);
    expect(appliedToast).not.toHaveBeenCalled();

    cleanup();
    const supersededToast = renderWithResult('superseded');
    await runSelectCommand(label);
    expect(supersededToast).not.toHaveBeenCalled();
  });

  it('says a layer with no light pixels has nothing to select', async () => {
    const showToast = renderWithResult('empty');

    await runSelectCommand('Luminosity');

    expect(showToast).toHaveBeenCalledWith(MENU_BAR_SELECTION_COPY.luminosityEmpty, 'info');
  });

  it('reports a refusal rather than a silent no-op when the compositor cannot be read', async () => {
    const showToast = renderWithResult('unavailable');

    await runSelectCommand('Mask to Selection');
    await runSelectCommand('Luminosity');
    await runSelectCommand('Alpha to Selection');

    expect(showToast.mock.calls).toEqual([
      [MENU_BAR_SELECTION_COPY.maskUnavailable, 'error'],
      [MENU_BAR_SELECTION_COPY.luminosityUnavailable, 'error'],
      [MENU_BAR_SELECTION_COPY.alphaUnavailable, 'error'],
    ]);
  });

  it.each(['applied', 'superseded'] as const)('stays quiet when the result is %s', async (result) => {
    const showToast = renderWithResult(result);

    await runSelectCommand('Mask to Selection');
    await runSelectCommand('Luminosity');
    await runSelectCommand('Alpha to Selection');

    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('every mask gesture has a command', () => {
  function maskRows(hasMask: boolean, locked = false) {
    const layer = createRasterLayer({ id: 'mask-command-layer', name: 'Mask', width: 16, height: 12, hasMask, locked });
    useEditorStore.setState({ document: createDocument({ name: 'Commands', width: 16, height: 12, layers: [layer], activeLayerId: layer.id }), hubOpen: false, maskClipboard: null });
    render(<MenuBar />);
    return capturedMenu('Layer').find(item => item.label === 'Masks')!.children!;
  }
  const newIds = ['mask-selection-add', 'mask-selection-subtract', 'mask-selection-intersect', 'mask-copy', 'mask-paste', 'mask-copy-to-layer', 'mask-feather', 'mask-density', 'mask-refine-selection'];

  it('declares every new command and names the missing mask, clipboard, destination or selection', () => {
    const rows = maskRows(false);
    for (const id of newIds) {
      const row = registeredCommands.current.find(row => row.id === 'editor.layer.' + id);
      expect(row, id).toBeDefined(); expect(row?.enabled, id).toBe(false); expect(row?.disabledReason, id).toBeTruthy(); expect(row?.automation?.sideEffect, id).toBeTruthy();
    }
    expect(rows[0]?.label).toBe('Add Mask');
    expect(rows[0]?.disabled).toBe(false);
  });

  it('enables the mask operations and keeps destination, selection and empty clipboard commands unavailable', () => {
    const rows = maskRows(true);
    for (const id of ['mask-selection-add', 'mask-copy', 'mask-feather', 'mask-density', 'invert-mask', 'show-mask-alone', 'toggle-layer-mask']) {
      expect(rows.find(row => row.commandId === 'editor.layer.' + id)?.disabled, id).toBe(false);
    }
    for (const id of ['mask-selection-subtract', 'mask-selection-intersect']) {
      expect(rows.find(row => row.commandId === 'editor.layer.' + id)?.disabledReason, id).toBe(MASK_COMMAND_COPY.noSelection);
    }
    expect(rows.find(row => row.commandId === 'editor.layer.mask-copy-to-layer')?.disabledReason).toBe(MASK_COMMAND_COPY.noDestination);
  });

  it('exposes Paste on a layer without a mask once coverage has been copied, and blocks locked destinations', () => {
    const rows = maskRows(false, true);
    expect(rows.find(row => row.commandId === 'editor.layer.mask-paste')?.disabledReason).toBe(MASK_COMMAND_COPY.locked);
    act(() => useEditorStore.setState({ maskClipboard: { selection: createSelectionFromMask(1, 1, new Float32Array([1])), properties: undefined, enabled: true }, document: { ...useEditorStore.getState().document!, layers: useEditorStore.getState().document!.layers.map(layer => ({ ...layer, locked: false })) } }));
    expect(capturedMenu('Layer').find(item => item.label === 'Masks')!.children!.find(row => row.commandId === 'editor.layer.mask-paste')?.disabled).toBe(false);
  });
});

describe('menu tidy: transform reasons, one theme control, one panel submenu', () => {

  it('keeps Appearance as the only theme control in View and Go to Panel as the only focus submenu in Window', () => {
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Tidy'), experienceMode: 'pro', hubOpen: false });
    render(<MenuBar />);

    const view = capturedMenu('View');
    expect(view.some(item => /^Switch to (Light|Dark) Theme$/.test(item.label))).toBe(false);
    expect(view.some(item => item.commandId === 'editor.view.toggle-theme')).toBe(false);
    expect(view.some(item => item.label === 'Appearance' || item.children?.some(child => child.label === 'System'))).toBe(true);

    const window = capturedMenu('Window');
    expect(window.map(item => item.label)).not.toContain('Focus Panel');
    expect(window.map(item => item.label)).toContain('Go to Panel');
    const leaves: TestDropdownItem[] = [];
    const walk = (items: readonly TestDropdownItem[]) => items.forEach(item => (item.children ? walk(item.children) : leaves.push(item)));
    walk(window);
    expect(leaves.filter(item => item.commandId?.startsWith('editor.window.focus-'))).toEqual([]);
  });
});

describe('application menubar roving focus', () => {
  it('exposes one Tab stop across the menubar and moves focus with Left/Right/Home/End', () => {
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Menubar'), experienceMode: 'pro', hubOpen: false });
    render(<MenuBar />);

    const bar = screen.getByRole('menubar', { name: 'Application menus' });
    const triggers = Array.from(bar.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(triggers.length).toBeGreaterThanOrEqual(8);
    expect(triggers.filter((trigger) => trigger.tabIndex === 0)).toHaveLength(1);
    expect(triggers[0]?.textContent).toBe('File');
    expect(triggers[0]?.tabIndex).toBe(0);

    triggers[0]!.focus();
    fireEvent.keyDown(triggers[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(triggers[1]);
    expect(triggers[1]?.tabIndex).toBe(0);
    expect(triggers[0]?.tabIndex).toBe(-1);

    fireEvent.keyDown(triggers[1]!, { key: 'End' });
    const last = triggers[triggers.length - 1]!;
    expect(document.activeElement).toBe(last);
    expect(last.tabIndex).toBe(0);

    // Wraps from last back to first.
    fireEvent.keyDown(last, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(triggers[0]);
    expect(triggers[0]?.tabIndex).toBe(0);

    // Wraps from first back to last.
    fireEvent.keyDown(triggers[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(triggers[0]);
  });
});

describe('Browse Looks command search entry', () => {
  it('focuses Inspector on the Looks disclosure and reveals the dock even while Ask hides it', async () => {
    const doc = createBlankDocument(16, 8, 'Looks');
    const layerId = doc.activeLayerId!;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({
      activeEssentialPanel: 'layers', experienceMode: 'essentials', hubOpen: false, showPanels: true, zenMode: false,
    });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', editorPanelsVisible: false, sharedRowAvailable: false, askDockExpanded: false });
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.keyboard('{Meta>}k{/Meta}');
    await screen.findByRole('textbox', { name: 'Command palette search' });

    const matches = rankPaletteCommands(searchCommands.current, 'looks');
    const browseLooks = matches.find((match) => match.command.id === 'human:inspector:looks')?.command;
    expect(browseLooks).toMatchObject({
      title: 'Browse Looks',
      group: 'Looks',
      humanOnly: true,
      managesFocusOnClose: true,
      enabled: true,
    });
    expect(registeredCommands.current.some((command) => command.id === 'human:inspector:looks')).toBe(false);

    act(() => { browseLooks?.run(); });

    expect(useAgentWorkspaceStore.getState().editorPanelsVisible).toBe(true);
    expect(useEditorStore.getState()).toMatchObject({
      activeEssentialPanel: 'properties',
      showPanels: true,
      panelDockFocusRequest: {
        panel: 'properties',
        target: { kind: 'disclosure', id: 'looks', documentId: doc.id, layerId },
      },
    });
  });

  it('offers Save Look disabled until an adjustment exists, then opens Save Look directly via the Looks dock request', async () => {
    const doc = createBlankDocument(16, 8, 'Save Look');
    const layerId = doc.activeLayerId!;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({
      activeEssentialPanel: 'layers', experienceMode: 'essentials', hubOpen: false, showPanels: true, zenMode: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    await user.keyboard('{Meta>}k{/Meta}');
    await screen.findByRole('textbox', { name: 'Command palette search' });

    const before = searchCommands.current.find((command) => command.id === 'human:inspector:save-look');
    expect(before).toMatchObject({
      title: 'Save Look',
      group: 'Looks',
      humanOnly: true,
      enabled: false,
      disabledReason: 'Add an effect before saving a reusable look',
    });

    act(() => { useEditorStore.getState().addEffectToActiveLayer('vibrance'); });
    await waitFor(() => expect(searchCommands.current.find((command) => command.id === 'human:inspector:save-look')?.enabled).toBe(true));
    const after = searchCommands.current.find((command) => command.id === 'human:inspector:save-look');
    act(() => { after?.run(); });

    expect(useEditorStore.getState().panelDockFocusRequest).toMatchObject({
      panel: 'properties',
      target: { kind: 'disclosure', id: 'looks', documentId: doc.id, layerId, openSaveLook: true },
    });
  });
});

describe('menu clicks populate recent commands', () => {
  it('records canonical palette IDs for admitted menu items including plain-label menuOnly rows, skips blocked and palette items', () => {
    clearRecentCommands();
    const doc = createBlankDocument(32, 32, 'Recent test');
    const showToast = vi.fn();
    const openSamSelection = vi.fn();
    canvasActionsMock.current = { openSamSelection, showToast };
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false, showPanels: true, zenMode: false });

    render(<MenuBar />);

    fireEvent.click(screen.getByRole('button', { name: 'Image Size…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Denoise…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Local Contrast…' }));
    fireEvent.click(screen.getByRole('button', { name: /^Select Object…/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Search Commands…' }));

    expect(loadRecentCommands()).toEqual([
      'editor.select.sam2',
      'editor.image.adaptive-equalize-clahe',
      'editor.image.denoise-non-local-means',
      'editor.image.image-size',
    ]);
    expect(JSON.parse(localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY) ?? '[]')).not.toContain('editor.edit.command-palette');

    // A full-resolution-blocked menu command must not run or enter Recent commands.
    registerPendingFullResolutionUpgrade(doc.id, new Promise<void>(() => {}));
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Canvas Size…' }));
      expect(loadRecentCommands()).not.toContain('editor.image.canvas-size');
      expect(showToast).toHaveBeenCalled();
    } finally {
      forgetFullResolutionUpgrade(doc.id);
    }
  });

  it('a key that runs a command waits for the full photo as its menu row does', () => {
    const doc = createBlankDocument(32, 32, 'Key test');
    const showToast = vi.fn();
    canvasActionsMock.current = { showToast };
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, showPanels: true, zenMode: false });
    render(<MenuBar />);
    const press = () => fireEvent.keyDown(window, { key: '/', code: 'Slash' });
    const locked = () => useEditorStore.getState().document?.layers[0]?.transparencyLocked === true;

    registerPendingFullResolutionUpgrade(doc.id, new Promise<void>(() => {}));
    try {
      press();
      expect(showToast).toHaveBeenCalledWith(fullResolutionBlockReason(doc.id), 'info');
      expect(locked()).toBe(false);
    } finally {
      forgetFullResolutionUpgrade(doc.id);
    }
    press();
    expect(locked()).toBe(true);
  });
});

describe('Document Info', () => {
  it('opens from the File menu, stays out of the agent catalog, and is off without a document', async () => {
    const row = () => capturedMenu('File').find(item => item.label === 'Photo & Brand')?.children?.find(item => item.commandId === 'editor.file.document-info');
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Poster'), hubOpen: false, showPanels: true, zenMode: false });
    render(<MenuBar />);
    expect(registeredCommands.current.some(command => command.id === 'editor.file.document-info')).toBe(false);
    act(() => { row()!.onSelect!(); });
    await waitFor(() => expect(document.querySelector('[data-info-sheet]')).not.toBeNull());
    act(() => { useEditorStore.setState({ document: null }); });
    expect(row()!.disabled).toBe(true);
  });
});

describe('Review Recovery Copies in File menu and Command Search', () => {
  afterEach(() => { recoveryInventory.read.mockImplementation(async () => ({ status: 'read', sessions: [] })); });

  function reviewEntry(): PaletteCommand | undefined {
    return searchCommands.current.find((command) => command.id === 'editor.file.review-recovery-checkpoints');
  }

  function findInMenu(items: readonly TestDropdownItem[], commandId: string): TestDropdownItem | undefined {
    for (const item of items) {
      if (item.commandId === commandId) return item;
      const nested = item.children ? findInMenu(item.children, commandId) : undefined;
      if (nested) return nested;
    }
    return undefined;
  }

  it.each([
    ['editor', false],
    ['Project Hub', true],
  ] as const)('exposes File → Review Recovery Copies… and finds it via "recovery" on the %s when a copy waits', async (_surface, hubOpen) => {
    recoveryInventory.read.mockImplementation(async () => ({ status: 'read', sessions: [{ tabId: 'closed-tab' }] }));
    const reviewRecoveryCheckpoints = vi.fn();
    canvasActionsMock.current = { reviewRecoveryCheckpoints };
    useEditorStore.setState({
      document: hubOpen ? null : createBlankDocument(16, 8, 'Recovery'),
      experienceMode: 'essentials',
      hubOpen,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<MenuBar />);

    const fileItems = capturedMenu('File');
    const reviewRow = findInMenu(fileItems, 'editor.file.review-recovery-checkpoints');
    expect(reviewRow).toMatchObject({
      label: 'Review Recovery Copies…',
      sideEffect: 'view',
    });

    // Human-only: stays out of the agent-facing command catalog.
    expect(registeredCommands.current.some((command) => command.id === 'editor.file.review-recovery-checkpoints')).toBe(false);

    await user.keyboard('{Meta>}k{/Meta}');
    await screen.findByRole('textbox', { name: 'Command palette search' });
    await waitFor(() => expect(reviewEntry()?.enabled).toBe(true));

    for (const query of ['recovery', 'autosave', 'crash']) {
      const match = rankPaletteCommands(searchCommands.current, query).find(
        (entry) => entry.command.id === 'editor.file.review-recovery-checkpoints',
      )?.command;
      expect(match, query).toMatchObject({
        title: 'Review Recovery Copies',
        group: 'File',
        humanOnly: true,
        enabled: true,
      });
    }

    act(() => { reviewEntry()!.run(); });
    expect(reviewRecoveryCheckpoints).toHaveBeenCalledTimes(1);
    expect(findInMenu(capturedMenu('File'), 'editor.file.review-recovery-checkpoints')?.disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: /^Review Recovery Copies…/ }));
    expect(reviewRecoveryCheckpoints).toHaveBeenCalledTimes(2);
  });

  it('is disabled with a reason when no copy waits outside the open tabs, and does not read storage while closed', async () => {
    recoveryInventory.read.mockClear();
    const reviewRecoveryCheckpoints = vi.fn();
    canvasActionsMock.current = { reviewRecoveryCheckpoints };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Recovery'), hubOpen: false, showPanels: true, zenMode: false });
    const user = userEvent.setup();
    render(<MenuBar />);
    expect(recoveryInventory.read).not.toHaveBeenCalled();

    await user.keyboard('{Meta>}k{/Meta}');
    await screen.findByRole('textbox', { name: 'Command palette search' });
    await waitFor(() => expect(recoveryInventory.read).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(reviewEntry()).toMatchObject({ enabled: false, disabledReason: RECOVERY_NONE_WAITING });
    expect(findInMenu(capturedMenu('File'), 'editor.file.review-recovery-checkpoints'))
      .toMatchObject({ disabled: true, disabledReason: RECOVERY_NONE_WAITING });
  });
});

describe('enabled rows that cannot work are disabled with a reason', () => {
  function renderLayer(patch: Partial<Layer>, selection: ReturnType<typeof createSelectionFromMask> | null = null) {
    const previous = useEditorStore.getState();
    const layer = { ...createRasterLayer({ height: 4, id: 'target', name: 'Target', width: 4 }), ...patch };
    useEditorStore.setState({
      document: { ...createDocument({ activeLayerId: layer.id, height: 4, layers: [layer], name: 'Truth', width: 4 }), selection },
      experienceMode: 'pro',
      hubOpen: false,
    });
    render(<MenuBar />);
    return () => useEditorStore.setState(previous, true);
  }

  it.each([
    ['text', { text: createTextContent(4, 4) }],
    ['shape', { vector: { shapes: [] } as NonNullable<Layer['vector']> }],
  ] as const)('disables Replace Contents on a %s layer and says to rasterize it', (_kind, patch) => {
    const restore = renderLayer(patch);
    try {
      const row = capturedMenu('File').find(item => item.label === 'Replace Contents…');
      expect(row?.disabled).toBe(true);
      expect(row?.disabledReason).toBe('Rasterize the text or shape layer first');
    } finally {
      restore();
    }
  });

  it('keeps Replace Contents enabled on a plain unlocked raster layer', () => {
    const restore = renderLayer({});
    try {
      expect(capturedMenu('File').find(item => item.label === 'Replace Contents…')?.disabled).toBe(false);
    } finally {
      restore();
    }
  });

  it('disables Subtract and Intersect Mask without a selection, keeping Mask to Selection and Add', () => {
    const restore = renderLayer({ hasMask: true });
    try {
      const masks = capturedMenu('Layer').find(item => item.label === 'Masks')!.children!;
      const row = (label: string) => masks.find(item => item.label === label);
      expect(row('Mask to Selection')?.disabled).toBe(false);
      expect(row(MASK_COMMAND_COPY.add)?.disabled).toBe(false);
      for (const label of [MASK_COMMAND_COPY.subtract, MASK_COMMAND_COPY.intersect]) {
        expect(row(label)?.disabled).toBe(true);
        expect(row(label)?.disabledReason).toBe(MASK_COMMAND_COPY.noSelection);
      }
    } finally {
      restore();
    }
  });

  it('enables Subtract and Intersect Mask once there is a selection', () => {
    const restore = renderLayer({ hasMask: true }, createSelectionFromMask(4, 4, new Float32Array(16).fill(1)));
    try {
      const masks = capturedMenu('Layer').find(item => item.label === 'Masks')!.children!;
      expect(masks.find(item => item.label === MASK_COMMAND_COPY.subtract)?.disabled).toBe(false);
      expect(masks.find(item => item.label === MASK_COMMAND_COPY.intersect)?.disabled).toBe(false);
    } finally {
      restore();
    }
  });

  it('disables text style presets in the palette on a locked text layer', async () => {
    const restore = renderLayer({ locked: true, text: createTextContent(4, 4) });
    try {
      await userEvent.setup().keyboard('{Meta>}k{/Meta}');
      await screen.findByRole('textbox', { name: 'Command palette search' });
      const presets = searchCommands.current.filter(command => command.id.startsWith('preset:type:'));
      expect(presets.length).toBeGreaterThan(0);
      expect(presets.every(command => !command.enabled && Boolean(command.disabledReason))).toBe(true);
    } finally {
      restore();
    }
  });
});

describe('Reset Workspace is enabled exactly when the layout differs from the default', () => {
  function renderDefaultWorkspace() {
    const previous = useEditorStore.getState();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Layout'), experienceMode: 'pro', hubOpen: false });
    act(() => useEditorStore.getState().resetWorkspace());
    render(<MenuBar />);
    return () => { cleanup(); localStorage.clear(); useEditorStore.setState(previous, true); };
  }
  function windowRow(label: string): TestDropdownItem | undefined {
    const walk = (items: readonly TestDropdownItem[]): TestDropdownItem | undefined => {
      for (const item of items) {
        const found = item.label === label ? item : item.children ? walk(item.children) : undefined;
        if (found) return found;
      }
      return undefined;
    };
    return walk(capturedMenu('Window'));
  }

  it('syncs the menu after a reset collapses an open Automation panel', () => {
    const restore = renderDefaultWorkspace();
    try {
      expect(windowRow('Reset Workspace')?.disabled).toBe(true);
      act(() => persistAutomationPanelCollapsed(false));
      expect(windowRow('Reset Workspace')?.disabled).toBe(false);
      act(() => useEditorStore.getState().resetWorkspace());
      expect(windowRow('Reset Workspace')?.disabled).toBe(true);
    } finally {
      restore();
    }
  });

  it('enables Reset Workspace for hidden annotations and a saved panel split, and resets them', () => {
    const restore = renderDefaultWorkspace();
    try {
      act(() => useEditorStore.getState().toggleAnnotations());
      expect(windowRow('Reset Workspace')?.disabled).toBe(false);
      act(() => useEditorStore.getState().toggleAnnotations());
      expect(windowRow('Reset Workspace')?.disabled).toBe(true);

      act(() => persistProPanelDockSplitPercent(30));
      expect(windowRow('Reset Workspace')?.disabled).toBe(false);
      act(() => clearProPanelDockSplitPercent());
      expect(windowRow('Reset Workspace')?.disabled).toBe(true);

      act(() => { persistProPanelDockSplitPercent(30); useEditorStore.getState().toggleAnnotations(); });
      act(() => useEditorStore.getState().resetWorkspace());
      expect(useEditorStore.getState().showAnnotations).toBe(true);
      expect(windowRow('Reset Workspace')?.disabled).toBe(true);
    } finally {
      restore();
    }
  });
});

describe('Window ▸ Panels checks a panel while it is in the dock', () => {
  function renderPanels(collapsed: Partial<Record<'history' | 'color', boolean>>, showPanels = true) {
    const previous = useEditorStore.getState();
    useEditorStore.setState({
      collapsedPanels: { ...useEditorStore.getState().collapsedPanels, ...collapsed },
      document: createBlankDocument(16, 8, 'Panels'),
      experienceMode: 'pro',
      hubOpen: false,
      showPanels,
    });
    render(<MenuBar />);
    const history = () => capturedMenu('Window').find(item => item.label === 'Panels')!.children!.find(item => item.label === 'History')!;
    return { history, restore: () => { cleanup(); localStorage.clear(); useEditorStore.setState(previous, true); } };
  }

  it('hides a panel whole, and choosing it again brings it back open in its place', () => {
    const { history, restore } = renderPanels({ history: false, color: true });
    try {
      const { panelOrder } = useEditorStore.getState();
      act(() => { history().onSelect?.(); });
      expect(useEditorStore.getState()).toMatchObject({ hiddenPanels: ['history'], collapsedPanels: { history: true } });
      expect(history().checked).toBe(false);
      act(() => { history().onSelect?.(); });
      expect(useEditorStore.getState()).toMatchObject({ hiddenPanels: [], collapsedPanels: { history: false }, panelOrder });
    } finally {
      restore();
    }
  });

  it('leaves an open panel unchecked while the dock is hidden, and choosing it shows the dock', () => {
    const { history, restore } = renderPanels({ history: false, color: true }, false);
    try {
      expect(history().checked).toBe(false);
      act(() => { history().onSelect?.(); });
      expect(useEditorStore.getState().showPanels).toBe(true);
      expect(useEditorStore.getState().collapsedPanels.history).toBe(false);
    } finally {
      restore();
    }
  });
});

describe('Command Search keeps plain-renamed commands in menu order', () => {
  it('keeps New Canvas first in File and White Balance in place under Filter › Color', async () => {
    const previous = useEditorStore.getState();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Order'), experienceMode: 'pro', hubOpen: false });
    const user = userEvent.setup();
    render(<MenuBar />);
    try {
      await user.keyboard('{Meta>}k{/Meta}');
      await screen.findByRole('textbox', { name: 'Command palette search' });

      const fileCommands = searchCommands.current.filter((command) => command.group === 'File');
      expect(fileCommands[0]?.title).toBe('New');

      const imageCommands = searchCommands.current.filter((command) => command.group === 'Image');
      const whiteBalanceIndex = imageCommands.findIndex((command) => command.title === 'Color Temperature');
      const colorIndices = imageCommands
        .map((command, index) => (command.menuPath === 'Filter › Color' ? index : -1))
        .filter((index) => index >= 0);
      expect(whiteBalanceIndex).toBeGreaterThan(-1);
      expect(imageCommands[whiteBalanceIndex]?.menuPath).toBe('Filter › Color');
      expect(colorIndices[colorIndices.length - 1]! - colorIndices[0]! + 1).toBe(colorIndices.length);
    } finally {
      cleanup();
      useEditorStore.setState(previous, true);
    }
  });
});
