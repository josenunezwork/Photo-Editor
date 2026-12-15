import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';

// A reconstruction with no photo: a 1536x1536 studio frame, one product, and three base flecks the matte keeps
// (0.004-0.021% of the product, 5-14 px below it in the matte), the shape that held a bottle photo as `detached-ink-islands`.
const S = 1536;
// 600x700 = 420,000 px, bottom row y = 1079.
const PRODUCT = { x: 468, y: 380, w: 600, h: 700 } as const;
const FLECKS = [
  // The plain-background cutout gives product and fleck a one-pixel soft rim, so a fleck drawn 7 px below is 5 px apart
  // in the matte (the gap the photo measured).
  { x: 560, y: 1087, w: 4, h: 4 }, // 16 px = 0.0038%, 5 px below in the matte
  { x: 760, y: 1090, w: 6, h: 6 }, // 36 px = 0.0086%, 10 px below
  { x: 960, y: 1094, w: 9, h: 10 }, // 90 px = 0.0214%, 14 px below
] as const;
// 1.71% of the product (7,200 px), top-left corner: the release badge shape.
const BADGE = { x: 40, y: 40, w: 90, h: 80 } as const;
const BACKDROP = [248, 248, 248] as const;
const INK = [60, 60, 60] as const;

type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
const inside = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

async function studio(flecks: boolean, badge = false): Promise<LocalMethodSource> {
  const rgba = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const ink = (flecks && FLECKS.some(f => inside(f, x, y))) || (badge && inside(BADGE, x, y));
    rgba.set(ink ? [...INK, 255] : inside(PRODUCT, x, y) ? [76, 108, 142, 255] : [...BACKDROP, 255], (y * S + x) * 4);
  }
  const pixelDigest = await sha256Bytes(rgba);
  return {
    width: S, height: S, rgba, identity: `specks-${flecks}-${badge}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    markEvidence: { width: S, height: S, pixelDigest, setLearnedLogos: true },
  };
}

// The white studio Look of `methodLocalRunner.smallBadge.test.ts` (keeps logos).
async function look() {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 600, height: 600, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits, maxEnlargement: 1.25,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}

describe('detached outline specks on a one-product Look', () => {
  it('base flecks the matte kept are dropped: written with the fleck-free placement and pixels', async () => {
    const method = await look();
    const plain = await runLocalMethod(method, await studio(false));
    expect(plain.status).toBe('checks-passed');
    expect(plain.receipt.specksDropped).toBeUndefined();
    const run = await runLocalMethod(method, await studio(true));
    console.info(`specks run: status=${run.status} failures=${JSON.stringify(run.receipt.failures)} specksDropped=${run.receipt.specksDropped} bounds=${JSON.stringify(run.receipt.measurements?.sourceBounds)}`);
    expect(run.receipt.failures).toEqual([]);
    expect(run.status).toBe('checks-passed');
    // The cut-out itself already leaves the smallest fleck out; the receipt counts the two dropped at framing.
    expect(run.receipt.specksDropped).toBe(2);
    expect(run.receipt.measurements?.sourceBounds).toEqual(plain.receipt.measurements?.sourceBounds);
    if (run.status !== 'checks-passed' || plain.status !== 'checks-passed') return;
    expect(run.candidate.transform).toEqual(plain.candidate.transform);
    expect(await sha256Bytes(run.candidate.preview.rgba)).toBe(await sha256Bytes(plain.candidate.preview.rgba));
  }, 120_000);

  it('a corner badge on a keep Look is never dropped: still held, no specks recorded', async () => {
    const run = await runLocalMethod(await look(), await studio(true, true));
    expect(run.status).toBe('needs-check');
    expect(run.receipt.specksDropped).toBeUndefined();
    expect(run.receipt.failures).toEqual(['detached-ink-islands']);
  }, 120_000);

  it('a two-piece route (admitted pair matte) is untouched', async () => {
    const source = await studio(true);
    const alpha = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      if (inside(PRODUCT, x, y) || FLECKS.some(f => inside(f, x, y))) alpha[y * S + x] = 255;
    }
    const run = await runLocalMethod(await look(), {
      ...source, evidence: { width: S, height: S, pixelDigest: await sha256Bytes(source.rgba), alpha, confidence: 0.99, route: 'sam31-text' },
    });
    expect(run.receipt.specksDropped).toBeUndefined();
    // The flecks still widen the bounds on this route: the box reaches the lowest fleck's bottom row (y = 1103).
    expect(run.receipt.measurements?.sourceBounds.y).toBe(PRODUCT.y);
    expect(run.receipt.measurements?.sourceBounds.height).toBe(1104 - PRODUCT.y);
  }, 120_000);
});
