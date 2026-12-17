import { devPhotosPath } from '@/test/devPhotos';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import * as pngDecoder from '@/lib/image/pngDecoder';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { bytesToBase64 } from './pixels';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { buildLocalMethodMarkEvidence, encodeReplacementMarkPng, findBrandMark, learnBrandMarks } from './methodBrandMarks';
import * as brandMarks from './methodBrandMarks';
import { finishLocalMethodReview, measureLocalProjectReferenceTone, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import {
  assessCapabilitySubjectMatte,
  CAPABILITY_SUBJECT_ROUTE,
  clearMarkFromAlpha,
  decodeReplacementMarkSpec,
  localMethodWorkingSource,
  type ValidatedLocalMethodMark,
} from './methodLocalSubject';
import { loadLegacyLocalMethodCatalog, localMethodCatalog, localMethodIdentity, matchesLegacyLocalMethodCatalog } from './methodLocalCatalog';
import { compileMethodV6ToRoleProgram } from './roleProgram';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import { CAPABILITY_VERDICT_REASONS } from './capability/capabilityProtocol';
import {
  CORNER_LOGO_CAPABILITY,
  downsampleArea256,
  RED_OVERLAY_CAPABILITY,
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

function referenceLogoOnWhite(art: { width: number; height: number; rgba: Uint8Array }, width: number, height: number) {
  const weights = (from: number, to: number, pixel: number) => {
    const ratio = from / to;
    const center = (pixel + 0.5) * ratio - 0.5;
    return Array.from({ length: from }, (_, i) => Math.max(0, 1 - Math.abs(i - center) / Math.max(1, ratio)));
  };
  const result = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    const vertical = weights(art.height, height, y);
    for (let x = 0; x < width; x++) {
      const horizontal = weights(art.width, width, x);
      let total = 0;
      let coverage = 0;
      const premultiplied = [0, 0, 0];
      for (let sy = 0; sy < art.height; sy++) {
        for (let sx = 0; sx < art.width; sx++) {
          const weight = vertical[sy]! * horizontal[sx]!;
          const i = (sy * art.width + sx) * 4;
          const coveredWeight = weight * art.rgba[i + 3]! / 255;
          total += weight;
          coverage += coveredWeight;
          for (let c = 0; c < 3; c++) {
            premultiplied[c]! += coveredWeight * srgbToLinearChannel(art.rgba[i + c]! / 255);
          }
        }
      }
      const alpha = Math.round(255 * coverage / total) / 255;
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c++) {
        const straight = Math.round(255 * linearToSrgbChannel(premultiplied[c]! / coverage)) / 255;
        result[(y * width + x) * 4 + c] = Math.round(255 * linearToSrgbChannel(1 - alpha + alpha * srgbToLinearChannel(straight)));
      }
    }
  }
  return result;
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
  it('checks the outline when neither rectangular mark band preserves enough product scale', async () => {
    const base = await whiteMethod();
    const artwork = new Uint8Array(80 * 55 * 4);
    for (let i = 0; i < artwork.length; i += 4) artwork.set([24, 48, 96, 255], i);
    const mark = await encodeReplacementMarkPng({ width: 80, height: 55, rgba: artwork,
      corner: 'bottom-right', size: 0.32, insetX: 0.07, insetY: 0.07 });
    const method = { ...base, artifact: { ...base.artifact, logos: { policy: 'replace' as const, mark },
      targetProfile: { ...base.artifact.targetProfile, width: 1001, height: 997 },
      helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.08 } : h) } };
    const checks = method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2];
    const width = 1201, height = 1103;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 85; y < 1025; y++) for (let x = 130; x < 1070; x++) {
      if (x < 310 || y < 265) rgba.set([80, 100, 120, 255], (y * width + x) * 4);
    }
    const wire = rgba.slice();
    for (let y = 265; y < 1010; y++) wire.set([80, 100, 120, 255], (y * width + 906) * 4);
    const sourceFor = async (pixels: Uint8Array, identity: string): Promise<LocalMethodSource> => ({
      width, height, rgba: pixels, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      markEvidence: { width, height, pixelDigest: await sha256Bytes(pixels), setLearnedLogos: true },
    });
    const source = await sourceFor(rgba, 'open-corner');
    const occupied = await sourceFor(wire, 'occupied-corner');
    const projected = vi.spyOn(framing, 'measureProjectedLogoClearance');
    const rendered = vi.spyOn(framing, 'measureLocalMethodLogoClearance');
    try {
      const review = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
      expect.soft(review.status).toBe('review-draft');
      expect.soft(review.receipt.derived?.logoClearance).toMatchObject({
        native: { testedPixels: expect.any(Number), intersectingPixels: 0 },
        review: { testedPixels: expect.any(Number), intersectingPixels: 0 },
      });
      expect.soft(projected.mock.results.map(result => result.value.intersectingPixels)).toEqual([0, 0]);
      if (review.status === 'review-draft') {
        expect(review.candidate.transform.placedBox.bottom).toBeCloseTo(997 * 0.92);
        const kept = await finishLocalMethodReview(review.candidate, review.receipt, checks, {});
        expect(kept.status).toBe('checks-passed');
        expect(kept.receipt.planDigest).toBe(review.receipt.planDigest);
        expect(rendered.mock.results.map(result => result.value.intersectingPixels)).toEqual([0]);
        const full = await runLocalMethod(method, source);
        expect(full.status).toBe('checks-passed');
        expect(full.receipt.outputPixelDigest).toBe(kept.receipt.outputPixelDigest);
      }

      projected.mockClear();
      const held = await runLocalMethod(method, occupied, {}, undefined, undefined, 'review');
      expect(held).toMatchObject({ status: 'needs-check', receipt: { failures: ['mark-overlap'] } });
      expect(held).not.toHaveProperty('candidate');
      expect.soft(projected).toHaveBeenCalledTimes(1);
      expect.soft(projected.mock.results[0]?.value.intersectingPixels).toBeGreaterThan(0);

      const legacyCatalog = await loadLegacyLocalMethodCatalog();
      const legacyMethod = { ...method, artifact: { ...method.artifact,
        helpers: method.artifact.helpers.map(helper => ({ ...helper, digest: legacyCatalog.helpers.find(entry => entry.op === helper.op)!.digest })),
        checks: method.artifact.checks.map(check => ({ ...check, digest: legacyCatalog.checks.find(entry => entry.metric === check.metric)!.digest })),
      } };
      projected.mockClear();
      const legacy = await runLocalMethod(legacyMethod, source, {}, undefined, undefined, 'review');
      expect(legacy).toMatchObject({ status: 'needs-check', receipt: { failures: ['mark-overlap'] } });
      expect(legacy).not.toHaveProperty('candidate');
      expect(projected).not.toHaveBeenCalled();
    } finally {
      projected.mockRestore();
      rendered.mockRestore();
    }
  }, 30_000);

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

  it('keeps the full L layout through both runners and full-size review', async () => {
    const base = await whiteMethod();
    const rgba = new Uint8Array(40 * 40 * 4);
    for (let i = 0; i < rgba.length; i += 4) rgba.set([24, 48, 96, 255], i);
    const mark = await encodeReplacementMarkPng({ width: 40, height: 40, rgba, corner: 'bottom-right', size: 0.2 });
    const method = { ...base, artifact: { ...base.artifact, logos: { policy: 'replace' as const, mark },
      targetProfile: { ...base.artifact.targetProfile, width: 1001, height: 997 },
      helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.08 } : h) } };
    const checks = method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2];
    const roleProgram = compileMethodV6ToRoleProgram(method);
    const mainDigests = {
      solid: '9ddeeeafe8c2e9d325051d64ea3dc02a058b3e95350a93638f7bf9539d288d30',
      wire: '061df85298a41c8bb1bb6e451d0ce75979244cec506b55e855676f6ef523c3d5',
      soft: '5f80e332a6a2095d4c83af5385f8003f1834a08912d2638303229bf238990311',
      uncertain: '65acf55b507899f8ab63ec65227d13d925d49f51a3ef6d28f198e6396bfb736a',
    };
    const projected = vi.spyOn(framing, 'measureProjectedLogoClearance');
    const rendered = vi.spyOn(framing, 'measureLocalMethodLogoClearance');
    try {
      for (const shape of ['L', 'L-baseline', 'solid', 'wire', 'soft', 'uncertain', 'paper', 'paper-wire'] as const) {
        projected.mockClear();
        rendered.mockClear();
        const width = 1201, height = 1103;
        const rgba = new Uint8Array(width * height * 4);
        const hasPaper = shape === 'paper' || shape === 'paper-wire';
        if (hasPaper) rgba.fill(255);
        const bottom = shape === 'L-baseline' ? 900 : 1025;
        for (let y = 85; y < bottom; y++) for (let x = 130; x < 1070; x++) {
          const alpha = shape === 'solid' || x < 310 || y < 265 ? 255
            : x === 906 && y < 1010 ? (shape === 'wire' ? 255 : shape === 'soft' ? 1 : 0) : 0;
          if (alpha) rgba.set([80, 100, 120, alpha], (y * width + x) * 4);
        }
        if (shape === 'paper-wire') rgba[(1009 * width + 906) * 4] = 254;
        const pixelDigest = await sha256Bytes(rgba);
        const source: LocalMethodSource = {
          width, height, rgba, identity: shape, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
          markEvidence: { width, height, pixelDigest, setLearnedLogos: true },
        };
        if (shape === 'uncertain') source.evidence = { width, height, pixelDigest, confidence: 0.95,
          alpha: Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!) };
        const placement = shape === 'L-baseline' ? { baseline: 0.9 } : undefined;
        const saved = await runLocalMethod(method, source, {}, undefined, placement, 'review');
        if (hasPaper) {
          expect(saved).toMatchObject({ status: 'review-draft', receipt: { subject: { route: 'plain-background' } } });
          if (shape === 'paper') {
            expect(projected).toHaveBeenCalledTimes(2);
            expect(saved.receipt.derived?.logoClearance?.native.intersectingPixels).toBe(0);
          } else {
            expect(projected).toHaveBeenCalledTimes(1);
            expect(projected.mock.results[0]?.value.intersectingPixels).toBeGreaterThan(0);
            expect(saved.receipt.derived?.logoClearance).toBeUndefined();
          }
          continue;
        }
        const onProgramRendered = vi.fn();
        const role = await runLocalMethod(method, source, {}, undefined, { roleProgram, onProgramRendered, ...placement });
        if (saved.status !== 'review-draft' || role.status !== 'checks-passed') {
          throw new Error(`${shape}: ${saved.receipt.failures.join(', ')} / ${role.receipt.failures.join(', ')}`);
        }
        const full = await finishLocalMethodReview(saved.candidate, saved.receipt, checks, {});
        if (full.status !== 'checks-passed') throw new Error(full.receipt.failures.join(', '));
        expect(onProgramRendered).toHaveBeenCalledTimes(1);
        expect(full.candidate.transform).toEqual(role.candidate.transform);
        expect(full.receipt.outputPixelDigest).toBe(role.receipt.outputPixelDigest);
        expect(full.candidate.logo?.box).toEqual({ x: 781, y: 777, width: 200, height: 200 });
        if (shape === 'L') {
          expect(full.candidate.transform.placedBox.bottom).toBeCloseTo(997 * 0.92);
          expect(saved.receipt.derived?.logoClearance).toEqual({
            native: { testedPixels: 49_992, intersectingPixels: 0 },
            review: { testedPixels: expect.any(Number), intersectingPixels: 0 },
          });
          expect(full.receipt.planDigest).toBe(saved.receipt.planDigest);
          expect(full.receipt.planDigest).toBe(role.receipt.planDigest);
          expect(full.receipt.derived?.logoClearance).toEqual(saved.receipt.derived?.logoClearance);
          expect(projected).toHaveBeenCalledTimes(3);
          expect(rendered).toHaveBeenCalledTimes(2);
          expect(rendered.mock.results.map(result => result.value.intersectingPixels)).toEqual([0, 0]);
          const lateEdge = saved.candidate.mask.slice();
          lateEdge[1009 * width + 906] = 1;
          const held = await finishLocalMethodReview({ ...saved.candidate, mask: lateEdge }, saved.receipt, checks, {});
          expect(held).toMatchObject({ status: 'needs-check', receipt: { failures: ['mark-overlap'] } });
          expect(held).not.toHaveProperty('candidate');
          expect(rendered.mock.results[2]?.value.intersectingPixels).toBeGreaterThan(0);
        } else if (shape === 'L-baseline') {
          expect(saved.receipt.baseline).toMatchObject({ status: 'aligned', requested: 0.9, actual: 0.9, sourceContactY: bottom });
          expect(full.receipt.baseline).toEqual(saved.receipt.baseline);
          expect(role.receipt.baseline).toEqual(saved.receipt.baseline);
          expect(full.candidate.transform.placedBox.bottom).toBeCloseTo(997 * 0.9);
          expect(saved.receipt.derived?.logoClearance).toMatchObject({
            native: { intersectingPixels: 0 }, review: { intersectingPixels: 0 },
          });
          expect(full.receipt.planDigest).toBe(role.receipt.planDigest);
        } else {
          expect(full.receipt.outputPixelDigest).toBe(mainDigests[shape]);
          expect(saved.receipt.derived?.logoClearance).toBeUndefined();
          expect(projected).toHaveBeenCalledTimes(shape === 'uncertain' ? 0 : 2);
          expect(projected.mock.results.every(result => result.value.intersectingPixels > 0)).toBe(true);
          expect(rendered).not.toHaveBeenCalled();
        }
      }
    } finally {
      projected.mockRestore();
      rendered.mockRestore();
    }
  }, 90_000);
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

  it('measures replacement artwork on the review and native rasters without changing its pixels or neighbouring product', async () => {
    const source = studioProductWithCornerMark({ width: 800, height: 800, withMark: false,
      productBox: { x: 130, y: 74, w: 500, h: 650, rgb: [40, 60, 80] },
    });
    for (let y = 706; y < 724; y++) for (let x = 630; x < 646; x++) {
      source.rgba.set([40, 60, 80, 255], (y * source.width + x) * 4);
    }
    const set = learnBrandMarks([0, 1, 2].map(i => studioProductWithCornerMark({
      productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
    })));
    source.markEvidence = await buildLocalMethodMarkEvidence(source, set);
    const base = await whiteMethod();
    const width = 96, height = 32;
    const checks = base.artifact.checks as Parameters<typeof finishLocalMethodReview>[2];
    const measure = vi.spyOn(brandMarks, 'measureReplacementLogoVisibility');
    const variations = ['missing-wordmark', 'knockout', 'antialias', 'single-colour', 'gradient'] as const;
    try {
      for (const variant of variations) {
        const rgba = new Uint8Array(width * height * 4);
        for (let y = 2; y < 30; y++) for (let x = 3; x < 93; x++) {
          const icon = x < 26;
          const glyph = x >= 32 && (x % 10 < 7) && y >= 7 && y < 25;
          if (variant === 'knockout' ? glyph || (icon && y > 9 && y < 22 && x > 9 && x < 20) : !icon && !glyph) continue;
          const value = variant === 'missing-wordmark' && !icon ? 252 : variant === 'gradient' ? Math.round(32 + 223 * x / 92) : 40;
          const alpha = variant === 'antialias' && (y === 2 || y === 29 || (glyph && x % 10 === 0)) ? 48 : 255;
          rgba.set([value, value, value, alpha], (y * width + x) * 4);
        }
        const mark = await encodeReplacementMarkPng({ width, height, rgba, size: 0.12, inset: 0.02 });
        const method = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25,
          targetProfile: { ...base.artifact.targetProfile, width: 800, height: 800 },
          logos: { policy: 'replace', mark },
        } };
        const review = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
        const direct = await runLocalMethod(method, source);
        if (review.status !== 'review-draft' || direct.status !== 'checks-passed') {
          throw new Error(`${variant}: ${[...review.receipt.failures, ...direct.receipt.failures].join(', ')}`);
        }
        const full = await finishLocalMethodReview(review.candidate, review.receipt, checks, {});
        if (full.status !== 'checks-passed') throw new Error(full.receipt.failures.join(', '));
        const assetDigest = await sha256Bytes(rgba);
        for (const result of [review, direct, full]) {
          expect(result.receipt.replacementLogoVisibility !== undefined, variant).toBe(variant === 'missing-wordmark');
          expect(result.receipt.logoDigest).toBe(assetDigest);
          expect(result.candidate.logo?.rgba).toEqual(rgba);
          expect(result.receipt.planDigest).toBe(direct.receipt.planDigest);
        }
        expect(full.receipt.outputPixelDigest).toBe(direct.receipt.outputPixelDigest);
      }
      expect(measure).toHaveBeenCalledTimes(15);
      expect(measure.mock.results.filter(result => result.value).map(result => result.value.lowContrastFraction))
        .toEqual([expect.closeTo(0.54, 1), expect.closeTo(0.54, 1), expect.closeTo(0.54, 1)]);
      for (const [logo, paper, composite, canvasWidth] of measure.mock.calls) {
        const { box, rgba } = logo;
        let changedInside = 0, changedOutside = 0;
        for (let p = 0; p < paper.length; p += 4) {
          if (paper[p] === composite[p] && paper[p + 1] === composite[p + 1]
            && paper[p + 2] === composite[p + 2] && paper[p + 3] === composite[p + 3]) continue;
          const x = (p / 4) % canvasWidth - box.x;
          const y = Math.floor(p / 4 / canvasWidth) - box.y;
          if (x >= 0 && x < box.width && y >= 0 && y < box.height && rgba[(y * box.width + x) * 4 + 3]) changedInside++;
          else changedOutside++;
        }
        expect(changedInside).toBeGreaterThan(0);
        expect(changedOutside).toBe(0);
      }
    } finally {
      measure.mockRestore();
    }
  }, 60_000);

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

  it('places replacement logos with independent horizontal and vertical insets while keeping single-inset looks equal on both axes', async () => {
    const learnedSet = learnBrandMarks([0, 1, 2].map(i => studioProductWithCornerMark({
      width: 240, height: 240,
      productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
      withMark: true,
    })));
    const clean = studioProductWithCornerMark({ width: 600, height: 600, productBox: { x: 160, y: 60, w: 280, h: 460 }, withMark: false });
    const cleanEvidence = await buildLocalMethodMarkEvidence(clean, learnedSet);
    const logoRgba = new Uint8Array(80 * 20 * 4);
    for (let i = 0; i < 80 * 20; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const asymmetric = await encodeReplacementMarkPng({
      width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
    });
    const legacy = await encodeReplacementMarkPng({
      width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.23, inset: 0.02,
    });
    const base = await whiteMethod();
    const targetProfile = { ...base.artifact.targetProfile, width: 1000, height: 1000 };
    const asymMethod = { ...base, artifact: { ...base.artifact, targetProfile, logos: { policy: 'replace' as const, mark: asymmetric }, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };
    const legacyMethod = { ...base, artifact: { ...base.artifact, targetProfile, logos: { policy: 'replace' as const, mark: legacy }, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };

    const asymRes = await runLocalMethod(asymMethod, { ...clean, markEvidence: cleanEvidence });
    expect(asymRes.status).toBe('checks-passed');
    if (asymRes.status === 'checks-passed') {
      const box = asymRes.candidate.logo!.box;
      expect(1000 - (box.x + box.width)).toBe(15);
      expect(1000 - (box.y + box.height)).toBe(21);
    }

    const legacyRes = await runLocalMethod(legacyMethod, { ...clean, markEvidence: cleanEvidence });
    expect(legacyRes.status).toBe('checks-passed');
    if (legacyRes.status === 'checks-passed') {
      const box = legacyRes.candidate.logo!.box;
      expect(1000 - (box.x + box.width)).toBe(20);
      expect(1000 - (box.y + box.height)).toBe(20);
    }
  });

  it.each([
    {
      output: [1001, 997], review: [640, 637], nativeBox: [849, 951, 137, 25], reviewBox: [543, 608, 88, 16], solid: false,
      nativeDigest: 'e1f43f8a6c864e696556ceb739f17eb3b5ef65bda14d33aeaf8987ecac6d2a0c',
      outsideDigest: '818958278d6541f1a49af64c20a2935a2331a57bfcf9a79d7d62285dcf938c8e',
      logoDigest: '3a388feaeac769334b97955c2b6ba145e70512fd1f11ba49e760f4b0ef3ceeb6',
    },
    {
      output: [977, 1013], review: [617, 640], nativeBox: [828, 968, 134, 24], reviewBox: [523, 612, 85, 15], solid: false,
      nativeDigest: 'c59e9c37d1cbff53c6fde0b63b9520aa41fec44a8da44e55743958c8e77d5139',
      outsideDigest: '8e8c9a68dfd2ed3fb67bec750dd7e43c3d72337a2ad2ff3d117efa4b2f662137',
      logoDigest: 'ef665ce2733784c84e155eb701e3521ad58712e847356f8937e0829c4c854831',
    },
    {
      output: [641, 639], review: [640, 638], nativeBox: [543, 610, 88, 16], reviewBox: [542, 609, 88, 16], solid: true,
      nativeDigest: 'e7dbb257d3bd1cecb168cebfbf5407eb4b7672de82345354390b4af9211d6083',
      outsideDigest: '9b6cb57cc645b2e2600cd16939609a80079e1f03add9dbe88e5c71b70e204a1f',
      logoDigest: 'a737f73f893bcdd40f40e3adfe09a0f7cda29e22f9cb92957d2b90cffdce87fb',
    },
  ] as const)('samples approved logo artwork directly for a deferred $output review', async fixture => {
    const { output: [width, height], review, nativeBox, reviewBox: [x, y, w, h], solid } = fixture;
    const ink = [62, 78, 98] as const;
    const learnedSet = learnBrandMarks([0, 1, 2].map(i => studioProductWithCornerMark({
      productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
    })));
    const clean = studioProductWithCornerMark({
      width: 600, height: 600, productBox: { x: 160, y: 60, w: 280, h: 460, rgb: ink }, withMark: false,
    });
    const source = { ...clean, markEvidence: await buildLocalMethodMarkEvidence(clean, learnedSet) };
    const art = { width: 159, height: 29, rgba: new Uint8Array(159 * 29 * 4) };
    for (let y = 0; y < art.height; y++) {
      for (let x = 0; x < art.width; x++) {
        const pixel = solid || x % 4 === 0 ? [...ink, 255]
          : x % 4 === 1 && y % 3 !== 0 ? [188, 36, 17, 96]
          : [14, 220, 41, 0];
        art.rgba.set(pixel, (y * art.width + x) * 4);
      }
    }
    const mark = await encodeReplacementMarkPng({
      ...art, corner: 'bottom-right', size: 0.137, insetX: 0.015, insetY: 0.021,
    });
    const base = await whiteMethod();
    const method = { ...base, artifact: {
      ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width, height },
      logos: { policy: 'replace' as const, mark }, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const,
    } };
    const draft = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
    if (draft.status !== 'review-draft' || !draft.candidate.logo) throw new Error(draft.receipt.failures.join(', '));
    const { logo, preview } = draft.candidate;
    expect([logo.box.x, logo.box.y, logo.width, logo.height]).toEqual(nativeBox);
    expect([preview.width, preview.height]).toEqual(review);

    const reference = referenceLogoOnWhite(art, w, h);
    const actual = new Uint8Array(reference.length);
    const outside = preview.rgba.slice();
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * preview.width + x) * 4;
      actual.set(preview.rgba.subarray(start, start + w * 4), row * w * 4);
      outside.fill(0, start, start + w * 4);
    }

    const direct = await runLocalMethod(method, source);
    const checks = method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2];
    const finished = await finishLocalMethodReview(draft.candidate, draft.receipt, checks, {});
    if (direct.status !== 'checks-passed' || finished.status !== 'checks-passed') {
      throw new Error([...direct.receipt.failures, ...finished.receipt.failures].join(', '));
    }
    expect(await sha256Bytes(outside)).toBe(fixture.outsideDigest);
    expect(draft.receipt.logoDigest).toBe(fixture.logoDigest);
    expect(direct.receipt.outputPixelDigest).toBe(fixture.nativeDigest);
    expect(finished.receipt.outputPixelDigest).toBe(fixture.nativeDigest);
    expect(finished.candidate.logo).toEqual(direct.candidate.logo);
    let driftedPixels = 0;
    for (let i = 0; i < actual.length; i += 4) {
      if (actual.subarray(i, i + 4).some((value, channel) => value !== reference[i + channel])) driftedPixels++;
    }
    expect(driftedPixels).toBe(0);
  });

  it('uses the prepared logo when an approved canvas anchor changes the artwork', async () => {
    const markSet = learnBrandMarks([0, 1, 2].map(i => studioProductWithCornerMark({
      productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
    })));
    const clean = studioProductWithCornerMark({
      width: 600, height: 600, productBox: { x: 160, y: 60, w: 280, h: 460 }, withMark: false,
    });
    const source = { ...clean, markEvidence: await buildLocalMethodMarkEvidence(clean, markSet) };
    const art = { width: 159, height: 29, rgba: new Uint8Array(159 * 29 * 4).fill(255) };
    for (let y = 8; y < 21; y++) {
      for (let x = 21; x < 138; x++) art.rgba.set([45, 52, 61, 255], (y * art.width + x) * 4);
    }
    const mark = await encodeReplacementMarkPng({
      ...art, placement: 'canvas-anchor', corner: 'bottom-right', size: 0.137, insetX: 0.015, insetY: 0.021,
    });
    const base = await whiteMethod();
    const method = { ...base, artifact: {
      ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width: 701, height: 697 },
      logos: { policy: 'replace' as const, mark }, maxEnlargement: 1.25,
    } };
    const draft = await runLocalMethod(method, source, {}, undefined, undefined, 'review');
    if (draft.status !== 'review-draft' || !draft.candidate.logo) throw new Error(draft.receipt.failures.join(', '));
    const { logo, preview } = draft.candidate;
    const scale = preview.width / draft.candidate.width;
    const x = Math.round(logo.box.x * scale), y = Math.round(logo.box.y * scale);
    const width = Math.round(logo.width * scale), height = Math.round(logo.height * scale);
    const expected = referenceLogoOnWhite(logo, width, height);
    expect(referenceLogoOnWhite(art, width, height)).not.toEqual(expected);
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * preview.width + x) * 4;
      expect(preview.rgba.subarray(start, start + width * 4)).toEqual(expected.subarray(row * width * 4, (row + 1) * width * 4));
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

  it('centres reported locker photos horizontally after clearing the old badge without speck-induced left shift', async () => {
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '78-66165gy-u_f.jpg')) && existsSync(join(dir, '17-72024BL-U_f1.jpg')));
    if (!lockersDir) return;
    const decodeJpeg = async (file: string) => {
      const dec = jpeg.decode(await readFile(join(lockersDir, file)), { useTArray: true, maxResolutionInMP: 100 });
      return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };
    const files = (await readSmbLockerPhotoNames(join(lockersDir, '..'))).filter(f => f.endsWith('.jpg'));
    const imgs = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
    // Learn from the locker catalogue (first 25 JPEGs + target photos with corner badges include enough distinct witnesses).
    const targets = ['10-54368TN-A_f.jpg', '17-72024BL-U_f1.jpg', '77-64358gy-u_f.jpg', '78-66165gy-u_f.jpg'];
    for (const f of new Set([...files.slice(0, 25), ...targets])) imgs.set(f, await decodeJpeg(f));
    const markSet = learnBrandMarks([...imgs.values()]);

    const logoRgba = new Uint8Array(80 * 20 * 4);
    for (let i = 0; i < 80 * 20; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
    });
    const base = await whiteMethod();
    for (const file of targets) {
      const img = imgs.get(file)!;
      const markEvidence = await buildLocalMethodMarkEvidence(img, markSet);
      expect(markEvidence?.mark?.onPlainBackground, `${file} mark verified`).toBe(true);
      const method = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: img.width, height: img.height },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          logos: { policy: 'replace' as const, mark: replacementMark },
          maxEnlargement: 1,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const res = await runLocalMethod(method, {
        ...img, identity: file, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb', markEvidence,
      });
      expect(res.status, file).toBe('checks-passed');
      if (res.status === 'checks-passed') {
        const pb = res.candidate.transform.placedBox;
        const dx = (pb.left + pb.right) / 2 - img.width / 2;
        expect(Math.abs(dx), `${file} horizontal offset`).toBeLessThanOrEqual(1);
      }
    }
  }, 30_000);

  it('recognises a photo that already carries the replacement logo as ready with one logo and product untouched', async () => {
    const w = 600, h = 600;
    const logoW = 144, logoH = 38;
    const logoRgba = new Uint8Array(logoW * logoH * 4).fill(255);
    const paintBox = (buf: Uint8Array, bw: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        buf.set([rgb[0], rgb[1], rgb[2], 255], (y * bw + x) * 4);
      }
    };
    for (let k = 0; k < 7; k++) paintBox(logoRgba, logoW, 5 + k * 19, 4, 14, 15, [42, 60, 82]);
    paintBox(logoRgba, logoW, 5, 22, logoW - 10, 3, [42, 60, 82]);
    for (let k = 0; k < 12; k++) paintBox(logoRgba, logoW, 5 + k * 11, 28, 7, 6, [158, 160, 164]);

    const rgba = new Uint8Array(w * h * 4).fill(255);
    paintBox(rgba, w, 170, 36, 260, 520, [52, 54, 58]);
    const ox = w - 9 - logoW, oy = h - 13 - logoH;
    for (let y = 0; y < logoH; y++) {
      for (let x = 0; x < logoW; x++) {
        const sp = (y * logoW + x) * 4, dp = ((oy + y) * w + (ox + x)) * 4;
        rgba.set(logoRgba.subarray(sp, sp + 4), dp);
      }
    }
    const alreadyBranded: LocalMethodSource = {
      width: w, height: h, rgba, identity: 'already-branded', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    };
    const mark = await encodeReplacementMarkPng({
      width: logoW, height: logoH, rgba: logoRgba, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
    });
    const base = await whiteMethod();
    const replaceMethod = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 600, height: 600 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        logos: { policy: 'replace' as const, mark },
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };

    // Standalone (no markEvidence) AND with a catalogue markSet containing a different old logo both succeed!
    const oldSamples = [0, 1, 2].map(i => studioProductWithCornerMark({
      width: 240, height: 240, productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
    }));
    const oldSet = learnBrandMarks(oldSamples);
    const catEvidence = await buildLocalMethodMarkEvidence(alreadyBranded, oldSet);
    for (const source of [alreadyBranded, { ...alreadyBranded, markEvidence: catEvidence }]) {
      const res = await runLocalMethod(replaceMethod, source);
      expect(res.status).toBe('checks-passed');
      if (res.status === 'checks-passed') {
        expect(res.receipt.derived?.markAction).toBe('kept');
        expect(res.candidate.logo).toBeDefined();
        // Corner logo excluded from product matte so product stays centred and logo is placed once.
        expect(res.candidate.mask[(oy + 10) * w + (ox + 15)]).toBe(0);
        const pb = res.candidate.transform.placedBox;
        expect(Math.abs((pb.left + pb.right) / 2 - 300)).toBeLessThanOrEqual(1);
      }
    }

    // Real owner reference photo test when fixtures are present on disk.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const refSource: LocalMethodSource = {
        width: refPng.width, height: refPng.height, rgba: refPng.data,
        identity: 'owner-reference', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const refEv = await buildLocalMethodMarkEvidence(refSource, oldSet);
      const refRes = await runLocalMethod(refMethod, { ...refSource, markEvidence: refEv });
      expect(refRes.status).toBe('checks-passed');
      if (refRes.status === 'checks-passed') {
        expect(refRes.receipt.derived?.markAction).toBe('kept');
        const lb = refRes.candidate.logo!.box;
        expect(1000 - (lb.x + lb.width)).toBe(15);
        expect(1000 - (lb.y + lb.height)).toBe(21);
        // Existing corner logo is excluded from the product matte; locker stays centred.
        expect(refRes.candidate.mask[945 * 1000 + 820]).toBe(0);
        const pb = refRes.candidate.transform.placedBox;
        expect(Math.abs((pb.left + pb.right) / 2 - 500)).toBeLessThanOrEqual(1);
      }
    }
  }, 30_000);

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

    // Real designer locker photo (80-designer-*) when present on disk: held as margin-text, not overlay-text.
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '80-designer-single-tier-3wide-31365gry_f.jpg')));
    if (lockersDir) {
      const dec = jpeg.decode(await readFile(join(lockersDir, '80-designer-single-tier-3wide-31365gry_f.jpg')), { useTArray: true, maxResolutionInMP: 100 });
      const img = { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
      const res80 = await runLocalMethod(method400, {
        ...img, identity: 'designer-80', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(res80.status).toBe('needs-check');
      expect(res80.receipt.failures).toEqual(['margin-text']);
    }
  });

  it('centres explicit and implicit kept logos while preserving native logo ink', async () => {
    const samples = [0, 1, 2].map(i => studioProductWithCornerMark({
      width: 320, height: 320,
      productBox: { x: 84 + i * 6, y: 12 + i * 4, w: 120, h: 250, rgb: [58 + i * 28, 86, 118 - i * 18] },
      withMark: true,
    }));
    const markSet = learnBrandMarks(samples);
    expect(markSet.templates).toHaveLength(1);

    const markedTall = studioProductWithCornerMark({
      width: 320, height: 320,
      productBox: { x: 60, y: 16, w: 200, h: 264, rgb: [72, 88, 108] },
      withMark: true,
    });
    const unmarkedTall = studioProductWithCornerMark({
      width: 320, height: 320,
      productBox: { x: 60, y: 16, w: 200, h: 264, rgb: [72, 88, 108] },
      withMark: false,
    });
    const markEvidence = await buildLocalMethodMarkEvidence(markedTall, markSet);
    expect(markEvidence?.mark?.onPlainBackground).toBe(true);

    const logoRgba = new Uint8Array(80 * 20 * 4);
    for (let i = 0; i < 80 * 20; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.25, insetX: 0.02, insetY: 0.02,
    });
    const base = await whiteMethod();
    const mk = (logos?: { policy: 'keep' } | { policy: 'replace'; mark: typeof replacementMark }) => ({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 320, height: 320 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        ...(logos ? { logos } : {}),
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    });

    const original = markedTall.rgba.slice();
    const planner = vi.spyOn(framing, 'planLocalMethodLayout');
    try {
      const outputDigests = [];
      for (const logos of [undefined, { policy: 'keep' } as const]) {
        planner.mockClear();
        const result = await runLocalMethod(mk(logos), { ...markedTall, markEvidence });
        expect(result.status).toBe('checks-passed');
        if (result.status !== 'checks-passed') throw new Error('Kept-logo Look did not render');
        const { transform, preview, logo } = result.candidate;
        expect.soft(planner.mock.calls[0]?.[5]).toMatchObject({
          reservedMark: expect.any(Object), preferVerticalClearance: true,
        });
        expect.soft(Math.abs((transform.placedBox.left + transform.placedBox.right) / 2 - 160)).toBeLessThanOrEqual(1);
        if (!logo) throw new Error('Kept logo was not retained');
        expect(framing.overlapsMarkClearance(transform.placedBox, logo.box, result.candidate)).toBe(false);
        outputDigests.push(result.receipt.outputPixelDigest);
        let inkPixels = 0;
        for (let y = 298; y < 314; y++) {
          for (let x = 264; x < 312; x++) {
            const start = (y * 320 + x) * 4;
            const pixel = original.subarray(start, start + 4);
            if (pixel[0]! > 220) continue;
            inkPixels++;
            expect(preview.rgba.subarray(start, start + 4)).toEqual(pixel);
          }
        }
        expect(inkPixels).toBe(636);
      }
      expect(outputDigests[0]).toBe(outputDigests[1]);
      expect(markedTall.rgba).toEqual(original);
    } finally {
      planner.mockRestore();
    }

    const noMark = await runLocalMethod(mk({ policy: 'keep' }), unmarkedTall);
    const current = mk({ policy: 'keep' });
    const legacyCatalog = await loadLegacyLocalMethodCatalog();
    const legacy = { ...current, artifact: {
      ...current.artifact,
      helpers: current.artifact.helpers.map(helper => ({
        ...helper, digest: legacyCatalog.helpers.find(entry => entry.op === helper.op)!.digest,
      })),
      checks: current.artifact.checks.map(check => ({
        ...check, digest: legacyCatalog.checks.find(entry => entry.metric === check.metric)!.digest,
      })),
    } };
    expect(matchesLegacyLocalMethodCatalog(legacy.artifact)).toBe(true);
    const legacyMark = await runLocalMethod(legacy, { ...markedTall, markEvidence });
    expect(noMark).toMatchObject({ status: 'checks-passed', receipt: { failures: [] } });
    expect(legacyMark).toMatchObject({ status: 'checks-passed', receipt: { failures: [] } });
    expect(noMark.receipt.outputPixelDigest).toBe('faa1bad48e1d1c155ad7b928437c8cd78e6a00303d3f8a1e0a1eca9ad5c03b77');
    expect(legacyMark.receipt.outputPixelDigest).toBe('c583b442267cd7a94a3f7bea81bf28a5adacd86d495476e5fb2ca0924869c313');

    // A replacement added to an unmarked photo uses the scale-first band.
    const unmarkedEvidence = await buildLocalMethodMarkEvidence(unmarkedTall, markSet);
    const resReplaceUnmarked = await runLocalMethod(mk({ policy: 'replace', mark: replacementMark }), { ...unmarkedTall, markEvidence: unmarkedEvidence });
    expect(resReplaceUnmarked.status).toBe('checks-passed');
    if (resReplaceUnmarked.status === 'checks-passed') {
      const centerX = (resReplaceUnmarked.candidate.transform.placedBox.left + resReplaceUnmarked.candidate.transform.placedBox.right) / 2;
      expect(centerX).toBeLessThan(150);
    }

    // Clearing a verified mark before replacement still prefers vertical clearance.
    const resReplaceMarked = await runLocalMethod(mk({ policy: 'replace', mark: replacementMark }), { ...markedTall, markEvidence });
    expect(resReplaceMarked.status).toBe('checks-passed');
    if (resReplaceMarked.status === 'checks-passed') {
      const centerX = (resReplaceMarked.candidate.transform.placedBox.left + resReplaceMarked.candidate.transform.placedBox.right) / 2;
      expect(Math.abs(centerX - 160)).toBeLessThanOrEqual(1);
    }

    // Matching logo ink at the product edge still belongs to the product.
    const ink = [20, 88, 156, 255];
    const neighbour = { ...markedTall, rgba: original.slice() };
    for (let y = 268; y < 280; y++) {
      for (let x = 252; x < 260; x++) neighbour.rgba.set(ink, (y * 320 + x) * 4);
    }
    const enlargeFixture = (source: LocalMethodSource) => {
      const width = source.width * 3, height = source.height * 3;
      const rgba = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const offset = (Math.floor(y / 3) * source.width + Math.floor(x / 3)) * 4;
          rgba.set(source.rgba.subarray(offset, offset + 4), (y * width + x) * 4);
        }
      }
      return { ...source, width, height, rgba };
    };
    const native = enlargeFixture(neighbour);
    const nativeMarks = learnBrandMarks(samples.map(enlargeFixture));
    const input = { ...native, markEvidence: await buildLocalMethodMarkEvidence(native, nativeMarks) };
    const method = { ...current, artifact: { ...current.artifact, targetProfile: {
      ...current.artifact.targetProfile, width: native.width, height: native.height,
    } } };
    const review = await runLocalMethod(method, input, {}, undefined, undefined, 'review');
    if (review.status !== 'review-draft') throw new Error(`${review.status}: ${review.receipt.failures.join(', ')}`);
    const kept = await finishLocalMethodReview(
      review.candidate, review.receipt, method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2], {},
    );
    if (kept.status !== 'checks-passed') throw new Error(kept.receipt.failures.join(', '));
    expect(review.candidate.preview.width).toBeLessThan(kept.candidate.preview.width);
    for (const candidate of [review.candidate, kept.candidate]) {
      const { transform, preview } = candidate;
      expect((transform.placedBox.left + transform.placedBox.right) / 2).toBeCloseTo(native.width / 2);
      expect(candidate.mask[823 * native.width + 766]).toBe(255);
      const previewScale = preview.width / native.width;
      const x = Math.floor((766.5 * transform.scale + transform.translateX) * previewScale);
      const y = Math.floor((823.5 * transform.scale + transform.translateY) * previewScale);
      const offset = (y * preview.width + x) * 4;
      expect([...preview.rgba.subarray(offset, offset + 4)]).toEqual(ink);
    }
  }, 15_000);

  it('pins real-photo exports for both explicit and implicit logo keep', async () => {
    const base = await whiteMethod();
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));
    const lockers1000Dir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers-1000'),
      devPhotosPath('smb/lockers-1000'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));
    if (lockersDir && lockers1000Dir) {
      // Re-pinned for a28b8a4d0d (merge a1e2f31bf5, cx/mtcedge, declared identity-change for shadow-keep Looks): the rim
      // pass drops sharpening halos and kept shade is carried under the soft edge, so 23-344 pixels per photo near the
      // matte rim get darker (max 14 levels); status, framing, matte and mark evidence are unchanged.
      const expectedDigests: Readonly<Record<string, string>> = {
        '01-61362GY-A_f1.jpg': '8d2625b628f0101257fb26fbc09f9d8d97a47092fcb9b2bd7eeddd31d2606c36',
        '06-66016TN-A_f.jpg': 'cf18eb0adb6cd8e4ec3a3bd7dd570c601e104e5c08f975b701ad019a982074c4',
        '10-54368TN-A_f.jpg': '8894119cc377de0c54930946c25e08cce3c928a5deaa8366e025cf34732c098e',
        '29-41361SW_f.jpg': '54420b2a615069e0e0b528ac2bd3d6fe7b30754253081d5c098dc2fcafc28f5a',
        '34-46368WF_f.jpg': 'bae03e9658b599ee1615344dac572436e5b03130522f4dd1d3b413250e18d084',
        '78-66165gy-u_f.jpg': '934a524c2a21a293b4e1d1b1e8aa946757c5570ef1d04c23956e3c65c084e22d',
        '79-92368gy-u_f2.jpg': 'b2b6a553a5b2b528075bb980f67601d0617a40b7f5da8db774cf26c877858453',
      };
      const decodePhoto = async (path: string) => {
        const buf = await readFile(path);
        if (path.endsWith('.png')) {
          const p = await decodePngPixels(new Uint8Array(buf));
          return { width: p.width, height: p.height, rgba: p.data };
        }
        const d = jpeg.decode(buf, { useTArray: true, maxResolutionInMP: 100 });
        return { width: d.width, height: d.height, rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength) };
      };
      const allFiles = (await readSmbLockerPhotoNames(join(lockersDir, '..'))).filter(f => /\.(jpg|png)$/i.test(f));
      const loaded = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
      for (const f of allFiles) {
        const upgraded = f !== '64-18-23364BLU_f.jpg' && existsSync(join(lockers1000Dir, f))
          ? join(lockers1000Dir, f)
          : join(lockersDir, f);
        loaded.set(f, await decodePhoto(upgraded));
      }
      const catSet = learnBrandMarks([...loaded.values()]);
      const mk1000 = (logos?: { policy: 'keep' }) => ({
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          checks: [
            ...base.artifact.checks.map(c =>
              c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
                : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
          ],
          ...(logos ? { logos } : {}),
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      });
      const methodAbsent = mk1000(undefined);
      const methodKeep = mk1000({ policy: 'keep' });
      for (const [file, expectedDigest] of Object.entries(expectedDigests)) {
        const img = loaded.get(file)!;
        const ev = await buildLocalMethodMarkEvidence(img, catSet);
        const src: LocalMethodSource = {
          ...img, identity: file, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb', markEvidence: ev,
        };
        const rA = await runLocalMethod(methodAbsent, src);
        const rK = await runLocalMethod(methodKeep, src);
        expect(rA.status, `${file} absent`).toBe('checks-passed');
        expect(rK.status, `${file} keep`).toBe('checks-passed');
        expect.soft(rA.receipt.outputPixelDigest, `${file} absent digest`).toBe(expectedDigest);
        expect.soft(rK.receipt.outputPixelDigest, `${file} keep digest`).toBe(expectedDigest);
      }
      // Under keep-size with default keepSizeMinFill (0.5), 320px locker thumbnails are held instead of left tiny in a 1000px frame.
      for (const smallFile of ['17-72024BL-U_f1.jpg', '22-OpenAccess_G11.jpg']) {
        const img = loaded.get(smallFile)!;
        const res = await runLocalMethod(methodAbsent, {
          ...img,
          identity: smallFile,
          revision: '1',
          decoder: 'test-srgb',
          orientation: 1,
          profile: 'srgb',
          markEvidence: await buildLocalMethodMarkEvidence(img, catSet),
        });
        expect(res.status, `${smallFile} keep-size`).toBe('needs-check');
        expect(res.receipt.failures, `${smallFile} failures`).toEqual(['source-enlargement-required']);
      }
    }
  }, 60_000);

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

    // Case C: real owner reference photo with a 4x8 light-gray accessory at (745, 951) outside mark.box in the admitted matte
    // must never return Ready with the accessory erased.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const cleanRun = await runLocalMethod(refMethod, {
        width: refPng.width, height: refPng.height, rgba: refPng.data,
        identity: 'ref-clean', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(cleanRun.status).toBe('checks-passed');
      if (cleanRun.status === 'checks-passed') {
        const modRgba = refPng.data.slice();
        const modAlpha = cleanRun.candidate.mask.slice();
        for (let y = 951; y < 959; y++) for (let x = 745; x < 749; x++) {
          modRgba.set([200, 200, 200, 255], (y * 1000 + x) * 4);
          modAlpha[y * 1000 + x] = 240;
        }
        const modDigest = await sha256Bytes(modRgba);
        const modRun = await runLocalMethod(refMethod, {
          width: 1000, height: 1000, rgba: modRgba,
          identity: 'ref-accessory', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
          evidence: { width: 1000, height: 1000, pixelDigest: modDigest, alpha: modAlpha, confidence: 0.99, route: 'admitted-matte' },
        });
        // Accessory at (745, 951) is never silently zeroed to return Ready.
        expect(modRun.status).toBe('needs-check');
      }
    }
  }, 30_000);

  it('excuses text only inside the matched replacement logo, rejects crimson/altered variants as logo-differs, and still matches JPEG Q70', async () => {
    const w = 600, h = 600;
    const logoW = 144, logoH = 38;
    const paintBox = (buf: Uint8Array, bw: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        buf.set([rgb[0], rgb[1], rgb[2], 255], (y * bw + x) * 4);
      }
    };
    const makeWordmark = (primary: readonly [number, number, number]) => {
      const buf = new Uint8Array(logoW * logoH * 4).fill(255);
      for (let k = 0; k < 7; k++) paintBox(buf, logoW, 5 + k * 19, 4, 14, 15, primary);
      paintBox(buf, logoW, 5, 22, logoW - 10, 3, primary);
      for (let k = 0; k < 12; k++) paintBox(buf, logoW, 5 + k * 11, 28, 7, 6, [158, 160, 164]);
      return buf;
    };
    const navyLogo = makeWordmark([42, 60, 82]);
    const crimsonLogo = makeWordmark([182, 24, 34]);
    const ox = w - 9 - logoW, oy = h - 13 - logoH;
    const makePhotoWithLogo = (logoBuf: Uint8Array) => {
      const rgba = new Uint8Array(w * h * 4).fill(255);
      paintBox(rgba, w, 170, 36, 260, 520, [52, 54, 58]);
      for (let y = 0; y < logoH; y++) for (let x = 0; x < logoW; x++) {
        rgba.set(logoBuf.subarray((y * logoW + x) * 4, (y * logoW + x) * 4 + 4), ((oy + y) * w + (ox + x)) * 4);
      }
      return rgba;
    };
    const base = await whiteMethod();
    const mkReplace = async (logoBuf: Uint8Array) => {
      const mark = await encodeReplacementMarkPng({
        width: logoW, height: logoH, rgba: logoBuf, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      return {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: w, height: h },
          helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
          logos: { policy: 'replace' as const, mark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
    };
    const navyMethod = await mkReplace(navyLogo);
    const crimsonMethod = await mkReplace(crimsonLogo);

    // 1. Recoloured crimson logo in corner under navy look -> logo-differs (never silently replaced).
    const crimsonInCorner = makePhotoWithLogo(crimsonLogo);
    const resCrimsonDiffers = await runLocalMethod(navyMethod, {
      width: w, height: h, rgba: crimsonInCorner, identity: 'crimson-differs', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    });
    expect(resCrimsonDiffers.status).toBe('needs-check');
    expect(resCrimsonDiffers.receipt.failures).toEqual(['logo-differs']);

    // 2. Altered lettering in corner logo under navy look -> logo-differs (never silently replaced).
    const alteredCorner = makePhotoWithLogo(navyLogo);
    paintBox(alteredCorner, w, ox + 5 + 3 * 19, oy + 4, 14, 15, [255, 255, 255]);
    const resAlteredDiffers = await runLocalMethod(navyMethod, {
      width: w, height: h, rgba: alteredCorner, identity: 'altered-differs', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    });
    expect(resAlteredDiffers.status).toBe('needs-check');
    expect(resAlteredDiffers.receipt.failures).toEqual(['logo-differs']);

    // 3. Matching crimson logo in BOTH recipe and corner + red "SUPER SALE" strokes across the product ->
    //    must STILL fail overlay-text (recognition may only discount text inside the matched logo box!).
    const crimsonWithPromo = makePhotoWithLogo(crimsonLogo);
    for (let k = 0; k < 10; k++) {
      // Thin crimson glyph strokes crossing from the left margin onto the locker body.
      paintBox(crimsonWithPromo, w, 120 + k * 28, 260, 16, 4, [210, 24, 34]);
      paintBox(crimsonWithPromo, w, 120 + k * 28, 260, 4, 24, [210, 24, 34]);
      paintBox(crimsonWithPromo, w, 120 + k * 28, 280, 16, 4, [210, 24, 34]);
    }
    const emptySet = learnBrandMarks([]);
    const promoEvidence = await buildLocalMethodMarkEvidence({ width: w, height: h, rgba: crimsonWithPromo }, emptySet);
    expect(promoEvidence?.overlayText?.confidence).toBe('high');
    for (const ev of [undefined, promoEvidence]) {
      const promoRun = await runLocalMethod(crimsonMethod, {
        width: w, height: h, rgba: crimsonWithPromo, identity: 'crimson-promo', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        ...(ev ? { markEvidence: ev } : {}),
      });
      expect(promoRun.status).toBe('needs-check');
      expect(promoRun.receipt.failures).toEqual(['overlay-text']);
    }

    // 4. True logo re-saved as JPEG quality 70 still matches and returns Ready.
    const trueNavy = makePhotoWithLogo(navyLogo);
    const enc70 = jpeg.encode({ width: w, height: h, data: Buffer.from(trueNavy) }, 70);
    const dec70 = jpeg.decode(enc70.data, { useTArray: true });
    const jpg70Rgba = new Uint8Array(dec70.data.buffer, dec70.data.byteOffset, dec70.data.byteLength);
    const jpg70Run = await runLocalMethod(navyMethod, {
      width: w, height: h, rgba: jpg70Rgba, identity: 'navy-jpg70', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    });
    expect(jpg70Run.status).toBe('checks-passed');
    if (jpg70Run.status === 'checks-passed') {
      expect(jpg70Run.receipt.derived?.markAction).toBe('kept');
    }

    // 5. Real owner reference photo when on disk: JPEG Q70 still Ready; crimson & altered lettering -> logo-differs.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      // Real reference re-saved as JPEG quality 70 -> Ready!
      const refEnc70 = jpeg.encode({ width: refPng.width, height: refPng.height, data: Buffer.from(refPng.data) }, 70);
      const refDec70 = jpeg.decode(refEnc70.data, { useTArray: true });
      const refJpg70 = new Uint8Array(refDec70.data.buffer, refDec70.data.byteOffset, refDec70.data.byteLength);
      const refJpgRes = await runLocalMethod(refMethod, {
        width: refPng.width, height: refPng.height, rgba: refJpg70,
        identity: 'ref-jpg70', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refJpgRes.status).toBe('checks-passed');

      // Real reference with crimson-recoloured corner logo -> logo-differs!
      const refCrimson = refPng.data.slice();
      for (let y = 920; y < 990; y++) for (let x = 740; x < 995; x++) {
        const p = (y * 1000 + x) * 4;
        const r = refCrimson[p]!, g = refCrimson[p + 1]!, b = refCrimson[p + 2]!;
        if (255 - Math.min(r, g, b) > 20 && b > r + 4) {
          const d = 255 - Math.min(r, g, b);
          refCrimson[p] = Math.min(255, Math.round(255 - d * 0.25));
          refCrimson[p + 1] = Math.max(0, Math.round(255 - d * 0.92));
          refCrimson[p + 2] = Math.max(0, Math.round(255 - d * 0.85));
        }
      }
      const refCrimsonRes = await runLocalMethod(refMethod, {
        width: 1000, height: 1000, rgba: refCrimson,
        identity: 'ref-crimson', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refCrimsonRes.status).toBe('needs-check');
      expect(refCrimsonRes.receipt.failures).toEqual(['logo-differs']);

      // Real reference with altered corner lettering -> logo-differs!
      const refAltered = refPng.data.slice();
      paintBox(refAltered, 1000, 830, 932, 16, 20, [255, 255, 255]);
      const refAlteredRes = await runLocalMethod(refMethod, {
        width: 1000, height: 1000, rgba: refAltered,
        identity: 'ref-altered', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refAlteredRes.status).toBe('needs-check');
      expect(refAlteredRes.receipt.failures).toEqual(['logo-differs']);
    }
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

  it('re-running a 22% replace-logo look on its own outputs keeps the logo unchanged with markAction kept', async () => {
    const base = await whiteMethod();
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    const lockers1000Dir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers-1000'),
      devPhotosPath('smb/lockers-1000'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));

    // Synthetic 5-product round-trip at default 22% / 1000px (always runs).
    const synthLogoW = 243, synthLogoH = 59;
    const synthLogo = new Uint8Array(synthLogoW * synthLogoH * 4).fill(255);
    const paintBox = (buf: Uint8Array, bw: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        buf.set([rgb[0], rgb[1], rgb[2], 255], (y * bw + x) * 4);
      }
    };
    for (let k = 0; k < 7; k++) paintBox(synthLogo, synthLogoW, 8 + k * 33, 7, 23, 25, [34, 56, 86]);
    paintBox(synthLogo, synthLogoW, 8, 36, synthLogoW - 16, 4, [34, 56, 86]);
    for (let k = 0; k < 16; k++) paintBox(synthLogo, synthLogoW, 8 + k * 14, 44, 10, 9, [145, 148, 152]);
    const synthMark = await encodeReplacementMarkPng({
      width: synthLogoW, height: synthLogoH, rgba: synthLogo,
      corner: 'bottom-right', size: 0.22, insetX: 0.02, insetY: 0.02,
    });
    const synthMethod = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.1 } : h),
        logos: { policy: 'replace' as const, mark: synthMark },
        maxEnlargement: 1.25,
        whenTooSmall: 'needs-check' as const,
      },
    };
    const synthShapes = [
      { x: 310, y: 80, w: 320, h: 760, rgb: [55, 78, 108] as const },
      { x: 180, y: 120, w: 540, h: 720, rgb: [92, 68, 56] as const },
      { x: 240, y: 160, w: 460, h: 640, rgb: [48, 96, 74] as const },
      { x: 360, y: 70, w: 220, h: 800, rgb: [110, 82, 118] as const },
      { x: 140, y: 200, w: 680, h: 520, rgb: [72, 76, 84] as const },
    ];
    const synthInputs: LocalMethodSource[] = synthShapes.map((shape, i) => {
      const rgba = new Uint8Array(1000 * 1000 * 4).fill(255);
      paintBox(rgba, 1000, shape.x, shape.y, shape.w, shape.h, shape.rgb);
      // Paint a consistent 144x48 old badge in the bottom-right corner across all 5 photos.
      const bx = 1000 - 24 - 144, by = 1000 - 24 - 48;
      paintBox(rgba, 1000, bx, by, 144, 48, [18, 86, 152]);
      for (let k = 0; k < 5; k++) paintBox(rgba, 1000, bx + 12 + k * 25, by + 12, 16, 24, [255, 255, 255]);
      return {
        width: 1000,
        height: 1000,
        rgba,
        identity: `synth-reapply-${i}`,
        revision: '1',
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb',
      };
    });
    const synthOldSet = learnBrandMarks(synthInputs);
    expect(synthOldSet.templates.length).toBeGreaterThanOrEqual(1);
    const synthOutputs: Array<{ rgba: Uint8Array; logoBox: { x: number; y: number; width: number; height: number } }> = [];
    for (const src of synthInputs) {
      const ev = await buildLocalMethodMarkEvidence(src, synthOldSet);
      const first = await runLocalMethod(synthMethod, { ...src, markEvidence: ev });
      expect(first.status, `first run ${src.identity}: ${first.receipt.failures.join(',')}`).toBe('checks-passed');
      if (first.status === 'checks-passed') {
        expect(first.receipt.derived?.markAction).toBe('replaced');
        synthOutputs.push({ rgba: first.candidate.preview.rgba.slice(), logoBox: first.candidate.logo!.box });
      }
    }
    const synthRerunSet = learnBrandMarks(synthOutputs.map(o => ({ width: 1000, height: 1000, rgba: o.rgba })));
    for (const [i, out] of synthOutputs.entries()) {
      const src: LocalMethodSource = {
        width: 1000, height: 1000, rgba: out.rgba,
        identity: `synth-reapply-out-${i}`, revision: '2', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      for (const markSet of [synthOldSet, synthRerunSet]) {
        const ev = await buildLocalMethodMarkEvidence(src, markSet);
        const rerun = await runLocalMethod(synthMethod, { ...src, markEvidence: ev });
        expect(rerun.status).toBe('checks-passed');
        if (rerun.status === 'checks-passed') {
          expect(rerun.receipt.derived?.markAction).toBe('kept');
          const { x, y, width, height } = out.logoBox;
          let maxDiff = 0;
          for (let ly = y; ly < y + height; ly++) {
            for (let lx = x; lx < x + width; lx++) {
              const p = (ly * 1000 + lx) * 4;
              for (let c = 0; c < 3; c++) {
                maxDiff = Math.max(maxDiff, Math.abs(rerun.candidate.preview.rgba[p + c]! - out.rgba[p + c]!));
              }
            }
          }
          expect(maxDiff).toBe(0);
        }
      }
    }

    // Real 5-locker round-trip at default 22% / 1000px when SMB fixtures are present on disk.
    if (refDir && lockers1000Dir) {
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const realMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.22, insetX: 0.02, insetY: 0.02,
      });
      const realMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.1 } : h),
          logos: { policy: 'replace' as const, mark: realMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'needs-check' as const,
        },
      };
      const names = [
        '01-61362GY-A_f1.jpg',
        '02-62362TN-A_f.jpg',
        '03-63362BL-A_f1.jpg',
        '05-66362GY-A_f.jpg',
        '06-66016TN-A_f.jpg',
      ];
      const realInputs: LocalMethodSource[] = await Promise.all(names.map(async name => {
        const dec = jpeg.decode(await readFile(join(lockers1000Dir, name)), { useTArray: true, formatAsRGBA: true });
        return {
          width: dec.width,
          height: dec.height,
          rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength),
          identity: `locker-${name}`,
          revision: '1',
          decoder: 'test-srgb',
          orientation: 1,
          profile: 'srgb',
        };
      }));
      const realOldSet = learnBrandMarks(realInputs);
      expect(realOldSet.templates.length).toBeGreaterThanOrEqual(1);
      const firstOutputs: Array<{ name: string; rgba: Uint8Array; logoBox: { x: number; y: number; width: number; height: number } }> = [];
      for (const [i, src] of realInputs.entries()) {
        const ev = await buildLocalMethodMarkEvidence(src, realOldSet);
        const first = await runLocalMethod(realMethod, { ...src, markEvidence: ev });
        expect(first.status, `first run ${names[i]}`).toBe('checks-passed');
        if (first.status === 'checks-passed') {
          expect(first.receipt.derived?.markAction).toBe('replaced');
          firstOutputs.push({ name: names[i]!, rgba: first.candidate.preview.rgba.slice(), logoBox: first.candidate.logo!.box });
        }
      }
      const rerunSet = learnBrandMarks(firstOutputs.map(o => ({ width: 1000, height: 1000, rgba: o.rgba })));
      for (const out of firstOutputs) {
        const src: LocalMethodSource = {
          width: 1000, height: 1000, rgba: out.rgba,
          identity: `locker-rerun-${out.name}`, revision: '2', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        };
        for (const [label, markSet] of [['old-set', realOldSet], ['rerun-set', rerunSet]] as const) {
          const ev = await buildLocalMethodMarkEvidence(src, markSet);
          const rerun = await runLocalMethod(realMethod, { ...src, markEvidence: ev });
          expect(rerun.status, `${out.name} (${label})`).toBe('checks-passed');
          if (rerun.status === 'checks-passed') {
            expect(rerun.receipt.derived?.markAction, `${out.name} (${label})`).toBe('kept');
            // Logo pixels unchanged and no second logo drawn in any other corner.
            const { x, y, width, height } = out.logoBox;
            let maxDiff = 0;
            for (let ly = y; ly < y + height; ly++) {
              for (let lx = x; lx < x + width; lx++) {
                const p = (ly * 1000 + lx) * 4;
                for (let c = 0; c < 3; c++) {
                  maxDiff = Math.max(maxDiff, Math.abs(rerun.candidate.preview.rgba[p + c]! - out.rgba[p + c]!));
                }
              }
            }
            expect(maxDiff, `${out.name} (${label}) logo pixels`).toBe(0);
            expect(rerun.candidate.logo?.box).toEqual(out.logoBox);
            // Old badge absent in every corner.
            expect(findBrandMark({ width: 1000, height: 1000, rgba: rerun.candidate.preview.rgba }, realOldSet)).toBeNull();
          }
        }
      }
    }
  }, 60_000);

  // Pre-existing single-silhouette limit (also passes on main, not a regression): overlapping items that form one
  // connected foreground silhouette cannot be counted by classical connected-component checks alone.
  it.todo(
    'refuses overlapping multi-item single silhouettes (open/luis-trenker-kosmetikartikel cosmetics group and open/northbridge-street-slip shoe pair) under a single-product look',
  );

  it('supports approved marginText templates to re-frame detached margin captions while keeping check default and all safety guards', async () => {
    const { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng, proposeDetachedMarginMarks } = await import('./methodBrandMarks');
    const base = await whiteMethod();
    const targetProfile = { ...base.artifact.targetProfile, width: 600, height: 600, background: '#ffffff' };
    const mk = (marginText?: import('./methodRecipeTypes').GeneralImageMethodMarginText) => ({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile,
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        ...(marginText !== undefined ? { marginText } : {}),
      },
    });

    const paintRect = (rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) {
        for (let x = x0; x < x0 + rw; x++) {
          const p = (y * w + x) * 4;
          rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
        }
      }
    };
    const paintThinLine = (rgba: Uint8Array, w: number, x0: number, y0: number, count: number, rgb: readonly [number, number, number] = [90, 90, 90]) => {
      for (let i = 0; i < count; i++) {
        const gx = x0 + i * 15;
        paintRect(rgba, w, gx, y0, 2, 18, rgb);
        if (i % 3 === 0) {
          // E-shape
          paintRect(rgba, w, gx, y0, 10, 2, rgb);
          paintRect(rgba, w, gx, y0 + 8, 8, 2, rgb);
          paintRect(rgba, w, gx, y0 + 16, 10, 2, rgb);
        } else if (i % 3 === 1) {
          // H-shape
          paintRect(rgba, w, gx + 8, y0, 2, 18, rgb);
          paintRect(rgba, w, gx, y0 + 8, 10, 2, rgb);
        } else {
          // L-shape
          paintRect(rgba, w, gx, y0 + 16, 10, 2, rgb);
        }
      }
    };

    // 1. Detached multi-line margin caption beside an off-centre product
    const detachedRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(detachedRgba, 600, 320, 60, 220, 480, [68, 76, 88]);
    paintThinLine(detachedRgba, 600, 36, 170, 8);
    paintThinLine(detachedRgba, 600, 44, 200, 6);
    paintThinLine(detachedRgba, 600, 56, 230, 3);
    const detachedSource: LocalMethodSource = {
      width: 600, height: 600, rgba: detachedRgba, identity: 'detached-caption', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    };

    // Older look (marginText omitted) and explicit 'check' both hold as margin-text.
    const defaultRes = await runLocalMethod(mk(), detachedSource);
    expect(defaultRes.status).toBe('needs-check');
    expect(defaultRes.receipt.failures).toEqual(['margin-text']);
    const checkRes = await runLocalMethod(mk('check'), detachedSource);
    expect(checkRes.status).toBe('needs-check');
    expect(checkRes.receipt.failures).toEqual(['margin-text']);

    // Propose & approve the detached caption mark; legacy 'leave-out' is no longer accepted.
    const proposal = proposeDetachedMarginMarks({ width: 600, height: 600, rgba: detachedRgba });
    expect(proposal.found).toBe(true);
    const approvedMarks = await Promise.all(proposal.marks.map(m => encodeApprovedMarginMarkPng(m.crop)));
    const approvedSetting = await buildApprovedMarginTextSetting(approvedMarks);

    // With approved marginText templates, caption is left out, product is centred, and candidate.source retains original pixels for Before/After.
    const leaveOutRes = await runLocalMethod(mk(approvedSetting), detachedSource);
    expect(leaveOutRes.status).toBe('checks-passed');
    if (leaveOutRes.status === 'checks-passed') {
      expect(leaveOutRes.receipt.derived?.marginTextLeftOut).toBe(true);
      const centerX = (leaveOutRes.candidate.transform.placedBox.left + leaveOutRes.candidate.transform.placedBox.right) / 2;
      expect(Math.abs(centerX - 300)).toBeLessThanOrEqual(4);
      // Original caption pixels remain intact in candidate.source.rgba (for Before/After) and absent from preview.
      const captionPixel = (170 * 600 + 36) * 4;
      expect(leaveOutRes.candidate.source.rgba[captionPixel]).toBe(90);
      expect(leaveOutRes.candidate.preview.rgba[captionPixel]).toBe(255);
    }

    // 2. Caption touching the product's floor shadow stays held as margin-text even with approved templates.
    const shadowRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(shadowRgba, 600, 320, 60, 220, 460, [68, 76, 88]);
    paintRect(shadowRgba, 600, 120, 505, 420, 24, [238, 238, 238]);
    paintThinLine(shadowRgba, 600, 125, 492, 8);
    const shadowRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: shadowRgba, identity: 'shadow-touch' });
    expect(shadowRes.status).toBe('needs-check');
    expect(shadowRes.receipt.failures).toEqual(['margin-text']);

    // 3. Real accessory beside the product is never removed and stays held as more-than-one-product.
    const accessoryRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(accessoryRgba, 600, 320, 60, 220, 480, [68, 76, 88]);
    paintRect(accessoryRgba, 600, 50, 360, 160, 140, [140, 102, 70]);
    const accessoryRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: accessoryRgba, identity: 'with-bench' });
    expect(accessoryRes.status).toBe('needs-check');
    expect(accessoryRes.receipt.failures).not.toEqual([]);

    // 4. Product's own label on the product is untouched and does not set marginTextLeftOut.
    const labelRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(labelRgba, 600, 140, 60, 320, 480, [215, 218, 222]);
    paintThinLine(labelRgba, 600, 220, 240, 8, [45, 48, 55]);
    const labelRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: labelRgba, identity: 'product-label' });
    expect(labelRes.status).toBe('checks-passed');
    if (labelRes.status === 'checks-passed') {
      expect(labelRes.receipt.derived?.marginTextLeftOut).toBeUndefined();
    }

    // 5. Text OVER the product (crimson promotional glyphs crossing the product boundary) stays held as overlay-text even with approved templates.
    const overRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(overRgba, 600, 180, 60, 280, 480, [185, 190, 198]);
    // Crimson letters crossing from the left margin right across the product face
    paintThinLine(overRgba, 600, 120, 260, 14, [195, 25, 25]);
    const overRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: overRgba, identity: 'over-product' });
    expect(overRes.status).toBe('needs-check');
    expect(overRes.receipt.failures).toContain('overlay-text');

    // 6. Five wire hooks, handle next to caption, pale detached lid with lettering, and dimension line all stay held.
    const hooksRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(hooksRgba, 600, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 5; i++) {
      const hx = 36 + i * 24;
      paintRect(hooksRgba, 600, hx + 6, 220, 2, 22, [70, 74, 82]);
      paintRect(hooksRgba, 600, hx, 240, 8, 2, [70, 74, 82]);
      paintRect(hooksRgba, 600, hx, 234, 2, 8, [70, 74, 82]);
    }
    const hooksRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: hooksRgba, identity: 'five-hooks' });
    expect(hooksRes.status).toBe('needs-check');
    expect(hooksRes.receipt.derived?.marginTextLeftOut).toBeUndefined();

    const handleRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(handleRgba, 600, 340, 70, 200, 460, [68, 76, 88]);
    paintThinLine(handleRgba, 600, 36, 220, 8, [85, 85, 85]);
    paintRect(handleRgba, 600, 168, 224, 6, 11, [70, 74, 82]);
    const handleRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: handleRgba, identity: 'caption-plus-handle' });
    expect(handleRes.status).toBe('needs-check');
    expect(handleRes.receipt.derived?.marginTextLeftOut).toBeUndefined();

    const lidRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(lidRgba, 600, 340, 70, 200, 460, [68, 76, 88]);
    paintRect(lidRgba, 600, 24, 190, 210, 84, [240, 240, 240]);
    paintThinLine(lidRgba, 600, 44, 220, 8, [70, 70, 70]);
    const lidRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: lidRgba, identity: 'pale-lid-lettering' });
    expect(lidRes.status).toBe('needs-check');
    expect(lidRes.receipt.derived?.marginTextLeftOut).toBeUndefined();

    const dimRgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(dimRgba, 600, 360, 70, 200, 460, [68, 76, 88]);
    for (let k = 0; k < 6; k++) paintRect(dimRgba, 600, 24 + k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    paintRect(dimRgba, 600, 30, 228, 34, 2, [70, 70, 70]);
    paintThinLine(dimRgba, 600, 70, 220, 6, [70, 70, 70]);
    paintRect(dimRgba, 600, 166, 228, 34, 2, [70, 70, 70]);
    for (let k = 0; k < 6; k++) paintRect(dimRgba, 600, 200 - k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    const dimRes = await runLocalMethod(mk(approvedSetting), { ...detachedSource, rgba: dimRgba, identity: 'dimension-line' });
    expect(dimRes.status).toBe('needs-check');
    expect(dimRes.receipt.derived?.marginTextLeftOut).toBeUndefined();
  });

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
  const smbRoot = [
    resolve(process.cwd(), 'tests/fixtures/photos/smb'),
    devPhotosPath('smb'),
  ].find(dir => existsSync(join(dir, 'lockers')) && existsSync(join(dir, 'mailboxes')));

  async function loadRealPhoto(filePath: string, identity: string): Promise<LocalMethodSource> {
    const buf = await readFile(filePath);
    if (filePath.toLowerCase().endsWith('.png')) {
      const p = await decodePngPixels(new Uint8Array(buf));
      return { width: p.width, height: p.height, rgba: p.data, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    }
    const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
    return {
      width: d.width,
      height: d.height,
      rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength),
      identity,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
  }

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

  it.skipIf(!smbRoot)('real SMB photos: CORNER_LOGO_CAPABILITY clears plain corner logo on 01, RED_OVERLAY_CAPABILITY is refused over mailbox metal, and room scene 59 is refused', async () => {
    const base = await whiteMethod();
    const mk1000 = (capabilities: Parameters<typeof buildMethodCapabilityBinding>[0] extends never ? never : readonly Awaited<ReturnType<typeof buildMethodCapabilityBinding>>[]) => ({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
        capabilities,
      },
    });

    // 1. Proven example capability #1: CORNER_LOGO_CAPABILITY on real lockers (plain corner logo on 01-61362GY-A_f1.jpg).
    const lockers1000 = join(smbRoot!, 'lockers-1000');
    const lockersOrig = join(smbRoot!, 'lockers');
    const pickLocker = (name: string) => existsSync(join(lockers1000, name)) ? join(lockers1000, name) : join(lockersOrig, name);
    const l01 = await loadRealPhoto(pickLocker('01-61362GY-A_f1.jpg'), '01-61362GY-A_f1.jpg');
    const l06 = await loadRealPhoto(pickLocker('06-66016TN-A_f.jpg'), '06-66016TN-A_f.jpg');
    const l10 = await loadRealPhoto(pickLocker('10-54368TN-A_f.jpg'), '10-54368TN-A_f.jpg');
    const l01Original = l01.rgba.slice();

    const cornerBinding = await buildMethodCapabilityBinding({
      capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
      name: CORNER_LOGO_CAPABILITY.name,
      sentence: CORNER_LOGO_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: CORNER_LOGO_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: CORNER_LOGO_CAPABILITY.stage,
      inputKind: CORNER_LOGO_CAPABILITY.inputKind,
      outputKind: CORNER_LOGO_CAPABILITY.outputKind,
      regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      limits: CORNER_LOGO_CAPABILITY.limits,
      source: CORNER_LOGO_CAPABILITY.source,
      setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
      proofDigest: 'c'.repeat(64),
    });
    const cornerSession = openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
    try {
      const setPhotos = [l01, l06, l10];
      const setRgba = new Uint8Array(setPhotos.length * 256 * 256 * 4);
      setPhotos.forEach((p, idx) => {
        setRgba.set(downsampleArea256(p.width, p.height, p.rgba), idx * 256 * 256 * 4);
      });
      const { summary } = await cornerSession.reduceSet({ count: setPhotos.length, width: 256, height: 256, rgba: setRgba });
      const cornerLook = mk1000([cornerBinding]);
      const res01 = await runLocalMethod(cornerLook, l01, {}, undefined, {
        capabilitySessions: new Map([[cornerBinding.capabilityId, { session: cornerSession, setSummary: summary }]]),
      });
      expect(res01.status).toBe('checks-passed');
      expect(l01.rgba).toEqual(l01Original);
      if (res01.status === 'checks-passed') {
        expect(res01.candidate.source.rgba).toEqual(l01Original);
        expect(res01.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
      }

      // Also verify with learned markEvidence from the same set: must validate against uncleaned source, not fail with invalid-mark-evidence.
      const l01MarkSet = learnBrandMarks([l01, l06, l10]);
      const ev01 = await buildLocalMethodMarkEvidence(l01, l01MarkSet);
      expect(ev01?.mark).toBeTruthy();
      const res01WithMark = await runLocalMethod(cornerLook, { ...l01, markEvidence: ev01 }, {}, undefined, {
        capabilitySessions: new Map([[cornerBinding.capabilityId, { session: cornerSession, setSummary: summary }]]),
      });
      expect(res01WithMark.receipt.failures).not.toContain('invalid-mark-evidence');
      expect(res01WithMark.status).toBe('checks-passed');
    } finally {
      await cornerSession.close();
    }

    // 2. Proven example capability #2: RED_OVERLAY_CAPABILITY masks red overlay text printed across mailbox metal ->
    //    MUST be refused by the product-interior host guard (never allowed to erase inside the product).
    const redOverlayBinding = await buildMethodCapabilityBinding({
      capabilityId: RED_OVERLAY_CAPABILITY.capabilityId,
      name: RED_OVERLAY_CAPABILITY.name,
      sentence: RED_OVERLAY_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: RED_OVERLAY_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: RED_OVERLAY_CAPABILITY.stage,
      inputKind: RED_OVERLAY_CAPABILITY.inputKind,
      outputKind: RED_OVERLAY_CAPABILITY.outputKind,
      regionBound: RED_OVERLAY_CAPABILITY.regionBound,
      limits: RED_OVERLAY_CAPABILITY.limits,
      source: RED_OVERLAY_CAPABILITY.source,
      proofDigest: 'd'.repeat(64),
    });
    const mailboxOverlay = await loadRealPhoto(
      join(smbRoot!, 'mailboxes', '03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg'),
      'mailbox-03',
    );
    const redRes = await runLocalMethod(mk1000([redOverlayBinding]), mailboxOverlay, {}, undefined, { openCapabilitySandbox: openNode });
    expect(redRes.status).toBe('needs-check');
    expect(redRes.receipt.failures).toEqual(['capability-mask-touched-product']);

    // 3. Room scene 59-High_School_3_Tier.jpg: any non-empty exclusion mask over a room scene is refused as not-on-plain-background.
    const room59 = await loadRealPhoto(join(lockersOrig, '59-High_School_3_Tier.jpg'), '59-High_School_3_Tier.jpg');
    const boxCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-room-patch',
      name: 'Patch Room Corner',
      sentence: 'Masks a corner patch.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'corners', maxChangedFraction: 0.05 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 16 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 10; y < 40; y++) {
          for (let x = 10; x < 40; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: 'e'.repeat(64),
    });
    const roomRes = await runLocalMethod(mk1000([boxCap]), room59, {}, undefined, { openCapabilitySandbox: openNode });
    expect(roomRes.status).toBe('needs-check');
    expect(roomRes.receipt.failures).toEqual(['capability-mask-not-on-plain-background']);

    // 4. Designer locker 80-designer-single-tier + 95-vented-double-tier: valid plain-margin exclusion promotes to checks-passed with untouched source.rgba.
    const locker80 = await loadRealPhoto(pickLocker('80-designer-single-tier-3wide-31365gry_f.jpg'), '80-designer-single-tier');
    const locker80Orig = locker80.rgba.slice();
    const locker82 = await loadRealPhoto(pickLocker('82-designer-double-tier-3wide-32365gry_f.jpg'), '82-designer-double-tier');
    const locker85 = await loadRealPhoto(pickLocker('85-designer-double-tier-s-style-3wide-37355gry_f.jpg'), '85-designer-double-tier-s');
    const locker95 = await loadRealPhoto(pickLocker('95-vented-double-tier-3wide-72358tn-u_f.jpg'), '95-vented-double-tier');
    const locker95Orig = locker95.rgba.slice();
    const lockerMarkSet = learnBrandMarks([l01, l06, l10, locker80, locker82, locker85, locker95]);
    const ev80 = await buildLocalMethodMarkEvidence(locker80, lockerMarkSet);
    const ev95 = await buildLocalMethodMarkEvidence(locker95, lockerMarkSet);

    // Without exclusion mask, 80 is held for margin-text and 95 is held for edge-text-or-marks.
    const base1000 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };
    expect((await runLocalMethod(base1000, { ...locker80, markEvidence: ev80 })).status).toBe('needs-check');
    expect((await runLocalMethod(base1000, { ...locker95, markEvidence: ev95 })).status).toBe('needs-check');

    const marginCaptionCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-exclude-margin-captions',
      name: 'Ignore Margin Captions',
      sentence: 'Ignores grey caption lines on the plain white margin beside the product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.12 },
      limits: { maxCodeBytes: 16_384, maxMemoryBytes: 64 * 1024 * 1024, maxFuel: 45_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const W = photo.width; const H = photo.height; const rgba = photo.rgba; const N = W * H;
        const out = std.u8(N);
        if (W < 200 || H < 200) { return out; }
        const ink = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          const minC = std.min(rgba[p], std.min(rgba[p + 1], rgba[p + 2]));
          const maxC = std.max(rgba[p], std.max(rgba[p + 1], rgba[p + 2]));
          if (255 - minC > 24 && (maxC - minC) <= 35) { ink[i] = 255; }
        }
        const openR = std.max(2, std.min(6, std.round(std.min(W, H) * 0.005)));
        const thickCore = std.erode(ink, W, H, openR);
        const cc = std.labelComponents(ink, W, H);
        if (cc.count < 6) { return out; }
        const allFg = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          if (255 - std.min(rgba[p], std.min(rgba[p + 1], rgba[p + 2])) > 16) { allFg[i] = 255; }
        }
        const allCc = std.labelComponents(allFg, W, H);
        let mainId = 0; let mainPx = 0;
        for (let id = 1; id <= allCc.count; id++) {
          if (allCc.pixels[id] > mainPx) { mainPx = allCc.pixels[id]; mainId = id; }
        }
        if (mainId === 0 || mainPx < std.floor(N * 0.04)) { return out; }
        const mx0 = allCc.minX[mainId]; const my0 = allCc.minY[mainId];
        const mx1 = allCc.maxX[mainId]; const my1 = allCc.maxY[mainId];
        const pad = std.max(12, std.round(std.min(W, H) * 0.025));
        const coreHits = std.i32(cc.count + 1);
        for (let i = 0; i < N; i++) {
          if (thickCore[i] > 0) { const cid = cc.labels[i]; if (cid > 0) { coreHits[cid]++; } }
        }
        const maxGlyphH = std.ceil(H * 0.055); const maxGlyphW = std.ceil(W * 0.055);
        const cand = std.u8(cc.count + 1);
        for (let id = 1; id <= cc.count; id++) {
          if (cc.touchesFrame[id] !== 0) { continue; }
          const x0 = cc.minX[id]; const y0 = cc.minY[id]; const x1 = cc.maxX[id]; const y1 = cc.maxY[id];
          if (!(x1 < mx0 - pad || x0 > mx1 + pad || y1 < my0 - pad || y0 > my1 + pad)) { continue; }
          if (y0 >= std.floor(H * 0.85) && (x1 < std.ceil(W * 0.36) || x0 >= std.floor(W * 0.64))) { continue; }
          if (x1 - x0 + 1 > maxGlyphW || y1 - y0 + 1 > maxGlyphH || coreHits[id] > 0) { continue; }
          cand[id] = 1;
        }
        for (let i = 0; i < N; i++) {
          const cid = cc.labels[i];
          if (cid > 0 && cand[cid] === 1 && allCc.labels[i] !== mainId) { out[i] = 255; }
        }
        return out;
      }`,
      proofDigest: '0'.repeat(64),
    });
    const res80 = await runLocalMethod(mk1000([marginCaptionCap]), { ...locker80, markEvidence: ev80 }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(res80.status, JSON.stringify(res80.receipt.failures)).toBe('checks-passed');
    expect(locker80.rgba).toEqual(locker80Orig);
    if (res80.status === 'checks-passed') {
      expect(res80.candidate.source.rgba).toEqual(locker80Orig);
      expect(res80.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
    }

    const speckCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-clean-specks-95',
      name: 'Clean Bottom Crop Specks',
      sentence: 'Ignores stray 1 px crop specks near the bottom margin.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'border-band', maxChangedFraction: 0.02 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 16 * 1024 * 1024, maxFuel: 10_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        const rgba = photo.rgba;
        for (let y = h - 24; y < h - 4; y++) {
          for (let x = 250; x < 600; x++) {
            const p = (y * w + x) * 4;
            if (rgba[p] < 245 || rgba[p + 1] < 245 || rgba[p + 2] < 245) {
              out[y * w + x] = 255;
            }
          }
        }
        return out;
      }`,
      proofDigest: 'f'.repeat(64),
    });
    const res95 = await runLocalMethod(mk1000([speckCap]), { ...locker95, markEvidence: ev95 }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(res95.status, JSON.stringify(res95.receipt.failures)).toBe('checks-passed');
    expect(locker95.rgba).toEqual(locker95Orig);
    if (res95.status === 'checks-passed') {
      expect(res95.candidate.source.rgba).toEqual(locker95Orig);
      expect(res95.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
    }
  }, 60_000);
});

