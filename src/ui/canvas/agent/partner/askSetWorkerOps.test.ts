import { describe, expect, it } from 'vitest';
import {
  analyzeSetTileInWorker,
  applyOperationsPreviewRgba,
  applySetPreviewOperationsRgba,
  computeSubjectLaplacianSharpness,
  renderSetTilePreviewInWorker,
} from './askSetWorkerOps';

function createProductScene(width: number, height: number, blurred: boolean): {
  readonly rgba: Uint8Array;
  readonly alpha: Uint8Array;
} {
  const rgba = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const p = idx * 4;
      const inSubject = x >= width * 0.3 && x < width * 0.7 && y >= height * 0.25 && y < height * 0.75;
      if (!inSubject) {
        rgba[p] = 236;
        rgba[p + 1] = 236;
        rgba[p + 2] = 238;
        rgba[p + 3] = 255;
        alpha[idx] = 0;
        continue;
      }
      alpha[idx] = 255;
      if (blurred) {
        const grad = Math.round(110 + 14 * Math.sin(x * 0.08) + 14 * Math.cos(y * 0.08));
        rgba[p] = grad;
        rgba[p + 1] = grad - 10;
        rgba[p + 2] = grad - 20;
        rgba[p + 3] = 255;
      } else {
        const checker = ((x >> 1) + (y >> 1)) % 2 === 0 ? 185 : 48;
        rgba[p] = checker;
        rgba[p + 1] = Math.max(0, checker - 12);
        rgba[p + 2] = Math.max(0, checker - 24);
        rgba[p + 3] = 255;
      }
    }
  }
  return { rgba, alpha };
}

