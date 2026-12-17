import { describe, expect, it } from 'vitest';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { resolveMethodSubject } from './methodLocalSam';

async function whiteMethod(edgeClipped?: 'anchor-flush') {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1, ...(edgeClipped ? { edgeClipped } : {}) },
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

/** A rounded box at full alpha, its outline `left/top/right/bottom` px inside the frame, transparent elsewhere. */
function cutout(width: number, height: number, radius: number, inset: { left?: number; top?: number; right?: number; bottom?: number } = {}): LocalMethodSource {
  const { left = 0, top = 0, right = 0, bottom = 0 } = inset;
  const x0 = left, x1 = width - 1 - right, y0 = top, y1 = height - 1 - bottom;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const dx = Math.max(x0 + radius - x, 0, x - (x1 - radius)), dy = Math.max(y0 + radius - y, 0, y - (y1 - radius));
    const isIn = x >= x0 && x <= x1 && y >= y0 && y <= y1 && dx * dx + dy * dy <= radius * radius;
    rgba.set([80, 100, 120, isIn ? 255 : 0], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

describe('runLocalMethod on a cut-out trimmed to its own outline', () => {
  it('frames a trimmed flat-sided cut-out as a whole product with the Look margin', async () => {
    const result = await runLocalMethod(await whiteMethod(), cutout(120, 160, 30));
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
    expect(result.receipt.subject).toMatchObject({ route: 'source-alpha', reason: null, trimmedCutout: true });
    // 160 px tall into 120 with a 0.1 margin: 12 px of white above and below, 72 px wide centred across.
    expect(result.candidate.transform.placedBox).toMatchObject({ top: expect.closeTo(12, 6), bottom: 108, left: expect.closeTo(24, 6), right: 96 });
  });

  it('does not anchor a trimmed cut-out flush on an anchor-flush Look', async () => {
    const result = await runLocalMethod(await whiteMethod('anchor-flush'), cutout(120, 160, 30));
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
    expect(result.candidate.transform.placedBox).toMatchObject({ top: expect.closeTo(12, 6), bottom: 108, left: expect.closeTo(24, 6), right: 96 });
  });

  it('still refuses a cut-out the camera cut on one edge', async () => {
    const result = await runLocalMethod(await whiteMethod(), cutout(120, 160, 12, { left: 20, right: 20, top: 20 }));
    expect(result.receipt.failures).toEqual(['cropped-at-source-frame']);
  });
});

describe('runLocalMethod on a trimmed cut-out through the project path (review round 1, F1)', () => {
  it('frames it when the subject evidence comes from resolveMethodSubject', async () => {
    const method = await whiteMethod();
    const source = cutout(120, 160, 30);
    const { evidence } = await resolveMethodSubject(method.artifact as never, source);
    expect(evidence.refusalReason).toBeUndefined();
    const result = await runLocalMethod(method, { ...source, evidence });
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
    expect(result.receipt.subject).toMatchObject({ route: 'source-alpha', reason: null, trimmedCutout: true });
    expect(result.candidate.transform.placedBox).toMatchObject({ top: expect.closeTo(12, 6), bottom: 108, left: expect.closeTo(24, 6), right: 96 });
  });
});
