import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { Raster, Rgb } from './layerProgramTypes';
import { bytesToBase64, encodeGeneralImagePng } from './pixels';
import { buildCatalogueFramingRoleProgram, compileMethodV6ToRoleProgram, digestRoleProgram } from './roleProgram';
import { buildCataloguePartAtlas, createFallbackCataloguePorts, InMemoryLayerRenderCache, runRoleProgramCatalogue, runRoleProgramPhoto } from './catalogueLayerRunner';
import { planCatalogueOutlierEscalation } from './catalogueSetSummary';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from './logoPlacementCopy';

function makeProductRaster(options: {
  readonly width: number;
  readonly height: number;
  readonly bg?: Rgb;
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
  readonly productRgb?: Rgb;
  readonly cornerBadge?: boolean;
  readonly cornerBadgeColor?: Rgb;
  readonly noiseAmp?: number;
}): Raster {
  const { width, height } = options;
  const bg = options.bg ?? [255, 255, 255];
  const productRgb = options.productRgb ?? [60, 105, 165];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const n = options.noiseAmp ? (((x * 17 + y * 31) % 11) - 5) * options.noiseAmp : 0;
      data[p] = Math.max(0, Math.min(255, bg[0] + n));
      data[p + 1] = Math.max(0, Math.min(255, bg[1] + n));
      data[p + 2] = Math.max(0, Math.min(255, bg[2] + n));
      data[p + 3] = 255;
    }
  }
  const box = options.box === undefined
    ? {
        x: Math.round(width * 0.25),
        y: Math.round(height * 0.18),
        w: Math.round(width * 0.5),
        h: Math.round(height * 0.64),
      }
    : options.box;
  if (box) {
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const p = (y * width + x) * 4;
        data[p] = productRgb[0];
        data[p + 1] = productRgb[1];
        data[p + 2] = productRgb[2];
        data[p + 3] = 255;
      }
    }
  }
  if (options.cornerBadge) {
    const badgeRgb = options.cornerBadgeColor ?? [20, 40, 120];
    const bx0 = Math.round(width * 0.78);
    const by0 = Math.round(height * 0.88);
    const bx1 = Math.round(width * 0.96);
    const by1 = Math.round(height * 0.96);
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const p = (y * width + x) * 4;
        data[p] = badgeRgb[0];
        data[p + 1] = badgeRgb[1];
        data[p + 2] = badgeRgb[2];
        data[p + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

describe('catalogueLayerRunner', () => {
  it('binds the admitted subject matte and its complement to the catalogue atlas', () => {
    const photo = makeProductRaster({ width: 40, height: 40 });
    const matte = new Uint8Array(40 * 40);
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) matte[y * 40 + x] = 255;
    const atlas = buildCataloguePartAtlas(photo, 'a'.repeat(64), { subjectMask: matte });
    expect(atlas.getMask({ part: 'subject' }, 'working')).toEqual(matte);
    expect(atlas.getMask({ part: 'backdrop' }, 'working')?.[0]).toBe(255);
    expect(atlas.getMask({ part: 'backdrop' }, 'working')?.[15 * 40 + 15]).toBe(0);
    expect(() => buildCataloguePartAtlas(photo, 'a'.repeat(64), { subjectMask: new Uint8Array(2) }))
      .toThrow('Subject matte dimensions do not match the source.');
  });
  it('keeps a role-bound cutout on the ordinary raster path when the subject touches a border', async () => {
    const source = makeProductRaster({ width: 48, height: 48, bg: [240, 240, 240], box: { x: 14, y: 8, w: 22, h: 40 } });
    const mask = new Uint8Array(48 * 48);
    for (let y = 8; y < 48; y++) {
      mask.fill(255, y * 48 + 13, y * 48 + 36);
      source.data.set([240, 240, 240, 255], (y * 48 + 13) * 4);
    }
    for (let y = 40; y < 48; y++) {
      mask.fill(255, y * 48, (y + 1) * 48);
      for (let x = 0; x < 48; x++) source.data.set([60, 105, 165, 255], (y * 48 + x) * 4);
    }
    const base = buildCatalogueFramingRoleProgram({
      name: 'White backdrop', width: 48, height: 48, margin: 0.08, removeCornerMarks: false,
    });
    const row = await runRoleProgramPhoto({
      photoId: 'border.png',
      source,
      subjectMask: mask,
      template: { ...base, reframe: null, pre: [{
        id: 'backdrop', kind: 'patch', intent: 'Fill the backdrop white.',
        where: { not: { role: 'subject' } }, source: { fill: [255, 255, 255] }, detail: 'none',
      }] },
    });
    const lip = (20 * 48 + 13) * 4;
    expect(row.raster.data.slice(0, 4)).toEqual(Uint8Array.of(255, 255, 255, 255));
    expect(row.raster.data.slice(lip, lip + 4)).toEqual(Uint8Array.of(240, 240, 240, 255));
    expect(row.measurement.outsideMatteMaxDelta).toBe(0);
    expect(row.verdict.doubts.every(doubt => doubt.layerId !== 'matte-guard')).toBe(true);
  });

  it('runs a clean multi-photo catalogue at 0 tokens per photo with zero outliers', async () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'Square white catalogue',
      width: 240,
      height: 240,
      margin: 0.08,
      removeCornerMarks: true,
    });
    const photos = [
      { photoId: 'p1.png', source: makeProductRaster({ width: 220, height: 260, bg: [250, 250, 250], cornerBadge: true }) },
      { photoId: 'p2.png', source: makeProductRaster({ width: 260, height: 220, bg: [248, 249, 250], cornerBadge: true }) },
      { photoId: 'p3.png', source: makeProductRaster({ width: 240, height: 240, bg: [252, 252, 252], cornerBadge: true }) },
      { photoId: 'p4.png', source: makeProductRaster({ width: 250, height: 230, bg: [250, 250, 250], cornerBadge: true }) },
    ];

    const result = await runRoleProgramCatalogue({
      template,
      photos,
      perPhotoCapMicros: 500_000,
    });

    expect(result.tokensUsed).toBe(0);
    expect(result.providerCalls).toBe(0);
    expect(result.spendMicros).toBe(0);
    expect(result.summary.count).toBe(4);
    expect(result.summary.cleanCount).toBe(4);
    expect(result.outliers).toEqual([]);
    expect(result.escalationPlan).toBeNull();
    for (const row of result.photos) {
      expect(row.raster.width).toBe(240);
      expect(row.raster.height).toBe(240);
      expect(row.verdict.state).toBe('clean');
      expect(row.measurement.backgroundResidualRms).toBeLessThanOrEqual(2);
      expect(row.measurement.cornerMarkResidual).toBeLessThanOrEqual(0.015);
    }
  });

  it('detects and escalates seeded outliers strictly on the run measurements without spending', async () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'Outlier check catalogue',
      width: 240,
      height: 240,
      margin: 0.08,
      removeCornerMarks: true,
      maxEnlargement: 1.5,
    });
    const clean1 = makeProductRaster({ width: 240, height: 240, bg: [254, 254, 254], productRgb: [90, 120, 160] });
    const clean2 = makeProductRaster({ width: 240, height: 240, bg: [254, 254, 254], productRgb: [95, 118, 155] });
    const clean3 = makeProductRaster({ width: 240, height: 240, bg: [254, 254, 254], productRgb: [88, 122, 162] });
    // Seeded outlier 1: blank/missing subject.
    const emptyPhoto = makeProductRaster({ width: 240, height: 240, bg: [255, 255, 255], box: null });
    // Seeded outlier 2: tiny product requiring >1.5x enlargement.
    const tinyProduct = makeProductRaster({
      width: 240,
      height: 240,
      bg: [255, 255, 255],
      box: { x: 105, y: 105, w: 30, h: 30 },
    });
    // Seeded outlier 3: person present (fail-closed protection).
    const personPhoto = makeProductRaster({ width: 240, height: 240, bg: [254, 254, 254] });
    const personMask = new Uint8Array(240 * 240);
    for (let y = 40; y < 120; y++) for (let x = 40; x < 100; x++) personMask[y * 240 + x] = 255;

    const result = await runRoleProgramCatalogue({
      template,
      photos: [
        { photoId: 'clean-1.png', source: clean1 },
        { photoId: 'clean-2.png', source: clean2 },
        { photoId: 'clean-3.png', source: clean3 },
        { photoId: 'seed-empty.png', source: emptyPhoto },
        { photoId: 'seed-tiny.png', source: tinyProduct },
        { photoId: 'seed-person.png', source: personPhoto, personMask },
      ],
      perPhotoCapMicros: 500_000,
    });

    expect(result.tokensUsed).toBe(0);
    expect(result.providerCalls).toBe(0);
    expect(result.spendMicros).toBe(0);

    const byId = new Map(result.outliers.map(o => [o.photoId, o]));
    expect(byId.get('seed-empty.png')?.reasons).toContain('subject-missing');
    expect(byId.get('seed-tiny.png')?.reasons).toContain('enlargement-exceeded');
    expect(byId.get('seed-person.png')?.reasons).toContain('person-detected');

    // Person photo pixels stayed completely unedited (fail-closed).
    const personRow = result.photos.find(p => p.photoId === 'seed-person.png')!;
    expect(personRow.raster.data).toEqual(personPhoto.data);
    expect(personRow.verdict.state).toBe('partial');

    // Escalation plan covers the 3 seeded outliers with exact cap arithmetic and zero spend.
    expect(result.escalationPlan).not.toBeNull();
    expect(result.escalationPlan!.requests.map(r => r.photo).sort()).toEqual([
      'seed-empty.png',
      'seed-person.png',
      'seed-tiny.png',
    ]);
    expect(result.escalationPlan!.totalCapMicros).toBe(3 * 500_000);

    // Missing or invalid per-photo cap fails closed and returns null.
    expect(planCatalogueOutlierEscalation(result.outliers, null)).toBeNull();
    expect(planCatalogueOutlierEscalation(result.outliers, 0)).toBeNull();
  });

  it('degrades gracefully in browser-only tier without refusing and preserves outside-matte bytes', async () => {
    const base = buildCatalogueFramingRoleProgram({
      name: 'No-reframe local patch',
      width: 200,
      height: 200,
      margin: 0.08,
      removeCornerMarks: false,
    });
    const noReframeTemplate = {
      ...base,
      pre: [
        {
          id: 'lama-mark',
          kind: 'patch' as const,
          intent: 'Clean corner mark via LaMa when worker is paired.',
          where: { role: 'corner-marks' as const },
          protect: { union: [{ role: 'subject' as const }, { role: 'person' as const }] },
          source: { inpaint: 'lama' as const },
          detail: 'none' as const,
        },
      ],
      reframe: null,
    };
    const photo = makeProductRaster({ width: 200, height: 200, bg: [255, 255, 255], cornerBadge: true });

    const row = await runRoleProgramPhoto({
      photoId: 'browser-tier.png',
      source: photo,
      template: noReframeTemplate,
      ports: createFallbackCataloguePorts('browser-only'),
    });

    expect(row.tokensUsed).toBe(0);
    expect(row.degradations).toHaveLength(1);
    expect(row.verdict.state).toBe('look');
    expect(row.measurement.outsideMatteMaxDelta).toBe(0);
  });

  it.each([0.04, 0.08])('places a replacement logo at inset %s without counting it as product or residual', async inset => {
    const logoW = 24;
    const logoH = 16;
    const logoRgba = new Uint8Array(logoW * logoH * 4);
    for (let i = 0; i < logoW * logoH; i++) {
      logoRgba[i * 4] = 20;
      logoRgba[i * 4 + 1] = 150;
      logoRgba[i * 4 + 2] = 60;
      logoRgba[i * 4 + 3] = 255;
    }
    const logoPng = await encodeGeneralImagePng(logoW, logoH, logoRgba);
    const logoSha = await sha256Bytes(logoPng);
    const saved = await handBuiltMethodVersion({
      name: 'Brand Corner Replacement',
      request: 'Remove old badge and place green brand logo in bottom-right corner.',
      size: { width: 200, height: 200 },
      margin: 0.08,
      background: '#ffffff',
      shadow: 'keep',
      logos: {
        policy: 'replace',
        mark: {
          pngBase64: bytesToBase64(logoPng),
          sha256: logoSha,
          width: logoW,
          height: logoH,
          corner: 'bottom-right',
          size: 0.18,
          insetX: inset,
          insetY: inset,
        },
      },
    });
    const template = compileMethodV6ToRoleProgram(saved.definition, {
      sourceMethodDigest: saved.contentDigest,
    });

    const photo = makeProductRaster({ width: 200, height: 200, bg: [252, 252, 252], cornerBadge: true,
      box: { x: 85, y: 29, w: 30, h: 142 } });
    const result = await runRoleProgramCatalogue({ template, photos: [0, 1, 2, 3].map(i => ({
      photoId: `brand-replace-${i}.png`,
      source: { ...photo, data: photo.data.slice() },
    })) });
    expect(result.photos).toHaveLength(4);
    for (const row of result.photos) {
      expect(row.measurement.cornerMarkResidual).toBe(0);
      expect(row.measurement.center?.[0]).toBeCloseTo(0.5, 2);
      expect(row.measurement.center?.[1]).toBeCloseTo(0.5, 2);
      expect(row.outlier).toBeNull();
    }
    const row = result.photos[0]!;
    expect(row.tokensUsed).toBe(0);
    expect(row.verdict.state).toBe('clean');
    // Bottom-right brand-mark-slot received the green replacement logo while top-left stayed clean white.
    let greenPixels = 0;
    for (let y = 160; y < 196; y++) {
      for (let x = 150; x < 196; x++) {
        const o = (y * 200 + x) * 4;
        if (row.raster.data[o + 1]! > 110 && row.raster.data[o]! < 60) greenPixels += 1;
      }
    }
    expect(greenPixels).toBeGreaterThan(80);
    expect(row.raster.data[4 * 200 * 4 + 16]).toBeGreaterThanOrEqual(250);
    // The slot already includes the requested corner inset; the asset fills its full width.
    const pixel = (x: number, y: number) => Array.from(row.raster.data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3));
    const right = Math.round(200 * (1 - inset));
    expect(pixel(right - 36, 180)).toEqual([20, 150, 60]);
    expect(pixel(right - 1, 180)).toEqual([20, 150, 60]);
    expect(pixel(right - 37, 180)).toEqual([255, 255, 255]);
    expect(pixel(right, 180)).toEqual([255, 255, 255]);
  });

  it('runs an explicit surface look at the measured slot and holds an otherwise identical photo without a mark', async () => {
    const width = 24, height = 12;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = 2; y < 10; y++) for (let x = 2; x < 22; x++) rgba.set([12, 166, 36, 255], (y * width + x) * 4);
    const png = await encodeGeneralImagePng(width, height, rgba);
    const saved = await handBuiltMethodVersion({
      name: 'Match original', request: 'Replace our corner brand mark', size: { width: 300, height: 300 },
      background: '#ffffff', margin: 0.08, shadow: 'keep',
      logos: { policy: 'replace', mark: {
        width, height, pngBase64: bytesToBase64(png), sha256: await sha256Bytes(png),
        corner: 'bottom-right', size: 0.2, inset: 0.04, placement: 'surface-quad',
      } },
    });
    const template = compileMethodV6ToRoleProgram(saved.definition);
    expect(await digestRoleProgram(template)).toMatch(/^[a-f0-9]{64}$/);
    const options = { width: 300, height: 300, box: { x: 100, y: 45, w: 90, h: 190 } };
    const marked = makeProductRaster({ ...options, cornerBadge: true });
    const clean = makeProductRaster(options);
    const measuredBox = { x: 185, y: 264, width: 103, height: 24 };
    const measuredInk = new Uint8Array(measuredBox.width * measuredBox.height);
    const broadMask = new Uint8Array(marked.width * marked.height);
    const dusty = { ...marked, data: marked.data.slice() };
    const dust = 270 * marked.width + 188;
    dusty.data.set([20, 40, 120, 255], dust * 4);
    for (let y = 0; y < measuredBox.height; y++) for (let x = 0; x < measuredBox.width; x++) {
      const pixel = (y + measuredBox.y) * marked.width + x + measuredBox.x;
      if (dusty.data[pixel * 4] === 255) continue;
      measuredInk[y * measuredBox.width + x] = 255;
      broadMask[pixel] = 255;
    }
    const atlas = buildCataloguePartAtlas(dusty, '0'.repeat(64), {
      replacementAsset: template.replacementAsset,
      preparedBrandMark: { width: 20, height: 8, data: new Uint8Array(20 * 8 * 4).fill(255) },
      learnedMarkMask: broadMask,
      learnedBrandMark: {
        template: 'learned-badge', corner: 'bottom-right', box: measuredBox, ink: measuredInk,
        templateBox: measuredBox, templatePatchRgba: dusty.data, templatePatchInk: measuredInk,
        onPlainBackground: true, touchesProduct: false, hasUnexplainedInk: false, gapToProduct: 33,
        confidence: 1, backgroundRgb: [255, 255, 255],
      },
    });
    const erase = atlas.getMask({ part: 'learned-brand-marks' }, 'working')!;
    expect(erase[dust]).toBe(0);
    expect(erase[270 * marked.width + 260]).toBe(255);
    expect(atlas.__detectedBrandMark?.corners[0]).toEqual({ x: 234, y: 264 });

    const square = new Uint8Array(44 * 44 * 4);
    for (let y = 2; y < 42; y++) for (let x = 2; x < 42; x++) square.set([12, 166, 36, 255], (y * 44 + x) * 4);
    const squarePng = await encodeGeneralImagePng(44, 44, square);
    const incompatible = { ...template, replacementAsset: {
      ...template.replacementAsset!, width: 44, height: 44, pngBase64: bytesToBase64(squarePng), sha256: await sha256Bytes(squarePng),
    } };
    for (const target of ['preview', 'native-keep'] as const) {
      const row = await runRoleProgramPhoto({ photoId: 'marked', source: marked, template, target });
      expect(row.program.post[0]).toMatchObject({ source: { fit: 'native' } });
      expect(row.verdict.state).toBe('clean');
      const offset = (277 * 300 + 260) * 4;
      expect(row.raster.data[offset + 1]).toBeGreaterThan(140);
      const held = await runRoleProgramPhoto({ photoId: 'clean', source: clean, template, target });
      expect(held.verdict.state).toBe('partial');
      expect(held.verdict.doubts.map(d => d.note).join(' ')).toContain('brand-mark-slot');
      expect(held.raster.data).toEqual(clean.data);
      const mismatched = await runRoleProgramPhoto({ photoId: 'square-logo', source: marked, template: incompatible, target });
      expect(mismatched.verdict.state).toBe('partial');
      expect(mismatched.verdict.doubts.map(d => d.note)).toContain(BRAND_MARK_ASPECT_MISMATCH_COPY);
      expect(mismatched.raster.data).toEqual(marked.data);

      const strictMismatch = await runRoleProgramPhoto({
        photoId: 'strict-square-logo', source: marked, template: incompatible, target, strictProjectMethod: true,
      });
      expect(strictMismatch.verdict.doubts.map(d => d.note)).toContain(BRAND_MARK_ASPECT_MISMATCH_COPY);
      expect(strictMismatch.raster.data).toEqual(marked.data);

      const personMask = new Uint8Array(marked.width * marked.height);
      personMask[50 * marked.width + 120] = 1;
      const protectedPhoto = await runRoleProgramPhoto({
        photoId: 'strict-person', source: marked, template, target, personMask, strictProjectMethod: true,
      });
      expect(protectedPhoto.verdict.doubts).toContainEqual(expect.objectContaining({ layerId: 'person-protection', gating: true }));
      expect(protectedPhoto.raster.data).toEqual(marked.data);
    }
  });

  it('wires executeMarkReplaceSandwich for in-place catalogue fit=contain mark replacement at $0 with zero protected writes', async () => {
    const width = 200, height = 160;
    const baseData = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const shade = Math.round(165 + (xSpan => xSpan)((y / height - 0.5) * 26));
      for (let x = 0; x < width; x++) {
        baseData.set([shade, shade, shade, 255], (y * width + x) * 4);
      }
    }
    const sourceData = baseData.slice();
    const oldMarkMask = new Uint8Array(width * height);
    const slotMask = new Uint8Array(width * height);
    const subjectMask = new Uint8Array(width * height);
    for (let y = 20; y < 90; y++) {
      for (let x = 20; x < 75; x++) {
        subjectMask[y * width + x] = 255;
        sourceData.set([40, 65, 110, 255], (y * width + x) * 4);
      }
    }
    for (let y = 96; y < 146; y++) {
      for (let x = 112; x < 188; x++) {
        slotMask[y * width + x] = 255;
      }
    }
    for (let y = 108; y < 134; y++) {
      for (let x = 128; x < 172; x++) {
        oldMarkMask[y * width + x] = 255;
        sourceData.set([215, 34, 28, 255], (y * width + x) * 4);
      }
    }
    const artW = 32, artH = 16;
    const artData = new Uint8Array(artW * artH * 4);
    for (let y = 2; y < artH - 2; y++) {
      for (let x = 2; x < artW - 2; x++) {
        if (x < 9 || y < 5 || y >= artH - 5) artData.set([24, 128, 56, 255], (y * artW + x) * 4);
      }
    }
    const sourceRaster = { width, height, data: sourceData };
    const ports = createFallbackCataloguePorts('browser-only', {
      resolveAsset: id => id === 'shop-logo' ? { width: artW, height: artH, data: artData } : null,
    });
    const parts: Record<string, Uint8Array> = {
      subject: subjectMask,
      'brand-mark-slot': slotMask,
      'learned-brand-marks': oldMarkMask,
    };
    const atlas = Object.assign({
      workingSize: { width, height },
      nativeSize: { width, height },
      listParts: () => Object.keys(parts),
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref: { part: string } | { pick: number }, _grid: 'working' | 'native-roi', roi?: { x: number; y: number; width: number; height: number }) => {
        if (!('part' in ref)) return null;
        const m = parts[ref.part];
        if (!m) return null;
        if (!roi) return m;
        const out = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          const start = (roi.y + y) * width + roi.x;
          out.set(m.subarray(start, start + roi.width), y * roi.width);
        }
        return out;
      },
    }, { __sourceRaster: sourceRaster });

    const rendered = await ports.render({
      programId: 'catalogue-inplace-mark-replace',
      sourceSha256: 'e'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'replace-in-place',
        kind: 'patch',
        where: { part: 'brand-mark-slot' },
        protect: { part: 'subject' },
        source: { asset: 'shop-logo', fit: 'contain' },
        detail: 'none',
      }],
    }, atlas, new InMemoryLayerRenderCache(), 'native-keep');

    // Old red mark pixels outside the new green strokes are recovered to clean grey substrate.
    let greenPixels = 0;
    let residualRed = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        if (!slotMask[i] || subjectMask[i]) {
          expect(rendered.data.subarray(p, p + 4)).toEqual(sourceData.subarray(p, p + 4));
          continue;
        }
        const r = rendered.data[p]!, g = rendered.data[p + 1]!, b = rendered.data[p + 2]!;
        if (g > r + 40 && g > b + 20) greenPixels++;
        if (oldMarkMask[i] && r > g + 50 && r > b + 50) residualRed++;
      }
    }
    expect(greenPixels).toBeGreaterThan(100);
    expect(residualRed).toBe(0);
    console.log(`catalogue markReplace reached=1 greenPx=${greenPixels} residualRed=${residualRed} protectedDelta=0`);
  });

  it('passes fullPhoto into mark-replace so preview matches cold native-keep byte-for-byte', async () => {
    const width = 220, height = 180;
    const sourceData = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Vertical brushed stripe texture + lighting ramp so donor search depends on fullPhoto context.
        const stripe = ((x % 6) - 2.5) * 4;
        const ramp = Math.round((x / width) * 18);
        const v = Math.max(0, Math.min(255, Math.round(178 + stripe + ramp)));
        sourceData.set([v, v - 2, v - 4, 255], (y * width + x) * 4);
      }
    }
    const slotMask = new Uint8Array(width * height);
    const oldMarkMask = new Uint8Array(width * height);
    const protectMask = new Uint8Array(width * height);
    for (let y = 24; y < 156; y++) {
      for (let x = 24; x < 196; x++) {
        if (x < 36 && y < 44) {
          protectMask[y * width + x] = 255;
        } else {
          slotMask[y * width + x] = 255;
        }
      }
    }
    // Place an old mark near the top edge of the slot where the 12 px preview pad changes donor availability
    // unless fullPhoto is passed through runCatalogueSource.
    for (let y = 30; y < 62; y++) {
      for (let x = 44; x < 116; x++) {
        oldMarkMask[y * width + x] = 255;
        sourceData.set([205, 42, 36, 255], (y * width + x) * 4);
      }
    }
    const artW = 40, artH = 20;
    const artData = new Uint8Array(artW * artH * 4);
    for (let y = 2; y < artH - 2; y++) {
      for (let x = 2; x < artW - 2; x++) {
        if (x < 12 || y < 6 || y >= artH - 6) artData.set([32, 92, 168, 255], (y * artW + x) * 4);
      }
    }
    const sourceRaster = { width, height, data: sourceData };
    const ports = createFallbackCataloguePorts('browser-only', {
      resolveAsset: id => id === 'shop-logo' ? { width: artW, height: artH, data: artData } : null,
    });
    const parts: Record<string, Uint8Array> = {
      'brand-mark-slot': slotMask,
      'learned-brand-marks': oldMarkMask,
      protected: protectMask,
    };
    const atlas = Object.assign({
      workingSize: { width, height },
      nativeSize: { width, height },
      listParts: () => Object.keys(parts),
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref: { part: string } | { pick: number }, _grid: 'working' | 'native-roi', roi?: { x: number; y: number; width: number; height: number }) => {
        if (!('part' in ref)) return null;
        const m = parts[ref.part];
        if (!m) return null;
        if (!roi) return m;
        const out = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          const start = (roi.y + y) * width + roi.x;
          out.set(m.subarray(start, start + roi.width), y * roi.width);
        }
        return out;
      },
    }, { __sourceRaster: sourceRaster });
    const program = {
      programId: 'catalogue-fullphoto-parity',
      sourceSha256: 'f'.repeat(64),
      steerEpoch: 0,
      intent: [] as const,
      queries: [] as const,
      attempts: [] as const,
      reframe: null,
      post: [] as const,
      pre: [{
        id: 'replace-in-place',
        kind: 'patch' as const,
        where: { part: 'brand-mark-slot' },
        protect: { part: 'protected' },
        source: { asset: 'shop-logo', fit: 'contain' as const },
        detail: 'none' as const,
      }],
    };
    const preview = await ports.render(program, atlas, new InMemoryLayerRenderCache(), 'preview');
    const nativeKeep = await ports.render(program, atlas, new InMemoryLayerRenderCache(), 'native-keep');
    expect(preview.data).toEqual(nativeKeep.data);
    for (let i = 0; i < width * height; i++) {
      if (!slotMask[i] || protectMask[i]) {
        const p = i * 4;
        expect(nativeKeep.data.subarray(p, p + 4)).toEqual(sourceData.subarray(p, p + 4));
      }
    }
  });

});
