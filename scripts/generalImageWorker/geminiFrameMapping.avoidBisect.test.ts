import { describe, expect, it } from 'vitest';
import { geminiPlaneComponentBoxes, planGeminiFocusWindow, type GeminiFocusWindow, type GeminiPixelRect } from './geminiFrameMapping';

const W = 1600, H = 1200;
const mask = new Uint8Array(W * H * 4);
for (let y = 500; y < 580; y++) for (let x = 700; x < 800; x++) mask[(y * W + x) * 4 + 3] = 255;
const plan = (avoidBisectBoxes?: readonly GeminiPixelRect[]) => planGeminiFocusWindow(mask, W, H, 1024, 1024, { width: 1264, height: 848 }, true, avoidBisectBoxes ? { avoidBisectBoxes } : undefined)!;
const straddles = (focus: GeminiFocusWindow, box: GeminiPixelRect) => {
  const cutsX = box.x < focus.x && box.x + box.width > focus.x || box.x < focus.x + focus.width && box.x + box.width > focus.x + focus.width;
  const cutsY = box.y < focus.y && box.y + box.height > focus.y || box.y < focus.y + focus.height && box.y + box.height > focus.y + focus.height;
  const overlapX = box.x < focus.x + focus.width && box.x + box.width > focus.x, overlapY = box.y < focus.y + focus.height && box.y + box.height > focus.y;
  return (cutsX && overlapY) || (cutsY && overlapX);
};

describe('object-aware regional crop framing', () => {
  const base = plan();

  it('slides the window off a neighbouring part its edge would slice, keeping size, mapping and the mask margin', () => {
    expect(base).not.toBeNull();
    // A bowl straddling the left edge and one straddling the top edge.
    const bowls = [
      { x: base.x - 60, y: 520, width: 140, height: 120 },
      { x: 760, y: base.y - 50, width: 90, height: 110 },
    ];
    expect(bowls.every(bowl => straddles(base, bowl))).toBe(true);
    const framed = plan(bowls);
    expect(bowls.filter(bowl => straddles(framed, bowl))).toEqual([]);
    expect([framed.width, framed.height]).toEqual([base.width, base.height]);
    expect(framed.mapping).toEqual(base.mapping);
    expect(framed.x).toBeLessThanOrEqual(700 - 80);
    expect(framed.x + framed.width).toBeGreaterThanOrEqual(800 + 80);
    expect(framed.y).toBeLessThanOrEqual(500 - 80);
    expect(framed.y + framed.height).toBeGreaterThanOrEqual(580 + 80);
  });

  it('leaves the window as planned when no part is sliced, or a part cannot be taken in or left out', () => {
    expect(plan([{ x: base.x + 40, y: base.y + 40, width: 50, height: 50 }])).toEqual(base);
    // Wider than the window and crossing the mask: neither side is reachable.
    const wide = plan([{ x: 0, y: 520, width: W, height: 40 }]);
    expect(wide).toEqual(base);
    // A part the photo frame cuts (the window already sits at the frame edge) never moves it.
    const edgeMask = new Uint8Array(W * H * 4);
    for (let y = 0; y < 60; y++) for (let x = 700; x < 800; x++) edgeMask[(y * W + x) * 4 + 3] = 255;
    const atEdge = planGeminiFocusWindow(edgeMask, W, H, 1024, 1024, { width: 1264, height: 848 }, true)!;
    expect(atEdge.y).toBe(0);
    expect(planGeminiFocusWindow(edgeMask, W, H, 1024, 1024, { width: 1264, height: 848 }, true, { avoidBisectBoxes: [{ x: 600, y: 0, width: 60, height: 40 }] })).toEqual(atEdge);
  });

  it('reads part boxes from one channel of a plane, ignoring small specks', () => {
    const w = 64, h = 32, rgba = new Uint8Array(w * h * 4);
    for (let y = 2; y < 12; y++) for (let x = 3; x < 20; x++) rgba[(y * w + x) * 4 + 1] = 255;
    for (let y = 20; y < 22; y++) for (let x = 40; x < 42; x++) rgba[(y * w + x) * 4 + 1] = 255;
    for (let y = 20; y < 30; y++) for (let x = 40; x < 60; x++) rgba[(y * w + x) * 4] = 255;
    expect(geminiPlaneComponentBoxes(rgba, w, h, 1, 16)).toEqual([{ x: 3, y: 2, width: 17, height: 10 }]);
  });
});
