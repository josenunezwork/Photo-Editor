import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { useEditorStore } from './editorStore';
import { createHistoryState } from './history';

const WIDTH = 200;
const HEIGHT = 160;
/** One full-resolution selection mask: `width * height` float32s. */
const MASK_BYTES = WIDTH * HEIGHT * 4;

function openDocument(maxMemoryBytes = 512 * 1024 * 1024): void {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });

  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Budget', width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, maxMemoryBytes),
  });
}

beforeEach(() => {
  openDocument();
});

describe('selection masks are visible to the history memory budget', () => {
  it('bills the retained selection-buffer union across commands', () => {
    const store = useEditorStore.getState();

    store.selectAll();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES);

    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(2 * MASK_BYTES);

    useEditorStore.getState().featherActiveSelection(2);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(3 * MASK_BYTES);
  });

  it('does not bill a command that leaves the selection alone', () => {
    useEditorStore.getState().selectAll();
    const afterSelect = useEditorStore.getState().history.estimatedMemoryBytes;

    // A layer edit shares the selection object with its predecessor; billing it
    // would charge the same mask twice on a chain of ordinary edits.
    useEditorStore.getState().setLayerOpacity(useEditorStore.getState().document?.layers[0]?.id ?? '', 0.5);

    expect(useEditorStore.getState().history.undoStack.length).toBe(2);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(afterSelect);
  });

  it('keeps the mask billed while the command sits on the redo stack', () => {
    useEditorStore.getState().selectAll();
    useEditorStore.getState().undo();

    const history = useEditorStore.getState().history;

    expect(history.redoStack.length).toBe(1);
    // History is the mask's only owner here, so the bytes must stay counted.
    expect(history.estimatedMemoryBytes).toBe(MASK_BYTES);
  });

  it('actually trims when the masks exceed the budget', () => {
    // Two retained buffers fit. Invert retains both its before/after buffers,
    // and Feather retains its before/after buffers, so their two-command union
    // still has three backing allocations and must trim down to Feather alone.
    openDocument(MASK_BYTES * 2 + 1);

    useEditorStore.getState().selectAll();
    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().history.undoStack.length).toBe(2);

    useEditorStore.getState().featherActiveSelection(1);

    const history = useEditorStore.getState().history;

    expect(history.undoStack).toHaveLength(1);
    expect(history.estimatedMemoryBytes).toBe(2 * MASK_BYTES);
    // The newest edit stays undoable with both of its retained endpoint masks.
    expect(history.undoStack.map((command) => command.label)).toEqual(['Feather selection']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(2 * MASK_BYTES);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });
});
