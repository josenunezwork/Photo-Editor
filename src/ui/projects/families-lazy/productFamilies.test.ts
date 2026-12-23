import { describe, expect, it } from 'vitest';
import { productRows } from '@/lib/library/products-lazy/productSheet';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import { customFamilyForPair, groupProductFamilies, parseProductNameStem } from './productFamilies';
import { assessFamilyFraming, extractProductShape, sameProductShape, shapeOverlap, type ProductShapeSignature } from './productFamilyShapes';

function makePhoto(
  id: string,
  title: string,
  options: {
    width?: number;
    height?: number;
    productFamily?: LibraryDocumentRef['productFamily'];
  } = {},
): LibraryDocumentRef {
  return {
    id,
    title,
    width: options.width ?? 1000,
    height: options.height ?? 1000,
    layerCount: 1,
    thumbnail: `library-thumb://p/${id}?rev=r1`,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...(options.productFamily ? { productFamily: options.productFamily } : {}),
  };
}

function makeStudioFrame(options: {
  width?: number;
  height?: number;
  rect: { x0: number; y0: number; x1: number; y1: number };
  rgb: readonly [number, number, number];
  notchTop?: boolean;
  cornerLogo?: { x0: number; y0: number; x1: number; y1: number; rgb: readonly [number, number, number] };
}): { width: number; height: number; data: Uint8Array } {
  const width = options.width ?? 160;
  const height = options.height ?? 160;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }

  const { x0, y0, x1, y1 } = options.rect;
  const midX = Math.floor((x0 + x1) / 2);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (options.notchTop && y < y0 + 14 && Math.abs(x - midX) < 12) continue;
      const offset = (y * width + x) * 4;
      data[offset] = options.rgb[0];
      data[offset + 1] = options.rgb[1];
      data[offset + 2] = options.rgb[2];
    }
  }

  if (options.cornerLogo) {
    const mark = options.cornerLogo;
    for (let y = mark.y0; y < mark.y1; y += 1) {
      for (let x = mark.x0; x < mark.x1; x += 1) {
        const offset = (y * width + x) * 4;
        data[offset] = mark.rgb[0];
        data[offset + 1] = mark.rgb[1];
        data[offset + 2] = mark.rgb[2];
      }
    }
  }

  return { width, height, data };
}

describe('parseProductNameStem and groupProductFamilies', () => {
  it('reuses CLI productToneGroup stems when files use trailing view numbers', () => {
    const photos = [
      makePhoto('a', 'linen-jacket_1.jpg'),
      makePhoto('b', 'linen-jacket_2.jpg'),
      makePhoto('c', 'canvas-tote.jpg'),
    ];
    const result = groupProductFamilies(photos);
    expect(result.families).toHaveLength(1);
    expect(result.families[0]?.label).toBe('Linen Jacket');
    expect(result.families[0]?.photos.map(photo => photo.id)).toEqual(['a', 'b']);
    expect(result.loose.map(photo => photo.id)).toEqual(['c']);
  });

  it('groups SKU colourways and tier counts while keeping narrow and bridge SKUs separate', () => {
    const photos = [
      makePhoto('gy', '01-61362GY-A_f1.jpg', { width: 320, height: 320 }),
      makePhoto('tn', '02-62362TN-A_f.jpg', { width: 320, height: 320 }),
      makePhoto('bl', '03-63362BL-A_f1.jpg', { width: 320, height: 320 }),
      makePhoto('p1', '73-92368BLU-A_Featured.png', { width: 543, height: 1000 }),
      makePhoto('p2', '79-92368gy-u_f2.jpg', { width: 320, height: 320 }),
      makePhoto('narrow', '05-66165BL-U_f1.jpg', { width: 320, height: 320 }),
      makePhoto('bridge', '62-66016TN-U_f1.jpg', { width: 320, height: 320 }),
    ];

    const result = groupProductFamilies(photos);
    expect(result.families.map(family => ({
      label: family.label,
      ids: family.photos.map(photo => photo.id),
    }))).toEqual([
      { label: 'Models 61362 – 63362', ids: ['gy', 'tn', 'bl'] },
      { label: 'Model 92368', ids: ['p1', 'p2'] },
    ]);
    expect(result.loose.map(photo => photo.id)).toEqual(['narrow', 'bridge']);
    expect(result.families[1]?.framingFinding).toEqual({
      kind: 'same-product-framed-differently',
      summary: COPY.framingProportions,
    });
  });

  it('groups descriptive mailbox slugs across colours and door counts', () => {
    const photos = [
      makePhoto('d1', '01-custom-door-engraving-regular.jpg'),
      makePhoto('d2', '28-custom-door-engraving-for-3700-series-4c-horizontal-mailboxes-green-with-silver-regular-engraving.jpg'),
      makePhoto('d3', '31-custom-door-engraving-for-3700-series-4c-horizontal-mailboxes-black-with-silver-filled-engraving.jpg'),
      makePhoto('m1', '15-4b-horizontal-mailbox-front-loading-30-doors.jpg'),
      makePhoto('m2', '16-4b-horizontal-mailbox-rear-loading-16-doors-usps-access.jpg'),
      makePhoto('p1', '10-bolt-mounted-pedestal-for-3700-series-4c-horizontal-mailboxes-28-5-h-black.jpg'),
      makePhoto('p2', '25-bolt-mounted-pedestal-for-3700-series-4c-horizontal-mailboxes-14-5-h-sandstone.jpg'),
    ];

    expect(parseProductNameStem(photos[1]!.title).label).toBe('Door Engraving');
    const result = groupProductFamilies(photos);
    expect(result.families.map(family => ({
      label: family.label,
      ids: family.photos.map(photo => photo.id),
    }))).toEqual([
      { label: 'Door Engraving', ids: ['d1', 'd2', 'd3'] },
      { label: '4B Horizontal Mailbox', ids: ['m1', 'm2'] },
      { label: 'Pedestal', ids: ['p1', 'p2'] },
    ]);
    expect(result.loose).toHaveLength(0);
  });
});

