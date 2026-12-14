// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';

import { SHAPE_SELECTION_COPY as COPY } from './shapeSelectionCopy';
import { shapeSelectionModel } from './shape-selection-lazy/shapeSelectionModel';
import { useShapeSelectionWorkflow } from './useShapeSelectionWorkflow';

// Synthetic document only; drives the real store's applySelection through the workflow's Apply settlement.
const WIDTH = 40;
const HEIGHT = 30;
const idle = () => false;
const bridge = {} as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']>;

let canvas: HTMLElement;
let opener: HTMLButtonElement;

beforeEach(() => {
  canvas = document.createElement('div');
  canvas.id = 'canvas-workspace';
  opener = document.createElement('button');
  document.body.append(canvas, opener);
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Shape', width: WIDTH }),
    activeLayerId: layer.id, selectedLayerIds: [layer.id], history: createHistoryState(120, 1024 * 1024 * 1024),
    activeTool: 'marquee', hubOpen: false, resourceBridge: bridge,
  });
  useDocumentTabsStore.setState({ tabs: [{ id: 'tab-1', kind: 'document' } as never], activeTabId: 'tab-1',
    busy: false, transitioning: false, automationLease: null, automationIsolation: null });
});

afterEach(() => {
  cleanup();
  canvas.remove(); opener.remove();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({ resourceBridge: null, document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
});

async function openReview() {
  const view = renderHook(() => useShapeSelectionWorkflow(idle));
  await waitFor(() => expect(view.result.current.review.available).toBe(true));
  act(() => view.result.current.open(opener));
  await waitFor(() => expect(view.result.current.review.loaded).not.toBeNull());
  const visit = view.result.current.review.visit!;
  expect(visit).not.toBeNull();
  return { view, visit };
}

describe('useShapeSelectionWorkflow Apply settlement', () => {
  it.each(['replace', 'add', 'intersect'] as const)('confirms a %s with no prior selection and closes the review', async (mode: SelectionCombineMode) => {
    const { view, visit } = await openReview();
    act(() => view.result.current.apply(visit, { shape: 'rectangle', mode, x: '2', y: '3', w: '10', h: '8', feather: '0' }, shapeSelectionModel));
    const state = useEditorStore.getState();
    expect(state.history.undoStack.at(-1)?.label).toBe(COPY.historyLabel);
    expect(state.document?.selection?.bounds).toEqual({ x: 2, y: 3, w: 10, h: 8 });
    expect(view.result.current.review.message).toBe('');
    expect(view.result.current.review.visit).toBeNull();
  });

  it('confirms a feathered New selection and closes the review', async () => {
    const { view, visit } = await openReview();
    act(() => view.result.current.apply(visit, { shape: 'ellipse', mode: 'replace', x: '4', y: '4', w: '20', h: '16', feather: '3' }, shapeSelectionModel));
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe(COPY.historyLabel);
    expect(view.result.current.review.visit).toBeNull();
  });

  it.each(['replace', 'add', 'subtract', 'intersect'] as const)('confirms a %s over an existing selection and closes the review', async (mode: SelectionCombineMode) => {
    useEditorStore.getState().applySelection(rasterizeRectangle({ x: 0, y: 0, w: 20, h: 20 }, { width: WIDTH, height: HEIGHT }), 'replace', 'Marquee select');
    const { view, visit } = await openReview();
    const depth = useEditorStore.getState().history.undoStack.length;
    act(() => view.result.current.apply(visit, { shape: 'ellipse', mode, x: '5', y: '5', w: '20', h: '20', feather: '0' }, shapeSelectionModel));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
    expect(view.result.current.review.message).toBe('');
    expect(view.result.current.review.visit).toBeNull();
  });
});

describe('exactShapeSuccessor identity rules', () => {
  const rect = () => rasterizeRectangle({ x: 1, y: 1, w: 6, h: 6 }, { width: WIDTH, height: HEIGHT });
  const successor = (before: Document, selection: Selection) => ({ ...before, revision: before.revision + 1, selection });

  it('accepts the installed incoming mask or an exact copy for New, and rejects a wrong mask', () => {
    const before = useEditorStore.getState().document!;
    const incoming = rect();
    expect(shapeSelectionModel.exactShapeSuccessor(before, successor(before, incoming), incoming, 'replace')).toBe(true);
    expect(shapeSelectionModel.exactShapeSuccessor(before, successor(before, rect()), incoming, 'replace')).toBe(true);
    const wrong = rasterizeRectangle({ x: 2, y: 1, w: 6, h: 6 }, { width: WIDTH, height: HEIGHT });
    expect(shapeSelectionModel.exactShapeSuccessor(before, successor(before, wrong), incoming, 'replace')).toBe(false);
  });

  it('rejects the incoming mask itself when a prior selection had to be combined', () => {
    const base = useEditorStore.getState().document!;
    const before = { ...base, selection: rasterizeRectangle({ x: 0, y: 0, w: 4, h: 4 }, { width: WIDTH, height: HEIGHT }) };
    const incoming = rect();
    for (const mode of ['add', 'subtract', 'intersect'] as const) {
      expect(shapeSelectionModel.exactShapeSuccessor(before, successor(before, incoming), incoming, mode)).toBe(false);
    }
  });
});
