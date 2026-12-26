/**
 * Photographic sky mood and ambient land-light layer stacks.
 *
 * Builds non-destructive, editable adjustment layers with real sky / horizon /
 * land masks inside a single pass-through group — preserving real clouds and
 * adapting naturally to the photo's existing sky brightness and warmth.
 */
import { createNewAdjustmentNode, defaultCurveMap } from '@/engine/ops/registry';
import type { AdjustmentNode, CurveControlPoint } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createId, type Layer } from '@/model/Layer';

import type { SkyMaskResult } from './skyMask';

export type SkyMoodId = 'clear' | 'soft' | 'golden' | 'evening' | 'dramatic';

export interface SkyMoodOption {
  readonly id: SkyMoodId;
  readonly label: string;
  readonly hint: string;
}

export const SKY_MOOD_OPTIONS: readonly SkyMoodOption[] = [
  { id: 'clear', label: 'Clear', hint: 'Crisp blue, bright clouds' },
  { id: 'soft', label: 'Soft', hint: 'Gentle light, calm contrast' },
  { id: 'golden', label: 'Golden', hint: 'Warm late-afternoon sun' },
  { id: 'evening', label: 'Evening', hint: 'Cool twilight, warm horizon' },
  { id: 'dramatic', label: 'Dramatic', hint: 'Deep clouds, moody tone' },
];

export interface SkyMoodLayerIds {
  readonly groupId: string;
  readonly skyToneLayerId: string;
  readonly horizonLayerId: string;
  readonly landLayerId: string;
}

export interface SkyMoodMaskPayload {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
}

export interface SkyMoodPlan {
  readonly after: Document;
  readonly groupId: string;
  readonly layerIds: readonly string[];
  readonly affectedEffectNodeIds: readonly string[];
  readonly masks: readonly SkyMoodMaskPayload[];
  readonly historyLabel: string;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createSkyMoodLayerIds(prefix = 'sky'): SkyMoodLayerIds {
  return {
    groupId: createId(`${prefix}-group`),
    skyToneLayerId: createId(`${prefix}-tone`),
    horizonLayerId: createId(`${prefix}-horizon`),
    landLayerId: createId(`${prefix}-land`),
  };
}

/** Converts an 8-bit top-down mask (0..255) to normalized Float32Array (0..1) for `uploadMaskTopDown`. */
export function alpha8ToFloatMask(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

/**
 * Converts an 8-bit top-down mask (0..255) to WebGL bottom-up Float32Array (0..1)
 * for `previewTransientResources` / `bridge.uploadMask`, which expect row 0 at the bottom.
 */
export function alpha8ToBottomUpFloatMask(alpha8: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = alpha8[srcRow + x]! / 255;
    }
  }
  return out;
}

/**
 * Builds the three companion 8-bit masks from a detected sky mask:
 *  - sky: the clean, fringe-free sky alpha matte
 *  - horizon: sky matte modulated by a smooth skyline-hugging vertical gradient
 *  - land: exact complement (255 - sky) so sky + land sum to 1 with zero seam
 */
export function buildSkyMoodMasks8(
  sky: SkyMaskResult,
  width: number,
  height: number,
): { readonly sky: Uint8Array; readonly horizon: Uint8Array; readonly land: Uint8Array } {
  const n = width * height;
  const sky8 = sky.alpha8;
  const horizon8 = new Uint8Array(n);
  const land8 = new Uint8Array(n);

  const profile = sky.horizonProfile;
  const profLen = profile.length;
  const topY = sky.skyTopY;

  // Precompute per-column local horizon and sky span.
  const colHorizonY = new Float32Array(width);
  const colSpan = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const pIdx = Math.min(profLen - 1, Math.floor(((x + 0.5) * profLen) / width));
    const hY = profLen > 0 ? Math.max(topY + 0.08, profile[pIdx]!) : Math.max(topY + 0.08, sky.horizonY);
    colHorizonY[x] = hY;
    colSpan[x] = Math.max(0.08, hY - topY);
  }

  for (let y = 0; y < height; y += 1) {
    const yn = (y + 0.5) / height;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const sa = sky8[idx]!;
      land8[idx] = 255 - sa;
      if (sa === 0) continue;
      // u = 0 near zenith, 1 at the column's true horizon envelope.
      const u = clamp((yn - topY) / colSpan[x]!, 0, 1);
      // Concentrated in the lower 58% of the sky so zenith stays deep twilight and
      // horizon glow hugs the real skyline softly without washing the upper sky.
      const t = clamp((u - 0.42) / 0.58, 0, 1);
      const w = t * t * (3 - 2 * t);
      horizon8[idx] = Math.round(sa * w);
    }
  }

  return { sky: sky8, horizon: horizon8, land: land8 };
}

