import * as pngDecoder from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { bytesToBase64 } from './pixels';
import { srgbToLinearChannel } from '@/lib/color/color';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { buildLocalMethodMarkEvidence, encodeReplacementMarkPng, learnBrandMarks } from './methodBrandMarks';
import { finishLocalMethodReview, measureLocalProjectReferenceTone, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import {
  assessCapabilitySubjectMatte,
  CAPABILITY_SUBJECT_ROUTE,
  clearMarkFromAlpha,
  decodeReplacementMarkSpec,
  localMethodWorkingSource,
  type ValidatedLocalMethodMark,
} from './methodLocalSubject';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import { CAPABILITY_VERDICT_REASONS } from './capability/capabilityProtocol';
import {
  SAMPLE_MEASUREMENT_CAPABILITY,
  SAMPLE_VERDICT_CAPABILITY,
} from './capability/capabilityTestFixtures';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';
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
  it('aligns a wide product to its approved baseline without changing the scale or source', async () => {
    const method = await whiteMethod();
    const source = product(200, 100);
    const before = source.rgba.slice();
    const measure = vi.spyOn(framing, 'measureProductContactY');
    try {
      const centre = await runLocalMethod(method, source);
      expect(measure).toHaveBeenCalledTimes(0);
      const aligned = await runLocalMethod(method, source, {}, undefined, { baseline: 0.85 });
      expect(measure).toHaveBeenCalledTimes(1);
      expect(centre.status).toBe('checks-passed');
      expect(aligned).toMatchObject({ status: 'checks-passed', candidate: { transform: { mode: 'groundline', placedBox: { bottom: 102 } } },
        receipt: { baseline: { status: 'aligned', requested: 0.85, actual: expect.closeTo(0.85, 10) } } });
      if (centre.status !== 'checks-passed' || aligned.status !== 'checks-passed') throw new Error(aligned.receipt.failures.join(', '));
      expect(aligned.candidate.transform.scale).toBe(centre.candidate.transform.scale);
      expect(aligned.candidate.transform.placedBox.top).toBeGreaterThanOrEqual(12);
      expect(aligned.candidate.mask).toEqual(centre.candidate.mask);
      expect(aligned.receipt.checks.find(check => check.metric === 'source-preservation')?.value).toBe(0);
      expect(source.rgba).toEqual(before);
    } finally { measure.mockRestore(); }
  });

  it('replays the approved position at full size and preserves the product interior at both sizes', async () => {
    const method = await whiteMethod();
    Object.assign(method.artifact.targetProfile, { width: 720, height: 720, shadow: 'remove' });
    Object.assign(method.artifact.helpers.find(h => h.op === 'shadow')!, { preserve: false });
    const source = product(1440, 640);
    const options = { baseline: 0.89 };
    const review = await runLocalMethod(method, source, {}, undefined, options, 'review');
    const direct = await runLocalMethod(method, source, {}, undefined, options);
    if (review.status !== 'review-draft' || direct.status !== 'checks-passed') throw new Error(JSON.stringify([review.receipt.failures, direct.receipt.failures]));
    expect(review.receipt.baseline).toMatchObject({ status: 'aligned', actual: expect.closeTo(0.89, 10), sourceContactY: 512 });
    const full = await finishLocalMethodReview(review.candidate, review.receipt, method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2], {});
    if (full.status !== 'checks-passed') throw new Error(full.receipt.failures.join(', '));
    expect(full.receipt.baseline).toEqual(review.receipt.baseline);
    expect(full.receipt.outputPixelDigest).toBe(direct.receipt.outputPixelDigest);
    for (const candidate of [review.candidate, full.candidate]) {
      const { width, height, rgba } = candidate.preview;
      const bottom = Math.floor(height * 0.89);
      for (let y = bottom - 100; y < bottom - 2; y++) {
        for (let x = 120; x < width - 120; x++) {
          const offset = (y * width + x) * 4;
          if (rgba[offset] !== 80 || rgba[offset + 1] !== 100 || rgba[offset + 2] !== 120 || rgba[offset + 3] !== 255) {
            throw new Error(`Product pixel differs at ${x}, ${y} on ${width} × ${height}.`);
          }
        }
      }
    }
  });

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
    const optedIn = await runLocalMethod(method, source, {}, undefined, { baseline: 0.85 });
    expect(optedIn.receipt.baseline).toMatchObject({ status: 'unavailable', reason: 'source-clip' });
    expect(optedIn.receipt.outputPixelDigest).toBe(result.receipt.outputPixelDigest);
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
  it('adds a soft shadow below the contact area with zero changes on subject coverage', async () => {
    const method = await whiteMethod();
    const source = product();
    // A feathered bottom edge must be preserved too.
    for (let x = 60; x < 140; x++) source.rgba[(128 * source.width + x) * 4 + 3] = 80;
    method.artifact.targetProfile.background = '#f2f2f2';
    Object.assign(method.artifact.helpers.find(h => h.op === 'shadow')!, { preserve: false });
    const removed = await runLocalMethod({ ...method, artifact: {
      ...method.artifact, targetProfile: { ...method.artifact.targetProfile, shadow: 'remove' },
    } }, source);
    const added = await runLocalMethod({ ...method, artifact: {
      ...method.artifact, targetProfile: { ...method.artifact.targetProfile, shadow: 'add' },
    } }, source);
    if (removed.status !== 'checks-passed' || added.status !== 'checks-passed') throw new Error(JSON.stringify(added.receipt.failures));
    const { preview, shadowAlpha, transform } = added.candidate;
    expect(shadowAlpha).toHaveLength(preview.width * preview.height);
    let changed = 0;
    for (let i = 0; i < preview.width * preview.height; i++) {
      const p = i * 4, alpha = shadowAlpha![i]!;
      const before = removed.candidate.preview.rgba.subarray(p, p + 4);
      const after = preview.rgba.subarray(p, p + 4);
      if (!alpha) {
        expect(after).toEqual(before);
        continue;
      }
      expect(Math.floor(i / preview.width)).toBeGreaterThanOrEqual(Math.floor(transform.placedBox.bottom) - 3);
      if (after[0] !== before[0]) changed++;
      // Under the feathered edge only the backdrop share darkens; the opaque body is never shaded.
      if (before[0] !== 242) { expect(before[0]).not.toBe(80); expect(after[0]).toBeLessThanOrEqual(before[0]!); continue; }
      expect(srgbToLinearChannel(after[0]! / 255)).toBeCloseTo(srgbToLinearChannel(242 / 255) * (1 - alpha / 255), 2);
    }
    expect(changed).toBeGreaterThan(100);
    expect(added.receipt.checks).toContainEqual(expect.objectContaining({ metric: 'background-evenness', value: 0, status: 'pass' }));
    expect(added.candidate.source.rgba).toEqual(source.rgba);
  });

  it('regenerates the same output-space contact shadow when finishing a small review draft', async () => {
    const method = await whiteMethod();
    Object.assign(method.artifact.targetProfile, { width: 720, height: 720, shadow: 'add' });
    Object.assign(method.artifact.helpers.find(h => h.op === 'shadow')!, { preserve: false });
    const source = product(1000, 900);
    const review = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
    const direct = await runLocalMethod(method, source);
    if (review.status !== 'review-draft' || direct.status !== 'checks-passed') throw new Error(JSON.stringify(review.receipt.failures));
    expect(review.candidate.shadowAlpha).toBeNull();
    const checks = method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2];
    const full = await finishLocalMethodReview(review.candidate, review.receipt, checks, {});
    expect(full.status).toBe('checks-passed');
    if (full.status !== 'checks-passed') throw new Error(JSON.stringify(full.receipt.failures));
    expect(full.candidate.shadowAlpha).not.toBeNull();
    expect(full.candidate.shadowAlpha).toEqual(direct.candidate.shadowAlpha);
    expect(full.receipt.outputPixelDigest).toBe(direct.receipt.outputPixelDigest);
  });

  it('converges mixed subject brightness and cast toward one project photo without newly clipping', async () => {
    const colored = (rgb: readonly [number, number, number]) => {
      const source = product();
      for (let i = 0; i < source.rgba.length; i += 4) source.rgba.set(rgb, i);
      return source;
    };
    const referenceRgb = [139, 138, 137] as const;
    const reference = await measureLocalProjectReferenceTone('reference', colored(referenceRgb));
    expect(reference).not.toBeNull();
    const base = await whiteMethod();
    const method = { ...base, artifact: {
      ...base.artifact, referenceProfileDigest: reference!.profileDigest,
      targetProfile: { ...base.artifact.targetProfile, tone: reference!.tone },
      helpers: [...base.artifact.helpers, { ...await localMethodIdentity('reference-tone'),
        profileDigest: reference!.profileDigest, evidence: 'project-photo', maximumEv: 1 }],
      checks: [...base.artifact.checks, { ...await localMethodIdentity('tone-clipping'),
        scope: 'output', unit: 'fraction', required: true, maximum: 0 }],
    } };
    const distance = (rgb: ArrayLike<number>) => referenceRgb.reduce((sum, channel, c) => sum + Math.abs(rgb[c]! - channel), 0);
    for (const rgb of [[112, 116, 118], [168, 166, 161], referenceRgb] as const) {
      const source = colored(rgb);
      const baseline = source.rgba.slice();
      const result = await runLocalMethod(method, source);
      if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
      const { effects, preview } = result.candidate;
      const center = (60 * preview.width + 60) * 4;
      const corrected = preview.rgba.subarray(center, center + 3);
      expect(distance(corrected)).toBeLessThanOrEqual(3);
      if (rgb !== referenceRgb) {
        expect(distance(corrected)).toBeLessThan(distance(rgb) * 0.15);
        expect(effects.map(effect => effect.type)).toEqual(expect.arrayContaining(['exposure', 'color-temperature']));
      } else expect(effects).toEqual([]);
      expect(result.receipt.checks).toContainEqual(expect.objectContaining({ metric: 'tone-clipping', status: 'pass', value: 0 }));
      expect(result.candidate.source.rgba).toEqual(baseline);
    }
    const coloredReference = await measureLocalProjectReferenceTone('coloured-reference', colored([81, 150, 87]));
    expect(coloredReference?.tone.linearRgb).toBeNull();
    const exposureOnly = { ...method, artifact: {
      ...method.artifact, referenceProfileDigest: coloredReference!.profileDigest,
      targetProfile: { ...method.artifact.targetProfile, tone: coloredReference!.tone },
      helpers: method.artifact.helpers.map(helper => helper.op === 'reference-tone'
        ? { ...helper, profileDigest: coloredReference!.profileDigest } : helper),
    } };
    const withoutNeutral = await runLocalMethod(exposureOnly, colored([112, 116, 118]));
    expect(withoutNeutral).toMatchObject({ status: 'checks-passed', candidate: { effects: [expect.objectContaining({ type: 'exposure' })] } });
    const brightDetail = colored([112, 116, 118]);
    for (let y = 75; y < 80; y++) for (let x = 95; x < 105; x++) brightDetail.rgba.set([245, 245, 245], (y * brightDetail.width + x) * 4);
    expect((await runLocalMethod(method, brightDetail)).receipt.failures).toContain('tone-clipping:outside-method-threshold');
    expect((await runLocalMethod(method, colored([82, 84, 86]))).receipt.failures).toContain('reference-tone-cap-exceeded');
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

function studioProductWithCornerMark(options: {
  width?: number;
  height?: number;
  productBox?: { x: number; y: number; w: number; h: number; rgb?: readonly [number, number, number] };
  secondProductBox?: { x: number; y: number; w: number; h: number };
  withMark?: boolean;
  fullBleedBackdrop?: boolean;
} = {}): LocalMethodSource {
  const width = options.width ?? 240, height = options.height ?? 240;
  const rgba = new Uint8Array(width * height * 4);
  const bg = options.fullBleedBackdrop ? [95, 102, 112, 255] : [255, 255, 255, 255];
  for (let i = 0; i < width * height; i++) rgba.set(bg, i * 4);
  const pb = options.productBox ?? { x: 64, y: 40, w: 112, h: 140 };
  const prgb = options.productBox?.rgb ?? [62, 78, 98];
  for (let y = pb.y; y < pb.y + pb.h; y++) {
    for (let x = pb.x; x < pb.x + pb.w; x++) rgba.set([prgb[0], prgb[1], prgb[2], 255], (y * width + x) * 4);
  }
  if (options.secondProductBox) {
    const b2 = options.secondProductBox;
    for (let y = b2.y; y < b2.y + b2.h; y++) {
      for (let x = b2.x; x < b2.x + b2.w; x++) rgba.set([48, 56, 68, 255], (y * width + x) * 4);
    }
  }
  if (options.withMark !== false) {
    const mx = width - 56, my = height - 22, mw = 48, mh = 16;
    for (let y = my; y < my + mh; y++) {
      for (let x = mx; x < mx + mw; x++) {
        const border = x === mx || x === mx + mw - 1 || y === my || y === my + mh - 1;
        const innerText = y >= my + 5 && y < my + 11 && x >= mx + 8 && x < mx + mw - 8 && ((x - mx) % 6) < 4;
        const rgb = innerText ? [255, 255, 255] : border ? [12, 42, 82] : [20, 88, 156];
        rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, rgba, identity: 'studio', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

describe('product outline logo clearance', () => {

  it('dilates ink and its low-alpha edges without reserving transparent artwork padding', () => {
    const box = { x: 16, y: 18, width: 32, height: 32 };
    const rgba = new Uint8Array(box.width * box.height * 4);
    rgba[(1 * box.width + 1) * 4 + 3] = 1;
    rgba[(30 * box.width + 30) * 4 + 3] = 255;
    const logo = { box, rgba };
    const canvas = { width: 80, height: 80 };
    expect(framing.measureLocalMethodLogoClearance(logo, canvas, (x, y) => x === 20 && y === 19))
      .toEqual({ testedPixels: 98, intersectingPixels: 1 });
    expect(framing.measureLocalMethodLogoClearance(logo, canvas, (x, y) => x === 32 && y === 34))
      .toEqual({ testedPixels: 98, intersectingPixels: 0 });
  });

  it('counts a native frame-edge tap even when the output centre rounds just outside', () => {
    const source = { width: 32, height: 32 };
    const matte = new Uint8Array(source.width * source.height);
    matte[10 * source.width] = 1;
    const box = { x: 25, y: 10, width: 4, height: 1 };
    const logo = { box, rgba: new Uint8Array(16).fill(255) };
    const transform: NonNullable<ReturnType<typeof framing.planLocalMethodLayout>> = {
      canvas: { width: 80, height: 80 }, scale: 1, translateX: 32.500001, translateY: 0,
      mode: 'centre', placedBox: { left: 32.500001, right: 64.500001, top: 0, bottom: 32 },
    };
    expect(framing.measureProjectedLogoClearance(logo, source, matte, transform).intersectingPixels).toBe(1);
  });
});

describe('brand marks, overlay text, enlargement cap, and keep-size policies', () => {
  it('enforces both sides of maxEnlargement (explicit 1.0, 1.25 default, 1.5) and keep-size native framing', async () => {
    const small = studioProductWithCornerMark({ width: 200, height: 200, productBox: { x: 60, y: 60, w: 80, h: 80 }, withMark: false });
    const base = await whiteMethod();
    base.artifact.targetProfile.width = 120;
    base.artifact.targetProfile.height = 120;
    // margin=0.1 on 120x120 requires 96 px limiting edge; 80 -> 96 is 1.2x scale.
    // Omitted maxEnlargement defaults to 1.25x so 1.2x passes; only explicit maxEnlargement: 1 forbids enlargement.
    const passedDefault = await runLocalMethod(base, small);
    expect(passedDefault.status).toBe('checks-passed');
    expect(passedDefault.receipt.derived?.enlargement).toBeCloseTo(1.2, 2);

    const explicit1x = { ...base, artifact: { ...base.artifact, maxEnlargement: 1 } };
    expect((await runLocalMethod(explicit1x, small)).receipt.failures).toEqual(['source-enlargement-required']);

    const upTo115 = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.15 } };
    expect((await runLocalMethod(upTo115, small)).receipt.failures).toEqual(['source-enlargement-required']);

    const upTo125 = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25 } };
    const passed125 = await runLocalMethod(upTo125, small);
    expect(passed125.status).toBe('checks-passed');
    expect(passed125.receipt.derived?.enlargement).toBeCloseTo(1.2, 2);

    // 66 -> 96 is 1.4545x: fails 1.25, passes 1.5.
    const smaller = studioProductWithCornerMark({ width: 200, height: 200, productBox: { x: 67, y: 67, w: 66, h: 66 }, withMark: false });
    expect((await runLocalMethod(upTo125, smaller)).receipt.failures).toEqual(['source-enlargement-required']);
    const upTo150 = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.5 } };
    const passed150 = await runLocalMethod(upTo150, smaller);
    expect(passed150.status).toBe('checks-passed');
    expect(passed150.receipt.derived?.enlargement).toBeCloseTo(96 / 66, 2);

    // Tiny 48 px product in 120x120 needs 2.0x (> 1.5x): refused under needs-check, sharp scale=1 under keep-size (48/96 = 0.50 meets KEEP_SIZE_MIN_FILL).
    const tiny = studioProductWithCornerMark({ width: 120, height: 120, productBox: { x: 36, y: 36, w: 48, h: 48 }, withMark: false });
    expect((await runLocalMethod(upTo150, tiny)).receipt.failures).toEqual(['source-enlargement-required']);
    const keepSize = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };
    const sharp = await runLocalMethod(keepSize, tiny);
    expect(sharp.status).toBe('checks-passed');
    if (sharp.status === 'checks-passed') {
      expect(sharp.candidate.transform.scale).toBe(1);
      expect(sharp.receipt.derived?.enlargement).toBe(1);
      expect(sharp.receipt.derived?.marginAdjusted).toBe(true);
      expect(sharp.receipt.derived?.markAction).toBe('none');
      expect(sharp.receipt.derived?.effectiveMargin).toBeCloseTo((1 - 48 / 120) / 2, 3);
    }

    // Below KEEP_SIZE_MIN_FILL (0.5): 46 px product in 120x120 (margin 0.1 -> space 96; 46/96 = 0.479 < 0.5) is held
    // in the existing "Too small for this size" group (`source-enlargement-required`), even when older look omits keepSizeMinFill.
    const lost = studioProductWithCornerMark({ width: 120, height: 120, productBox: { x: 37, y: 37, w: 46, h: 46 }, withMark: false });
    const lostDefault = await runLocalMethod(keepSize, lost);
    expect(lostDefault.status).toBe('needs-check');
    expect(lostDefault.receipt.failures).toEqual(['source-enlargement-required']);

    // A 320 px locker placed into a 1200x1200 keep-size frame (~0.27 of allotted width) is held, not Ready.
    const locker320 = studioProductWithCornerMark({ width: 320, height: 320, productBox: { x: 24, y: 20, w: 272, h: 280 }, withMark: false });
    const keepSize1200 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1200, height: 1200 },
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };
    const lockerIn1200 = await runLocalMethod(keepSize1200, locker320);
    expect(lockerIn1200.status).toBe('needs-check');
    expect(lockerIn1200.receipt.failures).toEqual(['source-enlargement-required']);

    // Stored `keepSizeMinFill` setting controls the fill floor without changing runner code.
    const relaxedKeepSize = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const, keepSizeMinFill: 0.4 } };
    expect((await runLocalMethod(relaxedKeepSize, lost)).status).toBe('checks-passed');
    const strictKeepSize = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const, keepSizeMinFill: 0.6 } };
    expect((await runLocalMethod(strictKeepSize, tiny)).receipt.failures).toEqual(['source-enlargement-required']);
  });

  it('holds native framing below the stored fill floor before rendering an output', async () => {
    const source = studioProductWithCornerMark({
      width: 1000, height: 1000, productBox: { x: 216, y: 226, w: 546, h: 528 }, withMark: false,
    });
    const base = await whiteMethod();
    const method = { ...base, artifact: { ...base.artifact, whenTooSmall: 'keep-size' as const,
      targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
      helpers: base.artifact.helpers.map(helper => helper.op === 'frame-subject' ? { ...helper, margin: 0.075 } : helper),
    } };
    const relaxed = await runLocalMethod(method, source);
    expect(relaxed).toMatchObject({ status: 'checks-passed', receipt: { derived: { marginAdjusted: true, transform: { scale: 1 } } } });
    const strict = await runLocalMethod({ ...method, artifact: { ...method.artifact, keepSizeMinFill: 0.9 } }, source);
    expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: false } });
    expect(strict).not.toHaveProperty('candidate');
    expect(strict).not.toHaveProperty('draft');
  });

  it('refuses unclipped multi-product studio photos instead of passing two separated items as one', async () => {
    const twoBenches = studioProductWithCornerMark({
      width: 240,
      height: 240,
      productBox: { x: 30, y: 45, w: 180, h: 36 },
      secondProductBox: { x: 30, y: 145, w: 180, h: 36 },
      withMark: false,
    });
    const method = await whiteMethod();
    method.artifact.targetProfile.width = 240;
    method.artifact.targetProfile.height = 240;
    const result = await runLocalMethod(method, twoBenches);
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toEqual(['more-than-one-product']);
  });

  it('handles corner logos under omitted logos (keep default), keep, remove, and replace policies and binds derived notes into planDigest', async () => {
    const s1 = studioProductWithCornerMark({ productBox: { x: 44, y: 24, w: 152, h: 168 } });
    const s2 = studioProductWithCornerMark({ productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] } });
    const s3 = studioProductWithCornerMark({ productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] } });
    const markSet = learnBrandMarks([s1, s2, s3]);
    expect(markSet.templates).toHaveLength(1);

    const method = await whiteMethod();
    method.artifact.targetProfile.width = 240;
    method.artifact.targetProfile.height = 240;
    const markEvidence = await buildLocalMethodMarkEvidence(s1, markSet);
    expect(markEvidence?.mark?.onPlainBackground).toBe(true);

    // 0. A look without `logos` behaves as `keep`: excludes mark from product matte and leaves it in its corner.
    const noLogosMethod = { ...method, artifact: { ...method.artifact, maxEnlargement: 1.25 } };
    expect('logos' in noLogosMethod.artifact).toBe(false);
    const implicitKept = await runLocalMethod(noLogosMethod, { ...s1, markEvidence });
    expect(implicitKept.status).toBe('checks-passed');
    if (implicitKept.status === 'checks-passed') {
      expect(implicitKept.candidate.logo).toBeDefined();
      expect(implicitKept.receipt.derived?.markAction).toBe('kept');
      expect(implicitKept.receipt.derived?.marginAdjusted).toBe(false);
      const badgePixel = (s1.height - 18) * s1.width + (s1.width - 40);
      expect(implicitKept.candidate.mask[badgePixel]).toBe(0);
    }

    // 1. keep: centres product in free area, keeps untouched mark pixels on its own logo layer.
    const keepMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'keep' as const }, maxEnlargement: 1.25 } };
    const kept = await runLocalMethod(keepMethod, { ...s1, markEvidence });
    expect(kept.status).toBe('checks-passed');
    if (kept.status === 'checks-passed') {
      expect(kept.candidate.logo).toBeDefined();
      expect(kept.receipt.derived?.markAction).toBe('kept');
      const mb = kept.candidate.logo!.box;
      // Untouched badge pixel in preview matches original source pixel bit-for-bit.
      const checkX = s1.width - 56 + 4, checkY = s1.height - 22 + 4;
      const pIdx = (checkY * 240 + checkX) * 4;
      expect(Array.from(kept.candidate.preview.rgba.slice(pIdx, pIdx + 4))).toEqual(Array.from(s1.rgba.slice(pIdx, pIdx + 4)));
      expect(mb.x + mb.width).toBeGreaterThanOrEqual(checkX);
    }

    // 2. remove: fills plain-background mark with target background and emits no logo layer; refuses when no mark was learned/found.
    const removeMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'remove' as const }, maxEnlargement: 1.25 } };
    const removed = await runLocalMethod(removeMethod, { ...s1, markEvidence });
    expect(removed.status).toBe('checks-passed');
    if (removed.status === 'checks-passed') {
      expect(removed.candidate.logo).toBeUndefined();
      expect(removed.receipt.derived?.markAction).toBe('removed');
      expect(removed.receipt.planDigest).not.toBe(kept.receipt.planDigest);
      const checkX = s1.width - 56 + 4, checkY = s1.height - 22 + 4;
      const pIdx = (checkY * 240 + checkX) * 4;
      expect(Array.from(removed.candidate.preview.rgba.slice(pIdx, pIdx + 4))).toEqual([255, 255, 255, 255]);
    }

    // Corner ink touching the product with NO learned mark: keep leaves as-is with markAction='none'; remove holds as logo-uncertain.
    const touchingUnlearned = studioProductWithCornerMark({ productBox: { x: 40, y: 30, w: 152, h: 192 }, withMark: true });
    const keptUnlearned = await runLocalMethod(noLogosMethod, touchingUnlearned);
    expect(keptUnlearned.status).toBe('checks-passed');
    if (keptUnlearned.status === 'checks-passed') {
      expect(keptUnlearned.candidate.logo).toBeUndefined();
      expect(keptUnlearned.receipt.derived?.markAction).toBe('none');
    }
    const removeUnlearned = await runLocalMethod(removeMethod, touchingUnlearned);
    expect(removeUnlearned.status).toBe('needs-check');
    expect(removeUnlearned.receipt.failures).toEqual(['logo-uncertain']);

    // Detached corner ink with NO learned mark still triggers more-than-one-product even under logos: 'remove'.
    const detachedUnlearned = await runLocalMethod(removeMethod, s1);
    expect(detachedUnlearned.status).toBe('needs-check');
    expect(detachedUnlearned.receipt.failures).toEqual(['more-than-one-product']);

    // 3. replace: removes old mark and places supplied PNG mark as an editable logo layer.
    const shopRgba = new Uint8Array(40 * 16 * 4);
    for (let i = 0; i < 40 * 16; i++) shopRgba.set([24, 48, 96, 255], i * 4);
    const shopMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: shopRgba, corner: 'bottom-left', size: 0.2, inset: 0.025 });
    const replaceMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'replace' as const, mark: shopMark }, maxEnlargement: 1.25 } };
    const replaced = await runLocalMethod(replaceMethod, { ...s1, markEvidence });
    expect(replaced.status).toBe('checks-passed');
    if (replaced.status === 'checks-passed') {
      expect(replaced.candidate.logo?.box.x).toBe(6);
      expect(replaced.receipt.derived?.markAction).toBe('replaced');
    }

    const matte = new Uint8Array(40 * 16 * 4).fill(255);
    for (let y = 2; y < 14; y++) for (let x = 2; x < 38; x++) matte.set([12, 65, 126, 255], (y * 40 + x) * 4);
    const surfaceMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: matte, placement: 'surface-quad' });
    const surfaceLook = { ...replaceMethod, artifact: { ...replaceMethod.artifact, logos: { policy: 'replace' as const, mark: surfaceMark } } };
    const surface = await runLocalMethod(surfaceLook, { ...s1, markEvidence });
    expect(surface.status).toBe('checks-passed');
    if (surface.status === 'checks-passed') {
      expect(surface.candidate.logo?.box).toEqual(markEvidence!.mark!.box);
      expect(surface.candidate.logo?.rgba.some((value, index) => index % 4 === 3 && value > 128)).toBe(true);
      expect(surface.receipt.derived?.markAction).toBe('replaced');
    }
    const square = new Uint8Array(20 * 20 * 4);
    for (let y = 1; y < 19; y++) for (let x = 1; x < 19; x++) square.set([12, 65, 126, 255], (y * 20 + x) * 4);
    const squareMark = await encodeReplacementMarkPng({ width: 20, height: 20, rgba: square, placement: 'surface-quad' });
    const incompatibleLook = { ...surfaceLook, artifact: { ...surfaceLook.artifact, logos: { policy: 'replace' as const, mark: squareMark } } };
    const incompatible = await runLocalMethod(incompatibleLook, { ...s1, markEvidence });
    expect(incompatible.status).toBe('needs-check');
    expect(incompatible.receipt.failures).toEqual(['logo-aspect-mismatch']);

    const whiteRgba = new Uint8Array(40 * 16 * 4);
    for (let i = 0; i < 40 * 16; i++) whiteRgba.set([255, 255, 255, 255], i * 4);
    const invisibleMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: whiteRgba, corner: 'bottom-right', size: 0.2 });
    const invisibleMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'replace' as const, mark: invisibleMark }, maxEnlargement: 1.25 } };
    const invisible = await runLocalMethod(invisibleMethod, { ...s1, markEvidence });
    expect(invisible).toMatchObject({ status: 'checks-passed', receipt: {
      failures: [], replacementLogoVisibility: { lowContrastFraction: 1 },
    }, candidate: { logo: expect.any(Object) } });

    // 4. collision: when target canvas is too small for the kept mark to leave room without >25% squeeze, refuses mark-overlap.
    const tinyTarget = { ...keepMethod, artifact: { ...keepMethod.artifact, targetProfile: { ...keepMethod.artifact.targetProfile, width: 110, height: 80 } } };
    expect((await runLocalMethod(tinyTarget, { ...s1, markEvidence })).receipt.failures).toEqual(['mark-overlap']);
  });

  it.each([
    { background: '#ffffff', icon: [40, 60, 80, 255], wordmark: [245, 246, 247, 255] },
    { background: '#181818', icon: [210, 220, 230, 150], wordmark: [35, 35, 35, 150] },
  ])('advises when a replacement icon reads but its wordmark disappears on $background paper', async ({ background, icon, wordmark }) => {
    const photo = studioProductWithCornerMark({ productBox: { x: 44, y: 24, w: 152, h: 168 } });
    const set = learnBrandMarks([photo,
      studioProductWithCornerMark({ productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] } }),
      studioProductWithCornerMark({ productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] } }),
    ]);
    const source = { ...photo, markEvidence: await buildLocalMethodMarkEvidence(photo, set) };
    const method = await whiteMethod();
    Object.assign(method.artifact.targetProfile, { width: 240, height: 240, background });
    const width = 48, height = 16;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 3; y < 13; y++) for (let x = 2; x < 46; x++) {
      if (x < 13) rgba.set(icon, (y * width + x) * 4);
      else if (x >= 18 && x % 6 < 4) rgba.set(wordmark, (y * width + x) * 4);
    }
    const mark = await encodeReplacementMarkPng({ width, height, rgba, corner: 'bottom-left', size: 0.2, inset: 0.025 });
    const result = await runLocalMethod({ ...method, artifact: {
      ...method.artifact, logos: { policy: 'replace', mark }, maxEnlargement: 1.25,
    } }, source);
    expect(result).toMatchObject({ status: 'checks-passed', receipt: {
      failures: [], derived: { markAction: 'replaced' }, replacementLogoVisibility: { lowContrastFraction: 20 / 31 },
    } });
  });

  it('fits a verified corner logo to a smaller frame and holds a frame that cannot retain it', async () => {
    const source = studioProductWithCornerMark();
    const second = studioProductWithCornerMark({ productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] } });
    const third = studioProductWithCornerMark({ productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] } });
    const marks = learnBrandMarks([source, second, third]);
    const markEvidence = await buildLocalMethodMarkEvidence(source, marks);
    const mark = markEvidence?.mark;
    expect(mark?.onPlainBackground).toBe(true);
    if (!mark) throw new Error('Expected a verified fixture logo');

    const base = await whiteMethod();
    const target = { width: 100, height: 100 };
    Object.assign(base.artifact.targetProfile, target);
    const result = await runLocalMethod(base, { ...source, markEvidence });
    expect(result.status).toBe('checks-passed');
    if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
    const { candidate, receipt } = result;
    const logo = candidate.logo!;
    const scale = target.width / source.width;
    expect(logo.width).toBe(Math.round(mark.box.width * scale));
    expect(logo.height).toBe(Math.round(mark.box.height * scale));
    expect(target.width - logo.box.x - logo.width).toBe(Math.round((source.width - mark.box.x - mark.box.width) * scale));
    expect(target.height - logo.box.y - logo.height).toBe(Math.round((source.height - mark.box.y - mark.box.height) * scale));
    expect(framing.overlapsMarkClearance(candidate.transform.placedBox, logo.box, target)).toBe(false);
    expect(receipt.derived?.markAction).toBe('kept');
    expect(receipt.checks.every(check => check.status === 'pass')).toBe(true);

    Object.assign(base.artifact.targetProfile, { width: 44, height: 44 });
    expect((await runLocalMethod(base, { ...source, markEvidence })).receipt.failures).toEqual(['mark-overlap']);
  });

  it('validates template correlation and explained ink fail-closed and refuses both high- and low-confidence overlay text on every run', async () => {
    const s1 = studioProductWithCornerMark({ productBox: { x: 44, y: 24, w: 152, h: 168 } });
    const s2 = studioProductWithCornerMark({ productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] } });
    const s3 = studioProductWithCornerMark({ productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] } });
    const markSet = learnBrandMarks([s1, s2, s3]);
    const validEvidence = (await buildLocalMethodMarkEvidence(s1, markSet))!;
    const tmpl = markSet.templates[0]!;
    const digest = await sha256Bytes(s1.rgba);
    const method = await whiteMethod();
    method.artifact.targetProfile.width = 240;
    method.artifact.targetProfile.height = 240;
    const removeMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'remove' as const }, maxEnlargement: 1.25 } };

    // Stale pixelDigest
    expect((await runLocalMethod(removeMethod, { ...s1, markEvidence: { width: s1.width, height: s1.height, pixelDigest: '0'.repeat(64) } })).receipt.failures)
      .toEqual(['stale-mark-evidence']);

    // Out-of-bounds or missing-template mark evidence
    const ink = new Uint8Array(20 * 10).fill(255);
    expect((await runLocalMethod(removeMethod, {
      ...s1,
      markEvidence: {
        width: s1.width,
        height: s1.height,
        pixelDigest: digest,
        mark: {
          template: 't',
          corner: 'bottom-right',
          templateBox: { x: 230, y: 220, width: 20, height: 10 },
          templatePatchRgba: tmpl.patchRgba,
          templatePatchInk: tmpl.patchInk,
          box: { x: 230, y: 220, width: 20, height: 10 },
          ink,
          onPlainBackground: true,
          confidence: 0.9,
        },
      },
    })).receipt.failures).toEqual(['invalid-mark-evidence']);

    // Non-matching corner pixels (product without mark, claiming template match) -> rejected by template correlation floor!
    const markless = studioProductWithCornerMark({ withMark: false });
    const marklessDigest = await sha256Bytes(markless.rgba);
    expect((await runLocalMethod(removeMethod, {
      ...markless,
      markEvidence: { ...validEvidence, pixelDigest: marklessDigest },
    })).receipt.failures).toEqual(['invalid-mark-evidence']);

    // Tampered ink trying to erase pixels outside the template's verified strokes + 2-px fringe -> invalid-mark-evidence!
    const expandedBox = { x: s1.width - 70, y: s1.height - 30, width: 62, height: 24 };
    expect((await runLocalMethod(removeMethod, {
      ...s1,
      markEvidence: {
        ...validEvidence,
        mark: { ...validEvidence.mark!, box: expandedBox, ink: new Uint8Array(expandedBox.width * expandedBox.height).fill(255) },
      },
    })).receipt.failures).toEqual(['invalid-mark-evidence']);

    // Forged onPlainBackground: true over a non-plain dark backdrop is caught on source.rgba and never masked!
    const dark = studioProductWithCornerMark({ fullBleedBackdrop: true });
    const darkDigest = await sha256Bytes(dark.rgba);
    const forged = await runLocalMethod(removeMethod, {
      ...dark,
      markEvidence: {
        width: dark.width,
        height: dark.height,
        pixelDigest: darkDigest,
        mark: { ...validEvidence.mark!, onPlainBackground: true },
      },
    });
    expect(forged.status).toBe('needs-check');
    expect(forged.receipt.failures).toEqual(['mark-not-on-plain-background']);

    // Synthetic screw inside a gapped logo's box -> mark is NOT cleared and normal checks refuse more-than-one-product.
    function gappedMarkPhoto(px: number, py: number, pw: number, ph: number, prgb: readonly [number, number, number], extra?: 'screw' | 'leg'): LocalMethodSource {
      const w = 320, h = 320, rgba = new Uint8Array(w * h * 4).fill(255);
      const paint = (x0: number, y0: number, bw: number, bh: number, rgb: readonly [number, number, number]) => {
        for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) rgba.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
      };
      paint(px, py, pw, ph, prgb);
      paint(232, 286, 84, 14, [28, 64, 124]);
      paint(257, 311, 34, 5, [70, 78, 92]);
      if (extra === 'screw') paint(234, 309, 10, 6, [48, 52, 58]);
      if (extra === 'leg') paint(212, 240, 28, 75, prgb); // leg enters templateBox (232..315, 286..315)
      return { width: w, height: h, rgba, identity: 'gapped', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    }
    const gappedSet = learnBrandMarks([
      gappedMarkPhoto(70, 36, 130, 210, [105, 118, 132]),
      gappedMarkPhoto(86, 46, 124, 204, [133, 118, 132]),
      gappedMarkPhoto(102, 56, 118, 198, [161, 118, 132]),
    ]);
    const method320 = { ...method, artifact: { ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: 320, height: 320 }, maxEnlargement: 1.25 } };
    const screwPhoto = gappedMarkPhoto(84, 40, 120, 190, [95, 110, 126], 'screw');
    const screwEv = await buildLocalMethodMarkEvidence(screwPhoto, gappedSet);
    const screwRun = await runLocalMethod(method320, { ...screwPhoto, markEvidence: screwEv });
    expect(screwRun.status).toBe('needs-check');
    expect(screwRun.receipt.failures).toEqual(['more-than-one-product']);

    const legPhoto = gappedMarkPhoto(84, 40, 140, 210, [48, 82, 118], 'leg');
    const legEv = await buildLocalMethodMarkEvidence(legPhoto, gappedSet);
    const legRun = await runLocalMethod(method320, { ...legPhoto, markEvidence: legEv });
    expect(legRun.status).toBe('needs-check');
    expect(legRun.receipt.failures).toEqual(['mark-not-on-plain-background']);

    // High- AND low-confidence overlay text both refuse, even when `logos` and `markEvidence` are omitted!
    const clean = studioProductWithCornerMark({ productBox: { x: 24, y: 24, w: 192, h: 192 }, withMark: false });
    const cleanDigest = await sha256Bytes(clean.rgba);
    expect((await runLocalMethod(method, {
      ...clean,
      markEvidence: { width: clean.width, height: clean.height, pixelDigest: cleanDigest, overlayText: { confidence: 'high' } },
    })).receipt.failures).toEqual(['overlay-text']);
    expect((await runLocalMethod(method, {
      ...clean,
      markEvidence: { width: clean.width, height: clean.height, pixelDigest: cleanDigest, overlayText: { confidence: 'low' } },
    })).receipt.failures).toEqual(['possible-overlay-text']);

    // Direct source pixels with in-bounds red promo script (`mailboxes/02` class) refuse under `keep-size` and `replace` WITHOUT `markEvidence`!
    const inBoundsPromo = studioProductWithCornerMark({ width: 400, height: 400, productBox: { x: 120, y: 50, w: 160, h: 300, rgb: [48, 52, 58] }, withMark: false });
    for (let y = 90; y < 310; y++) for (let x = 132; x < 268; x++) inBoundsPromo.rgba.set([242, 244, 246, 255], (y * 400 + x) * 4);
    for (let k = 0; k < 6; k++) {
      for (let y = 175; y < 179; y++) for (let x = 150 + k * 16; x < 160 + k * 16; x++) inBoundsPromo.rgba.set([210, 80, 82, 255], (y * 400 + x) * 4);
      for (let y = 179; y < 193; y++) for (let x = 150 + k * 16; x < 154 + k * 16; x++) inBoundsPromo.rgba.set([210, 80, 82, 255], (y * 400 + x) * 4);
    }
    const keepSize400 = { ...method, artifact: { ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: 400, height: 400 }, whenTooSmall: 'keep-size' as const } };
    expect((await runLocalMethod(keepSize400, inBoundsPromo)).receipt.failures).toEqual(['possible-overlay-text']);
    const shopRgba = new Uint8Array(40 * 16 * 4);
    for (let i = 0; i < 40 * 16; i++) shopRgba.set([24, 48, 96, 255], i * 4);
    const shopMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: shopRgba, corner: 'bottom-right', size: 0.2 });
    const replace400 = { ...keepSize400, artifact: { ...keepSize400.artifact, logos: { policy: 'replace' as const, mark: shopMark } } };
    expect((await runLocalMethod(replace400, inBoundsPromo)).receipt.failures).toEqual(['possible-overlay-text']);
  });

  it('refuses a product with clipped caption glyph tops at the bottom edge and refuses detached ink islands in the rendered result', async () => {
    // Fixture-shaped test: locker-like product with a row of clipped glyph tops along the bottom frame edge.
    const clippedCaption = studioProductWithCornerMark({
      width: 320,
      height: 320,
      productBox: { x: 82, y: 12, w: 154, h: 294, rgb: [165, 168, 172] },
      withMark: false,
    });
    for (let y = 290; y < 306; y++) {
      for (let x = 82; x < 236; x++) clippedCaption.rgba.set([18, 18, 20, 255], (y * 320 + x) * 4);
    }
    for (let k = 0; k < 10; k++) {
      for (let y = 318; y < 320; y++) {
        for (let x = 36 + k * 19; x < 39 + k * 19; x++) {
          clippedCaption.rgba.set([165, 165, 165, 255], (y * 320 + x) * 4);
        }
      }
    }
    const method = await whiteMethod();
    const native320 = {
      ...method,
      artifact: {
        ...method.artifact,
        targetProfile: { ...method.artifact.targetProfile, width: 320, height: 320 },
        maxEnlargement: 1.25,
      },
    };
    const res = await runLocalMethod(native320, clippedCaption);
    expect(res.status).toBe('needs-check');
    expect(res.receipt.failures).toEqual(['edge-text-or-marks']);

    // Detached ink fragments NOT near a frame edge that still sneak into the rendered result via a supplied matte fail the rendered island check.
    const withStrayDot = studioProductWithCornerMark({
      width: 320,
      height: 320,
      productBox: { x: 82, y: 40, w: 154, h: 200, rgb: [110, 122, 138] },
      withMark: false,
    });
    for (let k = 0; k < 4; k++) {
      for (let y = 258; y < 262; y++) {
        for (let x = 110 + k * 24; x < 115 + k * 24; x++) {
          withStrayDot.rgba.set([90, 90, 90, 255], (y * 320 + x) * 4);
        }
      }
    }
    const strayAlpha = new Uint8Array(320 * 320);
    for (let y = 40; y < 240; y++) for (let x = 82; x < 236; x++) strayAlpha[y * 320 + x] = 255;
    for (let k = 0; k < 4; k++) {
      for (let y = 258; y < 262; y++) {
        for (let x = 110 + k * 24; x < 115 + k * 24; x++) strayAlpha[y * 320 + x] = 255;
      }
    }
    const strayDigest = await sha256Bytes(withStrayDot.rgba);
    const strayRes = await runLocalMethod(native320, {
      ...withStrayDot,
      evidence: { width: 320, height: 320, pixelDigest: strayDigest, alpha: strayAlpha, confidence: 0.99, route: 'admitted-matte' },
    });
    expect(strayRes.status).toBe('needs-check');
    expect(strayRes.receipt.failures).toEqual(['detached-ink-islands']);
  });

  it('exposes derived.markAction not-checked with too-few-photos when fewer than 3 distinct photos were learned', async () => {
    const a = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 48, y: 40, w: 144, h: 160, rgb: [70, 95, 130] }, withMark: false });
    const b = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 64, y: 52, w: 112, h: 140, rgb: [135, 85, 65] }, withMark: false });
    const smallSet = learnBrandMarks([a, b]);
    expect(smallSet.templates).toHaveLength(0);
    expect(smallSet.distinctPhotos).toBe(2);

    const markEvidence = await buildLocalMethodMarkEvidence(a, smallSet);
    expect(markEvidence?.notCheckedReason).toBe('too-few-photos');

    const method = await whiteMethod();
    method.artifact.targetProfile.width = 240;
    method.artifact.targetProfile.height = 240;
    const keepMethod = { ...method, artifact: { ...method.artifact, maxEnlargement: 1.25 } };
    const result = await runLocalMethod(keepMethod, { ...a, markEvidence });
    expect(result.status).toBe('checks-passed');
    if (result.status === 'checks-passed') {
      expect(result.receipt.derived?.markAction).toBe('not-checked');
      expect(result.receipt.derived?.markNotCheckedReason).toBe('too-few-photos');
    }

    // Three copies of the SAME product also yield distinctPhotos = 1 -> not-checked.
    const dupSet = learnBrandMarks([a, a, a]);
    expect(dupSet.distinctPhotos).toBe(1);
    const dupEvidence = await buildLocalMethodMarkEvidence(a, dupSet);
    expect(dupEvidence?.notCheckedReason).toBe('too-few-photos');
  });

  it('refuses neutral-grey text beside the product (above, against base, or bridged by shadow) instead of copying it as studio shadow', async () => {
    const FONT: Record<string, readonly number[]> = {
      ' ': [0, 0, 0, 0, 0, 0, 0],
      A: [14, 17, 17, 31, 17, 17, 17],
      E: [31, 16, 16, 30, 16, 16, 31],
      L: [16, 16, 16, 16, 16, 16, 31],
      N: [17, 25, 21, 19, 17, 17, 17],
      O: [14, 17, 17, 17, 17, 17, 14],
      S: [15, 16, 16, 14, 1, 1, 30],
      W: [17, 17, 17, 21, 21, 27, 17],
    };
    const paintText = (rgba: Uint8Array, w: number, h: number, x0: number, y0: number, text: string, grey: number, scale = 2) => {
      let cx = x0;
      for (const ch of text) {
        const glyph = FONT[ch] ?? FONT[' ']!;
        for (let gy = 0; gy < 7; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            if ((glyph[gy]! & (1 << (4 - gx))) === 0) continue;
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                const px = cx + gx * scale + sx;
                const py = y0 + gy * scale + sy;
                if (px < 0 || py < 0 || px >= w || py >= h) continue;
                rgba.set([grey, grey, grey, 255], (py * w + px) * 4);
              }
            }
          }
        }
        cx += 6 * scale;
      }
    };

    const baseMethod = await whiteMethod();
    const method = {
      ...baseMethod,
      artifact: {
        ...baseMethod.artifact,
        targetProfile: { ...baseMethod.artifact.targetProfile, width: 240, height: 240 },
        maxEnlargement: 1.25,
      },
    };
    for (const placement of ['above', 'base', 'bridged-bottom'] as const) {
      const w = 320, h = 320, bg = placement === 'bridged-bottom' ? 254 : 248;
      const rgba = new Uint8Array(w * h * 4);
      const subjectAlpha = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x, p = i * 4;
          const inProd = x >= 88 && x < 232 && y >= 56 && y < 252;
          if (inProd) {
            rgba.set([76, 108, 142, 255], p);
            subjectAlpha[i] = 255;
          } else {
            const shadowRamp = placement === 'bridged-bottom' && y >= 252 && y <= 284 && x >= 76 && x <= 244
              ? Math.round(10 * Math.max(0, 1 - (y - 252) / 32) * Math.max(0, 1 - Math.abs(x - 160) / 110))
              : 0;
            const v = bg - shadowRamp;
            rgba.set([v, v, v, 255], p);
          }
        }
      }
      // Faint neutral grey on a studio sweep (`255 - 229 = 26`, below single-photo margin-text's >26 floor)
      // so the test specifically exercises the studio-shadow copying path and adjacent-stroke refusal.
      if (placement === 'above') paintText(rgba, w, h, 112, 42, 'SALE NOW', 229, 2);
      else if (placement === 'base') paintText(rgba, w, h, 112, 252, 'SALE NOW', 229, 2);
      else paintText(rgba, w, h, 112, 256, 'SALE NOW', 229, 2);

      const pixelDigest = await sha256Bytes(rgba);
      const photo: LocalMethodSource = {
        width: w, height: h, rgba, identity: `grey-text-${placement}`, revision: '1',
        decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        evidence: { width: w, height: h, pixelDigest, alpha: subjectAlpha, confidence: 0.99, route: 'admitted-matte' },
      };
      const res = await runLocalMethod(method, photo);
      expect(res.status, placement).toBe('needs-check');
      expect(res.receipt.failures, placement).toEqual(['adjacent-text-or-marks']);
    }

    // Also verify without supplied subject evidence (classical cutout on a studio sweep): grey text above, at base,
    // or bridged by shadow must never pass.
    for (const placement of ['above', 'base', 'bridged-bottom'] as const) {
      const w = 320, h = 320;
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        const bgY = Math.round(248 - (y / (h - 1)) * 6);
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4;
          const inProd = x >= 88 && x < 232 && y >= 56 && y < 252;
          if (inProd) {
            rgba.set([76, 108, 142, 255], p);
          } else {
            const shadowRamp = placement === 'bridged-bottom' && y >= 252 && y <= 284 && x >= 76 && x <= 244
              ? Math.round(10 * Math.max(0, 1 - (y - 252) / 32) * Math.max(0, 1 - Math.abs(x - 160) / 110))
              : 0;
            const v = bgY - shadowRamp;
            rgba.set([v, v, v, 255], p);
          }
        }
      }
      if (placement === 'above') paintText(rgba, w, h, 112, 36, 'SALE NOW', 226, 2);
      else if (placement === 'base') paintText(rgba, w, h, 112, 256, 'SALE NOW', 222, 2);
      else paintText(rgba, w, h, 112, 258, 'SALE NOW', 214, 2);
      const resNoEvidence = await runLocalMethod(method, {
        width: w, height: h, rgba, identity: `grey-text-raw-${placement}`, revision: '1',
        decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(resNoEvidence.status, `${placement}-raw`).toBe('needs-check');
    }
  });

  it('holds a remove Look, and the release retry of one, when a corner badge the outline kept is drawn in the frame', async () => {
    const baseMethod = await whiteMethod();
    const look = (background: string, logos?: { policy: 'remove' }) => ({
      ...baseMethod,
      artifact: {
        ...baseMethod.artifact, ...(logos ? { logos } : {}),
        targetProfile: { ...baseMethod.artifact.targetProfile, width: 240, height: 240, background }, maxEnlargement: 1.25,
      },
    });
    // A reconstruction, with no photo: a flat red badge in the bottom-right corner that the outline joined to the
    // product through its foot, as a shadow under both does.
    const w = 320, h = 320;
    const photo = async (badge: boolean, outlined = true): Promise<LocalMethodSource> => {
      const rgba = new Uint8Array(w * h * 4), alpha = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const product = x >= 88 && x < 232 && y >= 56 && y < 252 || x >= 232 && x < 262 && y >= 244 && y < 252;
        const onBadge = x >= 262 && x < 290 && y >= 244 && y < 270;
        rgba.set(onBadge && badge ? [200, 30, 40, 255] : product || onBadge && outlined ? [76, 108, 142, 255] : [248, 248, 248, 255], i * 4);
        if (product || onBadge && outlined) alpha[i] = 255;
      }
      const pixelDigest = await sha256Bytes(rgba);
      return {
        width: w, height: h, rgba, identity: `corner-badge-${badge}-${outlined}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        evidence: { width: w, height: h, pixelDigest, alpha, confidence: 0.99, route: 'admitted-matte' },
        // The set learned a logo, and this photo matches none: the badge is not a learned mark.
        markEvidence: { width: w, height: h, pixelDigest, setLearnedLogos: true },
      };
    };
    const badged = await photo(true), plain = await photo(false);
    for (const background of ['#ffffff', '#009688']) {
      const remove = await runLocalMethod(look(background, { policy: 'remove' }), badged);
      expect(remove.status, background).toBe('needs-check');
      expect(remove.receipt.failures, background).toEqual(['adjacent-text-or-marks']);
      const retry = await runLocalMethod(look(background), badged, {}, undefined, { releaseRetryOfRemoveLook: true });
      expect(retry.status, background).toBe('needs-check');
      expect(retry.receipt.failures, background).toEqual(['adjacent-text-or-marks']);
      // A Look that keeps logos is not checked, and the same shape without the badge passes a remove Look on any backdrop.
      expect((await runLocalMethod(look(background), badged)).status, background).toBe('checks-passed');
      expect((await runLocalMethod(look(background, { policy: 'remove' }), plain)).status, background).toBe('checks-passed');
      // A badge the outline left out is not drawn: a saturated backdrop filling its place is not the badge.
      const leftOut = await runLocalMethod(look(background), await photo(true, false), {}, undefined, { releaseRetryOfRemoveLook: true });
      expect(leftOut.receipt.failures ?? [], background).not.toContain('adjacent-text-or-marks');
    }
  }, 30_000);

  it('refuses photos carrying a set-level repeated non-crimson overlay as overlay-text and never erases it', async () => {
    const baseMethod = await whiteMethod();
    const method = {
      ...baseMethod,
      artifact: {
        ...baseMethod.artifact,
        targetProfile: { ...baseMethod.artifact.targetProfile, width: 240, height: 240 },
        maxEnlargement: 1.5,
      },
    };
    const glyphs: Record<string, readonly string[]> = {
      S: [' ####', '#    ', ' ### ', '    #', '#### '],
      A: ['  #  ', ' # # ', '#####', '#   #', '#   #'],
      L: ['#    ', '#    ', '#    ', '#    ', '#####'],
      E: ['#####', '#    ', '#### ', '#    ', '#####'],
      ' ': ['     ', '     ', '     ', '     ', '     '],
      N: ['#   #', '##  #', '# # #', '#  ##', '#   #'],
      O: [' ### ', '#   #', '#   #', '#   #', ' ### '],
      W: ['#   #', '#   #', '# # #', '## ##', '#   #'],
    };
    const paintBlueStamp = (rgba: Uint8Array, w: number, h: number) => {
      let cx = 64;
      for (const ch of 'SALE NOW') {
        const g = glyphs[ch]!;
        for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 5; gx++) if (g[gy]![gx] === '#') {
          for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
            const x = cx + gx * 4 + dx, y = 170 + gy * 4 + dy;
            if (x >= 0 && x < w && y >= 0 && y < h) rgba.set([20, 68, 210, 255], (y * w + x) * 4);
          }
        }
        cx += 24;
      }
    };
    const makeProd = (v: number): LocalMethodSource => {
      const w = 360, h = 360;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      const fill = (x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
        for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) rgba.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
      };
      if (v === 0) fill(98, 70, 164, 220, [122, 92, 68]);
      else if (v === 1) {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          if (((x - 180) / 105) ** 2 + ((y - 180) / 85) ** 2 <= 1) rgba.set([56, 114, 152, 255], (y * w + x) * 4);
        }
      } else if (v === 2) { fill(65, 125, 230, 115, [72, 126, 84]); fill(150, 65, 60, 65, [48, 86, 56]); }
      else if (v === 3) {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const ny = (y - 70) / 220;
          if (ny >= 0 && ny <= 1 && Math.abs(x - 180) <= 28 + 86 * ny) rgba.set([138, 82, 112, 255], (y * w + x) * 4);
        }
      } else { fill(78, 76, 204, 72, [158, 128, 62]); fill(136, 148, 88, 142, [92, 74, 38]); }
      return { width: w, height: h, rgba, identity: `prod-${v}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    };
    const stamped = [0, 1, 2, 3, 4].map(v => {
      const p = makeProd(v);
      paintBlueStamp(p.rgba, p.width, p.height);
      return p;
    });
    const markSet = learnBrandMarks(stamped);
    expect(markSet.overlayTemplates?.length ?? 0).toBeGreaterThanOrEqual(1);
    const ev0 = await buildLocalMethodMarkEvidence(stamped[0]!, markSet);
    const res = await runLocalMethod(method, { ...stamped[0]!, markEvidence: ev0 });
    expect(res.status).toBe('needs-check');
    expect(res.receipt.failures).toEqual(['overlay-text']);
  });

  it('refuses a photo whose corner-box fitting is joined to the product by a near-white (RGB 240) cable instead of clearing it', async () => {
    const paintBadge = (rgba: Uint8Array, w: number, x0: number, y0: number, bw: number, bh: number) => {
      for (let y = y0; y < y0 + bh; y++) {
        for (let x = x0; x < x0 + bw; x++) {
          const rx = x - x0, ry = y - y0;
          const border = rx < 2 || rx >= bw - 2 || ry < 2 || ry >= bh - 2;
          const letter = ry >= 6 && ry < bh - 6 && ((rx >= 8 && rx < 22) || (rx >= 30 && rx < 44) || (rx >= 52 && rx < 72));
          if (border || letter) rgba.set([28, 64, 124, 255], (y * w + x) * 4);
        }
      }
    };
    const makeCanvas = () => new Uint8Array(320 * 320 * 4).fill(255);
    const fillRect = (rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) rgba.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
    };
    const samples = [0, 1, 2, 3].map(i => {
      const rgba = makeCanvas();
      fillRect(rgba, 320, 48 + i * 16, 36 + i * 12, 130, 196, [44 + i * 32, 74 + i * 18, 126 - i * 16]);
      paintBadge(rgba, 320, 232, 286, 84, 30);
      return { width: 320, height: 320, rgba };
    });
    const markSet = learnBrandMarks(samples);
    expect(markSet.templates).toHaveLength(1);

    const rgba = makeCanvas();
    fillRect(rgba, 320, 84, 40, 136, 210, [40, 52, 68]);
    // Near-white (RGB 240) cable runs continuously from main product to an 8x8 fitting inside the corner mark box.
    for (let t = 0; t <= 56; t++) {
      const cx = Math.round(218 + (t * 22) / 56);
      const cy = Math.round(240 + (t * 54) / 56);
      fillRect(rgba, 320, cx, cy, 4, 4, [240, 240, 240]);
    }
    paintBadge(rgba, 320, 232, 286, 84, 30);
    fillRect(rgba, 320, 234, 290, 8, 8, [28, 64, 124]);

    const source: LocalMethodSource = {
      width: 320, height: 320, rgba, identity: 'faint-cable-fitting', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    };
    const markEvidence = await buildLocalMethodMarkEvidence(source, markSet);
    expect(markEvidence?.mark?.touchesProduct).toBe(true);
    expect(markEvidence?.mark?.onPlainBackground).toBe(false);

    const baseMethod = await whiteMethod();
    for (const policy of ['keep', 'remove'] as const) {
      const method = {
        ...baseMethod,
        artifact: {
          ...baseMethod.artifact,
          targetProfile: { ...baseMethod.artifact.targetProfile, width: 320, height: 320 },
          logos: { policy },
          maxEnlargement: 1.25,
        },
      };
      const res = await runLocalMethod(method, { ...source, markEvidence });
      expect(res.status).toBe('needs-check');
      expect(res.receipt.failures).toEqual(['mark-not-on-plain-background']);
    }
  });

  it('clears only detached pixels inside the cleared mark box without touching outside or connected product pixels', async () => {
    const w = 320, h = 320;
    const alpha = new Uint8Array(w * h);
    // Main product: 100x260 rectangle
    for (let y = 20; y < 280; y++) for (let x = 110; x < 210; x++) alpha[y * w + x] = 255;
    // Detached badge pixels strictly inside mark.box on verified ink: cleared.
    alpha[300 * w + 280] = 250;
    alpha[300 * w + 281] = 250;
    // Detached 1-px antialias pixel within 2 px of verified ink inside mark.box: cleared.
    alpha[295 * w + 280] = 90;
    // Pixel outside mark.box (even 2 px away): must NEVER be cleared!
    alpha[286 * w + 318] = 250;
    alpha[317 * w + 240] = 240;

    const markInk = new Uint8Array(80 * 28);
    for (let ly = 8; ly < 20; ly++) for (let lx = 30; lx < 60; lx++) markInk[ly * 80 + lx] = 255;
    const mark: ValidatedLocalMethodMark = {
      template: 'mark-1-bottom-right',
      corner: 'bottom-right',
      box: { x: 236, y: 288, width: 80, height: 28 },
      ink: markInk,
      onPlainBackground: true,
      hasUnexplainedInk: false,
      fillRgb: [255, 255, 255],
      cleanedRgba: null,
    };
    expect(clearMarkFromAlpha(alpha, w, mark)).toEqual({ ok: true });
    expect(alpha[300 * w + 280]).toBe(0);
    expect(alpha[300 * w + 281]).toBe(0);
    expect(alpha[295 * w + 280]).toBe(0);
    // Pixels outside mark.box are untouched.
    expect(alpha[286 * w + 318]).toBe(250);
    expect(alpha[317 * w + 240]).toBe(240);
  });

  it('holds marketing copy in a plain margin as margin-text distinct from text across the product', async () => {
    const w = 400, h = 400;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    // Product on the right half; row of grey glyph-sized blocks on the left white margin.
    for (let y = 30; y < 370; y++) for (let x = 190; x < 360; x++) rgba.set([92, 96, 102, 255], (y * w + x) * 4);
    for (let k = 0; k < 8; k++) {
      for (let y = 160; y < 170; y++) for (let x = 24 + k * 14; x < 31 + k * 14; x++) {
        rgba.set([135, 135, 135, 255], (y * w + x) * 4);
      }
    }
    const base = await whiteMethod();
    const method400 = { ...base, artifact: { ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width: 400, height: 400 } } };
    const marginRes = await runLocalMethod(method400, {
      width: w, height: h, rgba, identity: 'margin-copy', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    });
    expect(marginRes.status).toBe('needs-check');
    expect(marginRes.receipt.failures).toEqual(['margin-text']);
  });

  it('never drops small admitted product components from bounds or preservation and measures connectivity before clearing mark ink', async () => {
    // 1. 400x400 with a 12x10 right-hand adapter (detached, alpha-12 linked, and alpha-30 linked) under a cleared mark:
    //    bounds and preservation must include the adapter and keep it inside the frame.
    const w = 400, h = 400;
    const samples = [0, 1, 2].map(i => studioProductWithCornerMark({
      width: w, height: h,
      productBox: { x: 48 + i * 16, y: 40 + i * 10, w: 160, h: 240, rgb: [60 + i * 30, 88, 120 - i * 15] },
      withMark: true,
    }));
    const markSet = learnBrandMarks(samples);
    const logoRgba = new Uint8Array(64 * 16 * 4);
    for (let i = 0; i < 64 * 16; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 64, height: 16, rgba: logoRgba, corner: 'bottom-right', size: 0.16, insetX: 0.02, insetY: 0.02,
    });
    const base = await whiteMethod();
    const method400 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: w, height: h, shadow: 'remove' as const },
        helpers: base.artifact.helpers.map(hp =>
          hp.op === 'frame-subject' ? { ...hp, margin: 0.05 }
            : hp.op === 'shadow' ? { ...hp, preserve: false } : hp),
        logos: { policy: 'replace' as const, mark: replacementMark },
        maxEnlargement: 1.5,
      },
    };
    for (const bridgeAlpha of [0, 12, 30]) {
      const marked = studioProductWithCornerMark({
        width: w, height: h,
        productBox: { x: 54, y: 50, w: 176, h: 300, rgb: [72, 87, 110] },
        withMark: true,
      });
      const alpha = new Uint8Array(w * h);
      for (let y = 50; y < 350; y++) for (let x = 54; x < 230; x++) alpha[y * w + x] = 255;
      // 12x10 admitted adapter at x=345..357, y=150..160 (far from bottom-right mark at y=378..394).
      for (let y = 150; y < 160; y++) for (let x = 345; x < 357; x++) {
        marked.rgba.set([72, 87, 110, 255], (y * w + x) * 4);
        alpha[y * w + x] = 255;
      }
      if (bridgeAlpha > 0) {
        for (let x = 230; x < 345; x++) alpha[155 * w + x] = bridgeAlpha;
      }
      const digest = await sha256Bytes(marked.rgba);
      const markEvidence = await buildLocalMethodMarkEvidence(marked, markSet, digest);
      const res = await runLocalMethod(method400, {
        ...marked,
        evidence: { width: w, height: h, pixelDigest: digest, alpha, confidence: 0.99, route: 'sam31-text' },
        markEvidence,
      });
      // Must NOT crop the adapter outside [0, 400] and report Ready!
      expect(res.receipt.measurements?.sourceBounds.width, `bridgeAlpha=${bridgeAlpha}`).toBe(303);
      if (res.status === 'checks-passed') {
        const rightEdge = res.candidate.transform.scale * 357 + res.candidate.transform.translateX;
        expect(rightEdge, `bridgeAlpha=${bridgeAlpha} rightEdge`).toBeLessThanOrEqual(w + 1e-4);
      }
    }

    // 2. clearMarkFromAlpha must never zero a 4x8 accessory sitting outside mark.box (in the old fringe),
    //    and must measure connectivity BEFORE clearing mark.ink so a bridge crossing verified ink is never severed.
    const mw = 320, mh = 320;
    const alpha = new Uint8Array(mw * mh);
    for (let y = 20; y < 280; y++) for (let x = 110; x < 210; x++) alpha[y * mw + x] = 255;
    // 4x8 accessory sitting left of mark.box (x=230..234, y=290..298 when mark.box.x=236): strictly outside mark.box.
    for (let y = 290; y < 298; y++) for (let x = 230; x < 234; x++) alpha[y * mw + x] = 240;
    // Alpha-12 bridge on a separate row (y=302) crossing verified mark.ink (x=240..250, y=292..306) to an endpoint inside mark.box.
    for (let x = 210; x < 258; x++) alpha[302 * mw + x] = 12;
    for (let y = 301; y < 305; y++) for (let x = 254; x < 258; x++) alpha[y * mw + x] = 255;

    const markInk = new Uint8Array(80 * 28);
    // Verified ink band inside mark.box at lx=4..14, ly=4..18 (x=240..250, y=292..306)
    for (let ly = 4; ly < 18; ly++) for (let lx = 4; lx < 14; lx++) markInk[ly * 80 + lx] = 255;
    const mark: ValidatedLocalMethodMark = {
      template: 'mark-1-bottom-right',
      corner: 'bottom-right',
      box: { x: 236, y: 288, width: 80, height: 28 },
      ink: markInk,
      onPlainBackground: true,
      hasUnexplainedInk: false,
      fillRgb: [255, 255, 255],
      cleanedRgba: null,
    };
    clearMarkFromAlpha(alpha, mw, mark, true);
    // Accessory outside mark.box survives untouched.
    expect(alpha[294 * mw + 231]).toBe(240);
    // Bridge endpoint connected across verified ink survives untouched (never severed or deleted).
    expect(alpha[302 * mw + 255]).toBe(255);
  });

  it('sends product matte inside the mark box or crossing mark ink to needs-check (mark-overlap) without zeroing it', async () => {
    const w = 320, h = 320;
    const samples = [0, 1, 2].map(i => studioProductWithCornerMark({
      width: w, height: h,
      productBox: { x: 48 + i * 16, y: 36 + i * 10, w: 120, h: 200, rgb: [56 + i * 28, 84, 122 - i * 18] },
      withMark: true,
    }));
    const markSet = learnBrandMarks(samples);
    const logoRgba = new Uint8Array(64 * 16 * 4);
    for (let i = 0; i < 64 * 16; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 64, height: 16, rgba: logoRgba, corner: 'bottom-right', size: 0.2, insetX: 0.02, insetY: 0.02,
    });
    const base = await whiteMethod();
    const replaceMethod = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: w, height: h },
        helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
        logos: { policy: 'replace' as const, mark: replacementMark },
        maxEnlargement: 1.25,
      },
    };

    // Case A: an admitted matte holds an unexplained 4x4 product patch inside mark.box away from the verified ink.
    const markInk = new Uint8Array(48 * 16);
    for (let ly = 0; ly < 16; ly++) for (let lx = 0; lx < 20; lx++) markInk[ly * 48 + lx] = 255;
    const unitAlpha = new Uint8Array(w * h);
    for (let y = 40; y < 240; y++) for (let x = 60; x < 180; x++) unitAlpha[y * w + x] = 255;
    // Detached 4x4 patch inside mark.box at lx=36..40 (16 px from mark.ink): unexplained by verified ink!
    for (let y = 300; y < 304; y++) for (let x = 300; x < 304; x++) unitAlpha[y * w + x] = 240;
    const unitMark: ValidatedLocalMethodMark = {
      template: 'mark-1-bottom-right',
      corner: 'bottom-right',
      box: { x: 264, y: 298, width: 48, height: 16 },
      ink: markInk,
      onPlainBackground: true,
      hasUnexplainedInk: false,
      fillRgb: [255, 255, 255],
      cleanedRgba: null,
    };
    const unexplainedRes = clearMarkFromAlpha(unitAlpha, w, unitMark, true);
    expect(unexplainedRes).toEqual({ ok: false, reason: 'mark-overlap' });
    // Nothing zeroed when refusing.
    expect(unitAlpha[301 * w + 301]).toBe(240);

    const inPadding = new Uint8Array(w * h);
    for (let y = 40; y < 306; y++) inPadding.fill(255, y * w + 55, y * w + 258);
    for (let y = 301; y < 305; y++) inPadding.fill(255, y * w + 258, y * w + 264);
    const paddingSnapshot = inPadding.slice();
    expect(clearMarkFromAlpha(inPadding, w, unitMark, true)).toEqual({ ok: true });
    expect(inPadding).toEqual(paddingSnapshot);
    // The same part crossing from padding onto the verified ink must still hold.
    inPadding[302 * w + 264] = 12;
    expect(clearMarkFromAlpha(inPadding, w, unitMark, true)).toEqual({ ok: false, reason: 'mark-overlap' });
    expect(inPadding[302 * w + 264]).toBe(12);

    const inEmptyCorner = new Uint8Array(w * h);
    for (let y = 200; y < 305; y++) inEmptyCorner.fill(255, y * w + 295, y * w + 312);
    const inEmptyCornerSnapshot = inEmptyCorner.slice();
    expect(clearMarkFromAlpha(inEmptyCorner, w, unitMark, true)).toEqual({ ok: true });
    expect(inEmptyCorner).toEqual(inEmptyCornerSnapshot);

    // Case B: product matte reaches into mark.box via an alpha-12 bridge crossing the verified ink -> mark-overlap, nothing zeroed.
    const photo = studioProductWithCornerMark({
      width: w, height: h,
      productBox: { x: 60, y: 40, w: 120, h: 200, rgb: [72, 88, 108] },
      withMark: true,
    });
    const digest = await sha256Bytes(photo.rgba);
    const markEvidence = await buildLocalMethodMarkEvidence(photo, markSet, digest);
    expect(markEvidence?.mark?.onPlainBackground).toBe(true);
    const mb = markEvidence!.mark!.box;
    const bridgeAlpha = new Uint8Array(w * h);
    for (let y = 40; y < 240; y++) for (let x = 60; x < 180; x++) bridgeAlpha[y * w + x] = 255;
    // Soft alpha-12 bridge running from main product down and across the corner mark's ink box.
    for (let y = 240; y <= mb.y + 6; y++) bridgeAlpha[y * w + 175] = 12;
    for (let x = 175; x <= mb.x + mb.width - 4; x++) bridgeAlpha[(mb.y + 6) * w + x] = 12;
    const beforeSnapshot = bridgeAlpha.slice();
    const bridgeRun = await runLocalMethod(replaceMethod, {
      ...photo,
      evidence: { width: w, height: h, pixelDigest: digest, alpha: bridgeAlpha, confidence: 0.99, route: 'admitted-matte' },
      markEvidence,
    });
    expect(bridgeRun.status).toBe('needs-check');
    expect(bridgeRun.receipt.failures).toEqual(['mark-overlap']);
    expect(bridgeAlpha).toEqual(beforeSnapshot);
  }, 30_000);

  it('holds every remove/replace photo as logo-uncertain when the set learned zero shared logos, and applies corner-emptiness only when at least one logo was learned', async () => {
    // Reviewer's exact two-photo construction: white 240x240 with product at (55, 24) size 123x188
    // overlapped on its lower-right edge by a two-tone purple badge at (172, 183) size 31x27,
    // paired with a clean 240x240 product photo (zero learned templates, distinctPhotos = 2).
    const makePurpleBadgePhoto = (): LocalMethodSource => {
      const w = 240, h = 240;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      for (let y = 24; y < 24 + 188; y++) {
        for (let x = 55; x < 55 + 123; x++) {
          rgba.set([76, 94, 118, 255], (y * w + x) * 4);
        }
      }
      for (let y = 183; y < 183 + 27; y++) {
        for (let x = 172; x < 172 + 31; x++) {
          const inner = x >= 176 && x < 199 && y >= 187 && y < 206;
          rgba.set(inner ? [146, 72, 182, 255] : [88, 34, 128, 255], (y * w + x) * 4);
        }
      }
      return {
        width: w, height: h, rgba,
        identity: 'reviewer-purple-badge', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
    };
    const purpleBadge = makePurpleBadgePhoto();
    const cleanEmpty = studioProductWithCornerMark({
      width: 240,
      height: 240,
      productBox: { x: 48, y: 40, w: 144, h: 160, rgb: [130, 82, 68] },
      withMark: false,
    });
    const smallSet = learnBrandMarks([purpleBadge, cleanEmpty]);
    expect(smallSet.templates).toHaveLength(0);
    expect(smallSet.distinctPhotos).toBe(2);

    const badgeEvidence = await buildLocalMethodMarkEvidence(purpleBadge, smallSet);
    const cleanEvidence = await buildLocalMethodMarkEvidence(cleanEmpty, smallSet);
    expect(badgeEvidence?.notCheckedReason).toBe('too-few-photos');
    expect(cleanEvidence?.notCheckedReason).toBe('too-few-photos');

    const base = await whiteMethod();
    base.artifact.targetProfile.width = 240;
    base.artifact.targetProfile.height = 240;
    const shopRgba = new Uint8Array(40 * 16 * 4);
    for (let i = 0; i < 40 * 16; i++) shopRgba.set([24, 48, 96, 255], i * 4);
    const shopMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: shopRgba, corner: 'bottom-left', size: 0.2, inset: 0.025 });

    const replaceMethod = { ...base, artifact: { ...base.artifact, logos: { policy: 'replace' as const, mark: shopMark }, maxEnlargement: 1.25 } };
    const removeMethod = { ...base, artifact: { ...base.artifact, logos: { policy: 'remove' as const }, maxEnlargement: 1.25 } };
    const keepMethod = { ...base, artifact: { ...base.artifact, logos: { policy: 'keep' as const }, maxEnlargement: 1.25 } };

    // Two-photo construction: BOTH the overlapping-badge photo AND the clean empty-corner photo are held
    // as logo-uncertain under BOTH remove and replace, carrying too-few-photos.
    for (const [label, photo, ev] of [
      ['purple-badge', purpleBadge, badgeEvidence],
      ['clean-empty', cleanEmpty, cleanEvidence],
    ] as const) {
      const replaceRes = await runLocalMethod(replaceMethod, { ...photo, markEvidence: ev });
      expect(replaceRes.status, `${label} replace`).toBe('needs-check');
      expect(replaceRes.receipt.failures, `${label} replace failures`).toEqual(['logo-uncertain']);
      expect(replaceRes.receipt.markNotCheckedReason, `${label} replace reason`).toBe('too-few-photos');

      const removeRes = await runLocalMethod(removeMethod, { ...photo, markEvidence: ev });
      expect(removeRes.status, `${label} remove`).toBe('needs-check');
      expect(removeRes.receipt.failures, `${label} remove failures`).toEqual(['logo-uncertain']);
      expect(removeRes.receipt.markNotCheckedReason, `${label} remove reason`).toBe('too-few-photos');
    }

    // Even a 3-photo set that learned zero shared logos holds every photo under remove and replace.
    const cleanThird = studioProductWithCornerMark({
      width: 240,
      height: 240,
      productBox: { x: 60, y: 36, w: 120, h: 168, rgb: [54, 122, 82] },
      withMark: false,
    });
    const zeroTemplatesThreePhotos = learnBrandMarks([purpleBadge, cleanEmpty, cleanThird]);
    expect(zeroTemplatesThreePhotos.templates).toHaveLength(0);
    expect(zeroTemplatesThreePhotos.distinctPhotos).toBe(3);
    const cleanZeroEvidence = await buildLocalMethodMarkEvidence(cleanEmpty, zeroTemplatesThreePhotos);
    expect((await runLocalMethod(removeMethod, { ...cleanEmpty, markEvidence: cleanZeroEvidence })).receipt.failures).toEqual(['logo-uncertain']);
    expect((await runLocalMethod(replaceMethod, { ...cleanEmpty, markEvidence: cleanZeroEvidence })).receipt.failures).toEqual(['logo-uncertain']);

    // Keep policy is unaffected when fewer than 3 photos are in scope.
    const keepClean = await runLocalMethod(keepMethod, { ...cleanEmpty, markEvidence: cleanEvidence });
    expect(keepClean.status).toBe('checks-passed');
    if (keepClean.status === 'checks-passed') {
      expect(keepClean.receipt.derived?.markAction).toBe('not-checked');
      expect(keepClean.receipt.derived?.markNotCheckedReason).toBe('too-few-photos');
    }

    // When the set DID learn at least one shared logo, a photo that matched none uses the corner-emptiness shortcut:
    // clean empty corners and a solid corner-entering product pass Ready; occupied corner ink still holds as logo-uncertain.
    const learnedSet = learnBrandMarks([
      studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 44, y: 24, w: 152, h: 168 }, withMark: true }),
      studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] }, withMark: true }),
      studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] }, withMark: true }),
    ]);
    expect(learnedSet.templates).toHaveLength(1);

    const replaceCleanLearned = await runLocalMethod(replaceMethod, {
      ...cleanEmpty,
      markEvidence: await buildLocalMethodMarkEvidence(cleanEmpty, learnedSet),
    });
    expect(replaceCleanLearned.status).toBe('checks-passed');
    if (replaceCleanLearned.status === 'checks-passed') {
      expect(replaceCleanLearned.receipt.derived?.markAction).toBe('replaced');
    }

    const removeCleanLearned = await runLocalMethod(removeMethod, {
      ...cleanEmpty,
      markEvidence: await buildLocalMethodMarkEvidence(cleanEmpty, learnedSet),
    });
    expect(removeCleanLearned.status).toBe('checks-passed');

    // Non-product ink sitting inside a corner zone (outside an admitted product matte) -> still held as logo-uncertain.
    const withCornerInk = studioProductWithCornerMark({
      width: 240,
      height: 240,
      productBox: { x: 48, y: 40, w: 144, h: 160, rgb: [130, 82, 68] },
      withMark: false,
    });
    for (let y = 12; y < 30; y++) for (let x = 12; x < 42; x++) withCornerInk.rgba.set([120, 40, 150, 255], (y * 240 + x) * 4);
    const admittedAlpha = new Uint8Array(240 * 240);
    for (let y = 40; y < 200; y++) for (let x = 48; x < 192; x++) admittedAlpha[y * 240 + x] = 255;
    const cornerInkRes = await runLocalMethod(replaceMethod, {
      ...withCornerInk,
      evidence: {
        width: 240,
        height: 240,
        pixelDigest: await sha256Bytes(withCornerInk.rgba),
        alpha: admittedAlpha,
        confidence: 0.99,
      },
      markEvidence: await buildLocalMethodMarkEvidence(withCornerInk, learnedSet),
    });
    expect(cornerInkRes.status).toBe('needs-check');
    expect(cornerInkRes.receipt.failures).toEqual(['logo-uncertain']);

    // Solid rectangular product entering a corner zone with no badge -> still Ready when the set learned a logo.
    const wideClean = studioProductWithCornerMark({
      width: 240,
      height: 240,
      productBox: { x: 40, y: 30, w: 152, h: 192, rgb: [72, 92, 118] },
      withMark: false,
    });
    const replaceWideClean = await runLocalMethod(replaceMethod, {
      ...wideClean,
      markEvidence: await buildLocalMethodMarkEvidence(wideClean, learnedSet),
    });
    expect(replaceWideClean.status).toBe('checks-passed');
  });

  it('inspects replacement-logo PNGs with inspectPlainPngBase64 before any pixel decode', async () => {
    const plain = encodeRgba8Png({ width: 16, height: 8, data: new Uint8Array(16 * 8 * 4).fill(255) });
    // Inject a valid CRC-32 tEXt chunk before the trailing 12-byte IEND chunk.
    const textPayload = new TextEncoder().encode('Comment\0hello');
    const textChunk = new Uint8Array(12 + textPayload.length);
    const dv = new DataView(textChunk.buffer);
    dv.setUint32(0, textPayload.length, false);
    textChunk.set([0x74, 0x45, 0x58, 0x74], 4);
    textChunk.set(textPayload, 8);
    let crc = 0xffffffff;
    for (let i = 4; i < 8 + textPayload.length; i++) {
      crc ^= textChunk[i]!;
      for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    dv.setUint32(8 + textPayload.length, (crc ^ 0xffffffff) >>> 0, false);
    const withText = new Uint8Array(plain.length + textChunk.length);
    withText.set(plain.subarray(0, plain.length - 12), 0);
    withText.set(textChunk, plain.length - 12);
    withText.set(plain.subarray(plain.length - 12), plain.length - 12 + textChunk.length);

    const decodeSpy = vi.spyOn(pngDecoder, 'decodePngPixels');
    try {
      const ancillaryResult = await decodeReplacementMarkSpec({
        pngBase64: bytesToBase64(withText),
        sha256: await sha256Bytes(withText),
        width: 16,
        height: 8,
        corner: 'bottom-right',
        size: 0.2,
        insetX: 0.02,
        insetY: 0.03,
      });
      expect(ancillaryResult).toBeNull();
      expect(decodeSpy).not.toHaveBeenCalled();

      const mismatchedDims = await decodeReplacementMarkSpec({
        pngBase64: bytesToBase64(plain),
        sha256: await sha256Bytes(plain),
        width: 32,
        height: 8,
        corner: 'bottom-right',
        size: 0.2,
      });
      expect(mismatchedDims).toBeNull();
      expect(decodeSpy).not.toHaveBeenCalled();

      const valid = await decodeReplacementMarkSpec({
        pngBase64: bytesToBase64(plain),
        sha256: await sha256Bytes(plain),
        width: 16,
        height: 8,
        corner: 'bottom-right',
        size: 0.2,
        insetX: 0.015,
        insetY: 0.025,
      });
      expect(valid).not.toBeNull();
      expect(valid?.insetX).toBe(0.015);
      expect(valid?.insetY).toBe(0.025);
      expect(decodeSpy).toHaveBeenCalledTimes(1);
    } finally {
      decodeSpy.mockRestore();
    }
  });

  // Pre-existing single-silhouette limit (also passes on main, not a regression): overlapping items that form one
  // connected foreground silhouette cannot be counted by classical connected-component checks alone.
  it.todo(
    'refuses overlapping multi-item single silhouettes (open/luis-trenker-kosmetikartikel cosmetics group and open/northbridge-street-slip shoe pair) under a single-product look',
  );

  it('records keepSizeEligible on source-enlargement-required refusals (true at >=50% fill, false below)', async () => {
    const base = await whiteMethod();
    const method1000 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000, background: '#ffffff' },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        maxEnlargement: 1.25,
        whenTooSmall: 'needs-check' as const,
      },
    };
    const paint = (size: number, boxW: number, boxH: number): LocalMethodSource => {
      const rgba = new Uint8Array(size * size * 4).fill(255);
      const x0 = Math.floor((size - boxW) / 2), y0 = Math.floor((size - boxH) / 2);
      for (let y = y0; y < y0 + boxH; y++) {
        for (let x = x0; x < x0 + boxW; x++) {
          const p = (y * size + x) * 4;
          rgba[p] = 70; rgba[p + 1] = 80; rgba[p + 2] = 95; rgba[p + 3] = 255;
        }
      }
      return { width: size, height: size, rgba, identity: `sz-${size}-${boxH}`, revision: '1', decoder: 'test', orientation: 1, profile: 'srgb' };
    };

    // 1000x1000 photo with 600 px product: scaleNeeded = 900/600 = 1.5 > 1.25, native fill = 600/900 = 0.667 >= 0.50
    const eligible = await runLocalMethod(method1000, paint(1000, 420, 600));
    expect(eligible.status).toBe('needs-check');
    expect(eligible.receipt.failures).toEqual(['source-enlargement-required']);
    expect(eligible.receipt.keepSizeEligible).toBe(true);

    // 320x320 photo with 290 px product: scaleNeeded = 900/290 = 3.1 > 1.25, native fill = 290/900 = 0.322 < 0.50
    const tooTiny = await runLocalMethod(method1000, paint(320, 200, 290));
    expect(tooTiny.status).toBe('needs-check');
    expect(tooTiny.receipt.failures).toEqual(['source-enlargement-required']);
    expect(tooTiny.receipt.keepSizeEligible).toBe(false);
  });

  it('R6 never enlarges under keep-size in any framing band including logo-clearance bands, and holds when 1.0 does not clear the logo', async () => {
    // 600x600 replacement-logo look where fullBand needs >1.25x (held for source-enlargement-required),
    // native 1.0 overlaps the bottom-right logo zone, and an alternate clearance band has idealScale between 1.0 and 1.25.
    const logoRgba = new Uint8Array(60 * 60 * 4);
    for (let i = 0; i < 60 * 60; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 60, height: 60, rgba: logoRgba, corner: 'bottom-right', size: 0.10, insetX: 0.04, insetY: 0.12,
    });
    const samples = [0, 1, 2].map(i => studioProductWithCornerMark({
      width: 300, height: 300,
      productBox: { x: 60 + i * 12, y: 20 + i * 8, w: 120, h: 170, rgb: [58 + i * 28, 86, 118 - i * 18] },
      withMark: true,
    }));
    const markSet = learnBrandMarks(samples);

    const mkSource = (pw: number, ph: number, id: string): LocalMethodSource => {
      const w = 600, h = 600;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      const x0 = Math.floor((w - pw) / 2), y0 = Math.floor((h - ph) / 2);
      for (let y = y0; y < y0 + ph; y++) {
        for (let x = x0; x < x0 + pw; x++) {
          rgba.set([68, 78, 94, 255], (y * w + x) * 4);
        }
      }
      return { width: w, height: h, rgba, identity: id, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    };

    const base = await whiteMethod();
    const baseReplace = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 600, height: 600, background: '#ffffff' },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        logos: { policy: 'replace' as const, mark: replacementMark },
        maxEnlargement: 1.25,
        whenTooSmall: 'needs-check' as const,
      },
    };
    const keepSizeReplace = {
      ...baseReplace,
      artifact: { ...baseReplace.artifact, whenTooSmall: 'keep-size' as const },
    };

    // Product 420x350: fullBand needs 540/420=1.2857x (>1.25). Under needs-check, hBand gives 1.140476x (<1.25),
    // while with maxEnlargement 1.20 + insetY 0.12 (vBand=431 -> 431/350=1.2314 > 1.20), original look holds for enlargement!
    const baseReplace120 = {
      ...baseReplace,
      artifact: { ...baseReplace.artifact, maxEnlargement: 1.20 },
    };
    const keepSizeReplace120 = {
      ...keepSizeReplace,
      artifact: { ...keepSizeReplace.artifact, maxEnlargement: 1.20 },
    };
    const s420 = mkSource(420, 350, 'r6-420x350');
    const ev420 = await buildLocalMethodMarkEvidence(s420, markSet);
    const heldOrig = await runLocalMethod(baseReplace120, { ...s420, markEvidence: ev420 });
    expect(heldOrig.status).toBe('needs-check');
    expect(heldOrig.receipt.failures).toEqual(['source-enlargement-required']);

    const kept = await runLocalMethod(keepSizeReplace120, { ...s420, markEvidence: ev420 });
    expect(kept.status).toBe('checks-passed');
    if (kept.status === 'checks-passed') {
      expect(kept.candidate.transform.scale).toBe(1);
      expect(kept.receipt.derived?.enlargement).toBe(1);
      expect(kept.receipt.derived?.marginAdjusted).toBe(true);
    }

    // When 1.0 does not fit in any logo-clearance band (150x150 logo leaves only 400 px < 420 px),
    // the clearance band never enlarges above 1.0 (scales down to <= 1.0 instead, which storage refuses for keep-size override).
    const bigLogoRgba = new Uint8Array(150 * 150 * 4);
    for (let i = 0; i < 150 * 150; i++) bigLogoRgba.set([24, 48, 96, 255], i * 4);
    const bigMark = await encodeReplacementMarkPng({
      width: 150, height: 150, rgba: bigLogoRgba, corner: 'bottom-right', size: 0.25, insetX: 0.04, insetY: 0.04,
    });
    const keepSizeBigLogo = {
      ...keepSizeReplace,
      artifact: { ...keepSizeReplace.artifact, logos: { policy: 'replace' as const, mark: bigMark } },
    };
    const s420Sq = mkSource(420, 420, 'r6-420x420');
    const ev420Sq = await buildLocalMethodMarkEvidence(s420Sq, markSet);
    const tightRes = await runLocalMethod(keepSizeBigLogo, { ...s420Sq, markEvidence: ev420Sq });
    if (tightRes.status === 'checks-passed') {
      expect(tightRes.candidate.transform.scale).toBeLessThan(1);
    } else {
      expect(tightRes.status).toBe('needs-check');
    }
  });
});

