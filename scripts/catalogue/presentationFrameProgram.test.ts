import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { frameSubjectOnBackground, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import { decodeSource } from '../graphicsPack/decode';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { planPresentationCropVariants, runPresentationFrame, type PresentationCropDecision } from './presentationFrameProgram';

it('binds the subject and runs the compiled frame with the existing product kernel', async () => {
  const photo = await decodeSource(await readFile('scripts/catalogue/fixtures/inputs/SKU-005__01.png'));
  const source = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  for (let y = 0; y < source.height; y++) {
    source.data.set(photo.data.subarray(y * photo.width * 4, (y * photo.width + source.width) * 4), y * source.width * 4);
  }
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 48; y < 210; y++) subject.fill(255, y * source.width + 64, y * source.width + 190);
  const before = source.data.slice();
  const expected = frameSubjectOnBackground({
    ...source, rgba: source.data, subjectAlpha: subject, background: [242, 246, 248],
    shadow: 'none', targetSize: { width: 180, height: 140 }, targetFill: 0.8,
  });
  const result = await runPresentationFrame({
    source, sourceSha256: '1'.repeat(64), subject, width: 180, height: 140,
    margin: 0.1, background: [242, 246, 248], shadow: 'remove', toneSync: 'preserve',
    render(raster, frame, policies) {
      expect(frame).toMatchObject({ width: 180, height: 140, margin: 0.1, padding: [242, 246, 248] });
      expect(policies.shadow).toBe('remove');
      const background = frame.padding;
      if (typeof background === 'string') throw new Error('Expected a colour.');
      const evidence = frameSubjectOnBackground({
        ...raster, rgba: raster.data, subjectAlpha: subject, background,
        shadow: 'none', targetSize: { width: frame.width, height: frame.height },
        targetFill: 1 - 2 * (frame.margin ?? 0),
      });
      return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
    },
  });
  expect(result.raster.data).toEqual(expected.rgba);
  expect(result.evidence.alpha).toEqual(expected.alpha);
  expect(result.evidence.shadowFootprint).toEqual(expected.shadowFootprint);
  expect(source.data).toEqual(before);
});

it('applies the approved contact line through the compiled frame and reports a clamp before mark composition', async () => {
  const width = 240, height = 200;
  const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  const subject = new Uint8Array(width * height);
  for (let y = 70; y < 120; y++) for (let x = 20; x < 220; x++) {
    subject[y * width + x] = 255;
    source.data.set([80, 100, 120, 255], (y * width + x) * 4);
  }
  const run = (baseline?: Parameters<typeof runPresentationFrame>[0]['baseline'], cropAnchor?: PresentationCropDecision) => runPresentationFrame({
    source, sourceSha256: '1'.repeat(64), subject, width: 240, height: 200, margin: 0.1,
    background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', baseline, cropAnchor,
    render(raster, frame, _policies, transform) {
      const evidence = frameSubjectOnBackground({ ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
        targetSize: { width: frame.width, height: frame.height }, targetFill: 0.8, ...(transform ? { transform } : {}) });
      return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
    },
  });
  const centre = await run();
  const baseline = { fraction: 0.88, admitted: true, clipped: false };
  const aligned = await run(baseline);
  const clamped = await run({ ...baseline, markBox: { x: 172, y: 160, width: 48, height: 25 } });
  expect(aligned.baseline).toMatchObject({ status: 'aligned', actual: 0.88, sourceContactY: 120 });
  expect(clamped.baseline).toMatchObject({ status: 'clamped', actual: 0.78, sourceContactY: 120 });
  for (const [result, bottom] of [[centre, 124], [aligned, 176], [clamped, 156]] as const) {
    const box = alphaBoundingBox(result.evidence.alpha, result.raster)!;
    expect(box.y + box.height).toBe(bottom);
    expect(result.evidence.transform.scale).toBe(centre.evidence.transform.scale);
    expect(result.raster.data.subarray(((bottom - 12) * width + 120) * 4, ((bottom - 12) * width + 120) * 4 + 4)).toEqual(Uint8Array.of(80, 100, 120, 255));
  }
  for (let y = 160; y < 185; y++) {
    const start = (y * width + 172) * 4;
    expect(clamped.raster.data.subarray(start, start + 48 * 4).every(channel => channel === 255)).toBe(true);
  }
  const clipped = await run({ ...baseline, clipped: true });
  expect(clipped.baseline).toMatchObject({ status: 'unavailable', reason: 'source-clip', sourceContactY: null });
  expect(clipped.raster.data).toEqual(centre.raster.data);

  const crop: PresentationCropDecision = {
    mode: 'linked', reference: 'shop', transform: centre.evidence.transform, sharedScale: { min: 0.1, max: 1 },
  };
  const linked = await run(baseline, crop);
  expect(linked.continuation.cropAnchor).toBe(crop);
  expect(linked.baseline).toBeUndefined();
  expect(linked.raster.data).toEqual(centre.raster.data);
  const fallback: PresentationCropDecision = { mode: 'independent', reference: 'shop', reason: 'product-margins' };
  const independent = await run(baseline, fallback);
  expect(independent.continuation.cropAnchor).toBe(fallback);
  expect(independent.baseline).toEqual(aligned.baseline);
  expect(independent.raster.data).toEqual(aligned.raster.data);
});