function makeExposure(exposure: number, blackLevel = 0): AdjustmentNode {
  const node = createNewAdjustmentNode('exposure');
  node.params.exposure = clamp(exposure, -8, 8);
  node.params.blackLevel = clamp(blackLevel, -0.25, 0.95);
  return node;
}

function makeColorBalance(
  cyanRed: readonly [number, number, number],
  magentaGreen: readonly [number, number, number],
  yellowBlue: readonly [number, number, number],
  preserveLuminosity = true,
): AdjustmentNode {
  const node = createNewAdjustmentNode('color-balance');
  node.params.cyanRed = cyanRed.map((v) => clamp(v, -1, 1));
  node.params.magentaGreen = magentaGreen.map((v) => clamp(v, -1, 1));
  node.params.yellowBlue = yellowBlue.map((v) => clamp(v, -1, 1));
  node.params.preserveLuminosity = preserveLuminosity;
  return node;
}

function makeColorTemperature(temperature: number, tint = 0): AdjustmentNode {
  const node = createNewAdjustmentNode('color-temperature');
  node.params.temperature = clamp(temperature, -1, 1);
  node.params.tint = clamp(tint, -1, 1);
  return node;
}

function makeSplitToning(shadowColor: string, highlightColor: string, balance: number, amount: number): AdjustmentNode {
  const node = createNewAdjustmentNode('split-toning');
  node.params.shadowColor = shadowColor;
  node.params.highlightColor = highlightColor;
  node.params.balance = clamp(balance, -1, 1);
  node.params.amount = clamp(amount, 0, 1);
  return node;
}

function makeClarity(amount: number, radius = 48): AdjustmentNode {
  const node = createNewAdjustmentNode('clarity');
  node.params.amount = clamp(amount, -1, 1);
  node.params.radius = clamp(radius, 1, 100);
  return node;
}

function makeVibrance(vibrance: number, saturation = 0): AdjustmentNode {
  const node = createNewAdjustmentNode('vibrance');
  node.params.vibrance = clamp(vibrance, -1, 1);
  node.params.saturation = clamp(saturation, -1, 1);
  return node;
}

function makeValueCurve(points: readonly CurveControlPoint[]): AdjustmentNode {
  const node = createNewAdjustmentNode('curves');
  const map = defaultCurveMap();
  map.value = points.map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }));
  node.params.curves = map;
  return node;
}

function makeShadowsHighlights(shadows: number, highlights: number): AdjustmentNode {
  const node = createNewAdjustmentNode('shadows-highlights');
  node.params.shadows = clamp(shadows, -1, 1);
  node.params.highlights = clamp(highlights, -1, 1);
  return node;
}

interface MoodEffects {
  readonly skyTone: AdjustmentNode[];
  readonly horizon: AdjustmentNode[];
  readonly land: AdjustmentNode[];
}

