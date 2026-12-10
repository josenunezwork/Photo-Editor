import { describe, expect, it, vi } from 'vitest';
import { contrastSubjectCutout } from './contrastSubjectCutout';
import { plainBackgroundCutout } from './plainBackgroundCutout';
import { isBusySceneOrMultiObject, segmentBusySceneSubject, withoutAttachedSurface } from './busySceneCutout';

function makeCanvas(width = 300, height = 220) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const fillBox = (x0: number, y0: number, x1: number, y1: number, rgb: readonly [number, number, number]) => {
    const cx0 = Math.max(0, x0);
    const cy0 = Math.max(0, y0);
    const cx1 = Math.min(width, x1);
    const cy1 = Math.min(height, y1);
    for (let y = cy0; y < cy1; y += 1) {
      for (let x = cx0; x < cx1; x += 1) {
        const p = (y * width + x) * 4;
        data[p] = rgb[0];
        data[p + 1] = rgb[1];
        data[p + 2] = rgb[2];
        data[p + 3] = 255;
      }
    }
  };
  const fillDisc = (cx: number, cy: number, rx: number, ry: number, rgb: readonly [number, number, number]) => {
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(height - 1, Math.ceil(cy + ry)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(width - 1, Math.ceil(cx + rx)); x += 1) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) {
          const p = (y * width + x) * 4;
          data[p] = rgb[0];
          data[p + 1] = rgb[1];
          data[p + 2] = rgb[2];
          data[p + 3] = 255;
        }
      }
    }
  };
  return { width, height, data, fillBox, fillDisc };
}

/** Multi-colour plaid market tablecloth that defeats 12-bin border palettes and uniform border statistics. */
function paintPlaidTablecloth(scene: ReturnType<typeof makeCanvas>): void {
  const { width, height, data } = scene;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tx = Math.floor(x / 18);
      const ty = Math.floor(y / 18);
      const stripe = x % 18 < 2 || y % 18 < 2;
      let rgb: readonly [number, number, number];
      if (y < 36) {
        rgb = (x + y) % 11 < 5 ? [142, 92, 44] : [188, 152, 74];
      } else if (stripe) {
        rgb = [228, 224, 226];
      } else if ((tx + ty) % 3 === 0) {
        rgb = [196, 26, 48];
      } else if ((tx + ty) % 3 === 1) {
        rgb = [28, 56, 152];
      } else {
        rgb = [118, 24, 68];
      }
      const p = (y * width + x) * 4;
      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
    }
  }
}

/** Cluttered shop shelf with wooden rails, price strips, and multi-toned backing. */
function paintShopShelfBackdrop(scene: ReturnType<typeof makeCanvas>): void {
  const { width, height } = scene;
  scene.fillBox(0, 0, width, height, [44, 38, 34]);
  scene.fillBox(0, 0, width, 28, [86, 68, 48]);
  scene.fillBox(0, 96, width, 108, [164, 148, 122]);
  scene.fillBox(0, 184, width, 198, [152, 138, 112]);
  for (let x = 8; x < width - 16; x += 42) {
    scene.fillBox(x, 98, x + 22, 106, [215, 198, 72]);
    scene.fillBox(x + 6, 186, x + 26, 196, [215, 198, 72]);
  }
}

