// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { EDITOR_COMMAND_PARAMETERS_V1, editorCommandDescriptor } from '@/lib/automation/recipe/editorCommandExecution';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import {
  RECENT_COMMANDS_STORAGE_KEY,
  loadRecentCommands,
} from '@/lib/recent/recentCommands';
import { resolveContextualCommands } from '@/lib/shell/contextualCommands';
import { WHOLE_LAYER_FILTER_COMMAND_IDS } from '@/lib/wholeLayerFilterParams';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AskEditorTools } from '@/ui/automation/agentRun/creative/partner/AskEditorTools';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import {
  EditorCommandRegistryProvider,
  useEditorCommandRegistry,
  type EditorCommandRegistryValue,
} from '@/ui/automation/shared/EditorCommandRegistry';
import { Dialog, TooltipProvider } from '@/ui/primitives';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';

import { MenuBar } from './MenuBar';

let capturedRegistry: EditorCommandRegistryValue | null = null;

function RegistryProbe() {
  capturedRegistry = useEditorCommandRegistry();
  return null;
}

function renderRealMenuBar(extra?: React.ReactNode) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <div id="canvas-workspace" tabIndex={-1}>Canvas</div>
          <MenuBar />
          <RegistryProbe />
          {extra}
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

const baselineStore = useEditorStore.getState();

function makeTwoLayerDoc(overrides: { clipTop?: boolean; topAdjustment?: boolean } = {}) {
  const bottom = createRasterLayer({ id: 'bottom', name: 'Background', width: 32, height: 32 });
  const top = overrides.topAdjustment
    ? createAdjustmentLayer({ id: 'top', name: 'Curves 1', width: 32, height: 32, effects: [] })
    : createRasterLayer({ id: 'top', name: 'Subject', width: 32, height: 32, clipToBelow: Boolean(overrides.clipTop) });
  return createDocument({
    name: 'Test Photo',
    width: 32,
    height: 32,
    layers: [bottom, top],
    activeLayerId: top.id,
  });
}

beforeEach(() => {
  capturedRegistry = null;
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  rememberDialogOpener(null);
  useEditorStore.setState({
    ...baselineStore,
    document: null,
    activeLayerId: null,
    selectedLayerIds: [],
    experienceMode: 'pro',
    hubOpen: false,
    showPanels: true,
    zenMode: false,
  });
});

afterEach(() => {
  cleanup();
  rememberDialogOpener(null);
  useEditorStore.setState(baselineStore);
});