describe('saved capabilities inside runLocalMethod (Ruling 1: tighten-only verdict and measurement)', () => {
  const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);

  it('guard: a verdict returning pass never turns a held photo Ready (source-enlargement-required, overlay-text, mark-overlap), while fail holds with the capability name', async () => {
    const base = await whiteMethod();
    const passVerdictSource = 'function run(photo, std, summary) { const out = std.u8(2); out[0] = 1; out[1] = 0; return out; }';
    const failVerdictSource = 'function run(photo, std, summary) { const out = std.u8(2); out[0] = 0; out[1] = 4; return out; }';
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 500 };

    const alwaysPassBinding = await buildMethodCapabilityBinding({
      capabilityId: 'cap-always-pass',
      name: 'Pass Studio Check',
      sentence: 'Passes studio packshots.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: passVerdictSource,
      proofDigest: '1'.repeat(64),
    });
    const alwaysFailBinding = await buildMethodCapabilityBinding({
      capabilityId: 'cap-hold-room',
      name: 'Hold Room Scene',
      sentence: 'Holds installed room scenes for manual review.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: failVerdictSource,
      proofDigest: '2'.repeat(64),
    });

    // 1. Clean product that normally passes: always-fail verdict holds it with the capability name.
    const cleanPhoto = product(200, 160);
    const baseline = await runLocalMethod(base, cleanPhoto);
    expect(baseline.status).toBe('checks-passed');

    const failLook = { ...base, artifact: { ...base.artifact, capabilities: [alwaysFailBinding] } };
    const heldByVerdict = await runLocalMethod(failLook, cleanPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldByVerdict.status).toBe('needs-check');
    expect(heldByVerdict.receipt.failures).toEqual(['capability-verdict:Hold Room Scene']);
    expect(heldByVerdict.receipt.capabilityVerdicts).toEqual([{
      capabilityId: 'cap-hold-room',
      name: 'Hold Room Scene',
      pass: false,
      reasonCode: 4,
      reasonText: CAPABILITY_VERDICT_REASONS[4],
    }]);

    // 2. source-enlargement-required: always-pass verdict MUST NOT turn it Ready.
    const smallPhoto = product(60, 60);
    const largeTargetLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 400, height: 400 },
        maxEnlargement: 1.25,
        capabilities: [alwaysPassBinding],
      },
    };
    const heldEnlarge = await runLocalMethod(largeTargetLook, smallPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldEnlarge.status).toBe('needs-check');
    expect(heldEnlarge.receipt.failures).toContain('source-enlargement-required');

    // 3. overlay-text: always-pass verdict MUST NOT turn it Ready.
    const overlayDigest = await sha256Bytes(cleanPhoto.rgba);
    const passLook = { ...base, artifact: { ...base.artifact, capabilities: [alwaysPassBinding] } };
    const heldOverlay = await runLocalMethod(passLook, {
      ...cleanPhoto,
      markEvidence: {
        width: cleanPhoto.width,
        height: cleanPhoto.height,
        pixelDigest: overlayDigest,
        overlayText: { confidence: 'high' },
      },
    }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldOverlay.status).toBe('needs-check');
    expect(heldOverlay.receipt.failures).toEqual(['overlay-text']);

    // 4. mark-overlap: always-pass verdict MUST NOT turn it Ready.
    const m1 = studioProductWithCornerMark({ productBox: { x: 44, y: 24, w: 152, h: 168 } });
    const m2 = studioProductWithCornerMark({ productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] } });
    const m3 = studioProductWithCornerMark({ productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] } });
    const learnedLogoSet = learnBrandMarks([m1, m2, m3]);
    const overlapEvidence = await buildLocalMethodMarkEvidence(m1, learnedLogoSet);
    const tinyLogoLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 110, height: 80 },
        logos: { policy: 'keep' as const },
        capabilities: [alwaysPassBinding],
      },
    };
    const heldOverlap = await runLocalMethod(tinyLogoLook, { ...m1, markEvidence: overlapEvidence }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldOverlap.status).toBe('needs-check');
    expect(heldOverlap.receipt.failures).toEqual(['mark-overlap']);

    // 5. Measurement capability records values and refuses when outside passBand.
    const measureTight = await buildMethodCapabilityBinding({
      capabilityId: SAMPLE_MEASUREMENT_CAPABILITY.capabilityId,
      name: SAMPLE_MEASUREMENT_CAPABILITY.name,
      sentence: SAMPLE_MEASUREMENT_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: SAMPLE_MEASUREMENT_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'measurement',
      measurementSpec: SAMPLE_MEASUREMENT_CAPABILITY.measurementSpec,
      measurementPassBand: { passMin: [250, 0], passMax: [255, 1] },
      limits: SAMPLE_MEASUREMENT_CAPABILITY.limits,
      source: SAMPLE_MEASUREMENT_CAPABILITY.source,
      proofDigest: '3'.repeat(64),
    });
    const measureLook = { ...base, artifact: { ...base.artifact, capabilities: [measureTight] } };
    const heldMeasure = await runLocalMethod(measureLook, cleanPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldMeasure.status).toBe('needs-check');
    expect(heldMeasure.receipt.failures).toEqual(['capability-measurement-out-of-range']);
    expect(heldMeasure.receipt.capabilityMeasurements?.[SAMPLE_MEASUREMENT_CAPABILITY.capabilityId]).toHaveLength(2);

    // 6. Verdict capability from fixtures (SAMPLE_VERDICT_CAPABILITY) holds uniform blank frame with its name.
    const blankVerdictBinding = await buildMethodCapabilityBinding({
      capabilityId: SAMPLE_VERDICT_CAPABILITY.capabilityId,
      name: SAMPLE_VERDICT_CAPABILITY.name,
      sentence: SAMPLE_VERDICT_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: SAMPLE_VERDICT_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits: SAMPLE_VERDICT_CAPABILITY.limits,
      source: SAMPLE_VERDICT_CAPABILITY.source,
      proofDigest: '4'.repeat(64),
    });
    const blankLook = { ...base, artifact: { ...base.artifact, capabilities: [blankVerdictBinding] } };
    const blankPhoto: LocalMethodSource = {
      width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(255),
      identity: 'blank', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    };
    const heldBlank = await runLocalMethod(blankLook, blankPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(heldBlank.status).toBe('needs-check');
    expect(heldBlank.receipt.failures).toEqual([`capability-verdict:${SAMPLE_VERDICT_CAPABILITY.name}`]);
  }, 30_000);
});

