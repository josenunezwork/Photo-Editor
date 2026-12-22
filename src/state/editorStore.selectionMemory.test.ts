import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { useEditorStore } from './editorStore';
import { createHistoryState } from './history';

const WIDTH = 200;
const HEIGHT = 160;
/** One full-resolution selection mask: `width * height` float32s. */
const MASK_BYTES = WIDTH * HEIGHT * 4;
/** The same mask once history holds it as an 8-bit snapshot (selectionMask8.ts): one byte per pixel. */
const SNAPSHOT_BYTES = WIDTH * HEIGHT;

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

    // Each older mask leaves the live document for good and is kept as a snapshot; the newest stays Float32.
    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES + SNAPSHOT_BYTES);

    useEditorStore.getState().featherActiveSelection(2);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES + 2 * SNAPSHOT_BYTES);
  });

  it('actually trims when the masks exceed the budget', () => {
    // One mask and one snapshot fit. Invert retains its before snapshot and
    // after mask, and Feather retains its before snapshot and after mask, so
    // their two-command union holds two snapshots and one mask and must trim
    // down to Feather alone.
    openDocument(MASK_BYTES + SNAPSHOT_BYTES + 1);

    useEditorStore.getState().selectAll();
    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().history.undoStack.length).toBe(2);

    useEditorStore.getState().featherActiveSelection(1);

    const history = useEditorStore.getState().history;

    expect(history.undoStack).toHaveLength(1);
    expect(history.estimatedMemoryBytes).toBe(MASK_BYTES + SNAPSHOT_BYTES);
    // The newest edit stays undoable with both of its retained endpoint masks.
    expect(history.undoStack.map((command) => command.label)).toEqual(['Feather selection']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES + SNAPSHOT_BYTES);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });
});
