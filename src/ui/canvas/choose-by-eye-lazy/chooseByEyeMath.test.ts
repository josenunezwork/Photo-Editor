import { describe, expect, it } from 'vitest';

import { blendIfFactorReference } from '@/engine/blendReference';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import { linearToSrgb, srgbToLinear } from '@/lib/marketplace/color';
import { closeChooseByEye, openChooseByEye, useChooseByEyeDialog } from '@/lib/shell/chooseByEyeState';
import { registerShopReadyPort, type ShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument } from '@/model/Document';
import { blendIfRangeStops, createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { commitChooseByEye } from './ChooseByEyeDialog';

import {
  applyChooseByEyeToDocument,
  CHOOSE_BY_EYE_GRID,
  compileChooseByEyeLayers,
  downsampleChooseByEyeSample,
  measureChooseByEyePhoto,
  measurePerceptualDelta,
  renderChooseByEyePreview,
  stepChooseByEyeState,
  sumChooseByEyeSteps,
  ZERO_CHOOSE_BY_EYE_STATE,
  type ChooseByEyeDirection,
  type SmallRgba,
} from './chooseByEyeMath';

function makePhoto(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => readonly [number, number, number],
): SmallRgba {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelAt(x, y);
      const off = (y * width + x) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('chooseByEyeMath', () => {
  it('matches the editor GPU-parity CPU kernels for curves, color-balance, vibrance and blendIf', () => {
    const photo = makePhoto(32, 32, (x, y) => [
      Math.round(30 + (x / 31) * 222),
      Math.round(45 + (y / 31) * 204),
      Math.round(55 + ((31 - x) / 31) * 185),
    ]);
    const profile = measureChooseByEyePhoto(photo);
    const state = sumChooseByEyeSteps([
      { direction: 'lighter', fine: false },
      { direction: 'more-contrast', fine: true },
      { direction: 'warmer', fine: false },
      { direction: 'more-color', fine: false },
    ]);
    const compiled = compileChooseByEyeLayers(state, profile);
    expect(compiled).toHaveLength(3);

    const fastPreview = renderChooseByEyePreview(photo, compiled);

    let refRaster: { width: number; height: number; data: Uint8Array } = {
      width: photo.width,
      height: photo.height,
      data: new Uint8Array(photo.data),
    };
    const roi = { x: 0, y: 0, width: photo.width, height: photo.height };
    for (let i = 0; i < compiled.length; i += 1) {
      const layer = compiled[i]!;
      const beforeLayer = refRaster.data.slice();
      refRaster = applyAdjustmentNodeToRaster(
        refRaster,
        roi,
        null,
        { type: layer.type, params: layer.params, enabled: true, opacity: 1 },
        'editor',
        1,
        { last: i === compiled.length - 1 },
      );
      if (layer.blendIf) {
        const thisStops = blendIfRangeStops(layer.blendIf.thisLayer);
        const underStops = blendIfRangeStops(layer.blendIf.underlying);
        const blended = new Uint8Array(refRaster.data.length);
        for (let off = 0; off < blended.length; off += 4) {
          const baseLin: [number, number, number] = [
            srgbToLinear(beforeLayer[off]! / 255),
            srgbToLinear(beforeLayer[off + 1]! / 255),
            srgbToLinear(beforeLayer[off + 2]! / 255),
          ];
          const adjLin: [number, number, number] = [
            srgbToLinear(refRaster.data[off]! / 255),
            srgbToLinear(refRaster.data[off + 1]! / 255),
            srgbToLinear(refRaster.data[off + 2]! / 255),
          ];
          const cov = blendIfFactorReference(0, thisStops, underStops, baseLin, adjLin);
          blended[off] = Math.round(Math.min(1, Math.max(0, linearToSrgb(baseLin[0] + (adjLin[0] - baseLin[0]) * cov))) * 255);
          blended[off + 1] = Math.round(Math.min(1, Math.max(0, linearToSrgb(baseLin[1] + (adjLin[1] - baseLin[1]) * cov))) * 255);
          blended[off + 2] = Math.round(Math.min(1, Math.max(0, linearToSrgb(baseLin[2] + (adjLin[2] - baseLin[2]) * cov))) * 255);
          blended[off + 3] = refRaster.data[off + 3]!;
        }
        refRaster = { width: refRaster.width, height: refRaster.height, data: blended };
      }
    }

    let maxDiff = 0;
    for (let i = 0; i < fastPreview.length; i += 4) {
      maxDiff = Math.max(
        maxDiff,
        Math.abs(fastPreview[i]! - refRaster.data[i]!),
        Math.abs(fastPreview[i + 1]! - refRaster.data[i + 1]!),
        Math.abs(fastPreview[i + 2]! - refRaster.data[i + 2]!),
      );
    }
    expect(maxDiff).toBeLessThanOrEqual(2);
  });

  it('opens shadows and leaves bright sky unburned in a dark photo across lighter and more-color', () => {
    // Top 30% bright warm sky (~242..254), bottom 70% dark foreground (~36..72).
    const darkWithSky = makePhoto(48, 48, (x, y) => (
      y < 14
        ? [248 + (x % 6), 243 + (x % 5), 236]
        : [30 + (x % 32), 38 + (y % 28), 44 + ((x + y) % 24)]
    ));
    const profile = measureChooseByEyePhoto(darkWithSky);
    expect(profile.shadowEmphasis).toBeGreaterThan(0.5);

    const lighter = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, light: 1 }, profile);
    const out = renderChooseByEyePreview(darkWithSky, lighter);

    let skyDeltaSum = 0, skyCount = 0, skyClipped = 0;
    let shadowDeltaSum = 0, shadowCount = 0;
    for (let y = 0; y < 48; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const off = (y * 48 + x) * 4;
        const beforeLuma = 0.2126 * darkWithSky.data[off]! + 0.7152 * darkWithSky.data[off + 1]! + 0.0722 * darkWithSky.data[off + 2]!;
        const afterLuma = 0.2126 * out[off]! + 0.7152 * out[off + 1]! + 0.0722 * out[off + 2]!;
        if (y < 14) {
          skyDeltaSum += Math.abs(afterLuma - beforeLuma);
          skyCount += 1;
          if (out[off]! >= 255 || out[off + 1]! >= 255 || out[off + 2]! >= 255) skyClipped += 1;
        } else {
          shadowDeltaSum += afterLuma - beforeLuma;
          shadowCount += 1;
        }
      }
    }

    const avgShadowLift = shadowDeltaSum / shadowCount;
    const avgSkyShift = skyDeltaSum / skyCount;
    expect(avgShadowLift).toBeGreaterThan(12);
    expect(avgSkyShift).toBeLessThan(avgShadowLift * 0.4);
    expect(skyClipped).toBe(0);

    // More color and Warmer must also keep bright sky pixels strictly unclipped.
    for (const st of [{ ...ZERO_CHOOSE_BY_EYE_STATE, color: 1 }, { ...ZERO_CHOOSE_BY_EYE_STATE, warmth: 1 }]) {
      const skyOut = renderChooseByEyePreview(darkWithSky, compileChooseByEyeLayers(st, profile));
      let skyDirClipped = 0;
      for (let y = 0; y < 14; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          const off = (y * 48 + x) * 4;
          if (skyOut[off]! >= 255 || skyOut[off + 1]! >= 255 || skyOut[off + 2]! >= 255) skyDirClipped += 1;
        }
      }
      expect(skyDirClipped).toBe(0);
    }
  });

  it('gives pale photos stronger color steps than vivid ones, protects skin, and avoids magenta cooler casts', () => {
    const pale = makePhoto(40, 40, (x, y) => [
      138 + (x % 18),
      146 + (y % 14),
      152 + ((x + y) % 12),
    ]);
    const vivid = makePhoto(40, 40, (x, y) => (
      x < 20 ? [225, 58 + (y % 30), 42] : [36, 170 + (y % 25), 215]
    ));
    // Portrait with large skin area + warm terracotta backdrop.
    const portrait = makePhoto(40, 40, (x, y) => (
      x >= 10 && x < 30 && y >= 8 && y < 32
        ? [206 - (y % 12), 156 - (y % 10), 128 - (x % 8)]
        : [169, 106, 78]
    ));

    const paleProfile = measureChooseByEyePhoto(pale);
    const vividProfile = measureChooseByEyePhoto(vivid);
    const portraitProfile = measureChooseByEyePhoto(portrait);

    expect(paleProfile.colorUpStep).toBeGreaterThan(vividProfile.colorUpStep);
    expect(portraitProfile.skinWeight).toBeGreaterThan(0.5);

    const portraitHotColor = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, color: 3 }, portraitProfile);
    const colorLayer = portraitHotColor.find((l) => l.kind === 'color')!;
    expect(colorLayer.params.saturation).toBe(0);
    expect(colorLayer.params.vibrance as number).toBeLessThanOrEqual(0.64);

    const out = renderChooseByEyePreview(portrait, portraitHotColor);
    const skinOff = (20 * 40 + 20) * 4;
    expect(out[skinOff]! - out[skinOff + 2]!).toBeLessThan(112);
    expect(out[skinOff + 1]!).toBeGreaterThan(125);

    // Warmer on rich dark skin stays sunlit warm (R rises more than G) rather than turning olive-yellow.
    const darkSkin = makePhoto(40, 40, (x, y) => [118 + (x % 14), 76 + (y % 10), 54 + ((x + y) % 8)]);
    const darkSkinProfile = measureChooseByEyePhoto(darkSkin);
    const darkWarmLayers = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, warmth: 1 }, darkSkinProfile);
    const darkWarmOut = renderChooseByEyePreview(darkSkin, darkWarmLayers);
    const dOff = (20 * 40 + 20) * 4;
    expect(darkWarmOut[dOff]! - darkSkin.data[dOff]!).toBeGreaterThan(darkWarmOut[dOff + 1]! - darkSkin.data[dOff + 1]!);

    // Cooler on a warm backdrop keeps green balanced instead of dropping G into dusty magenta.
    const cooler = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, warmth: -1 }, portraitProfile);
    const coolOut = renderChooseByEyePreview(portrait, cooler);
    const wallOff = (2 * 40 + 2) * 4;
    expect(coolOut[wallOff + 1]!).toBeGreaterThanOrEqual(portrait.data[wallOff + 1]!);
  });

  it('produces eight visibly distinct versions around the center with no identical pairs', () => {
    const photo = makePhoto(48, 48, (x, y) => [
      60 + Math.round((x / 47) * 145),
      75 + Math.round((y / 47) * 130),
      90 + Math.round(((47 - x) / 47) * 115),
    ]);
    const profile = measureChooseByEyePhoto(photo);
    const directions = CHOOSE_BY_EYE_GRID.filter((cell): cell is ChooseByEyeDirection => cell !== 'center');
    const renders = new Map<ChooseByEyeDirection, Uint8ClampedArray>();

    for (const dir of directions) {
      const layers = compileChooseByEyeLayers(stepChooseByEyeState(ZERO_CHOOSE_BY_EYE_STATE, dir, false), profile);
      const rendered = renderChooseByEyePreview(photo, layers);
      renders.set(dir, rendered);
      expect(measurePerceptualDelta(photo.data, rendered)).toBeGreaterThan(3.0);
    }

    for (let i = 0; i < directions.length; i += 1) {
      for (let j = i + 1; j < directions.length; j += 1) {
        const diff = measurePerceptualDelta(renders.get(directions[i]!)!, renders.get(directions[j]!)!);
        expect(diff).toBeGreaterThan(2.5);
      }
    }
  });

  it('places summed adjustment layers at the top of the root stack above upper layers/groups and undoes in one step', () => {
    const photo = makePhoto(32, 32, (x, y) => [80 + x * 4, 95 + y * 3, 110 + x * 2]);
    const profile = measureChooseByEyePhoto(photo);

    // Opposite clicks cancel out completely.
    const cancelled = sumChooseByEyeSteps([
      { direction: 'lighter', fine: false },
      { direction: 'darker', fine: false },
      { direction: 'warmer', fine: true },
      { direction: 'cooler', fine: true },
    ]);
    expect(compileChooseByEyeLayers(cancelled, profile)).toHaveLength(0);

    // Six clicks across all four axes -> summed into 3 layers, never 6.
    const manySteps = sumChooseByEyeSteps([
      { direction: 'lighter', fine: false },
      { direction: 'lighter', fine: true },
      { direction: 'more-contrast', fine: false },
      { direction: 'warmer', fine: false },
      { direction: 'warmer', fine: false },
      { direction: 'more-color', fine: false },
    ]);
    expect(manySteps).toEqual({ light: 1.5, contrast: 1, warmth: 2, color: 1 });
    const compiled = compileChooseByEyeLayers(manySteps, profile);
    expect(compiled).toHaveLength(3);
    expect(compiled.map((l) => l.name)).toEqual(['Lighter & More Contrast', 'Warmer', 'More Color']);

    const bg = createRasterLayer({ name: 'Background', width: 120, height: 80 });
    const hiddenGroup = createGroupLayer({ name: 'Hidden Group', width: 120, height: 80, visible: false });
    const bwAbove = createAdjustmentLayer({ name: 'Black & White', width: 120, height: 80, effects: [] });
    const doc = createDocument({
      name: 'Test Photo',
      width: 120,
      height: 80,
      layers: [bg, hiddenGroup, bwAbove],
      activeLayerId: hiddenGroup.id,
    });
    useEditorStore.getState().setDocument(doc);
    const before = useEditorStore.getState().document!;
    const { after, addedLayerIds } = applyChooseByEyeToDocument(before, compiled);
    expect(addedLayerIds).toHaveLength(3);
    expect(after.layers).toHaveLength(before.layers.length + 3);
    // Added layers sit at the very top of the root stack above Black & White, never inside the hidden group.
    const topThree = after.layers.slice(-3);
    expect(topThree.map((l) => l.id)).toEqual(addedLayerIds);
    expect(topThree.every((l) => l.parentId === null)).toBe(true);

    const committed = useEditorStore.getState().commitDocumentChange('Choose by Eye', before, after, {
      selectedLayerIdsAfter: [addedLayerIds.at(-1)!],
    });
    expect(committed).not.toBeNull();
    expect(useEditorStore.getState().document!.layers).toHaveLength(6);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Choose by Eye');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
  });

  it('keeps high-key studio whites pure on Softer, unburned on Lighter/More Color, and gives crisp More Contrast', () => {
    // High-key studio photo: 65% pure white backdrop (255) + cream subject (150..254).
    const highKey = makePhoto(48, 48, (x, y) => {
      const inSubject = x >= 14 && x < 34 && y >= 10 && y < 38;
      if (!inSubject) return [255, 255, 255];
      if (y < 14) return [254, 252, 248];
      return [170 + (x % 20) * 3, 162 + (y % 18) * 3, 148 + ((x + y) % 16) * 3];
    });
    const profile = measureChooseByEyePhoto(highKey);
    expect(profile.isStudioHighKey).toBe(true);

    // Pure white studio backdrop stays strictly 255 on Softer, Warmer and Cooler (never turns gray or tinted),
    // while bright cream highlights still shift smoothly alongside midtones.
    const softerOut = renderChooseByEyePreview(
      highKey,
      compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, contrast: -1 }, profile),
    );
    expect(softerOut[0]).toBe(255);
    expect(softerOut[1]).toBe(255);
    expect(softerOut[2]).toBe(255);

    const coolerLayers = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, warmth: -1 }, profile);
    expect(coolerLayers[0]?.blendIf).toBeDefined();
    const coolerOut = renderChooseByEyePreview(highKey, coolerLayers);
    expect(coolerOut[0]).toBe(255);
    expect(coolerOut[1]).toBe(255);
    expect(coolerOut[2]).toBe(255);
    expect(profile.hasTransparency).toBe(false);

    // High-key More contrast produces clear subject separation even after Lighter.
    const r1Lighter = renderChooseByEyePreview(
      highKey,
      compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, light: 1 }, profile),
    );
    const r2Contrast = renderChooseByEyePreview(
      highKey,
      compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, light: 1, contrast: 1 }, profile),
    );
    expect(measurePerceptualDelta(r1Lighter, r2Contrast, 1, true)).toBeGreaterThan(4.5);

    // Unclipped subject pixels stay below 255 across lighter, contrast, warmth, and more-color.
    const combos = [
      { light: 2, contrast: 0, warmth: 0, color: 0 },
      { light: 1, contrast: 2, warmth: 0, color: 0 },
      { light: 1, contrast: 1, warmth: 2, color: 0 },
      { light: 1, contrast: 1, warmth: -2, color: 0 },
      { light: 0, contrast: 0, warmth: 0, color: 2 },
    ];
    for (const state of combos) {
      const layers = compileChooseByEyeLayers(state, profile);
      const out = renderChooseByEyePreview(highKey, layers);
      for (let i = 0; i < highKey.data.length; i += 4) {
        if (highKey.data[i]! < 255) expect(out[i]!).toBeLessThan(255);
        if (highKey.data[i + 1]! < 255) expect(out[i + 1]!).toBeLessThan(255);
        if (highKey.data[i + 2]! < 255) expect(out[i + 2]!).toBeLessThan(255);
      }
    }
  });

  it('downsamples transparent cutouts weighted by alpha with zero dark edge halo', () => {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const inside = (x - 64) ** 2 + (y - 64) ** 2 <= 40 ** 2;
        if (inside) {
          const off = (y * size + x) * 4;
          data[off] = 255;
          data[off + 1] = 255;
          data[off + 2] = 255;
          data[off + 3] = 255;
        }
      }
    }
    const down = downsampleChooseByEyeSample({ width: size, height: size, data }, 55);
    expect(measureChooseByEyePhoto({ width: size, height: size, data }).hasTransparency).toBe(true);
    let semiCount = 0;
    for (let i = 0; i < down.data.length; i += 4) {
      const a = down.data[i + 3]!;
      if (a > 0 && a < 255) {
        semiCount += 1;
        expect(down.data[i]).toBe(255);
        expect(down.data[i + 1]).toBe(255);
        expect(down.data[i + 2]).toBe(255);
      }
    }
    expect(semiCount).toBeGreaterThan(20);
  });

  it('keeps successive rounds visibly distinct on a warm portrait without turning skin orange', () => {
    const portrait = makePhoto(48, 48, (x, y) => (
      x >= 10 && x < 38 && y >= 6 && y < 42
        ? [206 - (y % 12), 156 - (y % 10), 128 - (x % 8)]
        : [92 + (x % 20), 108 + (y % 16), 124]
    ));
    const profile = measureChooseByEyePhoto(portrait);
    expect(profile.skinWeight).toBeGreaterThan(0.5);

    const r1 = renderChooseByEyePreview(portrait, compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, color: 1 }, profile));
    const r2 = renderChooseByEyePreview(portrait, compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, color: 2 }, profile));
    const r3 = renderChooseByEyePreview(portrait, compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, color: 3 }, profile));
    expect(measurePerceptualDelta(portrait.data, r1)).toBeGreaterThan(2.5);
    expect(measurePerceptualDelta(r1, r2)).toBeGreaterThan(2.4);
    const skinOff = (24 * 48 + 24) * 4;
    expect(r3[skinOff]! - r3[skinOff + 2]!).toBeLessThan(115);

    // Dark night scene with near-zero shadow channels still keeps More color visibly active.
    const nightStreet = makePhoto(48, 48, (x, y) => (
      y < 24
        ? [8 + (x % 6), 5 + (y % 4), 1]
        : [52 + (x % 40), 74 + (y % 30), 96 + ((x + y) % 28)]
    ));
    const nightProfile = measureChooseByEyePhoto(nightStreet);
    const nightColor = renderChooseByEyePreview(
      nightStreet,
      compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, color: 1 }, nightProfile),
    );
    expect(measurePerceptualDelta(nightStreet.data, nightColor)).toBeGreaterThan(3.0);
  });

  it('refuses to open or apply during an active edit, when the document changed, or when commit fails', () => {
    const photo = makePhoto(32, 32, (x, y) => [80 + x * 4, 95 + y * 3, 110 + x * 2]);
    const compiled = compileChooseByEyeLayers({ ...ZERO_CHOOSE_BY_EYE_STATE, light: 1 }, measureChooseByEyePhoto(photo));
    const docA = createDocument({
      name: 'Photo A',
      width: 100,
      height: 80,
      layers: [createRasterLayer({ name: 'Background', width: 100, height: 80 })],
    });
    const docB = createDocument({
      name: 'Photo B',
      width: 100,
      height: 80,
      layers: [createRasterLayer({ name: 'Background', width: 100, height: 80 })],
    });
    useEditorStore.getState().setDocument(docA);

    let editActive = true;
    const notices: string[] = [];
    const port: ShopReadyPort = {
      editIsActive: () => editActive,
      find: async () => null,
      markDirty: () => undefined,
      mend: async () => undefined,
      notify: (message) => { notices.push(message); },
      renderer: () => null,
    };
    const unregister = registerShopReadyPort(port);
    try {
      closeChooseByEye();
      openChooseByEye();
      expect(useChooseByEyeDialog.getState().open).toBe(false);
      expect(notices).toHaveLength(1);
      expect(commitChooseByEye(docA.id, compiled)).toBe('busy');
      expect(useEditorStore.getState().document!.layers).toHaveLength(1);

      editActive = false;
      expect(commitChooseByEye(docB.id, compiled)).toBe('changed');
      expect(useEditorStore.getState().document!.layers).toHaveLength(1);

      // Simulate commitDocumentChange rejecting a write (returns null).
      const origCommit = useEditorStore.getState().commitDocumentChange;
      useEditorStore.setState({ commitDocumentChange: () => null });
      try {
        expect(commitChooseByEye(docA.id, compiled)).toBe('failed');
        expect(useEditorStore.getState().document!.layers).toHaveLength(1);
      } finally {
        useEditorStore.setState({ commitDocumentChange: origCommit });
      }
    } finally {
      unregister();
    }
  });
});
