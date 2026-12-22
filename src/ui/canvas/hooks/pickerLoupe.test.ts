import { describe, expect, it, vi } from 'vitest';
import { pickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';
import { DEFAULT_CANVAS_INK } from '@/ui/canvas/overlay/canvasInk';
import { paintPickerLoupe, patchCovers, PICKER_LOUPE_CELLS, PICKER_PATCH_SIZE, pickerPatch, rgbReadout, samplePatch } from './pickerLoupe';

/** A photo whose every pixel says where it is: red = x, green = y. */
function patchAt(width: number, height: number, x: number, y: number, alpha = 255) {
  const window = pickerSampleWindow(width, height, x, y, PICKER_PATCH_SIZE)!;
  const { rect } = window;
  const data = new Uint8Array(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row += 1) {
    for (let column = 0; column < rect.width; column += 1) {
      data.set([rect.x + column, rect.y + row, 0, alpha], (row * rect.width + column) * 4);
    }
  }
  return pickerPatch({ data, width: rect.width, height: rect.height }, window);
}

function recorder() {
  const cells = new Map<string, string>();
  const outlines: number[][] = [];
  const context = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, clearRect: vi.fn(),
    fillRect: (x: number, y: number) => cells.set(`${x / 16},${y / 16}`, context.fillStyle),
    strokeRect: (...rect: number[]) => outlines.push(rect),
  };
  return { cells, outlines, canvas: { getContext: () => context } as unknown as HTMLCanvasElement };
}

describe('Color Picker loupe', () => {
  it('samples any covered pixel from one read, and asks again outside it', () => {
    const size = { width: 200, height: 200 };
    const patch = patchAt(200, 200, 100, 100);
    expect(patchCovers(patch, { ...size, x: 127, y: 73 })).toBe(true);
    expect(patchCovers(patch, { ...size, x: 128, y: 100 })).toBe(false);
    const picked = samplePatch(patch, { ...size, x: 120, y: 80 }, 1)!;
    expect([picked.r, picked.g].map((value) => Math.round(value * 255))).toEqual([120, 80]);
    // At a corner of the photo the view runs past the edge; nothing more can be read there.
    expect(patchCovers(patchAt(200, 200, 0, 0), { ...size, x: 0, y: 0 })).toBe(true);
  });

  it('puts the picked pixel in the middle and leaves off-photo cells empty', () => {
    const { canvas, cells, outlines } = recorder();
    paintPickerLoupe(canvas, patchAt(200, 200, 2, 40), { width: 200, height: 200, x: 2, y: 40 }, 3, DEFAULT_CANVAS_INK);
    const middle = (PICKER_LOUPE_CELLS - 1) / 2;
    expect(cells.get(`${middle},${middle}`)).toBe('rgb(2,40,0)');
    expect(cells.get(`${middle + 1},${middle - 1}`)).toBe('rgb(3,39,0)');
    expect(cells.has(`${middle - 3},${middle}`)).toBe(false);
    // The outline surrounds the averaged 3 by 3 pixels without covering them.
    const [x, y, w, h] = outlines.at(-1)!;
    expect([x, y, w, h]).toEqual([(middle - 1) * 16 - 1, (middle - 1) * 16 - 1, 50, 50]);
  });

  it('shows see-through pixels as a checkerboard', () => {
    const { canvas, cells } = recorder();
    paintPickerLoupe(canvas, patchAt(64, 64, 30, 30, 0), { width: 64, height: 64, x: 30, y: 30 }, 1, DEFAULT_CANVAS_INK);
    expect(cells.get('0,0')).toBe('rgb(204,204,204)');
    expect(cells.get('1,0')).toBe('rgb(255,255,255)');
  });

  it('reads RGB from the hex it sits under', () => {
    expect(rgbReadout('#336699')).toBe('51, 102, 153');
  });
});