describe('busySceneCutout', () => {
  it('preserves the busy route while distinguishing a bordered studio assortment', () => {
    const { width, height, data, fillBox } = makeCanvas();
    fillBox(0, 0, width, height, [252, 252, 252]);
    fillBox(0, 0, 1, height, [20, 20, 20]);
    fillBox(40, 40, 90, 170, [140, 70, 60]);
    fillBox(120, 40, 170, 170, [30, 80, 170]);
    fillBox(200, 40, 250, 170, [60, 60, 60]);
    const source = { width, height, data };
    const contrast = contrastSubjectCutout(source);
    expect(contrast).not.toBeNull();
    const report = vi.fn();
    expect(isBusySceneOrMultiObject(source, contrast, report)).toBe(true);
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ studioBorder: true }));
  });

  it('cuts out a single central product on a multi-colour plaid tablecloth where plain and 12-bin contrast fail', () => {
    const scene = makeCanvas(300, 220);
    paintPlaidTablecloth(scene);
    // Central ceramic bowl with golden amber product inside + crisp textured garnish
    scene.fillDisc(150, 118, 56, 46, [238, 236, 224]);
    scene.fillDisc(150, 118, 42, 34, [214, 154, 32]);
    for (let y = 96; y < 140; y += 6) {
      for (let x = 122; x < 178; x += 6) {
        scene.fillBox(x, y, x + 3, y + 3, [82, 54, 18]);
      }
    }

    expect(plainBackgroundCutout(scene)).toBeNull();
    const legacyContrast = contrastSubjectCutout(scene);
    expect(isBusySceneOrMultiObject(scene, legacyContrast)).toBe(true);

    const result = segmentBusySceneSubject(scene);
    expect(result?.status).toBe('cutout');
    if (result?.status !== 'cutout') return;
    expect(result.alpha[118 * scene.width + 150]).toBe(255);
    expect(result.alpha[20 * scene.width + 20]).toBe(0);
    expect(result.alpha[200 * scene.width + 260]).toBe(0);
    expect(result.coverage).toBeGreaterThan(0.05);
    expect(result.coverage).toBeLessThan(0.32);
  });

  it('chooses only the single salient central product and drops off-centre background clutter', () => {
    const scene = makeCanvas(320, 220);
    paintShopShelfBackdrop(scene);
    // Out-of-focus dim peripheral clutter near left edge and top-right
    scene.fillBox(14, 42, 42, 88, [72, 68, 64]);
    scene.fillBox(278, 36, 306, 82, [68, 72, 66]);
    // Single sharp, vivid central product bottle with textured label
    scene.fillBox(126, 44, 194, 178, [22, 168, 146]);
    scene.fillBox(144, 28, 176, 44, [235, 235, 235]);
    for (let y = 74; y < 148; y += 6) {
      for (let x = 136; x < 184; x += 6) {
        scene.fillBox(x, y, x + 3, y + 3, [245, 242, 220]);
      }
    }

    const result = segmentBusySceneSubject(scene);
    expect(result?.status).toBe('cutout');
    if (result?.status !== 'cutout') return;
    // Central bottle is selected
    expect(result.alpha[110 * scene.width + 160]).toBe(255);
    // Peripheral clutter and shelf rails are excluded
    expect(result.alpha[64 * scene.width + 26]).toBe(0);
    expect(result.alpha[58 * scene.width + 292]).toBe(0);
    expect(result.alpha[102 * scene.width + 60]).toBe(0);
  });

  it('separates two touching dishes across a narrow neck and keeps only the dominant central bowl', () => {
    const scene = makeCanvas(320, 240);
    scene.fillBox(0, 0, 320, 240, [68, 72, 76]);
    // Table clutter touching borders
    scene.fillBox(0, 0, 95, 32, [145, 142, 136]);
    scene.fillBox(220, 0, 310, 36, [218, 218, 222]);
    // Dominant central bowl
    scene.fillDisc(182, 132, 64, 64, [236, 234, 222]);
    scene.fillDisc(182, 132, 52, 52, [224, 198, 132]);
    // Smaller side side dish touching the central bowl across a narrow contact
    scene.fillDisc(96, 98, 26, 26, [132, 72, 34]);

    const legacy = contrastSubjectCutout(scene);
    // Legacy contrast glued the side dish and top napkin clutter onto the bowl
    expect(legacy === null || legacy.alpha[98 * scene.width + 96] === 255).toBe(true);

    const result = segmentBusySceneSubject(scene);
    expect(result?.status).toBe('cutout');
    if (result?.status !== 'cutout') return;
    expect(result.alpha[132 * scene.width + 182]).toBe(255);
    expect(result.alpha[98 * scene.width + 96]).toBe(0);
    expect(result.alpha[16 * scene.width + 260]).toBe(0);
  });

  it('refuses cleanly with more-than-one-product when two or more shelf products are equally plausible', () => {
    const scene = makeCanvas(320, 220);
    paintShopShelfBackdrop(scene);
    // Three equally prominent, sharp products side by side on the shelf
    scene.fillBox(48, 42, 102, 176, [215, 48, 42]);
    scene.fillBox(132, 42, 186, 176, [36, 142, 220]);
    scene.fillBox(216, 42, 270, 176, [232, 178, 28]);
    for (const x0 of [56, 140, 224]) {
      for (let y = 72; y < 146; y += 8) {
        scene.fillBox(x0, y, x0 + 34, y + 3, [245, 245, 245]);
      }
    }

    const legacy = contrastSubjectCutout(scene);
    expect(isBusySceneOrMultiObject(scene, legacy)).toBe(true);

    const unseeded = segmentBusySceneSubject(scene);
    expect(unseeded).toEqual(
      expect.objectContaining({
        status: 'ambiguous',
        reason: 'more-than-one-product',
      }),
    );
  });

  it('isolates the single intended product on a crowded multi-product shelf when given a point click or region mask', () => {
    const scene = makeCanvas(320, 220);
    paintShopShelfBackdrop(scene);
    scene.fillBox(48, 42, 102, 176, [215, 48, 42]);
    scene.fillBox(132, 42, 186, 176, [36, 142, 220]);
    scene.fillBox(216, 42, 270, 176, [232, 178, 28]);

    // 1. Point click on the right-hand yellow product
    const byClick = segmentBusySceneSubject(scene, null, {
      point: { x: 243 / scene.width, y: 110 / scene.height },
    });
    expect(byClick?.status).toBe('cutout');
    if (byClick?.status !== 'cutout') return;
    expect(byClick.alpha[110 * scene.width + 243]).toBe(255);
    expect(byClick.alpha[110 * scene.width + 159]).toBe(0);
    expect(byClick.alpha[110 * scene.width + 75]).toBe(0);

    // 2. Loose bounding-box region mask around the left-hand red product
    const regionMask = new Uint8Array(scene.width * scene.height);
    for (let y = 32; y < 184; y += 1) {
      for (let x = 36; x < 114; x += 1) {
        regionMask[y * scene.width + x] = 255;
      }
    }
    const byRegion = segmentBusySceneSubject(scene, null, {
      regionMask,
      regionWidth: scene.width,
      regionHeight: scene.height,
    });
    expect(byRegion?.status).toBe('cutout');
    if (byRegion?.status === 'cutout') expect(byRegion.guidedByRegion).toBe(true);
    if (byRegion?.status !== 'cutout') return;
    expect(byRegion.alpha[110 * scene.width + 75]).toBe(255);
    expect(byRegion.alpha[40 * scene.width + 40]).toBe(0);
    expect(byRegion.alpha[110 * scene.width + 159]).toBe(0);
    expect(byRegion.alpha[110 * scene.width + 243]).toBe(0);
  });
});


