// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { DuplicateLayerDialog } from './DuplicateLayerDialog';
import { NewGroupDialog } from './NewGroupDialog';
import { NewLayerDialog } from './NewLayerDialog';
import { RenameLayerDialog } from './RenameLayerDialog';
import { SaveProjectAsDialog } from './SaveProjectAsDialog';
import { TextLayerDialog } from './TextLayerDialog';
import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';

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
    renderDialog(<SaveProjectAsDialog fileName="Untitled" onFileNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn(async () => true)} open />);

    await expectNamedInputToReceiveFocus('File name');
  });

  it('labels and focuses the text-layer name input and names its numeric controls', async () => {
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

    await expectNamedInputToReceiveFocus('Name');
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel })).toBeTruthy();
  });
});
