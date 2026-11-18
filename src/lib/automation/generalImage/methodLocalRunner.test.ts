import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { buildLocalMethodMarkEvidence, encodeReplacementMarkPng, learnBrandMarks } from './methodBrandMarks';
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

describe('brand marks, overlay text, enlargement cap, and keep-size policies', () => {
  it('enforces both sides of maxEnlargement (1.0 default, 1.25, 1.5) and keep-size native framing', async () => {
    const small = studioProductWithCornerMark({ width: 200, height: 200, productBox: { x: 60, y: 60, w: 80, h: 80 }, withMark: false });
    const base = await whiteMethod();
    base.artifact.targetProfile.width = 120;
    base.artifact.targetProfile.height = 120;
    // margin=0.1 on 120x120 requires 96 px limiting edge; 80 -> 96 is 1.2x scale.
    expect((await runLocalMethod(base, small)).receipt.failures).toEqual(['source-enlargement-required']);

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

    // Tiny 48 px product in 120x120 needs 2.0x (> 1.5x): refused under needs-check, sharp scale=1 under keep-size.
    const tiny = studioProductWithCornerMark({ width: 120, height: 120, productBox: { x: 36, y: 36, w: 48, h: 48 }, withMark: false });
    expect((await runLocalMethod(upTo150, tiny)).receipt.failures).toEqual(['source-enlargement-required']);
    const keepSize = { ...base, artifact: { ...base.artifact, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };
    const sharp = await runLocalMethod(keepSize, tiny);
    expect(sharp.status).toBe('checks-passed');
    if (sharp.status === 'checks-passed') {
      expect(sharp.candidate.transform.scale).toBe(1);
      expect(sharp.receipt.derived?.enlargement).toBeUndefined();
      expect(sharp.receipt.derived?.marginAdjusted).toBe(true);
      expect(sharp.receipt.derived?.effectiveMargin).toBeCloseTo((1 - 48 / 120) / 2, 3);
    }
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

  it('handles corner logos under keep, remove, and replace policies and refuses collisions or invisible marks', async () => {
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

    // 2. remove: fills plain-background mark with target background and emits no logo layer.
    const removeMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'remove' as const }, maxEnlargement: 1.25 } };
    const removed = await runLocalMethod(removeMethod, { ...s1, markEvidence });
    expect(removed.status).toBe('checks-passed');
    if (removed.status === 'checks-passed') {
      expect(removed.candidate.logo).toBeUndefined();
      expect(removed.receipt.derived?.markAction).toBe('removed');
      const checkX = s1.width - 56 + 4, checkY = s1.height - 22 + 4;
      const pIdx = (checkY * 240 + checkX) * 4;
      expect(Array.from(removed.candidate.preview.rgba.slice(pIdx, pIdx + 4))).toEqual([255, 255, 255, 255]);
    }

    // 3. replace: removes old mark and places supplied PNG mark as editable logo layer; invisible mark is refused.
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

    const whiteRgba = new Uint8Array(40 * 16 * 4);
    for (let i = 0; i < 40 * 16; i++) whiteRgba.set([255, 255, 255, 255], i * 4);
    const invisibleMark = await encodeReplacementMarkPng({ width: 40, height: 16, rgba: whiteRgba, corner: 'bottom-right', size: 0.2 });
    const invisibleMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'replace' as const, mark: invisibleMark }, maxEnlargement: 1.25 } };
    expect((await runLocalMethod(invisibleMethod, { ...s1, markEvidence })).receipt.failures).toEqual(['mark-not-visible']);

    // 4. collision: when target canvas is too small for the kept mark to leave room without >25% squeeze, refuses mark-overlap.
    const tinyTarget = { ...keepMethod, artifact: { ...keepMethod.artifact, targetProfile: { ...keepMethod.artifact.targetProfile, width: 120, height: 90 } } };
    expect((await runLocalMethod(tinyTarget, { ...s1, markEvidence })).receipt.failures).toEqual(['mark-overlap']);
  });

  it('validates markEvidence fail-closed and enforces high- vs low-confidence overlay text', async () => {
    const s = studioProductWithCornerMark();
    const digest = await sha256Bytes(s.rgba);
    const method = await whiteMethod();
    method.artifact.targetProfile.width = 240;
    method.artifact.targetProfile.height = 240;
    const removeMethod = { ...method, artifact: { ...method.artifact, logos: { policy: 'remove' as const } } };

    // Stale pixelDigest
    expect((await runLocalMethod(removeMethod, { ...s, markEvidence: { width: s.width, height: s.height, pixelDigest: '0'.repeat(64) } })).receipt.failures)
      .toEqual(['stale-mark-evidence']);

    // Out-of-bounds or oversized box
    const ink = new Uint8Array(20 * 10).fill(255);
    expect((await runLocalMethod(removeMethod, {
      ...s,
      markEvidence: { width: s.width, height: s.height, pixelDigest: digest, mark: { template: 't', corner: 'bottom-right', box: { x: 230, y: 220, width: 20, height: 10 }, ink, onPlainBackground: true, confidence: 0.9 } },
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
        mark: { template: 't', corner: 'bottom-right', box: { x: dark.width - 56, y: dark.height - 22, width: 48, height: 16 }, ink: new Uint8Array(48 * 16).fill(255), onPlainBackground: true, confidence: 0.95 },
      },
    });
    expect(forged.status).toBe('needs-check');
    expect(forged.receipt.failures).toEqual(['mark-not-on-plain-background']);

    // High-confidence overlay text refuses overlay-text; low-confidence advisory evidence passes unchanged.
    const clean = studioProductWithCornerMark({ productBox: { x: 24, y: 24, w: 192, h: 192 }, withMark: false });
    const cleanDigest = await sha256Bytes(clean.rgba);
    expect((await runLocalMethod(method, {
      ...clean,
      markEvidence: { width: clean.width, height: clean.height, pixelDigest: cleanDigest, overlayText: { confidence: 'high' } },
    })).receipt.failures).toEqual(['overlay-text']);
    expect((await runLocalMethod(method, {
      ...clean,
      markEvidence: { width: clean.width, height: clean.height, pixelDigest: cleanDigest, overlayText: { confidence: 'low' } },
    })).status).toBe('checks-passed');
  });
});
