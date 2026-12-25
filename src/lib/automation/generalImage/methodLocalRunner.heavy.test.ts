import jpeg from 'jpeg-js';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { buildLocalMethodMarkEvidence, encodeReplacementMarkPng, learnBrandMarks } from './methodBrandMarks';
import * as brandMarks from './methodBrandMarks';
import { finishLocalMethodReview, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { loadLegacyLocalMethodCatalog, localMethodCatalog, localMethodIdentity, matchesLegacyLocalMethodCatalog } from './methodLocalCatalog';
import { compileMethodV6ToRoleProgram } from './roleProgram';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import { CAPABILITY_VERDICT_REASONS } from './capability/capabilityProtocol';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';
import * as framing from './methodLocalFraming';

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
  }, 180_000);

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
  }, 180_000);
});

describe('brand marks, overlay text, enlargement cap, and keep-size policies', () => {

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
  }, 180_000);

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
  }, 180_000);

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
  }, 180_000);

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
  }, 180_000);

  it('re-running a 22% replace-logo look on its own outputs keeps the logo unchanged with markAction kept', async () => {
    const base = await whiteMethod();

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
  }, 180_000);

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
});

describe('saved capabilities inside runLocalMethod (Ruling 3: post-subject subject-mask admission)', () => {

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
  }, 180_000);
});