it.each([20, 80])('keeps a matching pair on a gradient backdrop, gap %s', gap => {
  const scene = makeCanvas(320, 220);
  for (let y = 0; y < scene.height; y += 1) for (let x = 0; x < scene.width; x += 1) {
    const t = x / scene.width;
    scene.data.set([Math.round(220 - 140 * t), Math.round(220 - 130 * t), Math.round(225 - 100 * t), 255], (y * scene.width + x) * 4);
  }
  const left = 160 - gap / 2 - 40, right = 160 + gap / 2 + 40;
  scene.fillDisc(left, 115, 40, 24, [140, 30, 30]);
  scene.fillDisc(right, 118, 40, 24, [140, 30, 30]);
  const contrast = contrastSubjectCutout(scene);
  expect(contrast).not.toBeNull();
  expect(isBusySceneOrMultiObject(scene, contrast)).toBe(false);
  const result = segmentBusySceneSubject(scene);
  expect(result?.status).toBe('cutout');
  if (result?.status !== 'cutout') return;
  expect(result.alpha[115 * scene.width + left]).toBe(255);
  expect(result.alpha[118 * scene.width + right]).toBe(255);
  expect(result.alpha[10 * scene.width + 10]).toBe(0);
});

it('does not treat three matching products as a pair', () => {
  const scene = makeCanvas(320, 220);
  paintShopShelfBackdrop(scene);
  for (const x of [60, 160, 260]) scene.fillDisc(x, 110, 26, 44, [140, 30, 30]);
  expect(isBusySceneOrMultiObject(scene, contrastSubjectCutout(scene))).toBe(true);
  expect(segmentBusySceneSubject(scene)).toMatchObject({ status: 'ambiguous', reason: 'more-than-one-product' });
});

describe('withoutAttachedSurface', () => {
  // A 12x8 grid: the clicked object fills columns 2..5, the region it ran onto fills columns 6..9.
  const w = 12, h = 8;
  const block = (x0: number, x1: number) => {
    const m = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y += 1) m.fill(1, y * w + x0, y * w + x1);
    return m;
  };
  const object = block(2, 6);
  const winner = block(2, 10);
  const objectPixels = object.reduce((sum, v) => sum + v, 0);
  const gradWithSeam = (seam: number) => {
    const grad = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
      grad[y * w + 2] = 30;
      grad[y * w + 5] = seam;
    }
    for (let x = 2; x < 6; x += 1) { grad[w + x] = 30; grad[(h - 2) * w + x] = 30; }
    return grad;
  };

  it('drops a surface joined to the object across an edge as strong as its outline (a wall patch beside a shade)', () => {
    const picked = withoutAttachedSurface(winner, 20, [{ mask: object, pixels: objectPixels, score: 17 }], gradWithSeam(30), w, h);
    expect(picked).toBe(object);
  });

  it('keeps the larger outline across a weak seam, or when the smaller outline scores clearly worse', () => {
    expect(withoutAttachedSurface(winner, 20, [{ mask: object, pixels: objectPixels, score: 17 }], gradWithSeam(4), w, h)).toBe(winner);
    expect(withoutAttachedSurface(winner, 20, [{ mask: object, pixels: objectPixels, score: 10 }], gradWithSeam(30), w, h)).toBe(winner);
  });
});