describe('MenuBar command ID stability and resolution', () => {
  it('resolves every pinned, parameterized, whole-layer-filter, and contextual command id to a live callable handler', () => {
    const doc = makeTwoLayerDoc();
    useEditorStore.getState().setDocument(doc);
    renderRealMenuBar();

    const commands = capturedRegistry!.getCommands();
    const byId = new Map<string, EditorCommandSource>(
      commands.map((cmd) => [editorCommandDescriptor(cmd).id, cmd]),
    );

    // Every pinned command ID resolves to a live source with a callable run function.
    for (const pinned of PINNED_EDITOR_COMMANDS) {
      const source = byId.get(pinned.id);
      expect(source, `missing pinned command id ${pinned.id}`).toBeDefined();
      expect(typeof source!.run, `non-callable handler for ${pinned.id}`).toBe('function');
    }

    // Every parameterized automation command ID and every whole-layer filter command ID resolves.
    for (const id of Object.keys(EDITOR_COMMAND_PARAMETERS_V1)) {
      expect(byId.has(id), `missing parameterized command id ${id}`).toBe(true);
    }
    for (const id of Object.values(WHOLE_LAYER_FILTER_COMMAND_IDS)) {
      expect(byId.has(id), `missing whole-layer filter command id ${id}`).toBe(true);
    }

    // Contextual suggestions for a live raster document resolve against live registered commands.
    const suggestions = resolveContextualCommands(
      {
        activeLayerLocked: false,
        activeLayerType: 'raster',
        dirty: true,
        hasDocument: true,
        hasSelection: false,
        isFreshBlankCanvas: false,
      },
      commands as readonly PaletteCommand[],
    );
    expect(suggestions.length).toBeGreaterThan(0);
    for (const suggestion of suggestions) {
      expect(typeof suggestion.command.run).toBe('function');
      expect(suggestion.command.enabled).toBe(true);
    }
  });

  it('supports Undo after executing state-mutating menu commands via their resolved handlers', () => {
    const doc = makeTwoLayerDoc();
    useEditorStore.getState().setDocument(doc);
    renderRealMenuBar();

    const findCmd = (id: string) =>
      capturedRegistry!.getCommands().find((cmd) => editorCommandDescriptor(cmd).id === id)!;

    // Hide Layer -> Undo restores visibility.
    act(() => { void findCmd('editor.layer.toggle-layer').run(); });
    expect(useEditorStore.getState().document!.layers.find((l) => l.id === 'top')!.visible).toBe(false);
    act(() => { void findCmd('editor.edit.undo').run(); });
    expect(useEditorStore.getState().document!.layers.find((l) => l.id === 'top')!.visible).toBe(true);

    // Lock Layer -> Undo restores unlocked state.
    act(() => { void findCmd('editor.layer.toggle-layer-lock').run(); });
    expect(useEditorStore.getState().document!.layers.find((l) => l.id === 'top')!.locked).toBe(true);
    act(() => { void findCmd('editor.edit.undo').run(); });
    expect(useEditorStore.getState().document!.layers.find((l) => l.id === 'top')!.locked).toBe(false);
  });

  it(
    'keeps command id editor.layer.create-clipping-mask stable when clipToBelow flips to true so recipes and recent chips stay resolved (MenuBar.tsx:3351)',
    () => {
      // Defect: MenuBar.tsx:3351 flips label between 'Create Clipping Mask' and
      // 'Release Clipping Mask' without an explicit `commandId`. Once a layer is clipped,
      // 'editor.layer.create-clipping-mask' disappears from the registry and mutates to
      // 'editor.layer.release-clipping-mask', breaking saved recipes, automation lookups,
      // and making the Recent/Favorite chip vanish immediately after toggling clipping!
      const doc = makeTwoLayerDoc({ clipTop: false });
      useEditorStore.getState().setDocument(doc);
      renderRealMenuBar();

      const beforeIds = new Set(capturedRegistry!.getCommands().map((c) => editorCommandDescriptor(c).id));
      expect(beforeIds.has('editor.layer.create-clipping-mask')).toBe(true);

      // Run Create Clipping Mask (flips clipToBelow to true).
      const clipCmd = capturedRegistry!
        .getCommands()
        .find((c) => editorCommandDescriptor(c).id === 'editor.layer.create-clipping-mask')!;
      act(() => { void clipCmd.run(); });

      const afterIds = new Set(capturedRegistry!.getCommands().map((c) => editorCommandDescriptor(c).id));
      expect(afterIds.has('editor.layer.create-clipping-mask')).toBe(true);
      expect(afterIds.has('editor.layer.release-clipping-mask')).toBe(false);
    },
  );

  it(
    'keeps editor.layer.create-clipping-mask registered when an adjustment layer is active instead of dropping it for unpinned scope ids (MenuBar.tsx:3315-3361)',
    () => {
      // Defect: MenuBar.tsx:3315 swaps the Clipping & Scope submenu children completely when
      // activeLayer.type === 'adjustment', dropping pinned id 'editor.layer.create-clipping-mask'
      // and injecting three unpinned ids ('editor.layer.backdrop', 'editor.layer.parent-group',
      // 'editor.layer.clipping-base').
      const doc = makeTwoLayerDoc({ topAdjustment: true });
      useEditorStore.getState().setDocument(doc);
      renderRealMenuBar();

      const ids = new Set(capturedRegistry!.getCommands().map((c) => editorCommandDescriptor(c).id));
      expect(ids.has('editor.layer.create-clipping-mask')).toBe(true);
    },
  );
});

