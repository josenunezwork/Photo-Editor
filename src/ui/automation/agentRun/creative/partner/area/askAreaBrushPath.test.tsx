// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaCanvasOverlay } from './AskAreaCanvasOverlay';
import { resetAskAreaState, resolveActiveAskArea, setAskAreaToolMode } from './askAreaState';

// The same Brush stroke must make the same mark however the browser grouped its pointer moves into frames. On a busy
// frame Chrome delivers several moves as one event (the rest through getCoalescedEvents); reading only the last
// position cut the stroke's corners, and on the lamp photo the same replayed stroke then selected the whole lamp,
// half of it, or nothing (markstable browser receipts, 2026-12-08).

let workspace: HTMLElement;

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 200, width: 200, height: 200, toJSON: () => ({}),
  });
  document.body.append(workspace);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ({
      createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
      putImageData: vi.fn(),
      clearRect: vi.fn(),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
  resetAskAreaState();
  act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } }));
});

afterEach(() => {
  cleanup();
  workspace.remove();
  resetAskAreaState();
  vi.restoreAllMocks();
  act(() => useEditorStore.getState().setDocument(null));
});

type Point = readonly [number, number];

function pointer(type: string, [clientX, clientY]: Point, coalesced?: readonly Point[]): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY });
  if (coalesced) {
    Object.defineProperty(event, 'getCoalescedEvents', {
      value: () => coalesced.map(([x, y]) => new MouseEvent('pointermove', { clientX: x, clientY: y })),
    });
  }
  return event;
}

/** Draws one stroke; `frames` groups the move positions as the browser delivered them, one event per group. */
function brushedMask(frames: readonly (readonly Point[])[], withCoalesced: boolean): Float32Array {
  const doc = createBlankDocument(160, 160, 'Lamp');
  act(() => useEditorStore.getState().setDocument(doc));
  act(() => setAskAreaToolMode('brush'));
  const view = render(<AskAreaCanvasOverlay active />);
  const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
  expect(surface).not.toBeNull();
  const first = frames[0]![0]!;
  act(() => { surface.dispatchEvent(pointer('pointerdown', first)); });
  for (const frame of frames) {
    act(() => { surface.dispatchEvent(pointer('pointermove', frame[frame.length - 1]!, withCoalesced ? frame : undefined)); });
  }
  const last = frames[frames.length - 1]!;
  act(() => { surface.dispatchEvent(pointer('pointerup', last[last.length - 1]!)); });
  const mask = resolveActiveAskArea(useEditorStore.getState().document).featheredMask;
  expect(mask).not.toBeNull();
  view.unmount();
  act(() => resetAskAreaState());
  return mask!;
}

// Up a lamp's arm, over the top and down to the shade: the corners are what a coalesced frame skips.
const MOVES: readonly Point[] = [[30, 140], [30, 110], [30, 80], [30, 50], [30, 20], [60, 20], [90, 20], [120, 20], [120, 50], [120, 80]];

describe('Brush stroke path', () => {
  it('makes the same mark whether the moves arrive one per event or coalesced into fewer frames', () => {
    const oneByOne = brushedMask(MOVES.slice(1).map(p => [p]), true);
    // Two busy frames: each event carries the moves the browser grouped into it.
    const coalesced = brushedMask([MOVES.slice(1, 6), MOVES.slice(6)], true);
    expect(coalesced).toEqual(oneByOne);
    // The corner at the arm's top is inside the mark (the last position of each frame alone would skip it).
    expect(oneByOne[20 * 160 + 30]!).toBeGreaterThan(0.5);
  });

  it('still draws from the event itself where the browser offers no coalesced list', () => {
    const plain = brushedMask(MOVES.slice(1).map(p => [p]), false);
    const listed = brushedMask(MOVES.slice(1).map(p => [p]), true);
    expect(plain).toEqual(listed);
  });
});