describe('askSetWorkerOps', () => {
  it('measures subject sharpness without letting a smooth studio backdrop dilute crisp product detail', () => {
    const crisp = createProductScene(128, 128, false);
    const soft = createProductScene(128, 128, true);

    const crispScore = computeSubjectLaplacianSharpness(crisp.rgba, 128, 128, crisp.alpha);
    const softScore = computeSubjectLaplacianSharpness(soft.rgba, 128, 128, soft.alpha);

    expect(crispScore).toBeGreaterThan(200);
    expect(softScore).toBeLessThan(12);
  });

  it('grades clean cutouts as high confidence and flags border-cropped or missing masks as low confidence', async () => {
    const clean = createProductScene(96, 96, false);
    const highResult = await analyzeSetTileInWorker({
      tileId: 'tile-clean',
      width: 96,
      height: 96,
      rgba: clean.rgba,
      cutoutAlpha: clean.alpha,
      cutoutWidth: 96,
      cutoutHeight: 96,
      cutoutMethod: 'plain-background',
      hasFace: false,
      needsCutout: true,
      frameSubjectRequested: true,
      previewMaxEdge: 96,
    });
    expect(highResult.matteConfidence).toBe('high');
    expect(highResult.beforePng.byteLength).toBeGreaterThan(64);

    // Mask clipped along one source edge (>4% of bottom border, <20% of total perimeter) cannot be framed safely.
    const clippedAlpha = new Uint8Array(96 * 96);
    for (let y = 36; y < 96; y += 1) {
      for (let x = 32; x < 64; x += 1) {
        clippedAlpha[y * 96 + x] = 255;
      }
    }
    const lowResult = await analyzeSetTileInWorker({
      tileId: 'tile-clipped',
      width: 96,
      height: 96,
      rgba: clean.rgba,
      cutoutAlpha: clippedAlpha,
      cutoutWidth: 96,
      cutoutHeight: 96,
      cutoutMethod: 'portrait',
      hasFace: false,
      needsCutout: true,
      frameSubjectRequested: true,
      previewMaxEdge: 96,
    });
    expect(lowResult.matteConfidence).toBe('low');
    expect(lowResult.matteReason).toBe('cropped-at-source-frame');
  });

  it('flags a matte single-photo Ask would refuse, even on a plain backdrop', async () => {
    const clean = createProductScene(96, 96, false);
    // A person-model matte with no face that misses the product: plain backdrop, no border contact.
    const strayAlpha = new Uint8Array(96 * 96);
    for (let y = 30; y < 60; y += 1) {
      for (let x = 4; x < 20; x += 1) strayAlpha[y * 96 + x] = 255;
    }
    const result = await analyzeSetTileInWorker({
      tileId: 'tile-stray',
      width: 96,
      height: 96,
      rgba: clean.rgba,
      cutoutAlpha: strayAlpha,
      cutoutWidth: 96,
      cutoutHeight: 96,
      cutoutMethod: 'portrait',
      hasFace: false,
      needsCutout: true,
      frameSubjectRequested: false,
      previewMaxEdge: 96,
    });
    expect(result.matteConfidence).toBe('low');
    expect(result.matteReason).toBe('not-separated');
  });

  it('previews the requested output aspect instead of the input dimensions', async () => {
    const { rgba, alpha } = createProductScene(120, 80, false);
    const rendered = await renderSetTilePreviewInWorker({
      width: 120, height: 80, rgba, cutoutAlpha: alpha, cutoutWidth: 120, cutoutHeight: 80,
      hasFace: false, matteConfidence: 'high', sourceBorderContact: 0, previewMaxEdge: 80, operations: [],
      backgroundFill: {
        rgb: [255, 255, 255], hex: '#ffffff', label: 'White', transparent: false,
        frameSubject: true, frameToShorterSide: true, frameSize: { width: 1000, height: 1000 }, margin: 0.1, shadow: 'none',
      },
    });
    expect(rendered).toMatchObject({ previewWidth: 80, previewHeight: 80 });
  });

  it('renders background replacement and linear-light adjustments for set preview tiles', async () => {
    const scene = createProductScene(80, 80, false);
    const operations = [
      {
        kind: 'exposure' as const,
        scope: { kind: 'whole-photo' as const },
        exposureMilliEv: 350,
        brightnessPermille: 0,
        contrastPermille: 0,
      },
      {
        kind: 'temperature' as const,
        scope: { kind: 'whole-photo' as const },
        temperaturePermille: -240,
        tintPermille: 0,
      },
    ];

    const adjustedPixels = applyOperationsPreviewRgba(scene.rgba, 80, 80, operations);
    // Center pixel in subject gets brighter and cooler (higher blue relative to red).
    const centerIdx = (40 * 80 + 40) * 4;
    expect(adjustedPixels[centerIdx + 2]!).toBeGreaterThan(scene.rgba[centerIdx + 2]!);

    const rendered = await renderSetTilePreviewInWorker({
      width: 80,
      height: 80,
      rgba: scene.rgba,
      cutoutAlpha: scene.alpha,
      cutoutWidth: 80,
      cutoutHeight: 80,
      hasFace: false,
      matteConfidence: 'high',
      sourceBorderContact: 0,
      backgroundFill: {
        rgb: [255, 255, 255],
        hex: '#ffffff',
        label: 'White',
        transparent: false,
        frameSubject: true,
        margin: 0.075,
        shadow: 'keep',
      },
      operations,
      previewMaxEdge: 80,
    });

    expect(rendered.previewWidth).toBe(80);
    expect(rendered.previewHeight).toBe(80);
    expect(rendered.afterPng.byteLength).toBeGreaterThan(64);
  });
});

it('excludes a face matte with an enclosed cheek hole from automatic high-confidence Keeps', async () => {
  const scene = createProductScene(128, 128, false);
  const input = { tileId: 'portrait', width: 128, height: 128, rgba: scene.rgba, cutoutAlpha: scene.alpha,
    cutoutWidth: 128, cutoutHeight: 128, cutoutMethod: 'portrait' as const, hasFace: true, needsCutout: true };
  expect((await analyzeSetTileInWorker(input)).matteConfidence).toBe('high');
  for (let y = 48; y < 56; y += 1) scene.alpha.fill(0, y * 128 + 60, y * 128 + 68);
  expect((await analyzeSetTileInWorker(input)).matteConfidence).toBe('low');
});


