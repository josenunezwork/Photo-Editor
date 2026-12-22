// @vitest-environment jsdom
import { colorRangeSelectionFromPixels } from '@/ui/dialogs/colorRangeSelection';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import { type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';

const registry = vi.hoisted(() => ({ commands: [] as readonly EditorCommandSource[] }));

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    previewSelectionOverlay: (selection: unknown) => void;
    sampleMergedPixels: () => { width: number; height: number; data: Uint8Array } | null;
    showToast: (message: string, tone?: string) => void;
  },
}));

const dialogPropsMock = vi.hoisted(() => ({
  current: null as null | {
    documentHeight: number | null;
    documentWidth: number | null;
    onOpenChange: (open: boolean) => void;
    onSettingsChange: (patch: Partial<ColorRangeSettings>) => void;
    onSubmit: () => void;
    open: boolean;
    previewBounds: { x: number; y: number; w: number; h: number } | null;
    settings: ColorRangeSettings;
  },
}));

type TestDropdownItem = {
  children?: TestDropdownItem[];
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
          aria-label={item.disabled && item.disabledReason ? `${item.label}, unavailable: ${item.disabledReason}` : undefined}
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
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => registry.commands,
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn((commands: readonly EditorCommandSource[]) => {
      registry.commands = commands;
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
// Never finishes loading, as on a stalled connection: Color Range must open and work without it.
vi.mock('@/ui/dialogs/PhotoActionDialog', () => new Promise(() => {}));
// Captures exactly what MenuBar hands the dialog, so the wiring under test is
// the real preview/submit path rather than the dialog's own markup.
vi.mock('@/ui/dialogs/ColorRangeDialog', () => ({
  ColorRangeDialog: (props: NonNullable<typeof dialogPropsMock.current>) => {
    dialogPropsMock.current = props;
    return null;
  },
}));

import { MenuBar } from './MenuBar';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useColorRangeDialogStore } from '@/ui/dialogs/colorRangeDialogStore';
import { combineSelections, createFullSelection } from '@/model/Selection';

// The dialog group is lazy since IMP19 Lane F (`menuBarDialogs` barrel).
// Priming the barrel once lets React.lazy resolve from the module cache in
// microtasks, so the act() flush after an open gesture settles the mount
// deterministically instead of racing vite-node's first module transform.
beforeAll(async () => {
  await import('@/ui/dialogs/menuBarDialogs');
});

/** Left half red, right half white — a by-colour selection must find one half. */
function splitPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = x < width / 2;
      data[index] = red ? 255 : 255;
      data[index + 1] = red ? 0 : 255;
      data[index + 2] = red ? 0 : 255;
      data[index + 3] = 255;
    }
  }

  return { data, height, width };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  canvasActionsMock.current = null;
  dialogPropsMock.current = null;
  cleanup();
  vi.clearAllMocks();
  useEditorStore.setState({ document: null });
  useColorRangeDialogStore.getState().closeDialog();
  registry.commands = [];
});

async function openColorRange() {
  const previewSelectionOverlay = vi.fn();
  const sampleMergedPixels = vi.fn(() => splitPixels(16, 8));
  const showToast = vi.fn();
  canvasActionsMock.current = { previewSelectionOverlay, sampleMergedPixels, showToast };
  useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range'), hubOpen: false });
  useEditorStore.getState().setForegroundColor('#ff0000');
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<MenuBar />);
  await user.click(screen.getByRole('button', { name: 'Color Range…' }));
  // Settle the dialog's first-use module before asserting the host props.
  await act(async () => { await import('@/ui/dialogs/ColorRangeDialogHost'); });

  return { previewSelectionOverlay, sampleMergedPixels, showToast, user };
}

