import { describe, expect, it } from 'vitest';

import { closerMarkOffMain, setAreaMaskWorkerFactoryForTests, type AreaMaskWorkerLike } from './areaMaskWorkerClient';
import { refineTappedThingOnFullPhoto } from './tappedThingEdge';

function makePhoto(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const p = (y * width + x) * 4;
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('refineTappedThingOnFullPhoto', () => {
  it('opens enclosed wall holes trapped inside a leafy outline without punching interior leaves', () => {
    const w = 240, h = 240;
    const wall = [212, 208, 198] as const;
    const leaf = [42, 86, 36] as const;
    const inLeaf = (x: number, y: number) => {
      const d = Math.hypot(x - 120, y - 120);
      if (d > 70) return false;
      // Three enclosed wall holes between leaves.
      if (Math.hypot(x - 98, y - 102) < 12) return false;
      if (Math.hypot(x - 142, y - 108) < 12) return false;
      if (Math.hypot(x - 118, y - 142) < 12) return false;
      return true;
    };
    const photo = makePhoto(w, h, (x, y) => (inLeaf(x, y) ? leaf : wall));
    // Coarse outline seals all three wall holes inside the leafy silhouette.
    const coarse = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      if (Math.hypot(x - 120, y - 120) <= 72) coarse[y * w + x] = 1;
    }
    const out = refineTappedThingOnFullPhoto(coarse, photo, { point: { x: 120, y: 120 }, isPerson: false });
    // Center of each trapped wall hole is opened; solid leaf stays kept.
    expect(out[102 * w + 98]).toBeLessThan(0.15);
    expect(out[108 * w + 142]).toBeLessThan(0.15);
    expect(out[142 * w + 118]).toBeLessThan(0.15);
    expect(out[120 * w + 120]).toBeGreaterThan(0.95);
    expect(out[80 * w + 120]).toBeGreaterThan(0.95);
  });

  it('follows a thin high-contrast cord leaving the body without leaking into the backdrop', () => {
    const w = 240, h = 200;
    const wall = [220, 215, 205] as const;
    const body = [195, 145, 35] as const;
    const cord = [28, 28, 30] as const;
    const photo = makePhoto(w, h, (x, y) => {
      if (x >= 130 && x <= 190 && y >= 65 && y <= 135) return body;
      // Thin 4px black cord exiting the left side of the body to x=55.
      if (x >= 55 && x < 130 && Math.abs(y - 100) <= 2) return cord;
      return wall;
    });
    const coarse = new Float32Array(w * h);
    for (let y = 65; y <= 135; y += 1) for (let x = 130; x <= 190; x += 1) coarse[y * w + x] = 1;
    const out = refineTappedThingOnFullPhoto(coarse, photo, { point: { x: 160, y: 100 }, isPerson: false });
    // Cord midpoint is picked up; wall beside it stays clear.
    expect(out[100 * w + 90]).toBeGreaterThan(0.8);
    expect(out[100 * w + 65]).toBeGreaterThan(0.8);
    expect(out[80 * w + 90]).toBeLessThan(0.05);
    expect(out[120 * w + 90]).toBeLessThan(0.05);
  });

  it('trims a peripheral horizon strip attached to the outer edge', () => {
    const w = 220, h = 220;
    const sky = [218, 224, 232] as const;
    const sea = [132, 152, 164] as const;
    const head = [78, 48, 38] as const;
    const photo = makePhoto(w, h, (x, y) => {
      if (Math.hypot(x - 110, y - 110) <= 44) return head;
      return y >= 102 && y <= 122 ? sea : sky;
    });
    const coarse = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const inHead = Math.hypot(x - 110, y - 110) <= 44;
      const inStrip = y >= 104 && y <= 120 && x >= 150 && x <= 174;
      if (inHead || inStrip) coarse[y * w + x] = 1;
    }
    const out = refineTappedThingOnFullPhoto(coarse, photo, { point: { x: 110, y: 110 }, isPerson: true });
    expect(out[112 * w + 165]).toBeLessThan(0.15);
    expect(out[110 * w + 110]).toBeGreaterThan(0.95);
  });

  it('falls back with intact pixels when closerMarkOffMain worker detaches and fails', async () => {
    const w = 160, h = 160;
    const wall = [212, 208, 198] as const;
    const leaf = [42, 86, 36] as const;
    const makeSource = () => makePhoto(w, h, (x, y) => (Math.hypot(x - 80, y - 80) <= 50 && Math.hypot(x - 42, y - 80) >= 9 ? leaf : wall));
    const coarse = new Float32Array(w * h);
    const alpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      if (Math.hypot(x - 80, y - 80) <= 50) { coarse[y * w + x] = 1; alpha[y * w + x] = 255; }
    }
    const failingWorker: AreaMaskWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(_message, transfer) {
        // Simulate real Worker postMessage transferring (detaching) the pixel buffer before erroring.
        for (const buf of transfer) if (buf instanceof ArrayBuffer) structuredClone(buf, { transfer: [buf] });
        queueMicrotask(() => failingWorker.onerror?.(new Event('error') as ErrorEvent));
      },
      terminate() {},
    };
    setAreaMaskWorkerFactoryForTests(() => failingWorker);
    try {
      let calls = 0;
      const out = await closerMarkOffMain(() => {
        calls += 1;
        return { docWidth: w, docHeight: h, mark: coarse, outline: { alpha, width: w, height: h }, photo: makeSource(), point: { x: 80, y: 80 }, isPerson: false };
      });
      expect(calls).toBe(2);
      expect(out).not.toBeNull();
      // The enclosed wall hole at (42, 80) must be opened by the main-thread fallback, proving pixels were intact.
      expect(out![80 * w + 42]).toBeLessThan(0.15);
      expect(out![80 * w + 80]).toBeGreaterThan(0.95);
    } finally {
      setAreaMaskWorkerFactoryForTests(null);
    }
  });
});
