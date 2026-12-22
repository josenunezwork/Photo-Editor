// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * IMP19 Lane F — the twelve MenuBar dialogs resolve from the lazy
 * `menuBarDialogs` barrel and mount on first open (`.codex/
 * imp19-f-boot-set-tuning.md` §F2). These cases pin the mount contract:
 *
 *   1. Before any open gesture the group is not mounted at all — no dialog
 *      reaches the DOM on a cold boot.
 *   2. An open gesture mounts the group and shows the dialog (async queries —
 *      the module graph loads on demand).
 *   3. After close the group STAYS mounted (the ExportDialog latch contract,
 *      which keeps Radix close animations and focus return intact).
 *   4. Open paths that never run a MenuBar open callback still mount the
 *      group: the `menus` literal's inline setters (Image Size…) and the
 *      store-driven `savedSelectionDialog` flag.
 *
 * `TextLayerDialog` is stubbed as a group sentinel: it renders a marker
 * unconditionally, so its presence in the DOM is exactly "the lazy group is
 * mounted", independent of any individual dialog's open state. Every other
 * dialog in the group is real, so `role="dialog"` assertions exercise the
 * true Radix surfaces.
 */

// Radix popper surfaces (the real Dialog primitive's close-button tooltip)
// measure themselves with ResizeObserver, which jsdom lacks — same stub as
// AppShell.test.tsx.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

type TestDropdownItem = {
  children?: TestDropdownItem[];
  disabled?: boolean;
  label: string;
  onSelect?: () => unknown;
};

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    previewSelectionOverlay: (selection: unknown) => void;
    saveProject?: (fileName?: string) => Promise<boolean>;
    scaleImage?: (size: { height: number; width: number }) => void;
  },
}));

function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button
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
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));
// Outside the group: ExportDialog keeps its own IMP13 boundary.
vi.mock('@/ui/dialogs/ExportDialog', () => ({ ExportDialog: () => null }));
// Group sentinel (see the header comment).
vi.mock('@/ui/dialogs/TextLayerDialog', () => ({
  TextLayerDialog: () => <div data-testid="menu-dialog-group-sentinel" />,
}));

// u-raredialogs: About, Preferences and the handoff fallback load from their own first-use chunk, not the group.
// Each factory counts its module's evaluation, so a test can see whether opening a group dialog fetched them.
const rareDialogLoads = vi.hoisted(() => ({ about: 0, preferences: 0, handoff: 0 }));
vi.mock('@/ui/dialogs/AboutDialog', async (importOriginal) => {
  rareDialogLoads.about += 1;
  return importOriginal();
});
vi.mock('@/ui/dialogs/PreferencesDialog', async (importOriginal) => {
  rareDialogLoads.preferences += 1;
  return importOriginal();
});
vi.mock('@/ui/dialogs/EditorHandoffFallbackDialog', async (importOriginal) => {
  rareDialogLoads.handoff += 1;
  return importOriginal();
});

import { MenuBar } from './MenuBar';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { SAVE_PROJECT_AS_DIALOG_COPY } from '@/ui/dialogs/SaveProjectAsDialog.copy';
// Real export (the partial mock above spreads the original barrel): the real
// Dialog primitive's close-button tooltip needs the provider, exactly as
// AppShell provides it in the app.
import { TooltipProvider } from '@/ui/primitives';

afterEach(() => {
  cleanup();
  canvasActionsMock.current = null;
  vi.clearAllMocks();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ document: null, hubOpen: true });
});

function renderEditorMenuBar() {
  useEditorStore.setState({
    document: createBlankDocument(16, 8, 'Lazy dialog group'),
    hubOpen: false,
  });
  render(<TooltipProvider><MenuBar /></TooltipProvider>);
  return userEvent.setup();
}

