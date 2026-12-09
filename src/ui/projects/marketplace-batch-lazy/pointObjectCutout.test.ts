import { describe, expect, it, vi } from 'vitest';
import { isolatePointedProductMask } from '@/lib/marketplace/pointProductBackdrop';
import { isolatePointedObjectMask, silhouetteContactFraction } from './pointObjectCutout';

describe('isolatePointedObjectMask on busy shelves', () => {
  it.each([false, true])('a click on a product with no subject matte takes the whole product, badge included (%s)', async preferWholeSubject => {
    const width = 260;
    const height = 180;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const rail = y >= 152 && y < 164;
        const rgb = rail ? [158, 142, 118] : y < 22 ? [84, 68, 48] : [38, 34, 30];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
      }
    }
    // Left product: red bottle with white enclosed label
    for (let y = 36; y < 150; y += 1) {
      for (let x = 36; x < 84; x += 1) data.set([210, 42, 38, 255], (y * width + x) * 4);
    }
    for (let y = 68; y < 116; y += 1) {
      for (let x = 44; x < 76; x += 1) data.set([242, 240, 234, 255], (y * width + x) * 4);
    }
    // Right product: blue box with yellow enclosed badge
    for (let y = 36; y < 150; y += 1) {
      for (let x = 168; x < 224; x += 1) data.set([28, 118, 212, 255], (y * width + x) * 4);
    }
    for (let y = 70; y < 112; y += 1) {
      for (let x = 178; x < 214; x += 1) data.set([238, 196, 36, 255], (y * width + x) * 4);
    }

    const mask = await isolatePointedObjectMask({
      sample: { width, height, data },
      docWidth: width,
      docHeight: height,
      docX: 174,
      docY: 50,
      documentId: 'shelf-click',
      preferWholeSubject,
      signal: new AbortController().signal,
      defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => null),
      featherMask: raw => raw,
      fallbackSpot: () => new Float32Array(width * height),
    });

    expect(mask).not.toBeNull();
    // Point at Object means the object: the point-prompted outline, not the colour flood that stops at the badge.
    expect(mask![50 * width + 174]).toBeGreaterThan(0.8);
    expect(mask![90 * width + 196]).toBeGreaterThan(0.8);
    // Neighbouring red bottle and shelf background remain unselected
    expect(mask![90 * width + 60]).toBeLessThan(0.1);
    expect(mask![158 * width + 120]).toBeLessThan(0.1);
  });

  it.each([false, true])('distinguishes a detail mark from whole-subject confirmation (%s)', async preferWholeSubject => {
    const width = 220;
    const height = 180;
    const data = new Uint8Array(width * height * 4);
    const bowlAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = (x - 110) / 72;
        const dy = (y - 92) / 56;
        const inBowl = dx * dx + dy * dy <= 1;
        const inNoodles = (x - 110) ** 2 / 34 ** 2 + (y - 94) ** 2 / 24 ** 2 <= 1;
        const rgb = inNoodles
          ? [196, 146, 62]
          : inBowl
            ? [240, 240, 242]
            : [112, 86, 62];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
        bowlAlpha[y * width + x] = inBowl ? 255 : 0;
      }
    }

    const mask = await isolatePointedObjectMask({
      sample: { width, height, data },
      docWidth: width,
      docHeight: height,
      docX: 110,
      docY: 94,
      documentId: 'container',
      preferWholeSubject,
      signal: new AbortController().signal,
      defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => ({ alpha: bowlAlpha, method: 'contrast' as const })),
      featherMask: raw => raw,
      fallbackSpot: () => new Float32Array(width * height),
    });

    expect(mask).not.toBeNull();
    expect(mask![94 * width + 110]).toBeGreaterThan(0.9);
    if (preferWholeSubject) {
      expect(mask![92 * width + 52]).toBeGreaterThan(0.9);
      expect(mask![92 * width + 168]).toBeGreaterThan(0.9);
    } else {
      expect(mask![92 * width + 52]).toBeLessThan(0.1);
      expect(mask![92 * width + 168]).toBeLessThan(0.1);
    }
    // Wooden table outside the bowl stays unselected
    expect(mask![16 * width + 16]).toBeLessThan(0.05);
  });
});

