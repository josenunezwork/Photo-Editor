import { describe, expect, it } from 'vitest';
import { SceneSamMemo } from './sceneModelWorkerAdapter';

const W = 1536, H = 1024;
function blob(seed: number): Uint8Array {
  const alpha = new Uint8Array(W * H);
  const cx = 300 + (seed * 17) % 900, cy = 250 + (seed * 11) % 500;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - cx) ** 2 + 1.4 * (y - cy) ** 2 < 180 ** 2) alpha[y * W + x] = 255;
  return alpha;
}
/** Bytes of the distinct ArrayBuffers the memo's packed masks keep alive. */
function pinnedBytes(memo: SceneSamMemo): number {
  const seen = new Set<ArrayBufferLike>();
  const entries = (memo as unknown as { entries: Map<string, { masks: readonly { packed: Uint8Array }[] }> }).entries;
  for (const entry of entries.values()) for (const mask of entry.masks) seen.add(mask.packed.buffer);
  let total = 0;
  for (const buffer of seen) total += buffer.byteLength;
  return total;
}

describe('SceneSamMemo byte budget against really pinned bytes', () => {
  it('3,000 full-size answers stay inside maxBytes of real memory', () => {
    const memo = new SceneSamMemo();
    for (let i = 0; i < 3000; i++) {
      memo.set(SceneSamMemo.key('b'.repeat(64), W, H, 'text', `part ${i}`),
        [Object.freeze({ alpha: blob(i), width: W, height: H, score: 0.9, scoreKind: 'detector-confidence' as const })]);
    }
    expect(memo.retainedBytes).toBeLessThanOrEqual(memo.maxBytes);
    expect(pinnedBytes(memo)).toBeLessThanOrEqual(memo.maxBytes);
  }, 120_000);
});
