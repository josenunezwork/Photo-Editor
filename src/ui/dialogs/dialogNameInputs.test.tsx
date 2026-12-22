// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { recentFilesEmptyState } from '@/lib/recent/recentFilesCopy';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { ColorRangeDialog } from './ColorRangeDialog';
import { DocumentSizeDialog } from './DocumentSizeDialog';
import { DuplicateLayerDialog } from './DuplicateLayerDialog';
import { NewGroupDialog } from './NewGroupDialog';
import { NewGuideDialog } from './NewGuideDialog';
import { NewLayerDialog } from './NewLayerDialog';
import { PhotoActionDialog } from './PhotoActionDialog';
import { DENOISE_PHOTO_ACTION_COPY } from '@/lib/wholeLayerFilterCopy';
import { PreferencesDialog } from './PreferencesDialog';
import { RecentFilesDialog } from './RecentFilesDialog';
import { RenameLayerDialog } from './RenameLayerDialog';
import { SaveProjectAsDialog } from './SaveProjectAsDialog';
import { SavedSelectionDialog } from './SavedSelectionDialog';
import { SAVED_SELECTION_LOAD_REVIEW_COPY } from './saved-selection-reuse-lazy/savedSelectionLoadReviewCopy';
import { SAVED_SELECTION_LOAD_WORKFLOW_COPY } from './savedSelectionLoadWorkflowCopy';
import { SelectionAdjustDialog } from './SelectionAdjustDialog';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { ShortcutsDialog } from './ShortcutsDialog';
import { SizeOnlyDialog } from './SizeOnlyDialog';
import { TextLayerDialog } from './TextLayerDialog';
import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';

// Radix's slider measures its own track; jsdom ships no ResizeObserver.

afterEach(() => {
  cleanup();
});

function renderDialog(dialog: ReactElement) {
  return render(<TooltipProvider>{dialog}</TooltipProvider>);
}

async function expectNamedInputToReceiveFocus(name: string) {
  const input = screen.getByRole('textbox', { name }) as HTMLInputElement;

  await waitFor(() => expect(document.activeElement).toBe(input));
  // The dialog opens ready to type: a pre-filled name is selected, matching
  // Radix's own `{ select: true }` autofocus, so the first keystroke replaces it
  // instead of appending to it.
  expect(input.value.length).toBeGreaterThan(0);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
}

const sharedDialogProps = {
  onNameChange: vi.fn(),
  onOpenChange: vi.fn(),
  onSubmit: vi.fn(),
  open: true,
};

