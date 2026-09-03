// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';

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

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  ConfirmDialog: () => null,
  Dialog: () => null,
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Dropdown: TestDropdown,
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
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
  // Settle the lazy dialog-group mount (IMP19 Lane F) before assertions.
  await act(async () => {});

  return { previewSelectionOverlay, sampleMergedPixels, showToast, user };
}

describe('Select ▸ Color Range', () => {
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