it('keeps whole-set contrast recoveries low confidence instead of promoting a clean silhouette', async () => {
  const scene = createProductScene(96, 96, false);
  const result = await analyzeSetTileInWorker({ tileId: 'review', width: 96, height: 96, rgba: scene.rgba,
    cutoutAlpha: scene.alpha, cutoutWidth: 96, cutoutHeight: 96, cutoutMethod: 'contrast', hasFace: false,
    needsCutout: true, frameSubjectRequested: true, previewMaxEdge: 96 });
  expect(result.matteConfidence).toBe('low');
  expect(result.beforePng.byteLength).toBeGreaterThan(64);
});

it('preserves more-than-one-product refusal reason on whole-set tiles so review flags multi-product shelves', async () => {
  const scene = createProductScene(96, 96, false);
  const result = await analyzeSetTileInWorker({
    tileId: 'shelf',
    width: 96,
    height: 96,
    rgba: scene.rgba,
    cutoutAlpha: null,
    cutoutRefusalReason: 'more-than-one-product',
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: true,
    previewMaxEdge: 96,
  });
  expect(result.matteConfidence).toBe('low');
  expect(result.matteReason).toBe('more-than-one-product');
});

it('promotes a point-guided contrast cutout only when it covers the clicked point and passes edge and hole checks', async () => {
  const scene = createProductScene(96, 96, false);
  const base = {
    tileId: 'pointed',
    width: 96,
    height: 96,
    rgba: scene.rgba,
    cutoutAlpha: scene.alpha,
    cutoutWidth: 96,
    cutoutHeight: 96,
    cutoutMethod: 'contrast' as const,
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 96,
  };
  const pointed = await analyzeSetTileInWorker({ ...base, cutoutPoint: { x: 0.5, y: 0.5 } });
  expect(pointed.matteConfidence).toBe('high');
  expect(pointed.plainBackdrop).toBe(true);

  const missed = await analyzeSetTileInWorker({ ...base, cutoutPoint: { x: 0.1, y: 0.1 } });
  expect(missed.matteConfidence).toBe('low');
  expect(missed.matteReason).toBe('no-subject');

  for (let y = 44; y < 52; y += 1) scene.alpha.fill(0, y * 96 + 44, y * 96 + 52);
  const holed = await analyzeSetTileInWorker({ ...base, cutoutPoint: { x: 0.35, y: 0.35 } });
  expect(holed.matteConfidence).toBe('low');
  expect(holed.matteReason).toBe('not-separated');
});