describe('MenuBar lazy dialog group', () => {
  it('opens a group dialog without loading the rare dialogs, then loads About and Preferences on their first open', async () => {
    // First in the file: module evaluation is cached per file, so a later About/Preferences open would hide a load.
    const user = renderEditorMenuBar();

    await user.click(screen.getByRole('button', { name: 'New Layer…' }));
    await screen.findByRole('dialog', { name: 'New Layer' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The group chunk is in (sentinel), and none of the moved dialogs was fetched to show it.
    expect(screen.getByTestId('menu-dialog-group-sentinel')).toBeTruthy();
    expect(rareDialogLoads).toEqual({ about: 0, preferences: 0, handoff: 0 });

    await user.click(screen.getByRole('button', { name: 'About GIMPshop Web' }));
    expect(await screen.findByRole('dialog', { name: 'About GIMPshop Web' })).toBeTruthy();
    expect(rareDialogLoads.about).toBe(1);
    await user.click(screen.getByRole('button', { name: dialogCloseMeta('About GIMPshop Web').ariaLabel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Preferences…' }));
    expect(await screen.findByRole('dialog', { name: 'Preferences' })).toBeTruthy();
    expect(rareDialogLoads.preferences).toBe(1);
  });

  it('refuses a new canvas at the tab limit before the form opens', async () => {
    const showToast = vi.fn();
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), canAddDocumentTab: false, showToast } as unknown as typeof canvasActionsMock.current;
    const user = renderEditorMenuBar();
    await user.click(screen.getByRole('button', { name: 'New Canvas…' }));
    expect(showToast).toHaveBeenCalledWith(documentTabLimitMessage(), 'error');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('retains the attempted Save As name after refusal and closes after a successful retry', async () => {
    const saveProject = vi.fn<(fileName?: string, onRefusal?: (reason: string) => void) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), saveProject };
    const user = renderEditorMenuBar();

    await user.click(screen.getByRole('button', { name: 'Save Project As…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save Project As' });
    const fileName = screen.getByRole('textbox', { name: 'File name' });
    await user.clear(fileName);
    await user.type(fileName, 'Retained draft');
    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));

    // Save receives both the refusal reporter and the save-outcome observer.
    await waitFor(() => expect(saveProject).toHaveBeenCalledWith('Retained draft', expect.any(Function), expect.any(Function)));
    expect(screen.getByRole('dialog', { name: 'Save Project As' })).toBe(dialog);
    expect((fileName as HTMLInputElement).value).toBe('Retained draft');

    await user.click(screen.getByRole('button', { name: SAVE_PROJECT_AS_DIALOG_COPY.saveAction }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save Project As' })).toBeNull());
    expect(saveProject).toHaveBeenCalledTimes(2);
    expect(saveProject).toHaveBeenLastCalledWith('Retained draft', expect.any(Function), expect.any(Function));
  });

  it('keeps every dialog out of the DOM until one opens, then latches the group mounted after close', async () => {
    const user = renderEditorMenuBar();

    // Cold render: the lazy group is not mounted — no sentinel, no dialog.
    expect(screen.queryByTestId('menu-dialog-group-sentinel')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    // A named open callback (openNewLayerDialog) mounts the group and shows
    // the dialog once the chunk resolves — hence async queries.
    await user.click(screen.getByRole('button', { name: 'New Layer…' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Layer' });
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('menu-dialog-group-sentinel')).toBeTruthy();

    // Close the dialog: the dialog leaves the DOM, the group does not.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByTestId('menu-dialog-group-sentinel')).toBeTruthy();
  });

  it('mounts the group for menu items that flip their open flag inline in the menus literal', async () => {
    const user = renderEditorMenuBar();
    expect(screen.queryByTestId('menu-dialog-group-sentinel')).toBeNull();

    // Image Size… opens via an inline `setScaleDialogOpen(true)` in the menus
    // literal — no open callback runs, so only the open-flag union can mount
    // the group.
    await user.click(screen.getByRole('button', { name: 'Image Size…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Image Size' });
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('menu-dialog-group-sentinel')).toBeTruthy();

    // One verb for the one action: the button says Resize, and the summary names what changes.
    const sized = within(dialog);
    expect(sized.getByRole('button', { name: 'Resize' })).toBeTruthy();
    expect(sized.queryByRole('button', { name: 'Resize Photo' })).toBeNull();
    const width = sized.getByRole('spinbutton', { name: 'Width in pixels' });
    await user.clear(width);
    await user.type(width, '12');
    await user.tab();
    expect(sized.getByRole('group', { name: 'New size' })).toBeTruthy();
    expect(sized.queryByText('Scale output')).toBeNull();
  });

  it('resizes from the keyboard: open Image Size, type a width, press Enter', async () => {
    const scaleImage = vi.fn();
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), scaleImage };
    const user = renderEditorMenuBar();
    await user.click(screen.getByRole('button', { name: 'Image Size…' }));
    const width = within(await screen.findByRole('dialog', { name: 'Image Size' })).getByRole('spinbutton', { name: 'Width in pixels' });
    await waitFor(() => expect(document.activeElement).toBe(width));
    // The figure is selected on open, so typing replaces it.
    await user.keyboard('1200{Enter}');
    expect(scaleImage).toHaveBeenCalledExactlyOnceWith({ height: 600, width: 1200 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    { title: 'Image Size', defaultLock: true },
    { title: 'Canvas Size', defaultLock: undefined },
    { title: 'Content-Aware Scale', defaultLock: false },
  ])('starts each $title visit from the document after Cancel', async ({ title, defaultLock }) => {
    const user = renderEditorMenuBar();
    const open = async () => {
      await user.click(screen.getByRole('button', { name: `${title}…` }));
      return within(await screen.findByRole('dialog', { name: title }));
    };
    const width = (dialog: ReturnType<typeof within>) =>
      dialog.getByRole('spinbutton', { name: 'Width in pixels' }) as HTMLInputElement;
    const height = (dialog: ReturnType<typeof within>) =>
      dialog.getByRole('spinbutton', { name: 'Height in pixels' }) as HTMLInputElement;
    const dialog = await open();
    expect([width(dialog).value, height(dialog).value]).toEqual(['16', '8']);

    await user.clear(width(dialog));
    await user.type(width(dialog), '12');
    await user.tab();
    if (defaultLock === undefined) {
      const bottomRight = dialog.getByRole('button', { name: 'Anchor Bottom right' });
      await user.click(bottomRight);
      expect(bottomRight.getAttribute('aria-pressed')).toBe('true');
    } else {
      const lock = dialog.getByRole('button', { name: 'Keep proportions' });
      await user.click(lock);
      expect(lock.getAttribute('aria-pressed')).toBe(String(!defaultLock));
    }

    // Non-geometry revisions can replace the document while a dialog is open.
    const revised = { ...useEditorStore.getState().document! };
    act(() => useEditorStore.setState({ document: revised }));
    expect([width(dialog).value, height(dialog).value]).toEqual(['12', defaultLock ? '6' : '8']);
    const history = useEditorStore.getState().history;
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull());

    const reopened = await open();
    expect([width(reopened).value, height(reopened).value]).toEqual(['16', '8']);
    if (defaultLock === undefined) {
      expect(reopened.getByRole('button', { name: 'Anchor Center' }).getAttribute('aria-pressed')).toBe('true');
    } else {
      const lock = reopened.getByRole('button', { name: 'Keep proportions' });
      expect(lock.getAttribute('aria-pressed')).toBe(String(defaultLock));
    }
    expect(useEditorStore.getState().document).toBe(revised);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('returns focus to the menu trigger after Escape closes a lazily mounted dialog', async () => {
    /*
     * G11. Preferences lives in this lazy group, so on its first open the menu has
     * closed and unmounted before the dialog mounts: nothing in the document is
     * still `[aria-expanded="true"][aria-haspopup]`, and Escape used to land on the
     * canvas workspace. MenuBar now records the trigger inside the item's own
     * handler, while the menu is still open, which is what this stand-in trigger
     * represents — it is expanded when the item is activated and never named by the
     * dialog afterwards.
     */
    const user = renderEditorMenuBar();
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = 'Edit';
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-haspopup', 'menu');
    document.body.append(trigger);

    try {
      await user.click(screen.getByRole('button', { name: 'Preferences…' }));
      await screen.findByRole('dialog', { name: 'Preferences' });
      // The menu is gone by now, exactly as in the product.
      trigger.setAttribute('aria-expanded', 'false');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Preferences' })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      trigger.remove();
    }
  });

  it.each([
    { item: 'Keyboard Shortcuts', title: 'Keyboard Shortcuts' },
    { item: 'About GIMPshop Web', title: 'About GIMPshop Web' },
  ])('returns focus to Help after closing $item', async ({ item, title }) => {
    const user = renderEditorMenuBar();
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = 'Help';
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-haspopup', 'menu');
    document.body.append(trigger);

    try {
      await user.click(screen.getByRole('button', { name: item }));
      await screen.findByRole('dialog', { name: title });
      trigger.setAttribute('aria-expanded', 'false');

      if (item === 'About GIMPshop Web') {
        await user.click(screen.getByRole('button', { name: dialogCloseMeta(title).ariaLabel }));
      } else {
        await user.keyboard('{Escape}');
      }
      await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      trigger.remove();
    }
  });

  it('mounts the rare dialogs on a cold first open without mounting the dialog group', async () => {
    const user = renderEditorMenuBar();
    await user.click(screen.getByRole('button', { name: 'About GIMPshop Web' }));
    expect(await screen.findByRole('dialog', { name: 'About GIMPshop Web' })).toBeTruthy();
    expect(screen.queryByTestId('menu-dialog-group-sentinel')).toBeNull();
  });

  it('mounts the group when the store-driven saved-selection flag opens', async () => {
    renderEditorMenuBar();
    expect(screen.queryByTestId('menu-dialog-group-sentinel')).toBeNull();

    // SavedSelectionDialog owns its open state in the store; no MenuBar
    // callback or local open flag is involved in this path.
    act(() => {
      useEditorStore.getState().openSavedSelectionDialog('save');
    });

    const dialog = await screen.findByRole('dialog', { name: 'Save Selection' });
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('menu-dialog-group-sentinel')).toBeTruthy();
  });
});
