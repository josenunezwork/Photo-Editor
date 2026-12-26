// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isEditableTarget, shouldIgnoreGlobalEditorKeymapEvent, useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';

import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

function makeDialogs() {
  return {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    quickExport: vi.fn(),
    openMergeDown: vi.fn(),
    openUngroupLayer: vi.fn(),
    openImageSize: vi.fn(),
    openCanvasSize: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  };
}

function Editor({ dialogOpen = false, dialogs, popoverOpen = false }: {
  dialogOpen?: boolean;
  dialogs: ReturnType<typeof makeDialogs>;
  popoverOpen?: boolean;
}) {
  useGlobalKeymap(null, dialogs);

  return (
    <TooltipProvider>
      <Popover.Root open={popoverOpen}>
        <Popover.Trigger>Brush options</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content aria-label="Brush options">
            <span>Hardness</span>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Dialog onOpenChange={() => undefined} open={dialogOpen} title="Canvas Size">
        <button type="button">Inside the dialog</button>
      </Dialog>
    </TooltipProvider>
  );
}

/** A list with a question over it; a waiting line in the list goes in the moment the question does. */
function ListWithQuestion() {
  const [asking, setAsking] = useState(false);

  return (
    <TooltipProvider>
      <Dialog onOpenChange={() => undefined} open title="Looks">
        {asking ? <p>Loading</p> : null}
        <button onClick={() => setAsking(true)} type="button">Delete…</button>
        {asking ? (
          <Dialog onOpenChange={() => undefined} open returnFocusTarget={() => null} role="alertdialog" title="Delete This Version?">
            <button onClick={() => setAsking(false)} type="button">Cancel</button>
          </Dialog>
        ) : null}
      </Dialog>
    </TooltipProvider>
  );
}

const initial = useEditorStore.getState();
const restore = {
  hubOpen: initial.hubOpen,
  redo: initial.redo,
  setActiveTool: initial.setActiveTool,
  swapColors: initial.swapColors,
  undo: initial.undo,
};

afterEach(() => {
  cleanup();
  useEditorStore.setState(restore);
});

function spyOnStore() {
  const spies = { redo: vi.fn(), setActiveTool: vi.fn(), swapColors: vi.fn(), undo: vi.fn() };
  useEditorStore.setState({ hubOpen: false, ...spies });
  return spies;
}

function pressOnBody() {
  fireEvent.keyDown(document.body, { key: 'b' });
  fireEvent.keyDown(document.body, { key: 'x' });
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true, shiftKey: true });
}

describe('keyboard ownership while a modal dialog is open', () => {
  it('keeps tool, colour and history keys off the photo when focus has fallen to <body>', () => {
    const spies = spyOnStore();
    render(<Editor dialogOpen dialogs={makeDialogs()} />);

    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByRole('dialog', { name: 'Canvas Size' })).toBeTruthy();

    pressOnBody();

    expect(spies.setActiveTool).not.toHaveBeenCalled();
    expect(spies.swapColors).not.toHaveBeenCalled();
    expect(spies.undo).not.toHaveBeenCalled();
    expect(spies.redo).not.toHaveBeenCalled();
    // The canvas listeners (Backspace fills, space-pan, paste) ask the same
    // predicate, so they yield to the dialog through the same rule; so does the
    // Shift+Backslash before-peek, through the keymap's own ignore rule.
    expect(isEditableTarget(document.body)).toBe(true);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      altKey: false, code: 'Backslash', ctrlKey: false, defaultPrevented: false, isComposing: false, key: '|', keyCode: 220,
      metaKey: false, shiftKey: true, target: document.body,
    })).toBe(true);
  });

  it('gives the pressed button the focus back even when the dialog behind loses a line as the question closes', async () => {
    render(<ListWithQuestion />);
    const pressed = screen.getByRole('button', { name: 'Delete…' });
    pressed.focus();
    fireEvent.click(pressed);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);

    await waitFor(() => expect(document.activeElement).toBe(pressed));
  });
});
