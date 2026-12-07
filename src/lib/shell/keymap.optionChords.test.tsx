// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useGlobalKeymap } from './keymap';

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

function Harness({ dialogs }: { dialogs: ReturnType<typeof makeDialogs> }) {
  useGlobalKeymap(null, dialogs);
  return <div data-testid="canvas" tabIndex={-1} />;
}

const initial = useEditorStore.getState();

beforeEach(() => {
  const base = createRasterLayer({ name: 'Base', width: 40, height: 30 });
  const top = createRasterLayer({ name: 'Top', width: 40, height: 30 });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: top.id, height: 30, layers: [base, top], name: 'Shot', width: 40 }),
    activeLayerId: top.id,
    selectedLayerIds: [top.id],
    history: createHistoryState(),
    hubOpen: false,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: initial.document, history: initial.history, hubOpen: initial.hubOpen });
});

/** Cmd+Option+<physical key>, with the character macOS reports for it. */
const pressOptionChord = (key: string, code: string) =>
  fireEvent.keyDown(screen.getByTestId('canvas'), { altKey: true, code, key, metaKey: true });

// macOS applies Option to the reported character even while Cmd is held: Option+I is the
// circumflex dead key, Option+C is 'ç' and Option+G is '©' on the US layout.
describe('Cmd+Option chords whose character Option replaces', () => {
  it('opens Image Size from the dead-key character macOS reports for Option+I', () => {
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    expect(pressOptionChord('Dead', 'KeyI')).toBe(false);
    expect(dialogs.openImageSize).toHaveBeenCalledTimes(1);
    expect(dialogs.openCanvasSize).not.toHaveBeenCalled();
  });

  it('opens Canvas Size from the ç macOS reports for Option+C', () => {
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    expect(pressOptionChord('ç', 'KeyC')).toBe(false);
    expect(dialogs.openCanvasSize).toHaveBeenCalledTimes(1);
    expect(dialogs.openImageSize).not.toHaveBeenCalled();
  });

  it('clips the active layer from the © macOS reports for Option+G', () => {
    render(<Harness dialogs={makeDialogs()} />);

    expect(pressOptionChord('©', 'KeyG')).toBe(false);
    expect(useEditorStore.getState().document?.layers[1]?.clipToBelow).toBe(true);
  });

  it('still reads the plain letter where Option leaves it alone', () => {
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    pressOptionChord('i', 'KeyI');
    pressOptionChord('C', 'KeyC');
    expect(dialogs.openImageSize).toHaveBeenCalledTimes(1);
    expect(dialogs.openCanvasSize).toHaveBeenCalledTimes(1);
  });

  it('trusts a reported letter over the physical key, so a remapped layout keeps its own letters', () => {
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    // Dvorak types "c" on the key QWERTY labels I.
    pressOptionChord('c', 'KeyI');
    expect(dialogs.openCanvasSize).toHaveBeenCalledTimes(1);
    expect(dialogs.openImageSize).not.toHaveBeenCalled();
  });
});