describe('colour-invariant product shapes and framing checks', () => {
  it('matches silver, green, and black colourways on white sweep and trims corner brand marks', () => {
    const silver = extractProductShape(makeStudioFrame({
      rect: { x0: 22, y0: 54, x1: 138, y1: 92 },
      rgb: [208, 212, 218],
      cornerLogo: { x0: 112, y0: 142, x1: 154, y1: 156, rgb: [180, 32, 32] },
    }));
    const green = extractProductShape(makeStudioFrame({
      rect: { x0: 22, y0: 54, x1: 138, y1: 92 },
      rgb: [28, 78, 46],
      cornerLogo: { x0: 112, y0: 142, x1: 154, y1: 156, rgb: [180, 32, 32] },
    }));
    const black = extractProductShape(makeStudioFrame({
      rect: { x0: 22, y0: 54, x1: 138, y1: 92 },
      rgb: [22, 22, 24],
      cornerLogo: { x0: 112, y0: 142, x1: 154, y1: 156, rgb: [24, 68, 150] },
    }));
    const notchedOther = extractProductShape(makeStudioFrame({
      rect: { x0: 44, y0: 20, x1: 116, y1: 144 },
      rgb: [22, 22, 24],
      notchTop: true,
    }));

    expect(silver).not.toBeNull();
    expect(green).not.toBeNull();
    expect(black).not.toBeNull();
    expect(notchedOther).not.toBeNull();

    // Corner mark from y=142..156 (0.887..0.975) is excluded from the product bounding box.
    expect(silver!.baselineY).toBeLessThan(0.62);
    expect(shapeOverlap(silver!, black!)).toBeGreaterThan(0.97);
    expect(sameProductShape(silver!, green!)).toBe(true);
    expect(sameProductShape(silver!, black!)).toBe(true);
    expect(sameProductShape(black!, notchedOther!)).toBe(false);
    expect(assessFamilyFraming([
      { width: 1000, height: 1000, shape: silver },
      { width: 1000, height: 1000, shape: green },
      { width: 1000, height: 1000, shape: black },
    ])).toBeNull();
  });

  it('attaches cross-convention colourways and generic camera names by shape while keeping full-bleed scenes separate', () => {
    const lockerShapeA = extractProductShape(makeStudioFrame({
      rect: { x0: 48, y0: 14, x1: 112, y1: 146 },
      rgb: [155, 160, 166],
      cornerLogo: { x0: 116, y0: 140, x1: 154, y1: 155, rgb: [20, 64, 148] },
    }));
    const lockerShapeB = extractProductShape(makeStudioFrame({
      rect: { x0: 48, y0: 14, x1: 112, y1: 146 },
      rgb: [198, 178, 146],
    }));
    const lockerShapeBlue = extractProductShape(makeStudioFrame({
      rect: { x0: 48, y0: 14, x1: 112, y1: 146 },
      rgb: [40, 88, 158],
    }));
    const fullBleedRoom = extractProductShape(makeStudioFrame({
      rect: { x0: 0, y0: 0, x1: 160, y1: 160 },
      rgb: [92, 84, 76],
    }));
    expect(fullBleedRoom).toBeNull();

    const photos = [
      makePhoto('sku1', '01-61362GY-A_f1.jpg', { width: 320, height: 320 }),
      makePhoto('sku2', '02-62362TN-A_f.jpg', { width: 320, height: 320 }),
      makePhoto('word', '04-FourTierStdMetal_blu.jpg', { width: 320, height: 320 }),
      makePhoto('cam1', 'IMG_001.JPG'),
      makePhoto('cam2', 'IMG_002.JPG'),
      makePhoto('room', '59-High_School_3_Tier.jpg', { width: 1775, height: 1087 }),
    ];
    const shapes = new Map([
      ['sku1', lockerShapeA],
      ['sku2', lockerShapeB],
      ['word', lockerShapeBlue],
      ['cam1', extractProductShape(makeStudioFrame({ rect: { x0: 24, y0: 52, x1: 136, y1: 104 }, rgb: [35, 35, 35] }))],
      ['cam2', extractProductShape(makeStudioFrame({ rect: { x0: 24, y0: 52, x1: 136, y1: 104 }, rgb: [210, 195, 165] }))],
      ['room', fullBleedRoom],
    ]);

    const result = groupProductFamilies(photos, shapes);
    expect(result.families.map(family => ({
      label: family.label,
      ids: family.photos.map(photo => photo.id),
    }))).toEqual([
      { label: 'Models 61362 – 62362', ids: ['sku1', 'sku2', 'word'] },
      { label: 'Product 1', ids: ['cam1', 'cam2'] },
    ]);
    expect(result.loose.map(photo => photo.id)).toEqual(['room']);
  });

  it('flags families whose variants differ in product scale or position and honours manual overrides', () => {
    const compact = extractProductShape(makeStudioFrame({
      rect: { x0: 44, y0: 38, x1: 116, y1: 122 },
      rgb: [128, 92, 62],
    }));
    const widerSameBaseline = extractProductShape(makeStudioFrame({
      rect: { x0: 24, y0: 38, x1: 136, y1: 122 },
      rgb: [204, 186, 152],
    }));
    const taller = extractProductShape(makeStudioFrame({
      rect: { x0: 24, y0: 14, x1: 136, y1: 146 },
      rgb: [204, 186, 152],
    }));
    const shifted = extractProductShape(makeStudioFrame({
      rect: { x0: 44, y0: 18, x1: 116, y1: 102 },
      rgb: [45, 45, 48],
    }));

    expect(assessFamilyFraming([
      { width: 1000, height: 1000, shape: compact },
      { width: 1000, height: 1000, shape: widerSameBaseline },
    ])).toEqual({
      kind: 'same-product-framed-differently',
      summary: COPY.framingSize,
    });

    expect(assessFamilyFraming([
      { width: 1000, height: 1000, shape: compact },
      { width: 1000, height: 1000, shape: taller },
    ])).toEqual({
      kind: 'same-product-framed-differently',
      summary: COPY.framingSizeAndPosition,
    });

    expect(assessFamilyFraming([
      { width: 1000, height: 1000, shape: compact },
      { width: 1000, height: 1000, shape: shifted },
    ])).toEqual({
      kind: 'same-product-framed-differently',
      summary: COPY.framingPosition,
    });

    const pairTarget = customFamilyForPair(makePhoto('anchor', '29-parcel-locker-door-bronze.jpg'));
    const overridden = groupProductFamilies(
      [
        makePhoto('p1', '29-parcel-locker-door-bronze.jpg'),
        makePhoto('p2', '30-parcel-locker-door-sandstone.jpg', { productFamily: { kind: 'loose' } }),
        makePhoto('extra', '99-special-finish.jpg', { productFamily: { kind: 'family', id: pairTarget.id, label: pairTarget.label } }),
      ],
      new Map([['p1', compact], ['p2', taller], ['extra', taller]]),
    );

    expect(overridden.families).toHaveLength(1);
    expect(overridden.families[0]?.photos.map(photo => photo.id)).toEqual(['p1', 'extra']);
    expect(overridden.loose.map(photo => photo.id)).toEqual(['p2']);
    expect(overridden.flaggedFamilies.map(family => family.id)).toEqual([pairTarget.id]);

    // A family of one is never a family: even a manually tagged singleton belongs in Not grouped.
    const singletonAfterFilter = groupProductFamilies([
      makePhoto('extra', '99-special-finish.jpg', {
        productFamily: { kind: 'family', id: pairTarget.id, label: pairTarget.label },
      }),
    ]);
    expect(singletonAfterFilter.families).toEqual([]);
    expect(singletonAfterFilter.loose.map(photo => photo.id)).toEqual(['extra']);
  });

  it('counts a listed product with one photo as a product, the same as the Products page', () => {
    const listed = [{ id: 'list:1', name: 'Engraved Door' }, { id: 'list:2', name: 'Pedestal Unit' }];
    const documents = [
      makePhoto('d', 'one-of-a-kind.jpg', { productFamily: { kind: 'family', id: 'list:1', label: 'Engraved Door' } }),
      makePhoto('e', 'another-thing.jpg'),
    ];
    const grid = groupProductFamilies(documents, new Map(), documents, listed);
    expect(grid.families.map(family => [family.label, family.memberIds])).toEqual([['Engraved Door', ['d']]]);
    expect(grid.loose.map(photo => photo.id)).toEqual(['e']);
    expect(productRows(documents, listed, grid.families).map(row => [row.id, row.photos.length])).toEqual([['list:1', 1], ['list:2', 0]]);
  });
});

