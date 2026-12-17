// @vitest-environment jsdom
/**
 * Edit Anchor through the real workflow and store: a handle move says "Handle moved.", and a
 * sub-pixel anchor opens rounded to two decimals, so Apply without typing changes nothing.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createVectorFill, createVectorStroke, type VectorContent } from '@/model/VectorContent';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { VectorAnchorGeometryHost } from '@/ui/layout/VectorAnchorGeometryHost';
import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY } from '@/ui/layout/vectorAnchorGeometryCopy';
import { TooltipProvider } from '@/ui/primitives';

vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

const ANCHOR_X = 103.66025403784438;
const ANCHOR_Y = 40.33974596215562;

let restoreCanvas: (() => void) | null = null;
let workspace: HTMLElement | null = null;

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 }, globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000',
    lineWidth: 1, lineJoin: '', lineCap: '', miterLimit: 10, lineDashOffset: 0, globalCompositeOperation: 'source-over',
    clearRect: () => {}, save: () => {}, restore: () => {}, clip: () => {}, setLineDash: () => {},
    drawImage: () => {}, fill: () => {}, stroke: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }), createRadialGradient: () => ({ addColorStop: () => {} }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(Math.max(4, width * height * 4)) }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return () => { HTMLCanvasElement.prototype.getContext = original; };
}

const bridge = {
  createLayer: () => {}, duplicateLayer: () => {}, disposeLayer: () => {}, disposeBackup: () => {},
  copyLayerChecked: () => true, restoreLayerChecked: () => true, replaceLayerPixelsChecked: () => true,
} as unknown as LayerResourceBridge;

function labels(): string[] {
  return useEditorStore.getState().history.undoStack.map(entry => entry.label);
}

function anchor() {
  const state = useEditorStore.getState();
  return state.document!.layers.find(layer => layer.id === state.document!.activeLayerId)!.vector!.shapes[0]!.path.subpaths[0]!.anchors[0]!;
}

async function openDialog(): Promise<{ x: HTMLInputElement; y: HTMLInputElement }> {
  const state = useEditorStore.getState();
  state.newDocument(200, 200, 'transparent');
  state.setHubOpen(false);
  state.addShapeLayer('rect', { x: 10, y: 10, w: 100, h: 50 }, {
    fill: createVectorFill({ color: '#ff0000' }), stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
  });
  const document = useEditorStore.getState().document!;
  const layerId = document.activeLayerId!;
  const vector = document.layers.find(layer => layer.id === layerId)!.vector!;
  const shape = vector.shapes[0]!;
  const subpath = shape.path.subpaths[0]!;
  const content: VectorContent = { ...vector, shapes: [{ ...shape, path: { ...shape.path, subpaths: [{ ...subpath, anchors: [
    { ...subpath.anchors[0]!, x: ANCHOR_X, y: ANCHOR_Y, hIn: { x: 90.123456789, y: 30.987654321 }, hOut: { x: 117.19717, y: 49.69164 } },
    ...subpath.anchors.slice(1),
  ] }] } }] };
  useEditorStore.getState().updateVectorContent(layerId, content, 'Setup');
  expect(anchor().x).toBe(ANCHOR_X);
  useEditorStore.setState({ resourceBridge: bridge, activeTool: 'directSelect' });
  useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 });
  useDocumentTabsStore.setState({
    tabs: [{ id: 'tab', kind: 'document' }] as unknown as ReturnType<typeof useDocumentTabsStore.getState>['tabs'],
    activeTabId: 'tab', busy: false, transitioning: false, automationLease: null, automationIsolation: null,
  } as Partial<ReturnType<typeof useDocumentTabsStore.getState>>);
  render(<TooltipProvider><VectorAnchorGeometryHost editIsActive={() => false} /></TooltipProvider>);
  const launch = screen.getByRole('button', { name: COPY.launch });
  expect(launch.getAttribute('aria-disabled')).toBeNull();
  launch.focus();
  fireEvent.click(launch);
  const x = await screen.findByRole('textbox', { name: COPY.x }) as HTMLInputElement;
  return { x, y: screen.getByRole('textbox', { name: COPY.y }) as HTMLInputElement };
}

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  workspace = globalThis.document.createElement('div');
  workspace.id = 'canvas-workspace';
  globalThis.document.body.appendChild(workspace);
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
});

afterEach(() => {
  cleanup();
  workspace?.remove();
  workspace = null;
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

describe('Edit Anchor status after Apply', () => {
  it('says the handle moved after an incoming-handle move', async () => {
    const { x, y } = await openDialog();
    act(() => { fireEvent.click(screen.getByRole('radio', { name: COPY.incoming })); });
    act(() => { fireEvent.change(x, { target: { value: '80' } }); });
    act(() => { fireEvent.change(y, { target: { value: '25' } }); });
    const before = labels().length;
    act(() => { fireEvent.click(screen.getByRole('button', { name: COPY.apply })); });
    expect(anchor().hIn).toEqual({ x: 80, y: 25 });
    expect(labels().length).toBe(before + 1);
    expect(labels().at(-1)).toBe(COPY.moveHandle);
    expect(screen.getByRole('status').textContent).toBe(COPY.appliedHandle);
    expect(COPY.appliedHandle.startsWith('Handle moved.')).toBe(true);
  });

  it('still says the anchor moved after an anchor move', async () => {
    const { x } = await openDialog();
    act(() => { fireEvent.change(x, { target: { value: '100' } }); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: COPY.apply })); });
    expect(anchor().x).toBe(100);
    expect(anchor().y).toBe(ANCHOR_Y);
    expect(screen.getByRole('status').textContent).toBe(COPY.applied);
  });
});

describe('Edit Anchor rounded fields', () => {
  it('opens a sub-pixel anchor at two decimals and Apply without typing changes nothing', async () => {
    const { x, y } = await openDialog();
    expect(x.value).toBe('103.66');
    expect(y.value).toBe('40.34');
    expect(x.getAttribute('data-draft-active')).toBeNull();
    expect(y.getAttribute('data-draft-active')).toBeNull();
    const before = labels().length;
    act(() => { fireEvent.click(screen.getByRole('button', { name: COPY.apply })); });
    expect(screen.getByRole('status').textContent).toBe(COPY.unchanged);
    expect(labels().length).toBe(before);
    expect(anchor().x).toBe(ANCHOR_X);
    expect(anchor().y).toBe(ANCHOR_Y);
  });

  it('typing only X keeps the exact Y and shows the result rounded', async () => {
    const { x, y } = await openDialog();
    act(() => { fireEvent.change(x, { target: { value: '50' } }); });
    expect(x.getAttribute('data-draft-active')).toBe('true');
    act(() => { fireEvent.click(screen.getByRole('button', { name: COPY.apply })); });
    expect(anchor().x).toBe(50);
    expect(anchor().y).toBe(ANCHOR_Y);
    expect(x.value).toBe('50');
    expect(y.value).toBe('40.34');
  });

  it('rounds the handle fields too', async () => {
    const { x, y } = await openDialog();
    act(() => { fireEvent.click(screen.getByRole('radio', { name: COPY.incoming })); });
    expect(x.value).toBe('90.12');
    expect(y.value).toBe('30.99');
  });
});
