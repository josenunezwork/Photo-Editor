// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createRegionReviewControllerV1, type RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { RegionMaskOverlay } from './RegionMaskOverlay';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

const SIZE = 64;
class TestPointer extends MouseEvent {
  readonly pointerId: number; readonly pointerType: string; readonly pressure = 1;
  constructor(type: string, options: MouseEventInit & { pointerId: number; pointerType?: string }) {
    super(type, options); this.pointerId = options.pointerId; this.pointerType = options.pointerType ?? 'mouse';
  }
}
/**
 * A 2D context that keeps real pixels, honours `putImageData`'s dirty rectangle, and — like every
 * real browser — throws the bitmap away whenever `canvas.width`/`height` is assigned, even to the
 * value it already had. A retained-frame overlay is only correct against those three rules.
 */
function createRecordingContext() {
  const surface = {
    width: 300, height: 150, pixels: new Uint8ClampedArray(300 * 150 * 4),
    createImageDataCalls: 0, clears: 0, blits: [] as { x: number; y: number; w: number; h: number }[],
    resize(name: 'width' | 'height', value: number) { surface[name] = value; surface.pixels = new Uint8ClampedArray(surface.width * surface.height * 4); },
    clearRect(x: number, y: number, w: number, h: number) {
      surface.clears += 1;
      for (let row = y; row < y + h; row += 1) {
        for (let column = x; column < x + w; column += 1) {
          const offset = (row * surface.width + column) * 4;
          surface.pixels[offset] = 0; surface.pixels[offset + 1] = 0; surface.pixels[offset + 2] = 0; surface.pixels[offset + 3] = 0;
        }
      }
    },
    createImageData(w: number, h: number) {
      surface.createImageDataCalls += 1;
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h, colorSpace: 'srgb' } as ImageData;
    },
    putImageData(image: ImageData, dx: number, dy: number, dirtyX = 0, dirtyY = 0, dirtyW = image.width, dirtyH = image.height) {
      for (let row = dirtyY; row < dirtyY + dirtyH; row += 1) {
        for (let column = dirtyX; column < dirtyX + dirtyW; column += 1) {
          const from = (row * image.width + column) * 4;
          const to = ((dy + row) * surface.width + dx + column) * 4;
          surface.pixels[to] = image.data[from]!; surface.pixels[to + 1] = image.data[from + 1]!;
          surface.pixels[to + 2] = image.data[from + 2]!; surface.pixels[to + 3] = image.data[from + 3]!;
        }
      }
      surface.blits.push({ x: dx + dirtyX, y: dy + dirtyY, w: dirtyW, h: dirtyH });
    },
  };
  return surface;
}
type RecordingContext = ReturnType<typeof createRecordingContext>;
let context: RecordingContext;
const originalGeometry = (['width', 'height'] as const).map(name => [name, Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name)!] as const);

beforeEach(() => {
  context = createRecordingContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as unknown as CanvasRenderingContext2D);
  for (const [name, descriptor] of originalGeometry) {
    Object.defineProperty(HTMLCanvasElement.prototype, name, {
      configurable: true, enumerable: descriptor.enumerable,
      get(this: HTMLCanvasElement) { return descriptor.get!.call(this) as number; },
      set(this: HTMLCanvasElement, value: number) { descriptor.set!.call(this, value); context.resize(name, value); },
    });
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    { x: 0, y: 0, left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, toJSON: () => ({}) });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  for (const [name, descriptor] of originalGeometry) Object.defineProperty(HTMLCanvasElement.prototype, name, descriptor);
});

