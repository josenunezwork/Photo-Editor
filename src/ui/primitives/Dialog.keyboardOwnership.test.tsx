// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Popover from '@radix-ui/react-popover';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isEditableTarget, shouldIgnoreGlobalEditorKeymapEvent, useGlobalKeymap } from '@/lib/shell/keymap';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { BackgroundReplacementDialog } from '@/ui/canvas/overlay/BackgroundReplacementDialog';
import { FillDialog } from '@/ui/dialogs/FillDialog';
import { PhotoLayoutDialog } from '@/ui/dialogs/PhotoLayoutDialog';
import { TextLayerDialog } from '@/ui/dialogs/TextLayerDialog';

import { ColorSwatch } from './ColorSwatch';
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
  addLayer: initial.addLayer,
  document: initial.document,
  hubOpen: initial.hubOpen,
  recentColors: initial.recentColors,
  redo: initial.redo,
  resourceBridge: initial.resourceBridge,
  setActiveTool: initial.setActiveTool,
  swapColors: initial.swapColors,
  undo: initial.undo,
};

function ActionsRegistrar({ actions, children }: { actions: Partial<CanvasActions>; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions as CanvasActions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function pickSwatchColor(label: string, value: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  const hex = screen.getByRole('textbox', { name: 'Hex' });
  fireEvent.change(hex, { target: { value } });
  fireEvent.keyDown(hex, { key: 'Enter' });
  fireEvent.keyDown(hex, { key: 'Enter' });
}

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

  it('does not add a picked ColorSwatch color to recentColors when a dialog is cancelled', () => {
    useEditorStore.setState({ recentColors: [] });
    function SwatchDialog() {
      const [color, setColor] = useState('#ffffff');
      const [open, setOpen] = useState(true);
      return (
        <TooltipProvider>
          <Dialog onOpenChange={setOpen} open={open} title="Fill">
            <ColorSwatch hideLabel label="Fill color" onChange={setColor} value={color} />
            <button onClick={() => setOpen(false)} type="button">Cancel</button>
          </Dialog>
        </TooltipProvider>
      );
    }
    render(<SwatchDialog />);
    pickSwatchColor('Fill color', '#12ab34');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useEditorStore.getState().recentColors).toEqual([]);
  });

  it('publishes TextLayerDialog color to recentColors only when picked and submitted', () => {
    useEditorStore.setState({ recentColors: ['#aa0000'] });
    const onSubmit = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(true);
      const [color, setColor] = useState('#ffffff');
      const [content, setContent] = useState('Hello');
      return (
        <TooltipProvider>
          <TextLayerDialog
            align="left" bold={false} color={color} content={content} fontFamily="sans-serif" fontSize={24}
            italic={false} letterSpacing={0} lineHeight={1.25} name="Text"
            onAlignChange={() => undefined} onBoldChange={() => undefined} onColorChange={setColor}
            onContentChange={setContent} onFontFamilyChange={() => undefined} onFontSizeChange={() => undefined}
            onItalicChange={() => undefined} onLetterSpacingChange={() => undefined} onLineHeightChange={() => undefined}
            onNameChange={() => undefined} onOpenChange={setOpen} onSubmit={onSubmit} open={open}
          />
        </TooltipProvider>
      );
    }
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Text Layer' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().recentColors).toEqual(['#aa0000']);

    pickSwatchColor('Color', '#22cc44');
    fireEvent.click(screen.getByRole('button', { name: 'Add Text Layer' }));
    expect(useEditorStore.getState().recentColors[0]).toBe('#22cc44');
    rerender(<Harness />);
  });

  it('does not leak PhotoLayoutDialog recent color on default submit or cancel while reading photos', async () => {
    useEditorStore.setState({ recentColors: ['#aa0000'] });
    let resolvePhotos: (photos: { files: File[]; missed: [] }) => void = () => undefined;
    const create = vi.fn();
    const readPhotos = vi.fn(() => new Promise<{ files: File[]; missed: [] }>((resolve) => { resolvePhotos = resolve; }));
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <TooltipProvider>
          <CanvasActionsProvider>
            <ActionsRegistrar actions={{ photoLayouts: { create, readPhotos, readPicture: vi.fn() } }}>
              <PhotoLayoutDialog change={false} onOpenChange={setOpen} open={open} />
            </ActionsRegistrar>
          </CanvasActionsProvider>
        </TooltipProvider>
      );
    }
    render(<Harness />);
    pickSwatchColor('Background', '#1188ff');
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { resolvePhotos({ files: [], missed: [] }); });
    expect(create).not.toHaveBeenCalled();
    expect(useEditorStore.getState().recentColors).toEqual(['#aa0000']);
    cleanup();

    const createImmediate = vi.fn();
    const readImmediate = vi.fn(async () => ({ files: [] as File[], missed: [] as [] }));
    render(
      <TooltipProvider>
        <CanvasActionsProvider>
          <ActionsRegistrar actions={{ photoLayouts: { create: createImmediate, readPhotos: readImmediate, readPicture: vi.fn() } }}>
            <PhotoLayoutDialog change={false} onOpenChange={() => undefined} open />
          </ActionsRegistrar>
        </CanvasActionsProvider>
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(createImmediate).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().recentColors).toEqual(['#aa0000']);
    cleanup();

    render(
      <TooltipProvider>
        <CanvasActionsProvider>
          <ActionsRegistrar actions={{ photoLayouts: { create: createImmediate, readPhotos: readImmediate, readPicture: vi.fn() } }}>
            <PhotoLayoutDialog change={false} onOpenChange={() => undefined} open />
          </ActionsRegistrar>
        </CanvasActionsProvider>
      </TooltipProvider>,
    );
    pickSwatchColor('Background', '#44aa88');
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(createImmediate).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().recentColors[0]).toBe('#44aa88');
  });

  it('does not leak FillDialog or BackgroundReplacementDialog colors on failed fill or untouched defaults', async () => {
    useEditorStore.setState({ recentColors: ['#aa0000'] });
    const layer = createRasterLayer({ id: 'fill-l', name: 'Layer 1', width: 8, height: 8 });
    useEditorStore.getState().setDocument(createDocument({ activeLayerId: layer.id, id: 'fill-doc', layers: [layer], name: 'Fill', width: 8, height: 8 }));
    const showToast = vi.fn();
    const addLayer = vi.fn(() => { throw new Error('disk full'); });
    useEditorStore.setState({
      addLayer,
      resourceBridge: {
        captureHistogram: () => ({
          red: new Uint32Array([32, ...Array<number>(254).fill(0), 32]),
          green: new Uint32Array([32, ...Array<number>(254).fill(0), 32]),
          blue: new Uint32Array([32, ...Array<number>(254).fill(0), 32]),
          luminance: new Uint32Array([32, ...Array<number>(254).fill(0), 32]),
          sampleCount: 64,
        }),
      } as unknown as ReturnType<typeof useEditorStore.getState>['resourceBridge'],
    });
    render(
      <TooltipProvider>
        <CanvasActionsProvider>
          <ActionsRegistrar actions={{ showToast }}>
            <FillDialog onOpenChange={() => undefined} open />
          </ActionsRegistrar>
        </CanvasActionsProvider>
      </TooltipProvider>,
    );
    pickSwatchColor('Fill color', '#336699');
    fireEvent.click(screen.getByRole('button', { name: 'Fill' }));
    expect(showToast).toHaveBeenCalledWith('Could not fill. Nothing was changed.', 'error');
    expect(useEditorStore.getState().recentColors).toEqual(['#aa0000']);
    cleanup();

    const close = vi.fn();
    render(
      <TooltipProvider>
        <BackgroundReplacementDialog close={close} existingMask={false} grouped={false} keep={async () => true} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().recentColors).toEqual(['#aa0000']);
    cleanup();

    render(
      <TooltipProvider>
        <BackgroundReplacementDialog close={close} existingMask={false} grouped={false} keep={async () => true} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Custom/i }));
    pickSwatchColor('Backdrop color', '#557799');
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().recentColors[0]).toBe('#557799');
  });
});
