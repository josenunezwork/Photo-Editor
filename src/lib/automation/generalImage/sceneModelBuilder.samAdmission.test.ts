import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneRawSegmentMask } from './sceneModelTypes';

const width = 160, height = 120;
const rect = (x: number, y: number, w: number, h: number) => {
  const alpha = new Uint8Array(width * height);
  for (let yy = y; yy < y + h; yy++) alpha.fill(255, yy * width + x, yy * width + x + w);
  return alpha;
};
const norm = (x: number, y: number, w: number, h: number) => ({
  left: Math.round(x / width * 10000), top: Math.round(y / height * 10000),
  right: Math.round((x + w) / width * 10000), bottom: Math.round((y + h) / height * 10000),
});
const mask = (alpha: Uint8Array, score: number, scoreKind: SceneRawSegmentMask['scoreKind'] = 'detector-confidence'): SceneRawSegmentMask =>
  ({ alpha, width, height, score, scoreKind });
const covered = (alpha: Uint8Array | null | undefined, target: Uint8Array) => {
  let inside = 0, total = 0;
  for (let i = 0; i < target.length; i++) if (target[i]) { total++; if ((alpha?.[i] ?? 0) >= 128) inside++; }
  return inside / total;
};
// A detector mask is what these tests refuse; the classical stroke finder can still ground a near box on its own.
const viaDetector = (s: ReturnType<typeof scene>, id: string) => s.getPart(id)?.provenance === 'tier1-sam';
const area = (alpha: Uint8Array | null | undefined) => { let n = 0; for (const v of alpha ?? []) if (v >= 128) n++; return n; };

const plug = rect(60, 50, 20, 14);
const cable = rect(20, 56, 40, 3);

function scene(text: Record<string, readonly SceneRawSegmentMask[]>, box: readonly SceneRawSegmentMask[] = []) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(plug[i] || cable[i] ? [236, 236, 230, 255] : [92, 58, 34, 255], i * 4);
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'sam-admission',
    tools: { segmentText: async noun => text[noun] ?? [], segmentBox: async () => box },
  })!;
}

describe('0.55-0.79 detector admission', () => {
  const near = norm(56, 46, 28, 22);

  it('resolves a 0.68 plug that sits inside the near box', async () => {
    const s = scene({ plug: [mask(plug, 0.68)] });
    const result = await s.groundPartQuery('p', { kind: 'find', noun: 'plug', count: 'one', near });
    expect(result.status).toBe('resolved');
    expect(viaDetector(s, 'p')).toBe(true);
  });

  it.each([
    ['no near box', undefined, plug, 0.68],
    ['a mask mostly outside the near box', norm(56, 46, 28, 22), rect(70, 20, 40, 40), 0.68],
    ['a score below 0.55', norm(56, 46, 28, 22), plug, 0.4],
  ])('still refuses an uncorroborated or too-weak mask: %s', async (_label, box, alpha, score) => {
    const s = scene({ plug: [mask(alpha, score)] });
    await s.groundPartQuery('p', { kind: 'find', noun: 'plug', count: 'one', ...(box ? { near: box } : {}) });
    expect(viaDetector(s, 'p')).toBe(false);
  });

  it('ranks every box candidate by IoU and score instead of taking the first', async () => {
    const target = rect(60, 40, 30, 30);
    const spill = rect(40, 20, 80, 80);
    const elsewhere = rect(0, 0, 30, 30);
    const s = scene({ widget: [mask(spill, 0.9)] }, [mask(elsewhere, 0.95, 'predicted-iou'), mask(target, 0.85, 'predicted-iou')]);
    const result = await s.groundPartQuery('w', { kind: 'find', noun: 'widget', count: 'one', near: norm(60, 40, 30, 30) });
    expect(result.status).toBe('resolved');
    const alpha = s.getPart('w')?.mask.resolveWorkingMask();
    expect(covered(alpha, target)).toBe(1);
    expect(area(alpha), 'the box-seeded target, not the spilling text mask').toBeLessThan(area(spill) / 2);
  });
});

describe('a compound target with partial evidence', () => {
  const near = norm(10, 40, 80, 30);

  it('unions a strong cable with a 0.72 plug inside the near box', async () => {
    const s = scene({ 'white charging cable': [mask(cable, 0.89)], 'USB plug': [mask(plug, 0.72)] });
    const result = await s.groundPartQuery('c', { kind: 'find', noun: 'white charging cable and USB plug', count: 'all', near });
    expect(result.status).toBe('resolved');
    expect(viaDetector(s, 'c')).toBe(true);
    const alpha = s.getPart('c')?.mask.resolveWorkingMask();
    expect(covered(alpha, cable)).toBe(1);
    expect(covered(alpha, plug)).toBe(1);
  });

  it('grounds the found clause inside a scope when the other clause finds nothing', async () => {
    const s = scene({ 'white charging cable': [mask(cable, 0.89)] });
    const result = await s.groundPartQuery('c', { kind: 'find', noun: 'white charging cable and USB plug', count: 'all', near });
    expect(result.status).toBe('resolved');
    expect(viaDetector(s, 'c')).toBe(true);
    expect(covered(s.getPart('c')?.mask.resolveWorkingMask(), cable)).toBe(1);
  });

  it('stays missing without a scope when one clause finds nothing', async () => {
    const s = scene({ 'white charging cable': [mask(cable, 0.89)] });
    await s.groundPartQuery('c', { kind: 'find', noun: 'white charging cable and USB plug', count: 'all' });
    expect(viaDetector(s, 'c')).toBe(false);
  });

  it('does not admit a 0.72 plug outside the near box', async () => {
    const s = scene({ 'white charging cable': [mask(cable, 0.89)], 'USB plug': [mask(rect(120, 90, 20, 14), 0.72)] });
    await s.groundPartQuery('c', { kind: 'find', noun: 'white charging cable and USB plug', count: 'all', near });
    expect(covered(s.getPart('c')?.mask.resolveWorkingMask(), rect(120, 90, 20, 14))).toBe(0);
  });
});