describe('Select ▸ Color Range', () => {
  it('does not publish Color Range when the document changes during the calculation import', async () => {
    const sampleMergedPixels = vi.fn(() => splitPixels(16, 8));
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), sampleMergedPixels, showToast: vi.fn() };
    const original = createBlankDocument(16, 8, 'Original');
    const replacement = createBlankDocument(16, 8, 'Replacement');
    useEditorStore.setState({ document: original, hubOpen: false });
    const view = render(<MenuBar />);
    const history = useEditorStore.getState().history;
    const prepared = prepareEditorCommandExecution(registry.commands, { id: 'editor.select.color-range', parameters: {
      antialias: false, color: '#ffffff', criterion: 'green', feather: 0, mode: 'replace', threshold: 20,
    } });
    expect(prepared.errors).toEqual([]);
    let pending: unknown;
    act(() => {
      pending = prepared.command!.run(prepared.parameters ?? undefined);
      useEditorStore.setState({ document: replacement });
    });
    await act(async () => {
      await expect(pending).resolves.toMatchObject({ status: 'no-op' });
    });
    expect(sampleMergedPixels).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useEditorStore.getState().history).toBe(history);
    view.unmount();
  });

  it.each(['replace', 'add', 'subtract', 'intersect'] as const)('runs the registered command with non-default parameters and mode %s without a dialog', async (mode) => {
    const pixels = splitPixels(16, 8);
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), sampleMergedPixels: () => pixels, showToast: vi.fn() };
    const document = createBlankDocument(16, 8, 'Parameters');
    useEditorStore.setState({ document, hubOpen: false });
    const view = render(<MenuBar />);
    const before = useEditorStore.getState().history.undoStack.length;
    const parameters: ColorRangeSettings = { antialias: false, color: '#ffffff', criterion: 'green', feather: 2, mode, threshold: 20 };
    const expected = combineSelections(null, colorRangeSelectionFromPixels(pixels, parameters), mode, 16, 8);
    await act(async () => {
      const execution = await executePreparedEditorCommand(prepareEditorCommandExecution(registry.commands, { id: 'editor.select.color-range', parameters }));
      expect(execution.result).toMatchObject({ documentRevisionBefore: document.revision, documentRevisionAfter: document.revision + 1 });
    });
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useEditorStore.getState().history.undoStack.length).toBe(before + 1);
    expect(useEditorStore.getState().document?.selection?.data).toEqual(expected?.data);
    expect(useEditorStore.getState().document?.selection?.feather).toBe(expected?.feather);
    await act(async () => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().document?.selection).toBeNull();
    view.unmount();
  });

  it.each(['replace', 'intersect'] as const)('applies an empty match in mode %s to an existing selection', async (mode) => {
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), sampleMergedPixels: () => splitPixels(16, 8), showToast: vi.fn() };
    const document = { ...createBlankDocument(16, 8, 'Empty match'), selection: createFullSelection(16, 8) };
    useEditorStore.setState({ document, hubOpen: false });
    render(<MenuBar />);
    await act(async () => {
      await executePreparedEditorCommand(prepareEditorCommandExecution(registry.commands, {
        id: 'editor.select.color-range',
        parameters: { antialias: false, color: '#000000', criterion: 'red', feather: 0, mode, threshold: 0 },
      }));
    });
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
    await act(async () => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().document?.selection?.data).toEqual(document.selection.data);
  });

  it('opens seeded from the foreground colour and the shared selection options', async () => {
    await openColorRange();

    expect(dialogPropsMock.current?.open).toBe(true);
    expect(dialogPropsMock.current?.settings).toMatchObject({
      color: '#ff0000',
      criterion: 'composite',
      mode: 'replace',
      threshold: 15,
    });
    expect(dialogPropsMock.current?.documentWidth).toBe(16);
  });

  it('previews on the canvas overlay channel without touching document.selection', async () => {
    const { previewSelectionOverlay, sampleMergedPixels } = await openColorRange();
    const historyBefore = useEditorStore.getState().history.undoStack.length;

    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(sampleMergedPixels).toHaveBeenCalledTimes(1);
    const previewCalls = previewSelectionOverlay.mock.calls;
    const previewed = previewCalls[previewCalls.length - 1]?.[0] as { bounds: unknown } | null;
    expect(previewed).not.toBeNull();
    expect(previewed?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyBefore);
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
  });

  it('reuses the one composite readback across parameter changes', async () => {
    const { sampleMergedPixels } = await openColorRange();

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    await act(async () => {
      dialogPropsMock.current?.onSettingsChange({ threshold: 250 });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(sampleMergedPixels).toHaveBeenCalledTimes(1);
    // A near-maximum threshold matches the whole canvas.
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 16, x: 0, y: 0 });
  });

  it('commits through applySelection on submit and clears the preview', async () => {
    const { previewSelectionOverlay } = await openColorRange();

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    await act(async () => {
      dialogPropsMock.current?.onSubmit();
    });

    const selection = useEditorStore.getState().document?.selection;
    expect(selection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Color range select');
    const clearCalls = previewSelectionOverlay.mock.calls;
    expect(clearCalls[clearCalls.length - 1]?.[0]).toBeNull();

    await act(async () => {
      useEditorStore.getState().undo();
    });

    expect(useEditorStore.getState().document?.selection).toBeNull();
  });

  it('honours the dialog combine mode instead of the persistent tool option', async () => {
    await openColorRange();

    await act(async () => {
      dialogPropsMock.current?.onSettingsChange({ color: '#ffffff' });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    await act(async () => {
      dialogPropsMock.current?.onSubmit();
    });

    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 8, x: 8, y: 0 });

    await act(async () => {
      dialogPropsMock.current?.onOpenChange(true);
    });
    await act(async () => {
      dialogPropsMock.current?.onSettingsChange({ color: '#ff0000', mode: 'add' });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    await act(async () => {
      dialogPropsMock.current?.onSubmit();
    });

    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 16, x: 0, y: 0 });
  });

  it('refuses with a toast when no composite readback is available', async () => {
    const previewSelectionOverlay = vi.fn();
    const sampleMergedPixels = vi.fn(() => null);
    const showToast = vi.fn();
    canvasActionsMock.current = { previewSelectionOverlay, sampleMergedPixels, showToast };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range'), hubOpen: false });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<MenuBar />);
    await user.click(screen.getByRole('button', { name: 'Color Range…' }));
    await act(async () => {});

    await act(async () => {
      dialogPropsMock.current?.onSubmit();
    });

    expect(showToast).toHaveBeenCalledWith('Color Range needs a rendered document to sample.', 'error');
    expect(useEditorStore.getState().document?.selection).toBeNull();
  });
});