describe('MenuBar disabled reasons and AskEditorTools tooltip integrity', () => {
  it(
    'never attaches a disabledReason to an enabled command in MenuBar, editorCommandDescriptor, or AskEditorTools tooltips (MenuBar.tsx:4319, editorCommands.ts:610, AskEditorTools.tsx:108)',
    () => {
      // Defect: Over 30 menu rows pass unconditional literal disabledReason strings
      // (e.g. Select -> Subject: 'Open or create a document before selecting a subject',
      // File -> Replace Contents, Layer -> Fit Layer to Canvas). MenuBar.tsx:4319 and
      // editorCommands.ts:610 copy disabledReason even when enabled === true, and
      // AskEditorTools.tsx:108 sets title={command.disabledReason} directly on enabled buttons!
      const doc = makeTwoLayerDoc();
      useEditorStore.getState().setDocument(doc);
      renderRealMenuBar();

      const enabledWithReason = capturedRegistry!
        .getCommands()
        .map((source) => editorCommandDescriptor(source))
        .filter((descriptor) => descriptor.enabled && descriptor.disabledReason !== undefined);

      // Also verify the user-visible consequence in AskEditorTools: an enabled button gets a bogus disabled tooltip!
      const subjectCommand = capturedRegistry!
        .getCommands()
        .find((c) => editorCommandDescriptor(c).id === 'editor.select.subject') as PaletteCommand;
      expect(subjectCommand.enabled).toBe(true);

      const composerRef = createRef<HTMLTextAreaElement>();
      const { container } = render(
        <AskEditorTools
          alternative={false}
          commands={[subjectCommand]}
          composerRef={composerRef}
          getCommands={() => [subjectCommand]}
        />,
      );
      const subjectButton = container.querySelector<HTMLButtonElement>('[data-ask-editor-command="editor.select.subject"]')!;
      expect(subjectButton.disabled).toBe(false);
      expect(subjectButton.getAttribute('title')).toBeNull();
      expect(enabledWithReason).toEqual([]);
    },
  );

  it('gives every disabled command a non-empty reason across empty, group, locked, text, and Hub states', () => {
    const states = [
      { label: 'no-doc', doc: null, hubOpen: false },
      { label: 'group', doc: createDocument({ name: 'G', width: 16, height: 16, layers: [createGroupLayer({ id: 'g', name: 'Group', width: 16, height: 16 })], activeLayerId: 'g' }), hubOpen: false },
      { label: 'locked', doc: createDocument({ name: 'L', width: 16, height: 16, layers: [createRasterLayer({ id: 'r', name: 'Locked', width: 16, height: 16, locked: true })], activeLayerId: 'r' }), hubOpen: false },
      { label: 'text', doc: createDocument({ name: 'T', width: 16, height: 16, layers: [{ ...createRasterLayer({ id: 't', name: 'Type', width: 16, height: 16 }), text: createTextContent(16, 16) }], activeLayerId: 't' }), hubOpen: false },
      { label: 'hub', doc: makeTwoLayerDoc(), hubOpen: true },
    ];

    renderRealMenuBar();
    for (const s of states) {
      act(() => {
        if (s.doc) useEditorStore.getState().setDocument(s.doc);
        else useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [] });
        useEditorStore.setState({ hubOpen: s.hubOpen });
      });

      const disabledWithoutReason = capturedRegistry!
        .getCommands()
        .filter((cmd) => !cmd.enabled && (!cmd.disabledReason || cmd.disabledReason.trim().length === 0))
        .map((cmd) => editorCommandDescriptor(cmd).id);

      expect(disabledWithoutReason, `disabled commands missing reason in state "${s.label}"`).toEqual([]);
    }
  });

  it('disables Crop Layer to Canvas and Crop Layer to Selection on vector layers while keeping Fit Layer enabled', () => {
    const vectorLayer = {
      ...createRasterLayer({ id: 'vec', name: 'Shape', width: 32, height: 32, offset: { x: -10, y: 0 } }),
      vector: { shapes: [] },
    };
    const doc = createDocument({
      name: 'Vector Doc',
      width: 32,
      height: 32,
      layers: [vectorLayer],
      activeLayerId: vectorLayer.id,
    });
    useEditorStore.getState().setDocument(doc);
    renderRealMenuBar();

    const byId = new Map(
      capturedRegistry!.getCommands().map((cmd) => [editorCommandDescriptor(cmd).id, cmd]),
    );
    const cropCanvas = byId.get('editor.layer.crop-layer-to-canvas')!;
    const cropSelection = byId.get('editor.layer.crop-layer-to-selection')!;
    const fitCanvas = byId.get('editor.layer.fit-layer-to-canvas')!;

    expect(cropCanvas.enabled).toBe(false);
    expect(cropCanvas.disabledReason?.trim().length).toBeGreaterThan(0);
    expect(cropSelection.enabled).toBe(false);
    expect(cropSelection.disabledReason?.trim().length).toBeGreaterThan(0);
    expect(fitCanvas.enabled).toBe(true);
  });
});

