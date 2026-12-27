import { describe, expect, it } from 'vitest';

import { isSupportedOpPresetNode } from '@/engine/ops/presets';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { lookStepWitness } from '@/lib/automation/recipe/lookStep';
import { putLookOn } from '@/lib/effect/putLookOn';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { measureLookSample } from './lookSampleMeasure';
import { buildLookFromSamples } from './lookSampleSynthesize';
import { buildLookPresetCandidate, type LookSampleRaster, type MeasuredLookSample } from './lookSampleTypes';

const ALLOWED_TYPES = new Set(['curves', 'vibrance', 'hue-saturation', 'color-balance', 'vignette', 'film-grain']);

function makeRaster(
  width: number,
  height: number,
  pixelAt: (x: number, y: number, nx: number, ny: number) => [number, number, number],
): LookSampleRaster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const nx = (x + 0.5) / width;
      const [r, g, b] = pixelAt(x, y, nx, ny);
      const o = (y * width + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Smooth natural-range test scene with grays, sky, skin-like tones, and foliage hues across all tonal zones. */
function makeNaturalScene(seedOffset: number): LookSampleRaster {
  return makeRaster(128, 128, (_x, _y, nx, ny) => {
    // Full tonal sweep across y with varied neutral and chromatic stripes across x.
    const base = 0.03 + 0.92 * ny;
    const band = Math.floor((nx * 6 + seedOffset) % 6);
    if (band === 0 || band === 3) return [base, base, base]; // Neutral gray ramp
    if (band === 1) return [Math.min(1, base * 1.15), base * 0.94, base * 0.82]; // Warm/skin band
    if (band === 2) return [base * 0.82, Math.min(1, base * 1.08), base * 0.84]; // Natural green
    if (band === 4) return [base * 0.8, base * 0.94, Math.min(1, base * 1.18)]; // Sky blue
    return [Math.min(1, base * 1.12), base * 0.9, Math.min(1, base * 1.06)]; // Muted magenta
  });
}

function gradeRaster(
  src: LookSampleRaster,
  fn: (r: number, g: number, b: number, nx: number, ny: number, idx: number) => [number, number, number],
): LookSampleRaster {
  const out = new Uint8Array(src.data.length);
  for (let y = 0; y < src.height; y += 1) {
    const ny = (y + 0.5) / src.height;
    for (let x = 0; x < src.width; x += 1) {
      const nx = (x + 0.5) / src.width;
      const idx = y * src.width + x;
      const o = idx * 4;
      const [r, g, b] = fn(src.data[o]! / 255, src.data[o + 1]! / 255, src.data[o + 2]! / 255, nx, ny, idx);
      out[o] = Math.max(0, Math.min(255, Math.round(r * 255)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      out[o + 3] = 255;
    }
  }
  return { width: src.width, height: src.height, data: out };
}

function measureSample(id: string, name: string, raster: LookSampleRaster): MeasuredLookSample {
  return { id, name, profile: measureLookSample(raster) };
}

describe('Look from Photos measurement and synthesis', () => {
  it('gives the exact same Look to the byte regardless of sample order or names', () => {
    const rasters = [0, 1, 2, 3].map((k) =>
      gradeRaster(makeNaturalScene(k), (r, g, b, nx, ny) => {
        // Warm cinematic matte grade with vignette.
        const d = Math.hypot((nx - 0.5) * 2, (ny - 0.5) * 2) / Math.SQRT2;
        const vig = 1 - 0.32 * Math.max(0, Math.min(1, (d - 0.5) / 0.5));
        const lift = (v: number) => (0.08 + v * 0.88) * vig;
        return [Math.min(1, lift(r) + 0.06), lift(g), Math.max(0, lift(b) - 0.06)];
      }),
    );

    const forward = rasters.map((r, i) => measureSample(`a-${i}`, `photo-${i}.jpg`, r));
    const reversed = [...rasters].reverse().map((r, i) => measureSample(`b-${i}`, `other-${i}.png`, r));
    const shuffled = [rasters[2]!, rasters[0]!, rasters[3]!, rasters[1]!].map((r, i) =>
      measureSample(`c-${i}`, `mix-${i}.jpg`, r),
    );

    const lookA = buildLookFromSamples(forward);
    const lookB = buildLookFromSamples(reversed);
    const lookC = buildLookFromSamples(shuffled);

    expect(lookA.nodes.length).toBeGreaterThan(0);
    expect(lookA.nodes.length).toBeLessThanOrEqual(5);
    for (const node of lookA.nodes) {
      expect(ALLOWED_TYPES.has(node.type)).toBe(true);
      expect(isSupportedOpPresetNode(node)).toBe(true);
    }

    expect(JSON.stringify(lookB.nodes)).toBe(JSON.stringify(lookA.nodes));
    expect(JSON.stringify(lookC.nodes)).toBe(JSON.stringify(lookA.nodes));
  });

  it('takes over the mood, not the things: dense forest photos without neutral strips do not turn gray or faces olive-green or darken white paper', () => {
    // 96% varied green/olive canopy + 4% dark brown bark — zero neutral gray strips.
    const denseForest = [0, 1, 2].map((k) =>
      measureSample(
        `forest-${k}`,
        `forest-${k}.jpg`,
        makeRaster(128, 128, (x, y, nx, ny) => {
          const hash = Math.sin(x * 12.9898 + y * 78.233 + k * 43.12) * 43758.5453;
          const n = hash - Math.floor(hash);
          if (nx > 0.48 && nx < 0.52) {
            const lum = 0.1 + 0.22 * ny + 0.05 * n;
            return [Math.min(1, lum * 1.15), Math.min(1, lum * 0.85), Math.min(1, lum * 0.6)];
          }
          const lum = 0.08 + 0.72 * ny + 0.12 * (n - 0.5);
          const olive = 0.35 + 0.3 * Math.sin(nx * 9 + k);
          return [Math.max(0, Math.min(1, lum * olive)), Math.max(0, Math.min(1, lum * 0.95 + 0.06)), Math.max(0, Math.min(1, lum * 0.28))];
        }),
      ),
    );

    const built = buildLookFromSamples(denseForest);
    const colorBalance = built.nodes.find((n) => n.type === 'color-balance');
    if (colorBalance?.params) {
      const cr = colorBalance.params.cyanRed as unknown as readonly [number, number, number];
      const mg = colorBalance.params.magentaGreen as unknown as readonly [number, number, number];
      const yb = colorBalance.params.yellowBlue as unknown as readonly [number, number, number];
      // Shadows, midtones, and highlights must stay free of green and yellow-olive casts.
      expect(Math.max(...mg.map(Math.abs))).toBeLessThanOrEqual(0.02);
      expect(Math.max(...yb.map(Math.abs))).toBeLessThanOrEqual(0.02);
      expect(Math.max(...cr.map(Math.abs))).toBeLessThanOrEqual(0.02);
    }
    const curves = built.nodes.find((n) => n.type === 'curves');
    if (curves?.params) {
      const pts = (curves.params.curves as { value: { x: number; y: number }[] }).value;
      // Dark canopy with no sky must not pull white paper down.
      expect(pts[pts.length - 1]!.y).toBe(1);
    }
    const hueSat = built.nodes.find((n) => n.type === 'hue-saturation');
    if (hueSat?.params) {
      const hue = hueSat.params.hue as unknown as readonly number[];
      expect(hue.every((h) => h === 0)).toBe(true);
    }

    // Contrast: an intentional monochrome sepia wash keeps its warm toning.
    const sepiaSamples = [0, 1, 2].map((k) =>
      measureSample(
        `sepia-${k}`,
        `sepia-${k}.jpg`,
        gradeRaster(makeNaturalScene(k), (r, g, b) => {
          const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          return [Math.min(1, y * 1.08 + 0.05), Math.min(1, y * 0.96 + 0.02), Math.max(0, y * 0.76 - 0.02)];
        }),
      ),
    );
    const sepiaBuilt = buildLookFromSamples(sepiaSamples);
    const sepiaCb = sepiaBuilt.nodes.find((n) => n.type === 'color-balance');
    expect(sepiaCb).toBeDefined();
    const sepiaYb = sepiaCb!.params!.yellowBlue as unknown as readonly [number, number, number];
    expect(sepiaYb[1]).toBeLessThan(-0.08);
  });

  it('rejects a bright-sky / dark-ground gradient as a false vignette while measuring a real vignette', () => {
    // Landscape with bright top sky and dark bottom ground — NO vignette.
    const skyGround = measureSample(
      'landscape',
      'landscape.jpg',
      makeRaster(128, 128, (_x, _y, _nx, ny) => {
        const v = ny < 0.5 ? 0.82 : 0.24;
        return [v, v, v];
      }),
    );
    expect(skyGround.profile.vignetteAmount).toBe(0);

    // Same scene with a real radial vignette (linear-light darkening at all 4 corners).
    const vignetted = measureSample(
      'vignetted',
      'vignetted.jpg',
      makeRaster(128, 128, (_x, _y, nx, ny) => {
        const base = ny < 0.5 ? 0.82 : 0.36;
        const d = Math.hypot((nx - 0.5) * 2, (ny - 0.5) * 2) / Math.SQRT2;
        const t = Math.max(0, Math.min(1, (d - 0.5) / 0.5));
        const smooth = t * t * (3 - 2 * t);
        const factor = Math.pow(Math.max(0, 1 - 0.48 * smooth), 1 / 2.2);
        return [base * factor, base * factor, base * factor];
      }),
    );
    expect(vignetted.profile.vignetteAmount).toBeLessThan(-0.2);
    const built = buildLookFromSamples([vignetted]);
    expect(built.nodes.some((n) => n.type === 'vignette')).toBe(true);
  });

  it('detects real film grain and leaves clean gradients without a grain node', () => {
    const clean = measureSample(
      'clean',
      'clean.jpg',
      makeRaster(128, 128, (_x, _y, nx, ny) => {
        const v = 0.25 + 0.5 * nx * 0.5 + 0.25 * ny;
        return [v, v, v];
      }),
    );
    expect(clean.profile.grainIntensity).toBe(0);

    // Deterministic uniform monochrome grain matching filmGrainFragmentShader (intensity = 0.22).
    const grainy = measureSample(
      'grainy',
      'grainy.jpg',
      makeRaster(128, 128, (x, y, nx, ny) => {
        const base = 0.3 + 0.4 * ((nx + ny) * 0.5);
        // Deterministic pseudo-random uniform hash in [0, 1).
        const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
        const grain = h - Math.floor(h);
        const w = 0.22 * (1 - Math.abs(base * 2 - 1) * 0.5);
        const v = base + (grain - 0.5) * w;
        return [v, v, v];
      }),
    );
    expect(grainy.profile.grainIntensity).toBeGreaterThan(0.12);
    expect(grainy.profile.grainMonochrome).toBe(true);
    const built = buildLookFromSamples([grainy]);
    expect(built.nodes.some((n) => n.type === 'film-grain')).toBe(true);
  });

  it('down-weights an out-of-line B&W outlier and explains why in plain words', () => {
    const warmSamples = [0, 1, 2, 3].map((k) =>
      measureSample(
        `warm-${k}`,
        `warm-${k}.jpg`,
        gradeRaster(makeNaturalScene(k), (r, g, b) => [Math.min(1, r + 0.08), g, Math.max(0, b - 0.08)]),
      ),
    );
    const bwOutlier = measureSample(
      'bw-outlier',
      'old-bw.jpg',
      gradeRaster(makeNaturalScene(4), (r, g, b) => {
        const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return [y, y, y];
      }),
    );

    const built = buildLookFromSamples([...warmSamples, bwOutlier]);
    const outlierReport = built.sampleReports.find((r) => r.id === 'bw-outlier');
    expect(outlierReport).toBeDefined();
    expect(outlierReport!.weight).toBe(0);
    expect(outlierReport!.reason.toLowerCase()).toContain('black and white');
    const asked = buildLookFromSamples([...warmSamples, bwOutlier], new Set(), new Set(['bw-outlier']));
    expect(asked.sampleReports.every((report) => report.weight === 1)).toBe(true);

    // An automatically left-out (weight = 0) outlier must produce the exact same Look
    // as manually excluding it, and must not trigger the mixed-samples warning on a coherent set.
    const manualExcluded = buildLookFromSamples([...warmSamples, bwOutlier], new Set(['bw-outlier']));
    const warmOnly = buildLookFromSamples(warmSamples);
    expect(built.mixedSamples).toBe(false);
    expect(JSON.stringify(built.nodes)).toBe(JSON.stringify(manualExcluded.nodes));
    expect(JSON.stringify(manualExcluded.nodes)).toBe(JSON.stringify(warmOnly.nodes));
  });

  it('keeps every sample when half of them are warm and half cool, and stays gentler than with the warm ones alone', () => {
    const tinted = (k: number, warm: number) => measureSample(
      `${warm > 0 ? 'warm' : 'cool'}-${k}`,
      `${k}.jpg`,
      makeRaster(128, 128, (_x, _y, nx, ny) => {
        const v = 0.05 + 0.9 * ny;
        return nx < 0.2 + 0.02 * k ? [v, 0.7 * v, 0.5 * v] : [v + warm, v, v - warm];
      }),
    );
    const warmthOf = (samples: MeasuredLookSample[]) => {
      const balance = buildLookFromSamples(samples).nodes.find((node) => node.type === 'color-balance')?.params;
      return (balance?.cyanRed as unknown as readonly number[] | undefined) ?? [0, 0, 0];
    };
    const warm = [tinted(0, 0.08), tinted(1, 0.08)];
    const halfAndHalf = [...warm, tinted(2, -0.08), tinted(3, -0.08)];

    const built = buildLookFromSamples(halfAndHalf);
    expect(built.sampleReports.every((report) => report.weight === 1)).toBe(true);
    expect(built.mixedSamples).toBe(true);
    expect(Math.min(...warmthOf(warm))).toBeGreaterThan(0.03);
    expect(Math.max(...warmthOf(halfAndHalf).map(Math.abs))).toBeLessThan(0.02);
  });

  it('does not take white goods on white for black and white pictures', () => {
    const goods = [0, 1, 2].map((k) => measureSample(
      `goods-${k}`,
      `goods-${k}.jpg`,
      makeRaster(128, 128, (_x, _y, nx, ny) => {
        const isThing = Math.hypot(nx - 0.5, ny - 0.5) < 0.24 + 0.02 * k;
        const v = isThing ? 0.8 + 0.12 * nx : 0.96;
        return [v + 0.006, v, v - 0.006];
      }),
    ));
    const strength = buildLookFromSamples(goods).nodes.find((node) => node.type === 'hue-saturation')?.params?.saturation;
    expect((strength as unknown as readonly number[] | undefined)?.[0] ?? 0).toBeGreaterThan(-0.2);
  });

  it('saves as a reusable own Look that applies in one Undo step and records in saved steps', () => {
    const warm = measureSample(
      'w',
      'warm.jpg',
      gradeRaster(makeNaturalScene(0), (r, g, b) => [Math.min(1, r + 0.08), g, Math.max(0, b - 0.08)]),
    );
    const built = buildLookFromSamples([warm]);
    const candidate = buildLookPresetCandidate('preset-from-photos-test', 'Golden Hour Sample', built.nodes, 0.8);

    const layer = createRasterLayer({ name: 'Photo', width: 64, height: 64 });
    const doc = createDocument({ name: 'Test', width: 64, height: 64, layers: [layer] });
    useEditorStore.getState().setDocument(doc);
    const saved = useEditorStore.getState().saveLookPreset(candidate);
    expect(saved.code).toBe('stored');
    if (saved.code !== 'stored') return;

    try {
      const undoBefore = useEditorStore.getState().history.undoStack.length;
      const refusal = putLookOn(saved.preset, 1, 'Apply ' + saved.preset.label, undefined, lookStepWitness);
      expect(refusal).toBe('');

      const after = useEditorStore.getState();
      expect(after.history.undoStack).toHaveLength(undoBefore + 1);
      expect(after.document!.layers[0]!.effects.length).toBe(saved.preset.nodes.length);

      // Recorded steps capture the saved own Look by presetId.
      const minted = mintHistoryRecipeV1(
        after.history.undoStack,
        { startIndex: undoBefore, endIndex: after.history.undoStack.length - 1 },
        { name: 'Saved Look Run', description: '' },
      );
      expect(minted.recipe?.steps).toEqual([{ type: 'apply-look-preset', presetId: saved.preset.id }]);

      // One Undo removes the entire Look cleanly.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    } finally {
      useEditorStore.getState().deleteCustomPreset(saved.preset.id);
      useEditorStore.getState().setDocument(null);
    }
  });

  it('uses Vibrance for vivid sets, keeps contrast/curve interaction and B&W prints exact, honors the 10% deadband, and undoes a saved vivid Look in one step', () => {
    const profileWith = (digest: string, strongColor: number, spread = 0.165, stray = 12): MeasuredLookSample => ({
      id: digest,
      name: `${digest}.jpg`,
      profile: {
        digest,
        width: 256,
        height: 171,
        black: 0.02,
        middle: 0.58,
        white: 0.97,
        spread,
        casts: [
          { warm: 0.026, green: 0.001, vote: 0.8 },
          { warm: 0.028, green: 0.003, vote: 0.8 },
          { warm: 0.016, green: 0.002, vote: 0.8 },
        ],
        warmth: 0.042,
        strongColor,
        someColor: strongColor > 1 ? 10 : 0,
        stray,
        vignetteAmount: 0,
        grainIntensity: 0,
        grainSize: 1,
        grainMonochrome: true,
      },
    });
    const curveSlopeOf = (built: ReturnType<typeof buildLookFromSamples>) => {
      const pts = (built.nodes.find((n) => n.type === 'curves')?.params?.curves as { value: { y: number }[] } | undefined)?.value;
      return pts ? 2 * (pts[3]!.y - pts[1]!.y) : 1;
    };
    const vibOf = (built: ReturnType<typeof buildLookFromSamples>) =>
      Number(built.nodes.find((n) => n.type === 'vibrance')?.params?.vibrance ?? 0);

    // Vivid samples emit Vibrance (never Hue/Saturation), capped at 1/3 for 1 sample, 2/3 for 3, full for 5+.
    const vivid = (count: number) => Array.from({ length: count }, (_, i) => profileWith(`vivid-${i}`, 68));
    const v1 = buildLookFromSamples(vivid(1));
    const v3 = buildLookFromSamples(vivid(3));
    const v5 = buildLookFromSamples(vivid(5));
    for (const built of [v1, v3, v5]) {
      expect(built.nodes.length).toBeLessThanOrEqual(5);
      expect(built.nodes.some((n) => n.type === 'vibrance')).toBe(true);
      expect(built.nodes.some((n) => n.type === 'hue-saturation')).toBe(false);
    }
    expect(vibOf(v1)).toBeCloseTo(0.183, 2);
    expect(vibOf(v3)).toBeCloseTo(0.366, 2);
    expect(vibOf(v5)).toBeCloseTo(0.549, 2);

    // Order and names do not change the vivid Look to the byte.
    const v5Rev = buildLookFromSamples(vivid(5).reverse().map((s, i) => ({ ...s, id: `r-${i}`, name: `alt-${i}.png` })));
    expect(JSON.stringify(v5Rev.nodes)).toBe(JSON.stringify(v5.nodes));

    // Contrast uses 0.95 of excess beyond ordinary for color sets, while high-contrast B&W prints keep 0.7 unchanged.
    const highContrastColor = Array.from({ length: 6 }, (_, i) => profileWith(`hc-c-${i}`, 15, 0.23));
    const highContrastColorBuilt = buildLookFromSamples(highContrastColor);
    expect(curveSlopeOf(highContrastColorBuilt)).toBeCloseTo(1.273, 2);
    // High-contrast slightly muted samples must NEVER be pushed into negative Hue/Saturation by the tone curve.
    expect(highContrastColorBuilt.nodes.some((n) => n.type === 'hue-saturation' || n.type === 'vibrance')).toBe(false);

    const highContrastBw = Array.from({ length: 6 }, (_, i) => profileWith(`hc-bw-${i}`, 0, 0.23, 0));
    const highContrastBwBuilt = buildLookFromSamples(highContrastBw);
    expect(curveSlopeOf(highContrastBwBuilt)).toBeCloseTo(1.201, 2);
    expect(highContrastBwBuilt.nodes.find((n) => n.type === 'hue-saturation')?.params?.saturation).toEqual([-1, 0, 0, 0, 0, 0, 0]);
    expect(highContrastBwBuilt.nodes.some((n) => n.type === 'vibrance')).toBe(false);

    // A single steep-contrast vivid sample still emits Vibrance (curve compensation never wipes it out).
    const singleSteepVivid = buildLookFromSamples([profileWith('steep-1', 42, 0.28)]);
    expect(curveSlopeOf(singleSteepVivid)).toBeGreaterThan(1.1);
    expect(vibOf(singleSteepVivid)).toBeGreaterThan(0.05);

    // 10% deadband boundary on both sides: just below emits no color node; just above emits Vibrance or Hue/Saturation.
    const belowPos = Array.from({ length: 8 }, (_, i) => profileWith(`bp-${i}`, 24));
    const abovePos = Array.from({ length: 8 }, (_, i) => profileWith(`ap-${i}`, 29));
    expect(buildLookFromSamples(belowPos).nodes.some((n) => n.type === 'vibrance' || n.type === 'hue-saturation')).toBe(false);
    expect(vibOf(buildLookFromSamples(abovePos))).toBeGreaterThan(0.01);

    const belowNeg = Array.from({ length: 8 }, (_, i) => profileWith(`bn-${i}`, 12.5));
    const aboveNeg = Array.from({ length: 8 }, (_, i) => profileWith(`an-${i}`, 10.5));
    expect(buildLookFromSamples(belowNeg).nodes.some((n) => n.type === 'vibrance' || n.type === 'hue-saturation')).toBe(false);
    expect(buildLookFromSamples(aboveNeg).nodes.some((n) => n.type === 'hue-saturation')).toBe(true);
    expect(buildLookFromSamples(aboveNeg).nodes.some((n) => n.type === 'vibrance')).toBe(false);

    // Saving, applying, and undoing a Vibrance Look is one clean History step.
    const candidate = buildLookPresetCandidate('preset-vivid-from-photos-test', 'Vivid Test Look', v5.nodes, 1);
    const layer = createRasterLayer({ name: 'Photo', width: 64, height: 64 });
    const doc = createDocument({ name: 'Test', width: 64, height: 64, layers: [layer] });
    useEditorStore.getState().setDocument(doc);
    const saved = useEditorStore.getState().saveLookPreset(candidate);
    expect(saved.code).toBe('stored');
    if (saved.code !== 'stored') return;
    try {
      const undoBefore = useEditorStore.getState().history.undoStack.length;
      expect(putLookOn(saved.preset, 1, 'Apply ' + saved.preset.label, undefined, lookStepWitness)).toBe('');
      const after = useEditorStore.getState();
      expect(after.history.undoStack).toHaveLength(undoBefore + 1);
      expect(after.document!.layers[0]!.effects.some((n) => n.type === 'vibrance')).toBe(true);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    } finally {
      useEditorStore.getState().deleteCustomPreset(saved.preset.id);
      useEditorStore.getState().setDocument(null);
    }
  });
});