it('rejects point-guided masks that still span two touching products, a detected face, or background clutter', async () => {
  const width = 120, height = 96;
  const rgba = new Uint8Array(width * height * 4).fill(240);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const twoProductsAlpha = new Uint8Array(width * height);
  for (let y = 20; y < 76; y += 1) {
    for (let x = 20; x < 60; x += 1) {
      rgba.set([210, 44, 38, 255], (y * width + x) * 4);
      twoProductsAlpha[y * width + x] = 255;
    }
    for (let x = 60; x < 100; x += 1) {
      rgba.set([32, 136, 214, 255], (y * width + x) * 4);
      twoProductsAlpha[y * width + x] = 255;
    }
  }
  const touching = await analyzeSetTileInWorker({
    tileId: 'touching-two',
    width,
    height,
    rgba,
    cutoutAlpha: twoProductsAlpha,
    cutoutWidth: width,
    cutoutHeight: height,
    cutoutMethod: 'portrait',
    cutoutPoint: { x: 40 / width, y: 48 / height },
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 96,
  });
  expect(touching.matteConfidence).toBe('low');
  expect(touching.matteReason).toBe('more-than-one-product');

  const single = createProductScene(96, 96, false);
  const faceFlagged = await analyzeSetTileInWorker({
    tileId: 'face-contrast',
    width: 96,
    height: 96,
    rgba: single.rgba,
    cutoutAlpha: single.alpha,
    cutoutWidth: 96,
    cutoutHeight: 96,
    cutoutMethod: 'contrast',
    cutoutPoint: { x: 0.5, y: 0.5 },
    hasFace: true,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 96,
  });
  expect(faceFlagged.matteConfidence).toBe('low');

  // Cluttered background whose colours match the portrait mask (colourOverlap >= 0.45) stays low even when pointed.
  const clutterRgba = new Uint8Array(96 * 96 * 4);
  const clutterAlpha = new Uint8Array(96 * 96);
  for (let y = 0; y < 96; y += 1) {
    for (let x = 0; x < 96; x += 1) {
      const i = y * 96 + x;
      const checker = ((x >> 2) + (y >> 2)) % 2 === 0 ? [190, 80, 50] : [50, 90, 170];
      const inMask = x >= 28 && x < 68 && y >= 24 && y < 72;
      const onRim = inMask && (x < 30 || x >= 66 || y < 26 || y >= 70);
      const rgb = onRim ? [250, 250, 250] : checker;
      clutterRgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
      clutterAlpha[i] = inMask ? 255 : 0;
    }
  }
  const cluttered = await analyzeSetTileInWorker({
    tileId: 'cluttered-pointed',
    width: 96,
    height: 96,
    rgba: clutterRgba,
    cutoutAlpha: clutterAlpha,
    cutoutWidth: 96,
    cutoutHeight: 96,
    cutoutMethod: 'portrait',
    cutoutPoint: { x: 0.5, y: 0.5 },
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 96,
  });
  expect(cluttered.matteConfidence).toBe('low');
  // A cluttered surround is a busy scene, where a click never vouches for one product.
  expect(cluttered.matteReason).toBe('busy-scene');
});

it('rejects a point-guided cutout that shrank a pale studio-sweep bottle down to its label', async () => {
  const width = 180, height = 220;
  const rgba = new Uint8Array(width * height * 4).fill(246);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  // Whole bottle spans y 24..196; label-only mask covers only y 88..132.
  const labelOnlyAlpha = new Uint8Array(width * height);
  for (let y = 24; y < 196; y += 1) {
    for (let x = 62; x < 118; x += 1) {
      const inLabel = y >= 88 && y < 132;
      rgba.set(inLabel ? [196, 22, 26, 255] : [214, 216, 220, 255], (y * width + x) * 4);
      if (inLabel) labelOnlyAlpha[y * width + x] = 255;
    }
  }
  const shrunk = await analyzeSetTileInWorker({
    tileId: 'shrunk-bottle',
    width,
    height,
    rgba,
    cutoutAlpha: labelOnlyAlpha,
    cutoutWidth: width,
    cutoutHeight: height,
    cutoutMethod: 'contrast',
    cutoutPoint: { x: 0.5, y: 0.5 },
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 120,
  });
  expect(shrunk.matteConfidence).toBe('low');
  expect(shrunk.matteReason).toBe('incomplete-subject');
});

it('rejects a point repair that keeps only the label of a clear bottle the earlier cutout held whole', async () => {
  const width = 180, height = 220;
  const rgba = new Uint8Array(width * height * 4).fill(246);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  // Clear glass sits within a few levels of the white backdrop, so only the earlier cutout shows its extent.
  const wholeBottle = new Uint8Array(width * height);
  const labelOnly = new Uint8Array(width * height);
  for (let y = 24; y < 196; y += 1) {
    for (let x = 62; x < 118; x += 1) {
      const inLabel = y >= 88 && y < 132;
      rgba.set(inLabel ? [196, 22, 26, 255] : [238, 240, 242, 255], (y * width + x) * 4);
      wholeBottle[y * width + x] = 255;
      if (inLabel) labelOnly[y * width + x] = 255;
    }
  }
  const grade = (priorCutoutAlpha: Uint8Array | null) => analyzeSetTileInWorker({
    tileId: 'clear-bottle',
    width,
    height,
    rgba,
    cutoutAlpha: labelOnly,
    cutoutWidth: width,
    cutoutHeight: height,
    cutoutMethod: 'contrast',
    cutoutPoint: { x: 0.5, y: 0.5 },
    priorCutoutAlpha,
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 120,
  });
  const withoutPrior = await grade(null);
  expect(withoutPrior.matteConfidence).toBe('high');
  const shrunk = await grade(wholeBottle);
  expect(shrunk.matteConfidence).toBe('low');
  expect(shrunk.matteReason).toBe('incomplete-subject');
});