describe('MenuBar command count, focus return, and menu state on Hub transition', () => {
  it(
    'matches the command count advertised on the launcher button to the deduplicated count inside CommandPalette (MenuBar.tsx:4756 vs 4424,4656)',
    async () => {
      // Defect: MenuBar.tsx:4756 passes `hubScopedPaletteCommands.length` to MenuBarLaunchers,
      // while CommandPalette receives `searchPaletteCommands = uniquePaletteActions(hubScopedPaletteCommands)`
      // (1 fewer because Edit -> Free Transform and Tools -> Free Transform merge).
      const doc = makeTwoLayerDoc();
      useEditorStore.getState().setDocument(doc);
      renderRealMenuBar();

      const launcher = screen.getByRole('button', { name: /Search .* commands/i });
      const launcherMatch = launcher.getAttribute('aria-label')!.match(/(\d+)\s+commands?/i);
      expect(launcherMatch).not.toBeNull();
      const launcherCount = Number(launcherMatch![1]);

      fireEvent.click(launcher);
      const dialog = await screen.findByRole('dialog', { name: 'Search Commands' });
      const pageSummary = dialog.textContent!.match(/Showing 1–\d+ of (\d+)/);
      expect(pageSummary).not.toBeNull();
      const paletteCount = Number(pageSummary![1]);

      expect(launcherCount).toBe(paletteCount);
    },
  );

  it(
    'does not leave a stale pendingDialogOpener behind after Edit -> Command Palette… that hijacks focus return of the next unrelated dialog (MenuBar.tsx:2942,4144; useDialogFocusRestore.ts:25-75)',
    async () => {
      // Defect: MenuBar.tsx:4144 wraps every `opensDialog: true` menu item with
      // `withRememberedDialogOpener`, including `Edit -> Command Palette…` (L2942).
      // Because CommandPalette uses DialogPrimitive directly instead of useDialogFocusRestore,
      // it never consumes `pendingDialogOpener`. The stale Edit trigger stays stored for 15 s
      // and hijacks focus return when the user later opens and closes an unrelated Dialog from
      // another focus position (e.g. pressing '?' from the canvas or a button).
      const doc = makeTwoLayerDoc();
      useEditorStore.getState().setDocument(doc);

      let setOtherDialogOpen = null as ((open: boolean) => void) | null;
      function UnrelatedDialogHost() {
        const [open, setOpen] = useState(false);
        setOtherDialogOpen = setOpen;
        return (
          <Dialog onOpenChange={setOpen} open={open} title="Unrelated Dialog">
            <button type="button">Inside unrelated dialog</button>
          </Dialog>
        );
      }

      renderRealMenuBar(
        <>
          <button type="button">Workspace Action Button</button>
          <UnrelatedDialogHost />
        </>,
      );

      const user = userEvent.setup();
      const editTrigger = screen.getByRole('menuitem', { name: 'Edit' });
      const workspaceButton = screen.getByRole('button', { name: 'Workspace Action Button' });

      // 1. Open Edit menu and choose Command Palette…
      await user.click(editTrigger);
      const commandPaletteMenuItem = await screen.findByRole('menuitem', { name: /Search Commands/ });
      await user.click(commandPaletteMenuItem);

      // Wait for lazy CommandPalette to open, then close it with Escape.
      const combobox = await screen.findByRole('combobox', { name: 'Search Commands' });
      fireEvent.keyDown(combobox, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search Commands' })).toBeNull());

      // 2. User moves focus to Workspace Action Button and opens an unrelated Dialog via keyboard/shortcut.
      act(() => workspaceButton.focus());
      expect(document.activeElement).toBe(workspaceButton);

      act(() => setOtherDialogOpen?.(true));
      const otherDialog = await screen.findByRole('dialog', { name: 'Unrelated Dialog' });
      expect(otherDialog).toBeTruthy();

      // 3. Close the unrelated dialog: focus must return to workspaceButton, NOT the stale Edit menu trigger!
      act(() => setOtherDialogOpen?.(false));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unrelated Dialog' })).toBeNull());
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));

      expect(document.activeElement).toBe(workspaceButton);
    },
  );

  it(
    'does not leave a stale pendingDialogOpener behind after native file-picker items like File -> Open…',
    async () => {
      const doc = makeTwoLayerDoc();
      useEditorStore.getState().setDocument(doc);

      let setOtherDialogOpen = null as ((open: boolean) => void) | null;
      function UnrelatedDialogHost() {
        const [open, setOpen] = useState(false);
        setOtherDialogOpen = setOpen;
        return (
          <Dialog onOpenChange={setOpen} open={open} title="Unrelated Dialog">
            <button type="button">Inside unrelated dialog</button>
          </Dialog>
        );
      }

      renderRealMenuBar(
        <>
          <button type="button">Workspace Action Button</button>
          <UnrelatedDialogHost />
        </>,
      );

      const user = userEvent.setup();
      const fileTrigger = screen.getByRole('menuitem', { name: 'File' });
      const workspaceButton = screen.getByRole('button', { name: 'Workspace Action Button' });

      await user.click(fileTrigger);
      const openItem = await screen.findByRole('menuitem', { name: /^Open…/ });
      await user.click(openItem);

      act(() => workspaceButton.focus());
      expect(document.activeElement).toBe(workspaceButton);

      act(() => setOtherDialogOpen?.(true));
      await screen.findByRole('dialog', { name: 'Unrelated Dialog' });

      act(() => setOtherDialogOpen?.(false));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unrelated Dialog' })).toBeNull());
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));

      expect(document.activeElement).toBe(workspaceButton);
    },
  );

  it(
    'clears openMenuLabel when switching to Project Hub while an editor-only menu is open so hovering in Hub does not pop open menus and returning does not reopen the old menu (MenuBar.tsx:1065,4210-4276)',
    async () => {
      // Defect: When an async transition switches hubOpen to true (e.g. clicking an OS
      // run-finish notification or an async Ask set return to Hub), editor-only menus
      // (Layer, Image, Select, Filter) are removed from visibleMenus and unmount without
      // firing onOpenChange(false). `openMenuLabel` remains stuck at 'Layer': hovering
      // File in Hub pops it open without clicking, and returning to the editor (hubOpen = false)
      // spontaneously reopens the Layer menu.
      const doc = makeTwoLayerDoc();
      useEditorStore.getState().setDocument(doc);
      renderRealMenuBar();

      // Open the Layer menu.
      const user = userEvent.setup();
      const layerTrigger = screen.getByRole('menuitem', { name: 'Layer' });
      await user.click(layerTrigger);
      await screen.findByRole('menuitem', { name: /New Layer/ });

      // Async Hub transition (e.g. run-finish notification click or Ask set return).
      act(() => useEditorStore.setState({ hubOpen: true }));
      expect(screen.queryByRole('menuitem', { name: 'Layer' })).toBeNull();

      // Hovering over File in Project Hub must NOT pop open File because no menu is open.
      const fileTrigger = screen.getByRole('menuitem', { name: 'File' });
      fireEvent.pointerEnter(fileTrigger, { pointerType: 'mouse' });
      expect(fileTrigger.getAttribute('aria-expanded')).toBe('false');

      // Returning to the editor must NOT spontaneously reopen the old Layer menu.
      act(() => useEditorStore.setState({ hubOpen: false }));
      const restoredLayerTrigger = screen.getByRole('menuitem', { name: 'Layer' });
      expect(restoredLayerTrigger.getAttribute('aria-expanded')).toBe('false');
    },
  );

  it('records executed menu items in Recent commands while excluding Edit -> Command Palette…', async () => {
    const doc = makeTwoLayerDoc();
    useEditorStore.getState().setDocument(doc);
    renderRealMenuBar();

    const user = userEvent.setup();
    const editTrigger = screen.getByRole('menuitem', { name: 'Edit' });
    await user.click(editTrigger);
    const paletteItem = await screen.findByRole('menuitem', { name: /Search Commands/ });
    await user.click(paletteItem);
    expect(loadRecentCommands()).not.toContain('editor.edit.command-palette');
    expect(localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY)).toBeNull();

    // Wait for CommandPalette and close it.
    const combobox = await screen.findByRole('combobox', { name: 'Search Commands' });
    fireEvent.keyDown(combobox, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search Commands' })).toBeNull());

    // Now click View -> Rulers (a real menu item): it should be recorded in recent commands.
    const viewTrigger = screen.getByRole('menuitem', { name: 'View' });
    await user.click(viewTrigger);
    const rulersItem = await screen.findByRole('menuitemcheckbox', { name: /Rulers/ });
    await user.click(rulersItem);
    expect(loadRecentCommands()).toContain('editor.view.toggle-rulers');
  });
});