describe('dialog name inputs', () => {
  it('labels and focuses the new layer name input', async () => {
    renderDialog(
      <NewLayerDialog
        {...sharedDialogProps}
        documentHeight={768}
        documentWidth={1024}
        fill="transparent"
        name="Layer 1"
        onFillChange={vi.fn()}
      />,
    );

    await expectNamedInputToReceiveFocus('Name');
  });

  it('labels and focuses the new group name input', async () => {
    renderDialog(<NewGroupDialog {...sharedDialogProps} documentHeight={768} documentWidth={1024} name="Group 1" />);

    await expectNamedInputToReceiveFocus('Name');
  });

  it('labels and focuses the rename-layer name input', async () => {
    renderDialog(<RenameLayerDialog {...sharedDialogProps} name="Artwork" sourceLayer={{ name: 'Layer 1', type: 'raster' }} />);

    await expectNamedInputToReceiveFocus('Name');
  });

  it('labels and focuses the duplicate-layer name input', async () => {
    renderDialog(<DuplicateLayerDialog {...sharedDialogProps} name="Layer 1 copy" sourceLayer={null} />);

    await expectNamedInputToReceiveFocus('Name');
  });

  it('labels and focuses the save-project file-name input', async () => {
    renderDialog(<SaveProjectAsDialog isCurrentVisit={() => true} fileName="Untitled" onFileNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn(async () => true)} open />);

    await expectNamedInputToReceiveFocus('File name');
  });

  it('opens Save Selection on the name field, not on the header close button', async () => {
    // The one selection dialog that had no `initialFocusRef`: Radix focused the
    // header close IconButton, so the dialog whose only job is to take a typed
    // name opened on the control that discards it. The field starts empty here,
    // so only the focus half of the contract above applies.
    useEditorStore.setState({ savedSelections: {}, hubOpen: false });
    const document_ = createDocument({ height: 3, id: 'focus-document', name: 'Photo', width: 4 });
    const mask = new Float32Array(4 * 3);
    mask[0] = 1;
    useEditorStore.getState().setDocument({ ...document_, selection: createSelectionFromMask(4, 3, mask) });
    useEditorStore.getState().openSavedSelectionDialog('save');

    try {
      renderDialog(<SavedSelectionDialog />);

      const input = screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement;

      await waitFor(() => expect(document.activeElement).toBe(input));
    } finally {
      useEditorStore.getState().openSavedSelectionDialog(null);
      useEditorStore.setState({ savedSelections: {}, hubOpen: false });
      useEditorStore.getState().setDocument(null);
    }
  });

  it.each(['load', 'delete'] as const)('opens the %s selection visit on its intended focus seat', async (mode) => {
    useEditorStore.setState({ savedSelections: {}, hubOpen: false });
    const document_ = createDocument({ height: 3, id: 'focus-document', name: 'Photo', width: 4 });
    const mask = new Float32Array(4 * 3);
    mask[0] = 1;
    useEditorStore.getState().setDocument({ ...document_, selection: createSelectionFromMask(4, 3, mask) });
    expect(useEditorStore.getState().saveActiveSelection('Sky')).toBe('saved');
    useEditorStore.getState().openSavedSelectionDialog(mode);
    const canvas = document.createElement('div');
    canvas.id = 'canvas-workspace';
    document.body.append(canvas);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 800, 600)] : []) as unknown as DOMRectList;
    });

    try {
      renderDialog(<SavedSelectionDialog />);

      const target = mode === 'delete'
        ? screen.getByRole('combobox', { name: 'Stored selection' })
        : screen.getByRole('button', { name: SAVED_SELECTION_LOAD_WORKFLOW_COPY.close });
      await waitFor(() => expect(document.activeElement).toBe(target));
      if (mode === 'load') {
        expect(target.closest('[data-saved-selection-load-review]')).not.toBeNull();
        const picker = await screen.findByRole('combobox', { name: 'Stored selection' });
        expect((picker as HTMLSelectElement).disabled).toBe(false);
        expect(screen.getByRole('button', { name: SAVED_SELECTION_LOAD_WORKFLOW_COPY.done })).toBe(target);
        // Once the review can load, Enter must load, not close: focus moves on to the review's own button.
        const primary = screen.getByRole('button', { name: new RegExp(`^(${SAVED_SELECTION_LOAD_REVIEW_COPY.apply}|${SAVED_SELECTION_LOAD_REVIEW_COPY.review})$`) });
        await waitFor(() => expect(document.activeElement).toBe(primary));
      }
    } finally {
      canvas.remove();
      vi.restoreAllMocks();
      useEditorStore.getState().openSavedSelectionDialog(null);
      useEditorStore.setState({ savedSelections: {}, hubOpen: false });
      useEditorStore.getState().setDocument(null);
    }
  });

  it('labels the text-layer name input, opens in the Text box, and names its numeric controls', async () => {
    renderDialog(
      <TextLayerDialog
        align="left"
        bold={false}
        color="#ffffff"
        content="A caption"
        fontFamily="Inter, system-ui, sans-serif"
        fontSize={24}
        italic={false}
        letterSpacing={0}
        lineHeight={1.25}
        name="Caption"
        onAlignChange={vi.fn()}
        onBoldChange={vi.fn()}
        onColorChange={vi.fn()}
        onContentChange={vi.fn()}
        onFontFamilyChange={vi.fn()}
        onFontSizeChange={vi.fn()}
        onItalicChange={vi.fn()}
        onLetterSpacingChange={vi.fn()}
        onLineHeightChange={vi.fn()}
        onNameChange={vi.fn()}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        open
      />,
    );

    // Focus opens in the Text box (typing there used to rename the layer); Name stays labelled.
    await expectNamedInputToReceiveFocus('Text');
    expect(screen.getByRole('textbox', { name: 'Name' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel })).toBeTruthy();
  });
});

/*
 * The numeric and parameter dialogs.
 *
 * Left alone by the round that fixed the name dialogs, these opened with the
 * header's close button focused — it is the first tabbable candidate and it sits
 * OUTSIDE the form — so the first Enter after opening Image Size, Canvas Size,
 * New Canvas, a photo action or Color Range activated Close.
 *
 * Every assertion below reads `document.activeElement` and compares it to the
 * control ELEMENT. That is not pedantry: NumberInput's own `forwardRef` lands on
 * the `<label>`, and focusing a label silently does nothing and lets focus
 * escape the dialog, which a "the dialog is open" assertion would not catch.
 */
async function expectControlToReceiveFocus(control: HTMLElement) {
  await waitFor(() => expect(document.activeElement).toBe(control));
}

