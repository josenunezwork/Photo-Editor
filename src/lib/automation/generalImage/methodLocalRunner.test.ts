import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import * as framing from './methodLocalFraming';
import * as renderer from './methodLocalPixels';

export async function whiteMethod() {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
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
export function product(width = 200, height = 160): LocalMethodSource {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const subject = x >= width * 0.3 && x < width * 0.7 && y >= height * 0.2 && y < height * 0.8;
    rgba.set([80, 100, 120, subject ? 255 : 0], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

function clippedProduct() {
  const source = product();
  for (let y = 36; y < 124; y++) {
    for (let x = 0; x < 130; x++) source.rgba.set([80, 100, 120, 255], (y * source.width + x) * 4);
  }
  return source;
}

describe('local frozen method execution', () => {
  it('refuses a source-clipped bag by default and keeps its cut edge flush when opted in', async () => {
    const method = await whiteMethod();
    const source = clippedProduct();
    expect((await runLocalMethod(method, source)).receipt.failures).toEqual(['cropped-at-source-frame']);
    Object.assign(method.artifact.helpers.find(h => h.op === 'frame-subject')!, { edgeClipped: 'anchor-flush' });
    const result = await runLocalMethod(method, source);
    expect(result).toMatchObject({ status: 'checks-passed', candidate: { transform: { placedBox: { left: 0, right: 108 } } } });
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
    const { preview, transform } = result.candidate;
    expect(transform.translateX).toBe(0);
    expect(preview.rgba[(60 * preview.width) * 4]).toBe(80);
  });
  it('fails anchored position and fill checks even when the preview matches a misplaced, undersized plan', async () => {
    const method = await whiteMethod();
    Object.assign(method.artifact.helpers.find(h => h.op === 'frame-subject')!, { edgeClipped: 'anchor-flush' });
    const plan = framing.planLocalMethodLayout;
    const spy = vi.spyOn(framing, 'planLocalMethodLayout').mockImplementation((box, source, canvas, margin, clipped) => {
      const intended = plan(box, source, canvas, margin, clipped);
      if (!intended) throw new Error('Expected an anchored plan');
      const scale = intended.scale * 0.8, left = 9, top = (canvas.height - box.height * scale) / 2;
      return { ...intended, scale, translateX: left - box.x * scale, translateY: top - box.y * scale,
        placedBox: { left, top, right: left + box.width * scale, bottom: top + box.height * scale } };
    });
    try {
      const result = await runLocalMethod(method, clippedProduct());
      expect(result.status).toBe('needs-check');
      expect(result).toHaveProperty('draft.preview.rgba');
      expect(result.receipt.failures).toEqual(['subject-position:outside-method-threshold', 'subject-fill:outside-method-threshold']);
    } finally { spy.mockRestore(); }
  });
  it('returns a stable internal-error receipt when execution throws', async () => {
    const error = new TypeError('private implementation detail');
    const render = vi.spyOn(renderer, 'renderLocalBackground').mockRejectedValueOnce(error);
    const report = vi.fn();
    try {
      const result = await runLocalMethod(await whiteMethod(), product(), {}, report);
      expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['internal-method-error'] } });
      expect(result).not.toHaveProperty('draft');
      expect(JSON.stringify(result.receipt)).not.toContain(error.message);
      expect(report).toHaveBeenCalledExactlyOnceWith(error);
    } finally { render.mockRestore(); }
  });
  it('derives new geometry per source, preserves original pixels and returns editable structure', async () => {
    const method = await whiteMethod();
    const source = product(), original = source.rgba.slice();
    const a = await runLocalMethod(method, source), b = await runLocalMethod(method, product(400, 240));
    expect(a.status).toBe('checks-passed'); expect(b.status).toBe('checks-passed');
    if (a.status !== 'checks-passed' || b.status !== 'checks-passed') return;
    expect(a.candidate.transform.scale).not.toBe(b.candidate.transform.scale);
    expect(a.candidate.source.rgba).toEqual(original); expect(source.rgba).toEqual(original);
    expect(a.candidate.source.rgba).not.toBe(source.rgba);
    expect(a.candidate).toMatchObject({ background: [255, 255, 255], effects: [], width: 120, height: 120 });
    expect(a.candidate.mask).toHaveLength(source.width * source.height);
    expect(a.receipt.pixelDigest).not.toBe(b.receipt.pixelDigest);
  });
  it('returns only a needs-check receipt for source-bound multi-product refusal', async () => {
    const source = product();
    source.evidence = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba), refusalReason: 'more-than-one-product' };
    const result = await runLocalMethod(await whiteMethod(), source);
    expect(result).toMatchObject({ status: 'needs-check' });
    expect(result.receipt.failures).toContain('more-than-one-product');
    expect(result).not.toHaveProperty('candidate');
    expect(result).not.toHaveProperty('draft');
    expect(result.receipt.checks.every(c => c.status === 'unavailable')).toBe(true);
  });
  it('keeps protected refusals and split clipped mattes out of anchor-flush', async () => {
    const method = await whiteMethod();
    Object.assign(method.artifact.helpers.find(h => h.op === 'frame-subject')!, { edgeClipped: 'anchor-flush' });
    const source = product();
    for (let y = 36; y < 124; y++) for (let x = 0; x < 35; x++) source.rgba[(y * source.width + x) * 4 + 3] = 255;
    expect((await runLocalMethod(method, source)).receipt.failures).toEqual(['more-than-one-product']);
    for (const refusalReason of ['person-or-animal', 'more-than-one-product']) {
      source.evidence = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba), refusalReason };
      expect((await runLocalMethod(method, source)).receipt.failures).toEqual([refusalReason]);
    }
  });
  it('refuses unknown helpers and embedded export before any work can escape', async () => {
    const method = await whiteMethod(); method.artifact.recipe.steps = [{ type: 'export', export: { format: 'png', fileSuffix: 'candidate' } }] as unknown as typeof method.artifact.recipe.steps;
    expect((await runLocalMethod(method, product())).status).toBe('needs-check');
    const changed = await whiteMethod(); changed.artifact.helpers[0]!.digest = '0'.repeat(64);
    expect((await runLocalMethod(changed, product())).status).toBe('needs-check');
  });
  it('retains tone as effect nodes toward a frozen comparable reference', async () => {
    const method = await whiteMethod();
    const raw = method as unknown as Record<string, unknown>;
    const artifact = raw.artifact as Record<string, unknown>;
    artifact.referenceProfileDigest = 'a'.repeat(64);
    artifact.targetProfile = { ...method.artifact.targetProfile, tone: { mode: 'reference', evidence: 'same-product', linearRgb: [0.4, 0.4, 0.4], luminance: 0.2 } };
    method.artifact.helpers.push({ ...await localMethodIdentity('reference-tone'), profileDigest: 'a'.repeat(64), evidence: 'same-product', maximumEv: 1 } as unknown as typeof method.artifact.helpers[number]);
    const source = product(); for (let i = 0; i < source.rgba.length; i += 4) { source.rgba[i] = 100; source.rgba[i + 1] = 100; source.rgba[i + 2] = 100; } source.toneEvidence = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba), kind: 'same-product', profileDigest: 'a'.repeat(64) };
    const result = await runLocalMethod(method, source);
    expect(result.status).toBe('checks-passed');
    if (result.status === 'checks-passed') {
      expect(result.candidate.effects.map(e => e.type)).toContain('exposure');
      expect(result.candidate.source.rgba).toEqual(source.rgba);
    }
    expect((await runLocalMethod(method, product())).status).toBe('needs-check');
  });
});