function buildMoodEffects(
  mood: SkyMoodId,
  strength: number,
  landLight: number,
  skyMeanRgb: readonly [number, number, number],
): MoodEffects {
  const s = clamp(strength, 0, 1);
  // Land light is quieter and scales naturally with sky strength so zero sky strength leaves land clean.
  const k = clamp(landLight, 0, 1) * (0.25 + 0.75 * s);

  const [sr, sg, sb] = skyMeanRgb;
  const skyL = (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / 255;
  const skyWarmth = (sr - sb) / 255; // >0 warm golden/peach, <0 cool blue
  const isDarkSky = skyL < 0.36;
  const isBrightSky = skyL > 0.76;

  // Dampen extra cooling if the sky is already strongly blue, or extra warming if already golden.
  const coolRoom = clamp(1 + skyWarmth * 1.4, 0.52, 1.32);
  const warmRoom = clamp(1 - skyWarmth * 1.3, 0.50, 1.30);

  if (mood === 'clear') {
    const ev = isDarkSky ? 0.35 * s : isBrightSky ? -0.45 * s : -0.18 * s;
    const c = coolRoom * s;
    return {
      skyTone: [
        makeExposure(ev),
        makeColorBalance(
          [-0.08 * c, -0.16 * c, -0.10 * c],
          [-0.02 * c, -0.02 * c, 0],
          [0.14 * c, 0.26 * c, 0.20 * c],
          true,
        ),
        makeVibrance(0.24 * s, 0.04 * s),
        makeClarity(0.14 * s, 44),
      ],
      horizon: [
        makeExposure(0.22 * s),
        makeColorBalance([-0.03 * s, -0.04 * s, 0], [0, 0, 0], [0.04 * s, 0.06 * s, 0.03 * s], true),
      ],
      land: k > 0.005 ? [
        makeExposure(0.08 * k),
        makeColorTemperature(-0.04 * k, 0),
        makeVibrance(0.12 * k, 0),
      ] : [],
    };
  }

  if (mood === 'soft') {
    const ev = isDarkSky ? 0.40 * s : isBrightSky ? -0.12 * s : 0.16 * s;
    return {
      skyTone: [
        makeExposure(ev),
        makeValueCurve([
          { x: 0, y: 0.04 * s },
          { x: 0.32, y: 0.32 + 0.04 * s },
          { x: 0.72, y: 0.72 - 0.03 * s },
          { x: 1, y: 1 - 0.03 * s },
        ]),
        makeVibrance(-0.18 * s, -0.14 * s),
        makeColorBalance(
          [0.02 * s, 0.02 * s, 0.04 * s],
          [0, 0.01 * s, 0.02 * s],
          [0.04 * s, 0.03 * s, -0.02 * s],
          true,
        ),
        makeClarity(-0.18 * s, 56),
      ],
      horizon: [
        makeExposure(0.16 * s),
        makeColorTemperature(0.08 * warmRoom * s, 0.02 * s),
      ],
      land: k > 0.005 ? [
        makeShadowsHighlights(0.18 * k, -0.08 * k),
        makeVibrance(-0.08 * k, -0.05 * k),
        makeClarity(-0.08 * k, 50),
      ] : [],
    };
  }

  if (mood === 'golden') {
    const ev = isDarkSky ? 0.42 * s : isBrightSky ? -0.52 * s : -0.22 * s;
    const w = warmRoom * s;
    return {
      skyTone: [
        makeExposure(ev),
        makeShadowsHighlights(0.05 * s, -0.25 * s),
        makeColorBalance(
          [0.04 * w, 0.14 * w, 0.18 * w],
          [0, 0.04 * w, 0.05 * w],
          [0.05 * coolRoom * s, -0.12 * w, -0.22 * w],
          true,
        ),
        makeSplitToning('#3f5878', '#f2bd78', 0.12, 0.28 * s),
        makeClarity(0.12 * s, 52),
      ],
      horizon: [
        makeExposure(isDarkSky ? 0.36 * s : 0.28 * s),
        makeColorTemperature(0.38 * w, 0.04 * s),
        makeColorBalance(
          [0.08 * w, 0.22 * w, 0.26 * w],
          [0.02 * w, 0.06 * w, 0.05 * w],
          [-0.08 * w, -0.22 * w, -0.28 * w],
          true,
        ),
      ],
      land: k > 0.005 ? [
        makeColorTemperature(0.24 * k, 0.02 * k),
        makeSplitToning('#3c4a60', '#edc28c', 0.15, 0.24 * k),
        makeExposure(isDarkSky ? 0.04 * k : -0.08 * k),
      ] : [],
    };
  }

  if (mood === 'dramatic') {
    const ev = isDarkSky ? -0.08 * s : isBrightSky ? -1.15 * s : -0.78 * s;
    const c = coolRoom * s;
    return {
      skyTone: [
        makeExposure(ev),
        makeValueCurve([
          { x: 0, y: 0 },
          { x: 0.25, y: 0.25 - 0.06 * s },
          { x: 0.65, y: 0.65 - 0.03 * s },
          { x: 0.90, y: 0.90 + 0.02 * s },
          { x: 1, y: 1 },
        ]),
        makeShadowsHighlights(-0.10 * s, -0.35 * s),
        makeClarity(0.42 * s, 44),
        makeColorBalance(
          [-0.08 * c, -0.10 * c, -0.03 * s],
          [-0.02 * s, -0.03 * s, 0],
          [0.14 * c, 0.16 * c, 0.08 * c],
          true,
        ),
        makeVibrance(0.06 * s, -0.12 * s),
      ],
      horizon: [
        makeExposure(0.24 * s),
        makeSplitToning('#2b394d', '#d8cfc4', 0.05, 0.22 * s),
      ],
      land: k > 0.005 ? [
        makeExposure(isDarkSky ? -0.06 * k : -0.24 * k),
        makeClarity(0.16 * k, 48),
        makeColorTemperature(-0.10 * k, 0),
        makeVibrance(0, -0.08 * k),
      ] : [],
    };
  }

  // ── Evening (photographic dusk / blue-hour twilight — zero purple/magenta) ─
  // Real evening skies pair a calm, muted deep slate-blue zenith (B > G > R,
  // neutral-to-slightly-positive green, never magenta/violet) with a subtle warm
  // amber-gold afterglow right above the horizon, and matching quieter land light.
  if (isDarkSky) {
    // Night / rainy street sky (e.g. city-rain): keep moody low-key midnight slate,
    // never brightening into violet or neon indigo.
    return {
      skyTone: [
        makeExposure(0.06 * s),
        makeColorBalance(
          [-0.06 * s, -0.08 * s, -0.04 * s],
          [0.01 * s, 0.01 * s, 0.01 * s],
          [0.08 * s, 0.11 * s, 0.07 * s],
          true,
        ),
        makeSplitToning('#1d3048', '#8d9eb5', -0.1, 0.22 * s),
        makeVibrance(0, -0.10 * s),
        makeClarity(0.10 * s, 52),
      ],
      horizon: [
        makeExposure(0.14 * s),
        makeColorTemperature(0.16 * s, 0),
        makeColorBalance(
          [0.02 * s, 0.06 * s, 0.08 * s],
          [0.01 * s, 0.03 * s, 0.03 * s],
          [-0.03 * s, -0.08 * s, -0.10 * s],
          true,
        ),
      ],
      land: k > 0.005 ? [
        makeExposure(-0.04 * k),
        makeSplitToning('#22334a', '#d8ba96', 0.10, 0.18 * k),
        makeColorTemperature(0.05 * k, 0),
      ] : [],
    };
  }

  // Daylight / bright / golden skies transitioning into believable evening dusk:
  // Pull overly bright daytime skies cleanly down to natural dusk luminance.
  const eveningEv = -clamp(0.45 + (skyL - 0.42) * 1.85, 0.45, 1.38) * s;
  // Coolness adapts to whether the sky is already blue (alpine-lake) or warm/pale (beach-dog / seaside).
  const c = clamp(1 + skyWarmth * 1.15, 0.48, 1.15) * s;
  const w = clamp(1 - skyWarmth * 1.45, 0.38, 1.18) * s;

  return {
    skyTone: [
      makeExposure(eveningEv),
      // Gentle filmic curve: preserves wispy clouds while deepening the open dusk zenith.
      makeValueCurve([
        { x: 0, y: 0.01 * s },
        { x: 0.30, y: 0.30 - 0.035 * s },
        { x: 0.72, y: 0.72 - 0.045 * s },
        { x: 1, y: 1 - 0.05 * s },
      ]),
      // Muted slate-blue twilight: calm blue-steel zenith with neutral green so stacking
      // warm horizon light on top never creates an olive/khaki mid-sky band.
      makeColorBalance(
        [-0.10 * c, -0.13 * c, -0.07 * c],
        [0, 0, 0],
        [0.14 * c, 0.19 * c, 0.13 * c],
        true,
      ),
      // Steel-navy cloud bellies + soft warm champagne-cream cloud highlights (zero violet or olive).
      makeSplitToning('#263c58', '#e2c5a2', -0.08, 0.23 * s),
      // Restrain saturation so the sky reads as natural dusk atmosphere, never a color filter.
      makeVibrance(-0.04 * s, -0.14 * s),
      makeClarity(0.18 * s, 52),
    ],
    horizon: [
      // Soft golden-apricot evening afterglow hugging the real skyline (balanced warm gold:
      // neutral green so it sits squarely between olive and salmon-pink).
      makeExposure(0.22 * s),
      makeColorTemperature(0.22 * w, 0.01 * w),
      makeColorBalance(
        [0.05 * w, 0.14 * w, 0.18 * w],
        [0, -0.005 * w, 0],
        [-0.06 * w, -0.14 * w, -0.19 * w],
        true,
      ),
      makeSplitToning('#3f4c60', '#e6be94', 0.12, 0.18 * s),
    ],
    land: k > 0.005 ? [
      // Quiet evening ambient coupling on the ground & water reflections so sky and land belong together.
      makeExposure(-0.38 * k),
      makeSplitToning('#2d435c', '#e0c09a', 0.06, 0.24 * k),
      makeColorTemperature(0.06 * k, 0),
      makeVibrance(-0.04 * k, -0.05 * k),
    ] : [],
  };
}

/**
 * Constructs the updated document (with a new pass-through group containing
 * masked adjustment layers) and the matching mask payloads.
 */
export function buildSkyMoodPlan(input: Readonly<{
  document: Document;
  mood: SkyMoodId;
  strength: number;
  landLight: number;
  sky: SkyMaskResult;
  masks8?: { readonly sky: Uint8Array; readonly horizon: Uint8Array; readonly land: Uint8Array };
  ids?: SkyMoodLayerIds;
}>): SkyMoodPlan {
  const { document, mood, strength, landLight, sky } = input;
  const ids = input.ids ?? createSkyMoodLayerIds('sky');
  const masks8 = input.masks8 ?? buildSkyMoodMasks8(sky, document.width, document.height);
  const label = SKY_MOOD_OPTIONS.find((item) => item.id === mood)?.label ?? 'Sky';
  const effects = buildMoodEffects(mood, strength, landLight, sky.skyMeanRgb);

  // Place the Sky group at the top level above the full composite the mask was
  // computed from, so it never nests inside a collapsed group or splits a clipping run.
  const group = createGroupLayer({
    id: ids.groupId,
    name: `Sky — ${label}`,
    width: document.width,
    height: document.height,
    parentId: null,
    blendMode: 'pass-through',
    collapsed: true,
  });

  const children: Layer[] = [];
  const masks: SkyMoodMaskPayload[] = [];
  const affectedEffectNodeIds: string[] = [];

  if (effects.land.length > 0) {
    const landLayer: Layer = {
      ...createAdjustmentLayer({
        id: ids.landLayerId,
        name: 'Land Light',
        width: document.width,
        height: document.height,
        effects: effects.land,
        parentId: group.id,
      }),
      hasMask: true,
      maskEnabled: true,
    };
    children.push(landLayer);
    masks.push({ layerId: landLayer.id, width: document.width, height: document.height, alpha8: masks8.land });
    for (const node of effects.land) affectedEffectNodeIds.push(node.id);
  }

  if (effects.skyTone.length > 0) {
    const skyToneLayer: Layer = {
      ...createAdjustmentLayer({
        id: ids.skyToneLayerId,
        name: `${label} Sky`,
        width: document.width,
        height: document.height,
        effects: effects.skyTone,
        parentId: group.id,
      }),
      hasMask: true,
      maskEnabled: true,
    };
    children.push(skyToneLayer);
    masks.push({ layerId: skyToneLayer.id, width: document.width, height: document.height, alpha8: masks8.sky });
    for (const node of effects.skyTone) affectedEffectNodeIds.push(node.id);
  }

  if (effects.horizon.length > 0) {
    const horizonLayer: Layer = {
      ...createAdjustmentLayer({
        id: ids.horizonLayerId,
        name: 'Horizon Light',
        width: document.width,
        height: document.height,
        effects: effects.horizon,
        parentId: group.id,
      }),
      hasMask: true,
      maskEnabled: true,
    };
    children.push(horizonLayer);
    masks.push({ layerId: horizonLayer.id, width: document.width, height: document.height, alpha8: masks8.horizon });
    for (const node of effects.horizon) affectedEffectNodeIds.push(node.id);
  }

  // Group comes directly before its children (mirroring `projectLayerGrouping`), normalized by `replaceLayers`.
  const nextLayers = [...document.layers, group, ...children];

  const after = replaceLayers(document, nextLayers, group.id);

  return {
    after,
    groupId: group.id,
    layerIds: [group.id, ...children.map((layer) => layer.id)],
    affectedEffectNodeIds,
    masks,
    historyLabel: `Sky — ${label}`,
  };
}