describe('dialog initial focus for numeric and parameter dialogs', () => {
  const sizeProps = {
    height: 768,
    onHeightChange: vi.fn(),
    onOpenChange: vi.fn(),
    onSubmit: vi.fn(),
    onWidthChange: vi.fn(),
    open: true,
    width: 1024,
  };

  it('opens Image Size on the width field', async () => {
    // Selection is not asserted here: `selectionStart` is specified to be null
    // on `<input type="number">`, so the select-on-open contract is pinned on the
    // text fields above, where it is observable.
    useEditorStore.setState({ document: createBlankDocument(1024, 768) });
    renderDialog(<SizeOnlyDialog kind="image" onOpenChange={vi.fn()} onSubmit={vi.fn()} open />);

    await expectControlToReceiveFocus(screen.getByRole('spinbutton', { name: 'Width in pixels' }));
  });

  it('opens New Canvas on the width field', async () => {
    renderDialog(
      <DocumentSizeDialog
        {...sizeProps}
        actionLabel="Create"
        dpi={72}
        fill="transparent"
        includeDpi
        onFillChange={vi.fn()}
        setDpi={vi.fn()}
        title="New Canvas"
      />,
    );

    await expectControlToReceiveFocus(screen.getByRole('spinbutton', { name: 'Width in pixels' }));
  });

  it('opens a selection adjustment on its radius field', async () => {
    renderDialog(
      <SelectionAdjustDialog
        documentHeight={768}
        documentWidth={1024}
        kind="feather"
        onOpenChange={vi.fn()}
        onRadiusChange={vi.fn()}
        onSubmit={vi.fn()}
        open
        radius={4}
        selectionBounds={{ x: 0, y: 0, w: 100, h: 100 }}
      />,
    );

    await expectControlToReceiveFocus(screen.getByRole('spinbutton', { name: SELECTION_REFINEMENT_COPY.radius }));
  });

  it('opens New Guide on the position field for the current axis', async () => {
    renderDialog(
      <NewGuideDialog
        documentHeight={768}
        documentWidth={1024}
        onOpenChange={vi.fn()}
        onOrientationChange={vi.fn()}
        onPositionChange={vi.fn()}
        onSubmit={vi.fn()}
        open
        orientation="vertical"
        position={0}
      />,
    );

    await expectControlToReceiveFocus(screen.getByRole('spinbutton', { name: 'X position' }));
  });

  it('opens Color Range on the threshold field', async () => {
    renderDialog(
      <ColorRangeDialog
        documentHeight={768}
        documentWidth={1024}
        onOpenChange={vi.fn()}
        onSettingsChange={vi.fn()}
        onSubmit={vi.fn()}
        open
        previewBounds={null}
        settings={{
          antialias: true,
          color: '#808080',
          criterion: 'composite',
          feather: 0,
          mode: 'replace',
          threshold: 15,
        }}
      />,
    );

    await expectControlToReceiveFocus(screen.getByRole('spinbutton', { name: 'Threshold' }));
  });

  it('shows Denoise controls with human labels and the line that says what Apply changes', async () => {
    const copy = DENOISE_PHOTO_ACTION_COPY;
    renderDialog(
      <PhotoActionDialog
        label={copy.title}
        method="denoiseImage"
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onValuesChange={vi.fn()}
        open
        values={{ patchRadius: 1, searchRadius: 4, h: 48 }}
      />,
    );

    for (const label of Object.values(copy.params)) {
      expect(screen.getByRole('slider', { name: label })).toBeTruthy();
    }
    // The History-text Details row went with filter-dialog-consequence; the History label's own
    // human wording is pinned in wholeLayerFilterParams.test.ts. What the dialog shows now is one line.
    expect(screen.getByText("Changes this layer's pixels. Undo once to put them back.")).toBeTruthy();
    await expectControlToReceiveFocus(screen.getByRole('slider', { name: copy.params.h }));
  });

  it('opens a photo action on its first parameter control, not on an inert wrapper', async () => {
    renderDialog(
      <PhotoActionDialog
        label="Surface blur"
        method="surfaceBlur"
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onValuesChange={vi.fn()}
        open
        values={{ radius: 4, rangeSigma: 30 }}
      />,
    );

    // The slider thumb itself, so the arrow keys that drive it work immediately.
    await expectControlToReceiveFocus(screen.getByRole('slider', { name: 'Radius' }));
  });
});