describe('names and ids a person gives', () => {
  const named = (photo: LibraryDocumentRef, id: string, label: string): LibraryDocumentRef => ({ ...photo, productFamily: { kind: 'family', id, label } });
  const door = (id: string, finish: string) => makePhoto(id, `01-custom-door-engraving-${finish}.jpg`);

  it('keeps a renamed product together when photos of it arrive later', () => {
    const id = 'stem:door-engraving';
    const renamed = [named(door('a', 'silver'), id, 'Brass Plate'), named(door('b', 'black'), id, 'Brass Plate')];
    for (const arrivals of [[door('c', 'green')], [door('c', 'green'), door('d', 'gray'), door('e', 'tan')]]) {
      const { families, loose } = groupProductFamilies([...renamed, ...arrivals]);
      expect(families.map(family => [family.label, family.photos.length])).toEqual([['Brass Plate', 2 + arrivals.length]]);
      expect(loose).toEqual([]);
    }
  });

  it('does not take the automatic name stored on a moved photo for a chosen one', () => {
    const locker = (id: string, sku: string) => makePhoto(id, `01-${sku}GY-A_f1.jpg`);
    const moved = named(makePhoto('x', '99-lobby.jpg'), 'sku-series:6-36', 'Models 61362 – 62362');
    const { families } = groupProductFamilies([locker('a', '61362'), locker('b', '63362'), moved]);
    expect(families[0]!.label).toBe('Models 61362 – 63362');
  });

  it('keeps room scenes apart from a renamed product of cutouts', () => {
    const id = 'stem:door-engraving';
    const studio: ProductShapeSignature = {
      box: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, pixelAspect: 1, fill: 0.8, centreX: 0.5, centreY: 0.5,
      baselineY: 0.9, grid: new Float32Array(256).fill(1), solidness: 0.9, bottomBandFill: 0.85, plainStudio: true,
    };
    const scene = { ...studio, plainStudio: false };
    const photos = [named(door('a', 'silver'), id, 'Brass Plate'), named(door('b', 'black'), id, 'Brass Plate'), door('s1', 'green'), door('s2', 'gray')];
    const { families } = groupProductFamilies(photos, new Map([['a', studio], ['b', studio], ['s1', scene], ['s2', scene]]));
    expect(families.map(family => [family.label, family.photos.map(photo => photo.id)])).toEqual([
      ['Brass Plate', ['a', 'b']], ['Door Engraving (Scenes)', ['s1', 's2']],
    ]);
  });
});

describe('group names keep the capitals a file name writes', () => {

  it('groups as before: capitals change the name shown, never which photos belong together', () => {
    expect(parseProductNameStem('MB-Pedestal-front.png').seriesKey).toBe(parseProductNameStem('mb-pedestal-side.png').seriesKey);
    const { families } = groupProductFamilies([makePhoto('a', 'MB-1001_1.png'), makePhoto('b', 'MB-1001_2.png')]);
    expect(families.map(family => [family.id, family.label])).toEqual([['sku:mb-1001', 'MB 1001']]);
  });

  it('a moved photo that stored the old automatic name does not pin it as if a person had chosen it', () => {
    const { families } = groupProductFamilies([makePhoto('a', 'MB-1001_1.png'), makePhoto('b', 'MB-1001_2.png'),
      makePhoto('c', 'other.png', { productFamily: { kind: 'family', id: 'sku:mb-1001', label: 'Mb 1001' } })]);
    expect(families[0]!.label).toBe('MB 1001');
  });
});