describe('isolatePointedObjectMask beside a detected person', () => {
  // The light shirt connects to the product in color space while the dark jacket and trousers do not.
  function lockerRoomWithPerson(personLeft = 150, hasHole = false) {
    const width = 240, height = 160;
    const data = new Uint8Array(width * height * 4);
    const personAlpha = new Uint8Array(width * height);
    const px = (x: number) => x - personLeft;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const head = y >= 30 && y < 48 && px(x) >= 8 && px(x) < 22;
        const shirt = y >= 48 && y < 96 && px(x) >= 10 && px(x) < 20;
        const jacket = y >= 48 && y < 96 && px(x) >= 0 && px(x) < 30;
        const trousers = y >= 96 && y < 150 && px(x) >= 2 && px(x) < 28;
        const person = head || jacket || trousers;
        const locker = x >= 10 && x < 170 && y >= 25 && y < 140;
        const rgb = head ? [226, 190, 166] : shirt ? [232, 232, 234] : jacket ? [104, 98, 90] : trousers ? [84, 80, 76]
          : locker ? [206, 206, 210] : y >= 140 ? [58, 78, 128] : [150, 116, 76];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
        personAlpha[y * width + x] = person ? 255 : 0;
      }
    }
    const truth = personAlpha.slice();
    if (hasHole) {
      for (let y = 110; y < 116; y += 1) personAlpha.fill(0, y * width + personLeft + 6, y * width + personLeft + 12);
    }
    return { width, height, data, personAlpha, truth };
  }

  async function confirmLockers(scene: ReturnType<typeof lockerRoomWithPerson>, excludePeople?: boolean) {
    const { width, height, data, personAlpha } = scene;
    return isolatePointedObjectMask({
      sample: { width, height, data }, docWidth: width, docHeight: height, docX: 60, docY: 80,
      documentId: 'locker-room', preferWholeSubject: true, ...(excludePeople ? { excludePeople } : {}),
      signal: new AbortController().signal, defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => ({ alpha: personAlpha, method: 'portrait' as const, faceGrid: {
        grid: new Float32Array(256 * 256), portraitEvidence: true, preprocess: {
          kind: 'rgba8-aspect-fit-letterbox-256-v1' as const, sourceWidth: width, sourceHeight: height,
          resizedWidth: 256, resizedHeight: 171, padLeft: 0, padTop: 42,
        },
      } })),
      featherMask: raw => raw, fallbackSpot: () => new Float32Array(width * height),
    });
  }

  function personShareKept(mask: Float32Array, personAlpha: Uint8Array): number {
    let person = 0, kept = 0;
    for (let i = 0; i < personAlpha.length; i += 1) {
      if (personAlpha[i]! < 128) continue;
      person += 1;
      if (mask[i]! >= 0.5) kept += 1;
    }
    return kept / person;
  }

  it('keeps a person who stands against the clicked lockers whole, never sliced along the shirt', async () => {
    const scene = lockerRoomWithPerson();
    const mask = await confirmLockers(scene);
    expect(mask).not.toBeNull();
    expect(mask![80 * scene.width + 60]).toBeGreaterThan(0.9);
    // Whole person: the white shirt, the dark jacket and the trousers all stay with the lockers.
    expect(personShareKept(mask!, scene.truth)).toBe(1);
    expect(mask![70 * scene.width + 205]).toBe(0);
    expect(mask![155 * scene.width + 166]).toBe(0);
  });

  it('refuses to retain a portrait matte with a hole in the trousers', async () => {
    const scene = lockerRoomWithPerson(150, true);
    const mask = await confirmLockers(scene);
    expect(mask?.[80 * scene.width + 60]).toBe(0);
  });

  it('leaves the whole person out when the request names them as not the subject', async () => {
    const scene = lockerRoomWithPerson();
    const mask = await confirmLockers(scene, true);
    expect(mask).not.toBeNull();
    expect(mask![80 * scene.width + 60]).toBeGreaterThan(0.9);
    expect(personShareKept(mask!, scene.truth)).toBe(0);
    expect(mask![100 * scene.width + 120]).toBe(1);
    expect(mask![70 * scene.width + 205]).toBe(0);
  });
});