/*
 * The three dialogs that opened on the control that dismisses them.
 *
 * Preferences, Open Recent and Keyboard Shortcuts reported
 * `initialFocus: "BUTTON Close … dialog"` at every measured viewport: Radix's
 * open-autofocus takes the first tabbable candidate and that is the header X,
 * eight pixels above the dialog's own first row, so the first Enter after
 * opening closed what had just been opened. `ShortcutsDialog` even declared
 * `autoFocus` on its search input — a second, losing claim, since Radix's
 * `onOpenAutoFocus` runs after it.
 *
 * `expectNamedInputToReceiveFocus` above is deliberately NOT reused: it also
 * asserts a pre-filled, selected value, and every field here starts empty.
 * Each case names the close button it must NOT be on, so a regression that
 * simply drops `initialFocusRef` cannot pass by landing anywhere plausible.
 */
async function expectInitialFocus(control: HTMLElement, dialogTitle: string): Promise<void> {
  await waitFor(() => expect(document.activeElement).toBe(control));
  expect(document.activeElement).not.toBe(
    screen.getByRole('button', { name: dialogCloseMeta(dialogTitle).ariaLabel }),
  );
}

describe('dialog initial focus for the dialogs that teach the app', () => {
  const recentProps = {
    onClear: vi.fn(),
    onOpenChange: vi.fn(),
    onOpenFile: vi.fn(),
    onPickFile: vi.fn(),
    open: true,
  };

  it('opens Keyboard Shortcuts on its own search field', async () => {
    renderDialog(<ShortcutsDialog onOpenChange={vi.fn()} open />);

    await expectInitialFocus(
      screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }),
      'Keyboard Shortcuts',
    );
  });

  it('opens Open Recent on its search field when there is something to search', async () => {
    renderDialog(
      <RecentFilesDialog
        {...recentProps}
        entries={Array.from({ length: 5 }, (_, index) => ({
          id: `recent-${index.toString()}`, kind: 'image' as const, name: `Beach-${index.toString()}.jpg`, timestamp: 1_600_000_000_000,
        }))}
      />,
    );

    await expectInitialFocus(
      screen.getByRole('searchbox', { name: 'Search recent files' }),
      'Open Recent',
    );
  });

  it('opens a short Open Recent on its newest file, with no search field in the way', async () => {
    renderDialog(
      <RecentFilesDialog
        {...recentProps}
        entries={['Beach.jpg', 'Harbor.png'].map((name) => ({ id: name, kind: 'image' as const, name, timestamp: 1_600_000_000_000 }))}
      />,
    );

    await expectInitialFocus(screen.getByRole('button', { name: 'Choose “Beach.jpg” again' }), 'Open Recent');
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('opens an empty Open Recent on the one action it offers, offered once', async () => {
    // The search row is not rendered at all without entries, so a ref pinned to
    // it would focus nothing and let focus escape the dialog. The empty state
    // offers no second "Open File" beside the footer's Open…, and nothing to
    // clear means no Clear Recent.
    expect(recentFilesEmptyState({ hasEntries: false, query: '' })?.actionLabel).toBeNull();

    renderDialog(<RecentFilesDialog {...recentProps} entries={[]} />);

    await expectInitialFocus(screen.getByRole('button', { name: 'Open…' }), 'Open Recent');
    expect(screen.queryByRole('button', { name: 'Open File' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear Recent' })).toBeNull();
  });

  it('offers Clear Recent once there is something to clear', () => {
    renderDialog(
      <RecentFilesDialog
        {...recentProps}
        entries={[{ id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 }]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Clear Recent' })).toBeTruthy();
  });

  it('opens Preferences on its first section, not on a card that would switch workspaces', async () => {
    // Not "Use Essentials workspace": the dialog scrolls, and Space on a focused
    // workspace card changes the workspace before anything has been read.
    renderDialog(
      <PreferencesDialog
        appearance={DEFAULT_APPEARANCE}
        canResetWorkspace
        experienceMode="essentials"
        onExperienceModeChange={vi.fn()}
        onOpenChange={vi.fn()}
        onResetWorkspace={vi.fn()}
        onThemeChange={vi.fn()}
        onTogglePixelGrid={vi.fn()}
        open
        showPixelGrid={false}
      />,
    );

    await expectInitialFocus(
      screen.getByRole('region', { name: 'General' }),
      'Preferences',
    );
  });
});

// UX9 G9. Every ToggleGroup in PhotoActionDialog was 28 px tall on a touch screen, half
// the 44 px this dialog's own buttons honour. The primitive's default stays put
// for the 40 px tool options bar, so each dialog call site opts in explicitly —
// and a new group added later has to opt in too.
describe('PhotoActionDialog coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/dialogs/PhotoActionDialog.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(2);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});

// TextLayerDialog renders the same alignment group in a free-height dialog, so the
// same floor applies and the same pin keeps a later group from skipping it.
describe('TextLayerDialog coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/dialogs/TextLayerDialog.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(1);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});