it('snapshots the source before yielding and refuses stale evidence and resource overruns', async () => {
  const method = await whiteMethod(), source = product(), original = source.rgba.slice();
  const pending = runLocalMethod(method, source); source.rgba.fill(0);
  const result = await pending;
  expect(result.status).toBe('checks-passed');
  if (result.status === 'checks-passed') expect(result.candidate.source.rgba).toEqual(original);
  const stale = product(); stale.evidence = { width: stale.width, height: stale.height, pixelDigest: 'f'.repeat(64), alpha: new Uint8Array(stale.width * stale.height), confidence: 1 };
  expect((await runLocalMethod(method, stale)).receipt.failures).toContain('stale-subject-evidence');
  (method.artifact.limits as { memoryBytes: number }).memoryBytes = 1;
  expect((await runLocalMethod(method, product())).receipt.failures).toContain('source-resource-limit');
});

it('does not pass pale glass and a faint rectangular remnant as a qualified product', async () => {
  const source = product(200, 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) {
    const inside = x >= 60 && x < 140 && y >= 40 && y < 160;
    const faintBase = x >= 45 && x < 155 && y >= 155 && y < 170;
    source.rgba.set(inside ? [244, 246, 248, 255] : faintBase ? [248, 248, 248, 255] : [255, 255, 255, 255], (y * 200 + x) * 4);
  }
  const result = await runLocalMethod(await whiteMethod(), source);
  expect(result.status).toBe('needs-check'); expect(result).not.toHaveProperty('candidate');
});

it('retains a detached draft when a required output check fails', async () => {
  const method = await whiteMethod(); method.artifact.targetProfile.height = 119;
  const fillCheck = method.artifact.checks.find(check => check.metric === 'subject-fill')!;
  (fillCheck as { tolerance: number }).tolerance = 0;
  const result = await runLocalMethod(method, product());
  expect(result.status).toBe('needs-check'); expect(result).not.toHaveProperty('candidate');
  expect(result).toHaveProperty('draft.preview.rgba');
  expect(result.receipt.checks).toContainEqual(expect.objectContaining({ metric: 'subject-fill', required: true, status: 'fail' }));
});

it('binds supplied subject evidence to geometry as well as exact pixel bytes', async () => {
  const source = product();
  source.evidence = { width: source.height, height: source.width, pixelDigest: await sha256Bytes(source.rgba), alpha: new Uint8Array(source.width * source.height).fill(255), confidence: 1 };
  expect((await runLocalMethod(await whiteMethod(), source)).receipt.failures).toContain('stale-subject-evidence');
});
