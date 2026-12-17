// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const picked = vi.hoisted(() => ({ object: null as Float32Array | null, calls: 0 }));
vi.mock('./askAreaSegmentation', async (original) => ({
  ...(await original<typeof import('./askAreaSegmentation')>()),
  pickObjectAtPoint: vi.fn(async () => { picked.calls += 1; return picked.object; }),
}));

import { AskAreaCanvasOverlay } from './AskAreaCanvasOverlay';
import { noteAskAreaBrushUse } from './askAreaBrushObject';
import { noteAskAreaPointPick } from './askAreaHideCover';
import { resetAskAreaState, resolveActiveAskArea, setAskAreaToolMode, setAskMarkedArea } from './askAreaState';

const W = 80;
const H = 60;
let workspace: HTMLElement;

function block(x0: number, y0: number, x1: number, y1: number): Float32Array {
  const mask = new Float32Array(W * H);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * W + x] = 1;
  return mask;
}

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: W, bottom: H, width: W, height: H, toJSON: () => ({}) });
  document.body.append(workspace);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }), putImageData: vi.fn(), clearRect: vi.fn(),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  resetAskAreaState();
  picked.calls = 0;
  // What a second guess from the whole mark gives: a looser outline that takes in the stroke and the object's surround.
  picked.object = block(0, 0, 64, 44);
  act(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } }); });
});

afterEach(() => {
  cleanup();
  workspace.remove();
  resetAskAreaState();
  vi.restoreAllMocks();
  act(() => useEditorStore.getState().setDocument(null));
});

/** One short Brush stroke at the top left, away from the object. */
function brushTopLeft() {
  const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
  expect(surface).not.toBeNull();
  const at = (type: string, x: number, y: number) => fireEvent(surface, new MouseEvent(type, { button: 0, clientX: x, clientY: y, bubbles: true }));
  at('pointerdown', 6, 6);
  at('pointermove', 12, 6);
  at('pointerup', 12, 6);
}

function setUp(pointPick: boolean) {
  const doc = createBlankDocument(W, H, 'Product');
  const object = block(30, 20, 60, 44);
  act(() => useEditorStore.getState().setDocument(doc));
  if (pointPick) noteAskAreaPointPick(object);
  act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, object));
  act(() => setAskAreaToolMode('brush'));
  render(<AskAreaCanvasOverlay active sampleMergedPixels={() => ({ width: W, height: H, data: new Uint8Array(W * H * 4) })} />);
  return object;
}

describe('a Brush stroke added to a Point pick', () => {
  it('keeps the pick as picked: the object is not guessed again from the pick and the stroke together', async () => {
    const object = setUp(true);
    brushTopLeft();
    const mark = resolveActiveAskArea(useEditorStore.getState().document).featheredMask!;
    expect(mark).not.toBe(object);
    // The mark holds the pick and the new stroke.
    expect(mark[30 * W + 45]).toBe(1);
    expect(mark[6 * W + 8]).toBeGreaterThan(0.5);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(picked.calls).toBe(0);
    expect(workspace.querySelector('[data-ask-area-object]')).toBeNull();
    expect(workspace.querySelector('[data-ask-area-finding]')).toBeNull();
    expect(workspace.querySelector<HTMLCanvasElement>('[data-ask-area-wash]')!.style.opacity).toBe('1');
    // A request that did act on an object shows that object.
    act(() => noteAskAreaBrushUse(mark, 'object'));
    await waitFor(() => expect(workspace.querySelector('[data-ask-area-object]')).not.toBeNull());
  });

  it('still outlines the object for strokes that never held a Point pick', async () => {
    setUp(false);
    brushTopLeft();
    await waitFor(() => expect(picked.calls).toBe(1));
    await waitFor(() => expect(workspace.querySelector('[data-ask-area-object]')).not.toBeNull());
  });
});