it('still accepts a point repair that keeps one of two products the earlier cutout joined side by side', async () => {
  const width = 220, height = 180;
  const rgba = new Uint8Array(width * height * 4).fill(246);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const joined = new Uint8Array(width * height);
  const left = new Uint8Array(width * height);
  for (let y = 40; y < 150; y += 1) {
    for (let x = 30; x < 190; x += 1) {
      joined[y * width + x] = 255;
      if (x >= 104 && x < 116) continue;
      rgba.set(x < 104 ? [40, 70, 150, 255] : [150, 60, 40, 255], (y * width + x) * 4);
      if (x < 104) left[y * width + x] = 255;
    }
  }
  const graded = await analyzeSetTileInWorker({
    tileId: 'pair',
    width,
    height,
    rgba,
    cutoutAlpha: left,
    cutoutWidth: width,
    cutoutHeight: height,
    cutoutMethod: 'contrast',
    cutoutPoint: { x: 67 / (width - 1), y: 0.5 },
    priorCutoutAlpha: joined,
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 120,
  });
  expect(graded.matteReason).not.toBe('incomplete-subject');
  expect(graded.matteConfidence).toBe('high');
});

it('never lets a click vouch for a cutout on a busy shelf, whether it kept a band across boxes or one box', async () => {
  const width = 240, height = 160;
  const rgba = new Uint8Array(width * height * 4);
  // Rows of differently coloured boxes fill the frame, so the border is no plain backdrop.
  const palette = [[200, 40, 50], [40, 120, 200], [230, 190, 40], [60, 160, 80], [150, 60, 170]];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const c = palette[(Math.floor(x / 30) + Math.floor(y / 40) * 2) % palette.length]!;
      rgba.set([c[0]!, c[1]!, c[2]!, 255], (y * width + x) * 4);
    }
  }
  const band = new Uint8Array(width * height);
  for (let y = 70; y < 88; y += 1) for (let x = 30; x < 180; x += 1) band[y * width + x] = 255;
  const box = new Uint8Array(width * height);
  for (let y = 40; y < 80; y += 1) for (let x = 90; x < 120; x += 1) box[y * width + x] = 255;
  const grade = (cutoutAlpha: Uint8Array) => analyzeSetTileInWorker({
    tileId: 'shelf',
    width,
    height,
    rgba,
    cutoutAlpha,
    cutoutWidth: width,
    cutoutHeight: height,
    cutoutMethod: 'contrast',
    cutoutPoint: { x: 100 / (width - 1), y: 75 / (height - 1) },
    hasFace: false,
    needsCutout: true,
    frameSubjectRequested: false,
    previewMaxEdge: 120,
  });
  const banded = await grade(band);
  expect(banded.plainBackdrop).toBe(false);
  expect(banded.matteConfidence).toBe('low');
  expect(banded.matteReason).toBe('busy-scene');
  const boxed = await grade(box);
  expect(boxed.matteConfidence).toBe('low');
  expect(boxed.matteReason).toBe('busy-scene');
});

it('applies unsharp preview sharpening for sharpen set operations without changing flat areas', () => {
  const width = 16, height = 16;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const v = x < 8 ? 80 : 160;
      rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
    }
  }
  const sharpened = applySetPreviewOperationsRgba(rgba, width, height, [
    { kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 },
  ]);
  const flatIdx = (8 * width + 2) * 4;
  const edgeDarkIdx = (8 * width + 7) * 4;
  const edgeBrightIdx = (8 * width + 8) * 4;
  expect(sharpened[flatIdx]).toBe(80);
  expect(sharpened[edgeDarkIdx]!).toBeLessThan(80);
  expect(sharpened[edgeBrightIdx]!).toBeGreaterThan(160);
});