function display(touching: boolean) {
  const width = 400, height = 320;
  const data = new Uint8Array(width * height * 4);
  const products = touching ? [[135, 65], [249, 65], [350, 39]] : [[70, 46], [200, 48], [330, 45]];
  const palette = [[210, 24, 26, 255], [30, 45, 195, 255], [30, 120, 95, 255]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const product = products.findIndex(([cx, r]) => (x - cx!) ** 2 + (y - 150) ** 2 < r! ** 2);
    data.set(palette[product] ?? [246, 246, 246, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

it('keeps the pointed product and excludes the others', () => {
  const source = display(false);
  const alpha = isolatePointedProductMask(source, { x: 200 / 399, y: 150 / 319 });
  expect(alpha?.[150 * source.width + 200]).toBe(255);
  expect(alpha?.[150 * source.width + 70]).toBe(0);
  expect(alpha?.[150 * source.width + 330]).toBe(0);
});

it('refuses a point whose matte spans touching products', () => {
  expect(isolatePointedProductMask(display(true), { x: 200 / 399, y: 150 / 319 })).toBeNull();
});

describe('isolatePointedObjectMask takes the whole object, not a sliver of it', () => {
  // A mug lit from one side: a pale stripe runs top to bottom, and a faint band of shading sits inside the body.
  function mug() {
    const width = 200, height = 160;
    const data = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inMug = x >= 60 && x < 140 && y >= 30 && y < 140;
        const stripe = inMug && x >= 84 && x < 100;
        const band = inMug && !stripe && x >= 110 && x < 130 && y >= 60 && y < 80;
        const rgb = stripe ? [190, 200, 120] : band ? [118, 128, 66] : inMug ? [128, 140, 70] : [120, 70, 40];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
        alpha[y * width + x] = inMug ? 255 : 0;
      }
    }
    return { width, height, data, alpha };
  }

  it.each([[92, 90], [120, 70]])('a click at (%i, %i) on a stripe or a band of shading selects the whole mug', async (docX, docY) => {
    const { width, height, data, alpha } = mug();
    const mask = await isolatePointedObjectMask({
      sample: { width, height, data }, docWidth: width, docHeight: height, docX, docY, documentId: 'mug',
      signal: new AbortController().signal, defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => ({ alpha, method: 'contrast' as const })),
      featherMask: raw => raw, fallbackSpot: () => new Float32Array(width * height),
    });
    expect(mask![90 * width + 70]).toBeGreaterThan(0.9);
    expect(mask![90 * width + 92]).toBeGreaterThan(0.9);
    expect(mask![90 * width + 135]).toBeGreaterThan(0.9);
    expect(mask![10 * width + 10]).toBeLessThan(0.05);
  });

  it('measures how much of a part reaches the object outline', () => {
    const width = 20, height = 20;
    const object = new Uint8Array(width * height);
    for (let y = 2; y < 18; y += 1) object.fill(255, y * width + 2, y * width + 18);
    const part = (x0: number, y0: number, x1: number, y1: number) => {
      const m = new Float32Array(width * height);
      for (let y = y0; y < y1; y += 1) m.fill(1, y * width + x0, y * width + x1);
      return m;
    };
    expect(silhouetteContactFraction(part(7, 7, 13, 13), object, width, height)).toBe(0);
    expect(silhouetteContactFraction(part(8, 2, 12, 18), object, width, height)).toBeGreaterThan(0.3);
  });
});