const wideSource = { width: 801, height: 701 };
const squareish = { name: 'shop', width: 480, height: 400 };
const portrait = { name: 'portrait', width: 420, height: 500 };
const narrow = { name: 'narrow', width: 295, height: 500 };
const approved = { reference: 'shop', sourceX: 0.52, sourceY: 0.46, outputX: 0.46, outputY: 0.47, scale: 0.7, allowPadding: false };

it('uses the same native focal point and normalized scale on two ratios and sends a leg-cutting ratio to review', async () => {
  const { width, height } = wideSource;
  const subject = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 245; y < 430; y++) subject.fill(255, y * width + 305, y * width + 570);
  for (let y = 430; y < 550; y++) subject.fill(63, y * width + 235, y * width + 239);
  for (let i = 0; i < subject.length; i++) if (subject[i]) data.fill(60, 4 * i, 4 * i + 3);
  const bounds = wholeProductBounds(subject, wideSource)!;
  const inputs = { source: wideSource, sizes: [squareish, portrait, narrow], margin: 0.08, anchor: approved, mark: null, markSize: null };
  const plans = planPresentationCropVariants({ ...inputs, subject: bounds });
  expect(plans.get(narrow.name)).toEqual({ mode: 'independent', reference: 'shop', reason: 'product-margins' });
  expect(planPresentationCropVariants({ ...inputs, subject: { x: 305, y: 245, width: 265, height: 185 } })
    .get(narrow.name)?.mode).toBe('linked');
  const shared = [];
  for (const size of [squareish, portrait]) {
    const plan = plans.get(size.name);
    if (plan?.mode !== 'linked') throw new Error(`Expected linked ${size.name}.`);
    const result = await runPresentationFrame({
      source: { ...wideSource, data }, sourceSha256: '1'.repeat(64), subject, ...size,
      margin: 0.08, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', cropAnchor: plan,
      render(source, frame, _policies, transform) {
        expect(transform).toEqual(plan.transform);
        const rendered = frameSubjectOnBackground({ ...source, rgba: source.data, subjectAlpha: subject, shadow: 'none', targetSize: frame, transform });
        return { raster: { width: rendered.width, height: rendered.height, data: rendered.rgba }, evidence: rendered };
      },
    });
    const { scale, translateX, translateY, placedBox } = result.evidence.transform;
    expect((size.width * approved.outputX - translateX) / scale).toBeCloseTo(width * approved.sourceX, 10);
    expect((size.height * approved.outputY - translateY) / scale).toBeCloseTo(height * approved.sourceY, 10);
    expect(scale / size.height).toBeCloseTo(approved.scale / squareish.height, 12);
    expect(result.evidence.alpha[Math.floor(placedBox.bottom - 3) * size.width + Math.round(translateX + 237 * scale)]).toBeGreaterThan(0.12);
    const checked = checkMarketplaceImage({
      output: result.raster, alpha: result.evidence.alpha, resampledSource: result.evidence.resampledSource,
      profiles: [MARKETPLACE_PROFILES.shopify],
      expectedCentre: {
        x: (placedBox.left + placedBox.right) / (2 * size.width) - 0.5,
        y: (placedBox.top + placedBox.bottom) / (2 * size.height) - 0.5,
      },
    });
    expect(checked.verdicts[0]!.rules.find(rule => rule.rule === 'centre')?.verdict).toBe('pass');
    expect(result.continuation.cropAnchor).toEqual(plan);
    shared.push(plan.sharedScale);
  }
  expect(shared[0]).toEqual(shared[1]);
  expect(shared[0]!.min).toBeLessThanOrEqual(approved.scale);
  expect(shared[0]!.max).toBeGreaterThanOrEqual(approved.scale);
});

it('isolates padding, enlargement, mark and resized-source refusals and bypasses single-aspect recipes', () => {
  const sizes = [squareish, { name: 'wide', width: 660, height: 400 }, { name: 'tall', width: 400, height: 600 }];
  const input = {
    source: wideSource, sizes, subject: { x: 360, y: 150, width: 80, height: 380 }, margin: 0.08,
    anchor: { ...approved, sourceY: 0.45 }, mark: null, markSize: null,
  };
  const plans = planPresentationCropVariants(input);
  expect(plans.get('shop')?.mode).toBe('linked');
  expect(plans.get('wide')).toMatchObject({ mode: 'independent', reason: 'padding-not-approved' });
  const withPadding = { ...input, anchor: { ...input.anchor, allowPadding: true } };
  expect(planPresentationCropVariants(withPadding).get('wide')?.mode).toBe('linked');
  expect(planPresentationCropVariants({ ...input, sizes: [squareish] }).size).toBe(0);
  expect(planPresentationCropVariants({ ...input, sizes: [squareish, { name: 'half', width: 240, height: 200 }] }).size).toBe(0);
  expect(planPresentationCropVariants({ ...withPadding, sourceResized: true }).get('shop')).toMatchObject({ reason: 'source-resized' });
  expect(planPresentationCropVariants({
    ...withPadding, subject: { x: 396, y: 300, width: 35, height: 40 }, anchor: { ...withPadding.anchor, scale: 2.1 },
  }).get('shop')).toMatchObject({ reason: 'enlargement' });
  const marked = planPresentationCropVariants({
    ...withPadding, mark: { sha256: '1'.repeat(64), options: { anchor: 'bottom-right', inset: 0, opacity: 100 }, outputs: sizes },
    markSize: { width: 225, height: 145 },
  });
  expect(marked.get('shop')?.mode).toBe('linked');
  expect(marked.get('tall')).toMatchObject({ mode: 'independent', reason: 'mark-clearance' });
});
