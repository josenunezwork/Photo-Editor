import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  DEFAULT_DECOY_OPTIONS, decoyLoss, photoBootstrap, pickByDecoys, planDecoyWindows, plantDecoy, refuseHeldOut,
} from './decoySelfTest';

/** A flat grey synthetic photo with a dark planted square and a busy striped strip on the right. */
function scene() {
  const width = 200, height = 120;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const stripe = x >= 170 ? ((x >> 1) % 2 ? 230 : 20) : 128 + ((x * 7 + y * 13) % 5) - 2;
      data[i] = data[i + 1] = data[i + 2] = stripe;
      data[i + 3] = 255;
    }
  }
  const roi = { x: 20, y: 20, width: 24, height: 24 };
  const alpha = new Uint8Array(roi.width * roi.height);
  const band = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const inner = x >= 4 && x < 20 && y >= 4 && y < 20;
      if (inner) {
        alpha[y * roi.width + x] = 255;
        const i = ((roi.y + y) * width + roi.x + x) * 4;
        data[i] = 20; data[i + 1] = 30; data[i + 2] = 200;
      } else {
        band[y * roi.width + x] = 255;
      }
    }
  }
  const before: Raster = { width, height, data };
  const matte: ResolvedMatte = { roi, alpha, band, reliable: true };
  return { before, matte };
}

describe('decoy self-test', () => {
  it('plans windows off the matte, the edge and the busy strip, and plants the mark on clean pixels', () => {
    const { before, matte } = scene();
    const windows = planDecoyWindows(before, matte);
    expect(windows.length).toBe(DEFAULT_DECOY_OPTIONS.maxDecoys);
    for (const window of windows) {
      const x = matte.roi.x + window.dx, y = matte.roi.y + window.dy;
      expect(x + matte.roi.width + DEFAULT_DECOY_OPTIONS.clearance).toBeLessThanOrEqual(170);
      expect(x).toBeGreaterThanOrEqual(DEFAULT_DECOY_OPTIONS.clearance);
      expect(y + matte.roi.height + DEFAULT_DECOY_OPTIONS.clearance).toBeLessThanOrEqual(before.height);
    }
    const decoy = plantDecoy(before, matte, windows[0]!)!;
    expect(decoy.inkPixels).toBe(16 * 16);
    expect(decoy.matte.roi).toEqual({ ...matte.roi, x: matte.roi.x + windows[0]!.dx, y: matte.roi.y + windows[0]!.dy });
    // The untouched clean photo scores 0 on the planted pixels; the decoy itself scores the mark's contrast.
    expect(decoyLoss(before, before, decoy.ink)).toBe(0);
    expect(decoyLoss(before, decoy.marked, decoy.ink)).toBeGreaterThan(50);
  });

  it('finds no window when the whole photo is busy', () => {
    const { before, matte } = scene();
    const busy = new Uint8Array(before.data);
    for (let i = 0; i < busy.length; i += 4) {
      const x = (i / 4) % before.width;
      const inside = (i / 4) >= matte.roi.y * before.width && (i / 4) < (matte.roi.y + matte.roi.height) * before.width
        && x >= matte.roi.x && x < matte.roi.x + matte.roi.width;
      if (!inside) busy[i] = busy[i + 1] = busy[i + 2] = (x >> 1) % 2 ? 230 : 20;
    }
    expect(planDecoyWindows({ ...before, data: busy }, matte)).toEqual([]);
  });

  it('picks the decoy winner only past the margin and falls back to main otherwise', () => {
    const decoys = [
      { dx: 0, dy: 0, inkPixels: 20, losses: { a: 10, b: 4 } },
      { dx: 0, dy: 0, inkPixels: 20, losses: { a: 12, b: 6 } },
    ];
    expect(pickByDecoys({ mainChoice: 'a', decoys }, ['a', 'b'], 1)).toMatchObject({ choice: 'b', reason: 'decoy-winner' });
    expect(pickByDecoys({ mainChoice: 'a', decoys }, ['a', 'b'], 7)).toMatchObject({ choice: 'a', reason: 'under-margin' });
    expect(pickByDecoys({ mainChoice: 'a', decoys: decoys.slice(0, 1) }, ['a', 'b'], 0)).toMatchObject({ choice: 'a', reason: 'too-few-decoys' });
    expect(pickByDecoys({ mainChoice: 'c', decoys }, ['a', 'b', 'c'], 0)).toMatchObject({ choice: 'c', reason: 'main-not-scored' });
    expect(pickByDecoys({ mainChoice: null, decoys }, ['a', 'b'], 0)).toMatchObject({ choice: null, reason: 'no-main' });
  });

  it('bootstraps by photo and refuses held-out paths', () => {
    const [low, high] = photoBootstrap([{ photo: 'p', delta: -1 }, { photo: 'q', delta: -1 }, { photo: 'r', delta: -1 }], 200);
    expect([low, high]).toEqual([-1, -1]);
    expect(() => refuseHeldOut('/tmp/heldout/bank')).toThrow('held-out');
    expect(() => refuseHeldOut('relative/bank')).toThrow('absolute');
  });
});