describe('saved capabilities inside runLocalMethod (Ruling 2: pre-subject exclusion-mask host guards)', () => {
  const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);

  it('guard: refuses exclusion-mask inside product interior or over non-plain background, and preserves untouched source.rgba when valid', async () => {
    const base = await whiteMethod();
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 };

    // Synthetic white-studio photo with product at x=[50..150], y=[40..160] and a detached grey mark at x=[12..34], y=[12..24].
    const makeStudioWithMark = () => {
      const w = 200, h = 200;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      for (let y = 40; y < 160; y++) for (let x = 50; x < 150; x++) rgba.set([70, 95, 130, 255], (y * w + x) * 4);
      for (let y = 12; y < 24; y++) for (let x = 12; x < 34; x++) rgba.set([90, 90, 90, 255], (y * w + x) * 4);
      return { width: w, height: h, rgba, identity: 'studio-mark', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
    };

    // 1. Interior core mask -> refused with 'capability-mask-touched-product'.
    const interiorMaskCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-bad-interior',
      name: 'Mask Product Interior',
      sentence: 'Masks pixels inside the product interior.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 80; y < 120; y++) {
          for (let x = 80; x < 120; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: 'a'.repeat(64),
    });
    const studioPhoto = makeStudioWithMark();
    const originalBytesBefore = studioPhoto.rgba.slice();
    const interiorLook = { ...base, artifact: { ...base.artifact, capabilities: [interiorMaskCap] } };
    const interiorRes = await runLocalMethod(interiorLook, studioPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(interiorRes.status).toBe('needs-check');
    expect(interiorRes.receipt.failures).toEqual(['capability-mask-touched-product']);

    // 2. Busy/textured non-plain photo -> refused with 'capability-mask-not-on-plain-background'.
    const busyPhoto: LocalMethodSource = {
      width: 200,
      height: 200,
      rgba: (() => {
        const buf = new Uint8Array(200 * 200 * 4);
        for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) {
          const p = (y * 200 + x) * 4;
          buf[p] = ((x * 37 + y * 53) % 220) + 15;
          buf[p + 1] = ((x * 19 + y * 71) % 210) + 20;
          buf[p + 2] = ((x * 43 + y * 29) % 200) + 25;
          buf[p + 3] = 255;
        }
        return buf;
      })(),
      identity: 'busy-room',
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
    const cornerPatchCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-corner-patch',
      name: 'Mask Top Left Patch',
      sentence: 'Masks detached top-left mark on plain background.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.1 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 12; y < 24; y++) {
          for (let x = 12; x < 34; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: 'b'.repeat(64),
    });
    const patchLook = { ...base, artifact: { ...base.artifact, capabilities: [cornerPatchCap] } };
    const busyRes = await runLocalMethod(patchLook, busyPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(busyRes.status).toBe('needs-check');
    expect(busyRes.receipt.failures).toEqual(['capability-mask-not-on-plain-background']);

    // 3. Valid plain-background exclusion mask resolves the detached mark while keeping source.rgba byte-identical.
    // This Look keeps logos, so without the capability the corner piece is still counted as a second product. The
    // catalogue's keep-logo retry of a remove Look sets it aside as a mark before the count instead.
    const withoutCap = await runLocalMethod(base, studioPhoto);
    expect(withoutCap.status).toBe('needs-check');
    expect(withoutCap.receipt.failures).toEqual(['more-than-one-product']);
    const releaseRetry = await runLocalMethod(base, studioPhoto, {}, undefined, { releaseRetryOfRemoveLook: true });
    expect(releaseRetry.status).toBe('checks-passed');
    expect(releaseRetry.receipt.subject?.cornerMarksSetAside).toBe(1);
    const withCap = await runLocalMethod(patchLook, studioPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(withCap.status).toBe('checks-passed');
    expect(studioPhoto.rgba).toEqual(originalBytesBefore);
    if (withCap.status === 'checks-passed') {
      expect(withCap.candidate.source.rgba).toEqual(originalBytesBefore);
      expect(withCap.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
      expect(withCap.receipt.pixelDigest).toBe(await sha256Bytes(originalBytesBefore));
    }
  }, 30_000);

  it('Claim 3: exclusion-mask never resolves more-than-one-product by erasing a second product', async () => {
    const base = await whiteMethod();
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 };

    const twoW = 300, twoH = 300;
    const twoRgba = new Uint8Array(twoW * twoH * 4).fill(255);
    for (let y = 40; y < 240; y++) for (let x = 160; x < 260; x++) twoRgba.set([60, 80, 110, 255], (y * twoW + x) * 4);
    for (let y = 100; y < 220; y++) for (let x = 30; x < 110; x++) twoRgba.set([140, 85, 65, 255], (y * twoW + x) * 4);
    const twoSource: LocalMethodSource = {
      width: twoW, height: twoH, rgba: twoRgba, identity: 'two-products', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    };
    const eraseSecondCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-erase-second-product',
      name: 'Erase Second Product',
      sentence: 'Masks the entire second product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 98; y < 222; y++) {
          for (let x = 28; x < 112; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '3'.repeat(64),
    });
    const twoLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 300, height: 300 },
        capabilities: [eraseSecondCap],
      },
    };
    const twoRes = await runLocalMethod(
      twoLook,
      {
        ...twoSource,
        evidence: {
          width: twoW,
          height: twoH,
          pixelDigest: await sha256Bytes(twoRgba),
          refusalReason: 'more-than-one-product',
          route: 'plain-background',
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(twoRes.status).toBe('needs-check');
  }, 30_000);

  it('Claim 5: validates markEvidence against the original source before exclusion cleaning so mark learning does not fail', async () => {
    const base = await whiteMethod();
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 };

    const m1 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 44, y: 24, w: 152, h: 168 }, withMark: true });
    const m2 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] }, withMark: true });
    const m3 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] }, withMark: true });
    const learnedSet = learnBrandMarks([m1, m2, m3]);
    expect(learnedSet.templates.length).toBeGreaterThanOrEqual(1);
    const evM1 = await buildLocalMethodMarkEvidence(m1, learnedSet);
    expect(evM1?.mark).toBeTruthy();
    const markBox = evM1!.mark!.box;
    const cornerMaskCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-mask-same-corner-logo',
      name: 'Mask Learned Corner Logo',
      sentence: 'Masks the same bottom-right corner logo that brand-mark learning matched.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'corners', maxChangedFraction: 0.1 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = ${markBox.y}; y < ${markBox.y + markBox.height}; y++) {
          for (let x = ${markBox.x}; x < ${markBox.x + markBox.width}; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '5'.repeat(64),
    });
    const orderLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 },
        logos: { policy: 'remove' as const },
        capabilities: [cornerMaskCap],
      },
    };
    const orderRes = await runLocalMethod(orderLook, { ...m1, markEvidence: evM1 }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(orderRes.receipt.failures).not.toContain('invalid-mark-evidence');
    expect(orderRes.status).toBe('checks-passed');

    // A repeated-overlay or overlay-text finding is NEVER excused by a pre-subject exclusion mask
    const repeatedHeld = await runLocalMethod(
      orderLook,
      {
        ...m1,
        markEvidence: {
          ...evM1!,
          overlayText: { confidence: 'high', kinds: ['repeated-overlay'] },
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(repeatedHeld.status).toBe('needs-check');
    expect(repeatedHeld.receipt.failures).toEqual(['overlay-text']);
  }, 30_000);
});