function setup() {
  const attempt = creativeAssignmentAttemptFixtureV1();
  const frame = { frameId: 'frame', branchId: 'branch', graphDigest: 'b'.repeat(64), quality: 'exact' as const, renderGeneration: 1,
    attempt: { ...attempt, source: { ...attempt.source, width: SIZE, height: SIZE } } };
  const controller = createRegionReviewControllerV1({ frame, retainedRegionCount: 0, allocateId: kind => kind,
    isFrameCurrent: () => true, adoptRegion: vi.fn(), releaseRegion: vi.fn() });
  // The staged rectangle sits away from the stroke, so every dab lands on mask bytes it changes.
  controller.stageRectangle({ x: 0, y: 0, w: 8, h: 8 }); controller.beginRefinement();
  controller.configureBrush({ mode: 'add', size: 4, softness: 0 });
  const counted = { previewMasks: 0 };
  const observed: RegionReviewControllerV1 = { ...controller,
    getPreviewMask: () => { counted.previewMasks += 1; return controller.getPreviewMask(); } };
  render(<RegionMaskOverlay alpha8={null} width={SIZE} height={SIZE} controller={observed} />);
  return { controller, counted, surface: screen.getByRole('application', { name: COPY.keyboardRefinement }) };
}
/** The tint a from-scratch repaint of the current preview would produce. */
function fullRepaint(controller: RegionReviewControllerV1) {
  const mask = controller.getPreviewMask()!;
  const expected = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    expected[offset] = 255; expected[offset + 1] = 255; expected[offset + 2] = 255;
    expected[offset + 3] = Math.round(mask[pixel]! * 0.35);
  }
  return expected;
}

describe('region refinement repaints the stroke, not the whole mask', () => {
  it('keeps per-sample repaint proportional to the dab and byte-identical to a full repaint', () => {
    const f = setup();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 10, clientY: 30 }));
    expect(context.pixels).toEqual(fullRepaint(f.controller));
    const startedWith = f.counted.previewMasks;
    context.blits.length = 0; context.createImageDataCalls = 0;
    for (const x of [18, 26, 34, 42]) {
      fireEvent(f.surface, new TestPointer('pointermove', { bubbles: true, pointerId: 1, clientX: x, clientY: 30 }));
    }
    // Non-vacuous: the samples really did paint, over bytes the staged rectangle had left at 0.
    const painted = f.controller.getPreviewMask()!;
    expect(painted[30 * SIZE + 42]).toBeGreaterThan(0);
    expect(painted[30 * SIZE + 10]).toBeGreaterThan(0);

    // A live sample must not rebuild the whole preview plane, nor allocate a whole-canvas
    // ImageData, nor blit the whole canvas: its cost tracks the stroke's cumulative dirty rect.
    expect(f.counted.previewMasks).toBe(startedWith);
    expect(context.createImageDataCalls).toBe(0);
    expect(context.blits).toHaveLength(4);
    for (const blit of context.blits) expect(blit.w * blit.h).toBeLessThan(SIZE * SIZE / 8);

    // …and the retained frame still carries every earlier dab, not just the newest one.
    expect(context.pixels).toEqual(fullRepaint(f.controller));
  });
  it('repaints in full whenever the committed plane moves under the stroke', () => {
    const f = setup();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 10, clientY: 30 }));
    fireEvent(f.surface, new TestPointer('pointermove', { bubbles: true, pointerId: 1, clientX: 30, clientY: 30 }));
    fireEvent(f.surface, new TestPointer('pointerup', { bubbles: true, pointerId: 1 }));
    expect(context.pixels).toEqual(fullRepaint(f.controller));
    act(() => f.controller.undoBoundary());
    expect(context.pixels).toEqual(fullRepaint(f.controller));
    act(() => f.controller.redoBoundary());
    expect(context.pixels).toEqual(fullRepaint(f.controller));
    // A second gesture may never reuse the first gesture's footprint.
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 2, clientX: 50, clientY: 55 }));
    fireEvent(f.surface, new TestPointer('pointermove', { bubbles: true, pointerId: 2, clientX: 56, clientY: 55 }));
    expect(context.pixels).toEqual(fullRepaint(f.controller));
    fireEvent(f.surface, new TestPointer('pointercancel', { bubbles: true, pointerId: 2 }));
    expect(context.pixels).toEqual(fullRepaint(f.controller));
  });
});
