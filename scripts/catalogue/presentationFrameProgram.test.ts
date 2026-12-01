import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { frameSubjectOnBackground, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import { decodeSource } from '../graphicsPack/decode';
import { planPresentationCropVariants, runPresentationFrame } from './presentationFrameProgram';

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