describe('saved capabilities inside runLocalMethod (Ruling 3: post-subject subject-mask admission)', () => {
  const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);

  it('refuses subject-mask outside independent bounds (edge agreement < 0.85, coverage > 0.80, frame contact, person overlap)', async () => {
    const base = await whiteMethod();
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 };

    // Clean studio photo with a centred box at x=[60..140], y=[60..140].
    const w = 200, h = 200;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 60; y < 140; y++) for (let x = 60; x < 140; x++) rgba.set([75, 95, 125, 255], (y * w + x) * 4);
    const studio: LocalMethodSource = { width: w, height: h, rgba, identity: 'subj-bounds', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };

    // 1. Hallucinated blob mask sitting in empty white space (edgeAgreement < 0.85) -> refused.
    const blobCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-blob-mask',
      name: 'Hallucinated Blob Mask',
      sentence: 'Outputs a synthetic blob with no photographic edge.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.80 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 10; y < 55; y++) {
          for (let x = 10; x < 55; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '1'.repeat(64),
    });
    const blobLook = { ...base, artifact: { ...base.artifact, capabilities: [blobCap] } };
    const blobRes = await runLocalMethod(blobLook, studio, {}, undefined, { openCapabilitySandbox: openNode });
    expect(blobRes.status).toBe('needs-check');
    expect(blobRes.receipt.failures).toEqual(['capability-subject-mask:edge-disagreement']);

    // 2. Mask touching frame edge (frameContact > 0.02) -> refused with cropped-at-source-frame.
    const edgePhotoRgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < 120; y++) for (let x = 40; x < 160; x++) edgePhotoRgba.set([75, 95, 125, 255], (y * w + x) * 4);
    const edgePhoto: LocalMethodSource = { ...studio, rgba: edgePhotoRgba, identity: 'edge-touch' };
    const edgeCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-edge-mask',
      name: 'Edge Touching Subject Mask',
      sentence: 'Outputs a mask touching the top frame border.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.80 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 0; y < 120; y++) {
          for (let x = 40; x < 160; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '2'.repeat(64),
    });
    const edgeRes = await runLocalMethod({ ...base, artifact: { ...base.artifact, capabilities: [edgeCap] } }, edgePhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(edgeRes.status).toBe('needs-check');
    expect(edgeRes.receipt.failures).toEqual(['capability-subject-mask:cropped-at-source-frame']);

    // 3. Direct host admission checks for coverage > 0.80 and person overlap.
    const working = localMethodWorkingSource(studio);
    const hugeMask = new Uint8Array(w * h);
    for (let y = 8; y < 192; y++) for (let x = 8; x < 192; x++) hugeMask[y * w + x] = 255; // 84.64% coverage
    expect(assessCapabilitySubjectMatte(working, hugeMask).reason).toBe('implausible-subject-size');

    const exactMask = new Uint8Array(w * h);
    for (let y = 60; y < 140; y++) for (let x = 60; x < 140; x++) exactMask[y * w + x] = 255;
    expect(assessCapabilitySubjectMatte(working, exactMask).reason).toBeNull();
    expect(assessCapabilitySubjectMatte(working, exactMask, { excluded: [exactMask] }).reason).toBe('person-or-animal');

    // 4. A prior person-or-animal refusal is NEVER overturned by a post-subject subject-mask.
    const exactCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-exact-mask',
      name: 'Exact Product Mask',
      sentence: 'Masks the exact centred product box.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.80 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 60; y < 140; y++) {
          for (let x = 60; x < 140; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '3'.repeat(64),
    });
    const personHeld = await runLocalMethod(
      { ...base, artifact: { ...base.artifact, capabilities: [exactCap] } },
      {
        ...studio,
        evidence: {
          width: w,
          height: h,
          pixelDigest: await sha256Bytes(studio.rgba),
          refusalReason: 'person-or-animal',
          route: 'sam31-text',
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(personHeld.status).toBe('needs-check');
    expect(personHeld.receipt.failures).toEqual(['person-or-animal']);

    // 5. Claim 6: SAM person/animal excludedMasks carried on evidence gate post-subject subject-mask
    //    even when SAM refused for a non-person reason (e.g. subject-prompt-not-found), and SAM-routed
    //    evidence without excludedMasks fails closed instead of running blind.
    const studioDigest = await sha256Bytes(studio.rgba);
    const personOverlapRes = await runLocalMethod(
      { ...base, artifact: { ...base.artifact, capabilities: [exactCap] } },
      {
        ...studio,
        evidence: {
          width: w,
          height: h,
          pixelDigest: studioDigest,
          refusalReason: 'subject-prompt-not-found',
          route: 'sam31-text',
          excludedMasks: [{ width: w, height: h, alpha: exactMask }],
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(personOverlapRes.status).toBe('needs-check');
    expect(personOverlapRes.receipt.failures).toEqual(['capability-subject-mask:person-or-animal']);

    const samWithoutExclusionsRes = await runLocalMethod(
      { ...base, artifact: { ...base.artifact, capabilities: [exactCap] } },
      {
        ...studio,
        evidence: {
          width: w,
          height: h,
          pixelDigest: studioDigest,
          refusalReason: 'subject-prompt-not-found',
          route: 'sam31-text',
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(samWithoutExclusionsRes.status).toBe('needs-check');
    expect(samWithoutExclusionsRes.receipt.failures).toEqual(['subject-prompt-not-found']);

    // 6. Claim 6 (anchor-flush): with SAM excludedMasks: [] confirming zero people/animals, an anchored
    //    clipped product mask is admitted on an anchor-flush look.
    const anchorLook = {
      ...base,
      artifact: {
        ...base.artifact,
        helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, edgeClipped: 'anchor-flush' as const } : hp),
        capabilities: [edgeCap],
      },
    };
    const anchorAdmitted = await runLocalMethod(
      anchorLook,
      {
        ...edgePhoto,
        evidence: {
          width: w,
          height: h,
          pixelDigest: await sha256Bytes(edgePhoto.rgba),
          refusalReason: 'subject-prompt-not-found',
          route: 'sam31-text',
          excludedMasks: [],
        },
      },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(anchorAdmitted.status).toBe('checks-passed');
    expect(anchorAdmitted.receipt.subject?.route).toBe(CAPABILITY_SUBJECT_ROUTE);
  }, 30_000);
});


describe('per-foot Look contact', () => {
  it.each([1, 2])('grounds every receding foot and preserves source coverage at scale %s', async scale => {
    const width = 440 * scale, height = 500 * scale;
    const source = product(width, height);
    source.rgba.fill(0);
    const feet = [[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]].map(foot => foot.map(value => value * scale));
    for (let y = 40 * scale; y <= 440 * scale; y++) for (let x = 50 * scale; x < 370 * scale; x++) {
      if (y <= 340 * scale || feet.some(([left, right, bottom]) => x >= left! && x < right! && y <= bottom!)) {
        source.rgba.set([70, 90, 110, 255], (y * width + x) * 4);
      }
    }
    const method = await whiteMethod();
    Object.assign(method.artifact.targetProfile, { width, height, shadow: 'add' });
    Object.assign(method.artifact.helpers.find(h => h.op === 'shadow')!, { preserve: false });
    const result = await runLocalMethod(method, source);
    if (result.status !== 'checks-passed') throw new Error(JSON.stringify(result.receipt.failures));
    const { shadowAlpha, transform, preview } = result.candidate;
    let productWrites = 0, gapWrites = 0;
    for (let y = 0; y < preview.height; y++) for (let x = 0; x < preview.width; x++) {
      if (!shadowAlpha?.[y * preview.width + x]) continue;
      const sx = (x + 0.5 - transform.translateX) / transform.scale;
      const sy = (y + 0.5 - transform.translateY) / transform.scale;
      if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
        const u = Math.max(0, Math.min(width - 1, sx - 0.5));
        const v = Math.max(0, Math.min(height - 1, sy - 0.5));
        // Shade may sit under the one-pixel rim the area-filtered preview blends, never under the product's body.
        let body = true;
        for (let px = Math.floor(u) - 1; px <= Math.ceil(u) + 1; px++) for (let py = Math.floor(v) - 1; py <= Math.ceil(v) + 1; py++) {
          if (px < 0 || py < 0 || px >= width || py >= height || !source.rgba[(py * width + px) * 4 + 3]) body = false;
        }
        if (body) productWrites++;
      }
      for (let k = 0; k < feet.length - 1; k++) {
        const middle = (feet[k]![1]! + feet[k + 1]![0]!) / 2;
        if (Math.abs(sx - middle) < 10 * scale) gapWrites++;
      }
    }
    expect(productWrites).toBe(0);
    expect(gapWrites).toBe(0);
    if (scale === 2) {
      const review = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
      if (review.status !== 'review-draft') throw new Error(JSON.stringify(review.receipt.failures));
      expect(review.candidate.preview.height).toBeLessThan(height);
      const full = await finishLocalMethodReview(review.candidate, review.receipt,
        method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2], {});
      if (full.status !== 'checks-passed') throw new Error(JSON.stringify(full.receipt.failures));
      expect(full.candidate.shadowAlpha).toEqual(shadowAlpha);
      expect(full.receipt.outputPixelDigest).toBe(result.receipt.outputPixelDigest);
    }
    expect(shadowAlpha).not.toBeNull();
    for (const [left, right, bottom] of feet) {
      let contact = 0;
      const y0 = Math.ceil((bottom! + 1) * transform.scale + transform.translateY);
      for (let y = y0; y < y0 + 5; y++) {
        for (let x = Math.ceil(left! * transform.scale + transform.translateX); x < Math.floor(right! * transform.scale + transform.translateX); x++) {
          if (shadowAlpha![y * preview.width + x]) contact++;
        }
      }
      expect(contact, `foot at ${left}`).toBeGreaterThan(0);
    }
  });

  it('keeps the shadow of a detached part that rests between the feet', async () => {
    const width = 440, height = 500;
    const source = product(width, height);
    source.rgba.fill(0);
    const feet = [[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]];
    for (let y = 40; y <= 440; y++) for (let x = 50; x < 370; x++) {
      const detached = x >= 95 && x <= 104 && y >= 428;
      if (y <= 340 || detached || feet.some(([left, right, bottom]) => x >= left! && x < right! && y <= bottom!)) {
        source.rgba.set([70, 90, 110, 255], (y * width + x) * 4);
      }
    }
    // A faint strap joins the part to the first foot, so it is one object but its own solid component.
    for (let x = 70; x < 95; x++) source.rgba.set([70, 90, 110, 90], (434 * width + x) * 4);
    const method = await whiteMethod();
    Object.assign(method.artifact.targetProfile, { width, height, shadow: 'add' });
    Object.assign(method.artifact.helpers.find(h => h.op === 'shadow')!, { preserve: false });
    const result = await runLocalMethod(method, source);
    if (result.status !== 'checks-passed') throw new Error(JSON.stringify(result.receipt.failures));
    const { shadowAlpha, transform, preview } = result.candidate;
    let beneath = 0;
    const y0 = Math.ceil(441 * transform.scale + transform.translateY);
    for (let y = y0; y < y0 + 4; y++) {
      for (let x = Math.ceil(95 * transform.scale + transform.translateX); x < Math.floor(105 * transform.scale + transform.translateX); x++) {
        if (shadowAlpha?.[y * preview.width + x]) beneath++;
      }
    }
    expect(beneath).toBeGreaterThan(0);
  });
});

it('excludes only rendered product and shadow coverage in the removed corner', async () => {
  const { measureLocalMethodCornerResidual } = await import('./methodLocalRunner');
  const width = 240, height = 240;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const alpha = new Float32Array(width * height);
  const shadowFootprint = new Uint8Array(width * height);
  for (let y = height - 4; y < height; y++) for (let x = 0; x < width; x++) {
    rgba.set([220, 220, 220, 255], (y * width + x) * 4);
    if (x > width - 3) alpha[y * width + x] = 0.01;
    else shadowFootprint[y * width + x] = 1;
  }
  const raster = { width, height, rgba, alpha, shadowFootprint };
  expect(measureLocalMethodCornerResidual(raster, [255, 255, 255], 'bottom-right')).toBe(0);
  expect(measureLocalMethodCornerResidual({ ...raster, alpha: new Float32Array(width * height),
    shadowFootprint: new Uint8Array(width * height) }, [255, 255, 255], 'top-right')).toBe(0);
  expect(measureLocalMethodCornerResidual({ ...raster, alpha: new Float32Array(width * height),
    shadowFootprint: new Uint8Array(width * height) }, [255, 255, 255], 'bottom-right')).toBeGreaterThan(0.015);
});

it('measures the whole selected 7% patch, including residue away from its edges', async () => {
  const { measureLocalMethodCornerResidual } = await import('./methodLocalRunner');
  const width = 1000, height = 1000, rgba = new Uint8Array(width * height * 4).fill(255);
  const raster = { width, height, rgba, alpha: new Float32Array(width * height) };
  for (let y = 960; y < 970; y++) for (let x = 960; x < 970; x++) rgba.set([232, 232, 232, 255], (y * width + x) * 4);
  expect(measureLocalMethodCornerResidual(raster, [255, 255, 255], 'bottom-right')).toBe(0.0204);
  expect(measureLocalMethodCornerResidual(raster, [255, 255, 255], 'bottom-left')).toBe(0);
});

it('selects the removed mark corner in output coordinates after asymmetric translation', async () => {
  const { projectedLocalMethodMarkCorner } = await import('./methodLocalRunner');
  const source = await whiteMethod();
  const result = await runLocalMethod(source, studioProductWithCornerMark({ withMark: false }));
  if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join(', '));
  const transform = { ...result.candidate.transform, scale: 0.1, translateX: 900, translateY: 900 };
  expect(projectedLocalMethodMarkCorner({ x: 0, y: 0, width: 50, height: 20 }, transform, { width: 1000, height: 1000 })).toBe('bottom-right');
});