describe('saved capabilities inside runLocalMethod (Ruling 3: post-subject subject-mask admission)', () => {
  const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);
  const smbRoot = [
    resolve(process.cwd(), 'tests/fixtures/photos/smb'),
    devPhotosPath('smb'),
  ].find(dir => existsSync(join(dir, 'lockers')) && existsSync(join(dir, 'mailboxes')));

  async function loadRealPhoto(filePath: string, identity: string): Promise<LocalMethodSource> {
    const buf = await readFile(filePath);
    if (filePath.toLowerCase().endsWith('.png')) {
      const p = await decodePngPixels(new Uint8Array(buf));
      return { width: p.width, height: p.height, rgba: p.data, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    }
    const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
    return {
      width: d.width,
      height: d.height,
      rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength),
      identity,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
  }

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

  it.skipIf(!smbRoot)('real SMB photos: post-subject subject-mask promotes 47-CellPhoneLockerLocks (5 pieces) and mailboxes/12 (12 pieces) to checks-passed while abstaining cleanly on single-product 01', async () => {
    const base = await whiteMethod();
    const lockers1000 = join(smbRoot!, 'lockers-1000');
    const lockersOrig = join(smbRoot!, 'lockers');
    const pickLocker = (name: string) => existsSync(join(lockers1000, name)) ? join(lockers1000, name) : join(lockersOrig, name);

    const locker47 = await loadRealPhoto(pickLocker('47-CellPhoneLockerLocks.jpg'), '47-CellPhoneLockerLocks.jpg');
    const mailbox12 = await loadRealPhoto(
      join(smbRoot!, 'mailboxes', '12-expansion-wedge-anchor-mounting-kit-to-install-courier-box-t.jpg'),
      'mailboxes/12',
    );
    const mb06 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '06-traditional-mailbox-decorative-vertical-style.jpg'), 'mailboxes/06');
    const mb07 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '07-rear-cover-locking-for-aluminum-mailbox-standard-system-with.jpg'), 'mailboxes/07');
    const mb10 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '10-standard-pedestal-bolt-mounted-for-roadside-mailbox-and-mail.jpg'), 'mailboxes/10');
    const mailboxMarkSet = learnBrandMarks([mb06, mb07, mb10, mailbox12]);
    const ev12 = await buildLocalMethodMarkEvidence(mailbox12, mailboxMarkSet);
    const l01 = await loadRealPhoto(pickLocker('01-61362GY-A_f1.jpg'), '01-61362GY-A_f1.jpg');
    const l06 = await loadRealPhoto(pickLocker('06-66016TN-A_f.jpg'), '06-66016TN-A_f.jpg');
    const l10 = await loadRealPhoto(pickLocker('10-54368TN-A_f.jpg'), '10-54368TN-A_f.jpg');
    const lockerMarkSet = learnBrandMarks([l01, l06, l10, locker47]);
    const ev47 = await buildLocalMethodMarkEvidence(locker47, lockerMarkSet);
    const ev01 = await buildLocalMethodMarkEvidence(l01, lockerMarkSet);

    const base1000 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };

    // Baseline without capability: both multi-piece studio kits fail with more-than-one-product.
    const base47 = await runLocalMethod(base1000, { ...locker47, markEvidence: ev47 });
    const base12 = await runLocalMethod(base1000, { ...mailbox12, markEvidence: ev12 });
    expect(base47.status).toBe('needs-check');
    expect(base47.receipt.failures).toEqual(['more-than-one-product']);
    expect(base12.status).toBe('needs-check');
    expect(base12.receipt.failures).toEqual(['more-than-one-product']);

    const studioSetCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-studio-product-set',
      name: 'Keep Studio Kit Together',
      sentence: 'Keeps multi-piece studio hardware sets grouped as one product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.80 },
      limits: { maxCodeBytes: 16_384, maxMemoryBytes: 64 * 1024 * 1024, maxFuel: 45_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const W = photo.width; const H = photo.height; const rgba = photo.rgba; const N = W * H;
        const out = std.u8(N);
        if (W < 64 || H < 64) { return out; }
        let bCount = 0; let rSum = 0; let gSum = 0; let bSum = 0; let darkBorderPx = 0;
        for (let x = 0; x < W; x++) {
          const p0 = x * 4; const p1 = ((H - 1) * W + x) * 4;
          rSum += rgba[p0] + rgba[p1]; gSum += rgba[p0 + 1] + rgba[p1 + 1]; bSum += rgba[p0 + 2] + rgba[p1 + 2];
          if (rgba[p0] < 180 || rgba[p0 + 1] < 180 || rgba[p0 + 2] < 180) { darkBorderPx++; }
          if (rgba[p1] < 180 || rgba[p1 + 1] < 180 || rgba[p1 + 2] < 180) { darkBorderPx++; }
          bCount += 2;
        }
        for (let y = 1; y < H - 1; y++) {
          const p0 = (y * W) * 4; const p1 = (y * W + (W - 1)) * 4;
          rSum += rgba[p0] + rgba[p1]; gSum += rgba[p0 + 1] + rgba[p1 + 1]; bSum += rgba[p0 + 2] + rgba[p1 + 2];
          if (rgba[p0] < 180 || rgba[p0 + 1] < 180 || rgba[p0 + 2] < 180) { darkBorderPx++; }
          if (rgba[p1] < 180 || rgba[p1 + 1] < 180 || rgba[p1 + 2] < 180) { darkBorderPx++; }
          bCount += 2;
        }
        const bgR = rSum / bCount; const bgG = gSum / bCount; const bgB = bSum / bCount;
        if (std.min(bgR, std.min(bgG, bgB)) < 235 || darkBorderPx > std.floor(bCount * 0.02)) { return out; }
        const fg = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          if (rgba[p + 3] < 128) { continue; }
          const dMax = std.max(bgR - rgba[p], std.max(bgG - rgba[p + 1], bgB - rgba[p + 2]));
          if (dMax > 22) { fg[i] = 255; }
        }
        const closed = std.erode(std.dilate(fg, W, H, 1), W, H, 1);
        const cc = std.labelComponents(closed, W, H);
        if (cc.count < 2) { return out; }
        const erodeR = std.max(2, std.round(std.min(W, H) * 0.005));
        const core = std.erode(closed, W, H, erodeR);
        const coreCountByComp = std.i32(cc.count + 1);
        for (let i = 0; i < N; i++) {
          if (core[i] > 0) { const cid = cc.labels[i]; if (cid > 0) { coreCountByComp[cid]++; } }
        }
        let largestPx = 0;
        for (let id = 1; id <= cc.count; id++) {
          if (cc.touchesFrame[id] !== 0) { continue; }
          if (cc.pixels[id] > largestPx) { largestPx = cc.pixels[id]; }
        }
        if (largestPx < std.floor(N * 0.004)) { return out; }
        const minPiecePx = std.max(45, std.floor(N * 0.0008));
        const keepComp = std.u8(cc.count + 1);
        let keptCount = 0;
        for (let id = 1; id <= cc.count; id++) {
          const px = cc.pixels[id];
          if (px < minPiecePx) { continue; }
          if (cc.touchesFrame[id] !== 0) {
            if (px >= std.floor(largestPx * 0.05)) { return out; }
            continue;
          }
          const x0 = cc.minX[id]; const y0 = cc.minY[id]; const x1 = cc.maxX[id]; const y1 = cc.maxY[id];
          const cw = x1 - x0 + 1; const ch = y1 - y0 + 1;
          const inCornerX = (x0 < std.floor(W * 0.12) && x1 < std.ceil(W * 0.40))
            || (x1 >= W - std.floor(W * 0.12) && x0 >= std.floor(W * 0.60));
          const inCornerY = (y1 >= H - std.floor(H * 0.14) && y0 >= std.floor(H * 0.82))
            || (y0 < std.floor(H * 0.12) && y1 < std.ceil(H * 0.18));
          if (inCornerX && inCornerY && ch <= std.ceil(H * 0.14) && cw <= std.ceil(W * 0.36) && px <= std.floor(N * 0.035)) {
            continue;
          }
          if (coreCountByComp[id] < std.max(3, std.floor(px * 0.06))) { continue; }
          if (px * 1000 < largestPx * 15) { continue; }
          keepComp[id] = 1;
          keptCount++;
        }
        if (keptCount < 2 || keptCount > 16) { return out; }
        for (let i = 0; i < N; i++) {
          const cid = cc.labels[i];
          if (fg[i] > 0 && cid > 0 && keepComp[cid] === 1) { out[i] = 255; }
        }
        return out;
      }`,
      proofDigest: '7'.repeat(64),
    });

    const setLook = { ...base1000, artifact: { ...base1000.artifact, capabilities: [studioSetCap] } };
    const session = openNodeCapabilitySandbox(await (await import('./methodLocalRunner')).buildCapabilityDefinitionFromBinding(studioSetCap));
    try {
      const capMap = new Map([[studioSetCap.capabilityId, { session }]]);
      const res47 = await runLocalMethod(setLook, { ...locker47, markEvidence: ev47 }, {}, undefined, { capabilitySessions: capMap });
      expect(res47.status, JSON.stringify(res47.receipt.failures)).toBe('checks-passed');
      expect(res47.receipt.subject?.route).toBe(CAPABILITY_SUBJECT_ROUTE);

      const res12 = await runLocalMethod(setLook, { ...mailbox12, markEvidence: ev12 }, {}, undefined, { capabilitySessions: capMap });
      expect(res12.status, JSON.stringify(res12.receipt.failures)).toBe('checks-passed');
      expect(res12.receipt.subject?.route).toBe(CAPABILITY_SUBJECT_ROUTE);

      // Single-product 01: capability abstains (0 non-zero pixels), built-in subject finder stays in control.
      const res01 = await runLocalMethod(setLook, { ...l01, markEvidence: ev01 }, {}, undefined, { capabilitySessions: capMap });
      expect(res01.status).toBe('checks-passed');
      expect(res01.receipt.subject?.route).not.toBe(CAPABILITY_SUBJECT_ROUTE);
    } finally {
      await session.close();
    }
  }, 60_000);

  it('skips disabled capabilities without opening sandboxes, records appliedCapabilities and failedCapability, and fixes resolveMethodSubject learned-mark parity', async () => {
    const { resolveMethodSubject } = await import('./methodLocalSam');
    const { parseStoredGeneralImageMethodDefinition } = await import('./methodProtocol');
    const base = await whiteMethod();
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
    const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);

    // 1. Disabled verdict capability never executes or opens a sandbox.
    const disabledVerdict = await buildMethodCapabilityBinding({
      capabilityId: 'cap-disabled-hold',
      name: 'Hold everything',
      sentence: 'Would hold every photo if enabled.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 0; o[1] = 2; return o; }',
      proofDigest: '1'.repeat(64),
      enabled: false,
    });
    const openSpy = vi.fn(openNode);
    const cleanPhoto = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 44, y: 24, w: 152, h: 168 }, withMark: false });
    const disabledLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 },
        capabilities: [disabledVerdict],
      },
    };
    const disabledRes = await runLocalMethod(disabledLook, cleanPhoto, {}, undefined, { openCapabilitySandbox: openSpy });
    expect(disabledRes.status).toBe('checks-passed');
    expect(openSpy).not.toHaveBeenCalled();
    expect(disabledRes.receipt.appliedCapabilities).toBeUndefined();
    expect(disabledRes.receipt.failedCapability).toBeUndefined();

    // 2. Enabled exclusion-mask records `acted: false` on zero pixels and `acted: true` when pixels are erased.
    const zeroMaskCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-zero-margin',
      name: 'Clean empty margin',
      sentence: 'Returns an empty mask when no mark is present.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'corners', maxChangedFraction: 0.1 },
      limits,
      source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
      proofDigest: '2'.repeat(64),
    });
    const zeroLook = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 },
        capabilities: [zeroMaskCap],
      },
    };
    const zeroRes = await runLocalMethod(zeroLook, cleanPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(zeroRes.status).toBe('checks-passed');
    expect(zeroRes.receipt.appliedCapabilities).toEqual([
      { capabilityId: 'cap-zero-margin', name: 'Clean empty margin', outputKind: 'exclusion-mask', acted: false },
    ]);

    // 3. Bug 3 parity: `resolveMethodSubject` validates learned corner-logo evidence against untouched `source`
    // before applying the pre-subject exclusion mask, preventing false `invalid-mark-evidence` refusals.
    const m1 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 44, y: 24, w: 152, h: 168 }, withMark: true });
    const m2 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 80, y: 50, w: 80, h: 100, rgb: [130, 60, 50] }, withMark: true });
    const m3 = studioProductWithCornerMark({ width: 240, height: 240, productBox: { x: 48, y: 70, w: 130, h: 70, rgb: [40, 110, 75] }, withMark: true });
    const learnedSet = learnBrandMarks([m1, m2, m3]);
    const evM1 = await buildLocalMethodMarkEvidence(m1, learnedSet);
    expect(evM1?.mark).toBeTruthy();
    const markBox = evM1!.mark!.box;
    const cornerMaskCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-clean-corner-badge',
      name: 'Clean corner badge',
      sentence: 'Clears the learned bottom-right corner mark.',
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
      proofDigest: '3'.repeat(64),
    });
    const cornerLook = parseStoredGeneralImageMethodDefinition({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 },
        logos: { policy: 'remove' as const },
        capabilities: [cornerMaskCap],
      },
    })!;
    if (cornerLook.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const resolvedSubject = await resolveMethodSubject(cornerLook.artifact, { ...m1, markEvidence: evM1 }, {
      openCapabilitySandbox: openNode,
    });
    expect(resolvedSubject.evidence.refusalReason).toBeUndefined();
    expect(resolvedSubject.evidence.alpha).toBeInstanceOf(Uint8Array);
    const runWithSamEvidence = await runLocalMethod(
      cornerLook,
      { ...m1, markEvidence: evM1, evidence: resolvedSubject.evidence },
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(runWithSamEvidence.status).toBe('checks-passed');
    expect(runWithSamEvidence.receipt.appliedCapabilities).toEqual([
      { capabilityId: 'cap-clean-corner-badge', name: 'Clean corner badge', outputKind: 'exclusion-mask', acted: true },
    ]);

    // 4. Guard refusal populates structured `failedCapability` on both `resolveMethodSubject` and `runLocalMethod`.
    const interiorMaskCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-touch-product',
      name: 'Clear top heading text',
      sentence: 'Clears top heading text on plain white margins.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.2 },
      limits,
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 90; y < 120; y++) {
          for (let x = 90; x < 120; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: '4'.repeat(64),
    });
    const guardLook = parseStoredGeneralImageMethodDefinition({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 },
        capabilities: [interiorMaskCap],
      },
    })!;
    if (guardLook.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const guardSam = await resolveMethodSubject(guardLook.artifact, cleanPhoto, { openCapabilitySandbox: openNode });
    expect(guardSam.evidence.refusalReason).toBe('capability-mask-touched-product');
    expect(guardSam.evidence.failedCapability).toEqual({
      capabilityId: 'cap-touch-product',
      name: 'Clear top heading text',
      outputKind: 'exclusion-mask',
      code: 'capability-mask-touched-product',
    });
    expect(guardSam.record.failedCapability).toEqual(guardSam.evidence.failedCapability);

    const guardRun = await runLocalMethod(guardLook, cleanPhoto, {}, undefined, { openCapabilitySandbox: openNode });
    expect(guardRun.status).toBe('needs-check');
    expect(guardRun.receipt.failedCapability).toEqual({
      capabilityId: 'cap-touch-product',
      name: 'Clear top heading text',
      outputKind: 'exclusion-mask',
      code: 'capability-mask-touched-product',
    });

    // 5. Failing verdict and out-of-range measurement populate structured `failedCapability` details.
    const verdictCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-hold-kits',
      name: 'Hold multiple-item kits',
      sentence: 'Holds hardware kits with several separate parts.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 0; o[1] = 2; return o; }',
      proofDigest: '5'.repeat(64),
    });
    const verdictRun = await runLocalMethod(
      { ...base, artifact: { ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 }, capabilities: [verdictCap] } },
      cleanPhoto,
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(verdictRun.status).toBe('needs-check');
    expect(verdictRun.receipt.failedCapability).toEqual({
      capabilityId: 'cap-hold-kits',
      name: 'Hold multiple-item kits',
      outputKind: 'verdict',
      code: 'capability-verdict',
      reasonCode: 2,
      reasonText: CAPABILITY_VERDICT_REASONS[2],
    });

    const measureCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-range-check',
      name: 'Check framing metric',
      sentence: 'Measures a single framing value.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'measurement',
      measurementSpec: { count: 1, min: 0, max: 100 },
      measurementPassBand: { passMin: [10], passMax: [50] },
      limits,
      source: 'function run(photo, std, summary) { const o = std.f64(1); o[0] = 75; return o; }',
      proofDigest: '6'.repeat(64),
    });
    const measureRun = await runLocalMethod(
      { ...base, artifact: { ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width: 240, height: 240 }, capabilities: [measureCap] } },
      cleanPhoto,
      {},
      undefined,
      { openCapabilitySandbox: openNode },
    );
    expect(measureRun.status).toBe('needs-check');
    expect(measureRun.receipt.failedCapability).toEqual({
      capabilityId: 'cap-range-check',
      name: 'Check framing metric',
      outputKind: 'measurement',
      code: 'capability-measurement-out-of-range',
      measuredValues: [75],
      expectedMin: [10],
      expectedMax: [50],
    });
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
