import { afterEach, describe, expect, it, vi } from 'vitest';
import * as localSubject from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';
import { hash } from './identity';
import { createPrepareMarkGuard } from './prepareMarkGuard';

function productWithOutlinedArtwork(separateClusters: boolean) {
  const width = 320, height = 280;
  const data = new Uint8Array(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
      data.set(rgb, (row * width + col) * 4);
    }
  }
  paint(30, 45, 260, 190, [132, 145, 172, 255]);
  for (let glyph = 0; glyph < 8; glyph++) {
    const x = 48 + 14 * glyph + (glyph < 4 ? 0 : separateClusters ? 85 : 5);
    paint(x, 178, 12, 11, [24, 24, 24, 255]);
    paint(x + 3, 180, 6, 7, [255, 255, 255, 255]);
  }
  return encodeRgba8Png({ width, height, data });
}

it('does not join widely separated packaging details into an outlined caption', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(true))).resolves.toEqual([]);
});

it('holds an actual outlined caption even when every glyph is inside the product', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(false))).resolves.toMatchObject([{
    stage: 'qc', reason: 'overlay-text', evidence: { kinds: ['outlined-caption'] },
  }]);
});

const studioSize = 256;

// A gentle vertical studio sweep, so cleaned corners are judged against the backdrop they sit on.
function sweepAt(y: number): readonly [number, number, number] {
  const value = 248 + Math.round(6 * y / (studioSize - 1));
  return [value, value, Math.min(255, value + 1)];
}

interface StudioOptions {
  readonly badge?: 'large' | 'small';
  readonly leg?: boolean;
  readonly secondLine?: boolean;
  readonly diagonal?: boolean;
}

function studioPhoto(variant: number, options: StudioOptions = {}) {
  const width = studioSize, height = studioSize;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const [r, g, b] = sweepAt(y);
    for (let x = 0; x < width; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  }
  const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...rgb, 255], (y * width + x) * 4);
  };
  paint(88 - variant * 16, 35 + variant * 12, 80 + variant * 32, 150 - variant * 24, [36, 70, 115]);
  if (options.leg) {
    // A pale grey leg joined to the product that reaches 3 px into the badge.
    paint(150, 168, 66, 8, [210, 212, 215]);
    paint(205, 168, 11, 60, [210, 212, 215]);
  }
  if (options.badge === 'large') {
    paint(199, 225, 42, 16, [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(203 + 7 * glyph, 230, 3, 6, [250, 250, 250]);
  }
  const smallLine = (y: number) => {
    paint(212, y, 34, 10, [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(215 + 6 * glyph, y + 2, 2, 6, [250, 250, 250]);
  };
  if (options.badge === 'small') smallLine(244);
  if (options.secondLine) smallLine(226);
  if (options.diagonal) {
    for (let glyph = 0; glyph < 7; glyph++) paint(30 + 27 * glyph, 187 - 23 * glyph, 3, 18, [215, 25, 30]);
  }
  return { width, height, data };
}

async function learnedGuard(badge: 'large' | 'small') {
  const guard = createPrepareMarkGuard(4);
  const set = [0, 1, 2].map(variant => encodeRgba8Png(studioPhoto(variant, { badge }))).concat(encodeRgba8Png(studioPhoto(0)));
  await guard.learn((async function* () { yield* set; })());
  return guard;
}

function decoded(bytes: Uint8Array) {
  const result = decodeSource(bytes);
  if (!result.ok) throw new Error(result.reason);
  return result.source;
}

describe('cleanSource', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cleans an isolated learned corner badge on a studio sweep without writing outside the mask', async () => {
    const exclusion = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const guard = await learnedGuard('large');
    const original = studioPhoto(1, { badge: 'large' });
    const result = await guard.cleanSource(encodeRgba8Png(original));
    expect(exclusion.mock.calls.length).toBeGreaterThan(0);
    expect(result.bytes).not.toBeNull();
    expect(result.cleanedSha256).toBe(hash(result.bytes!));
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
      evidence: { guardOutcome: 'applied', cleanedSha256: result.cleanedSha256, maskedPixels: expect.any(Number), boxes: expect.any(Array) },
    });
    expect(result.findings).toEqual([result.finding]);
    const cleaned = decoded(result.bytes!);
    let cornerError = 0, outside = 0;
    for (let y = 225; y < 241; y++) for (let x = 199; x < 241; x++) {
      const at = (y * studioSize + x) * 4, sweep = sweepAt(y);
      for (let channel = 0; channel < 3; channel++) cornerError = Math.max(cornerError, Math.abs(cleaned.rgba[at + channel]! - sweep[channel]!));
    }
    for (let i = 0; i < studioSize * studioSize; i++) {
      if (result.grownMask![i]) continue;
      for (let channel = 0; channel < 4; channel++) if (cleaned.rgba[i * 4 + channel] !== original.data[i * 4 + channel]) outside++;
    }
    expect(cornerError).toBeLessThanOrEqual(2);
    expect(outside).toBe(0);
    await expect(guard.inspect(result.bytes!)).resolves.toEqual([]);
    await guard.close();
  });

  it('refuses a badge that touches a pale grey product leg and leaves the leg untouched', async () => {
    const exclusion = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const guard = await learnedGuard('large');
    const result = await guard.cleanSource(encodeRgba8Png(studioPhoto(0, { badge: 'large', leg: true })));
    expect(exclusion.mock.calls.length).toBeGreaterThan(0);
    expect(result.bytes).toBeNull();
    expect(result.cleanedSha256).toBeNull();
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-present', blocking: true,
      evidence: expect.objectContaining({ guardOutcome: 'capability-mask-touched-product' }),
    });
    expect(result.findings).toEqual([result.finding]);
    await guard.close();
  });

  it('holds when a second mark line outside the learned box is still there after cleaning', async () => {
    const guard = await learnedGuard('small');
    const result = await guard.cleanSource(encodeRgba8Png(studioPhoto(0, { badge: 'small', secondLine: true })));
    expect(result.bytes).toBeNull();
    expect(result.cleanedSha256).toBeNull();
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-present', blocking: true,
      evidence: expect.objectContaining({ guardOutcome: 'residual-after-clean' }),
    });
    await guard.close();
  });

  it('never cleans a photo that carries overlay text, with or without a corner badge', async () => {
    const guard = await learnedGuard('large');
    for (const options of [{ diagonal: true }, { diagonal: true, badge: 'large' as const }]) {
      const result = await guard.cleanSource(encodeRgba8Png(studioPhoto(0, options)));
      expect(result.bytes).toBeNull();
      expect(result.cleanedSha256).toBeNull();
      expect(result.findings).toContainEqual(expect.objectContaining({
        stage: 'qc', reason: 'overlay-text', blocking: true,
        evidence: expect.objectContaining({ kinds: expect.arrayContaining(['diagonal-stamp']) }),
      }));
      expect(result.findings.every(finding => finding.blocking)).toBe(true);
    }
    await guard.close();
  });

  it('leaves a photo without marks alone', async () => {
    const guard = await learnedGuard('large');
    await expect(guard.cleanSource(encodeRgba8Png(studioPhoto(2)))).resolves.toEqual({
      bytes: null, cleanedSha256: null, finding: null, findings: [],
    });
    await guard.close();
  });
});
