/**
 * The moods of a sky: one adjustment layer for the sky and one for the land, each with its mask, in one group.
 * The photo's own clouds stay, and every value can be changed later.
 */
import { createNewAdjustmentNode, defaultLevelsMap } from '@/engine/ops/registry';
import { srgbLuma709, srgbToLinear } from '@/lib/color/color';
import {
  admitPredictedDocumentByteGrowth,
  type AdmissionHistoryStacks,
  type DocumentByteAdmissionVerdict,
} from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { unitRectMap } from '@/model/AdjustmentArea';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { adjustmentAreaFor, rememberAdjustmentArea, type AdjustmentArea } from '@/model/adjustmentAreaRecords';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createId, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { nearHorizon, type SkyMaskResult } from './skyMask';
import { SKY_MOOD_OPTIONS, type SkyMoodId } from './skyMoods';

/** What the group and the step in History are called. */
const moodName = (mood: SkyMoodId) => `${SKY_MOOD_OPTIONS.find((item) => item.id === mood)!.label} Sky`;
const moodNamed = (name: string) => SKY_MOOD_OPTIONS.find((item) => moodName(item.id) === name)?.id;

/** What the window is set to, with both sliders from 0 to 1. */
export interface SkyMoodChoice {
  readonly mood: SkyMoodId;
  readonly strength: number;
  readonly landLight: number;
}

export const FIRST_SKY_MOOD: SkyMoodChoice = { mood: 'clear', strength: 0.75, landLight: 0.45 };
/** Fallback mood for legacy saved Sky groups whose layer group was renamed before choices were encoded in the horizon area id. */
const LEGACY_SKY_MOOD: SkyMoodId = 'evening';

export interface SkyMoodLayerIds {
  readonly groupId: string;
  readonly skyLayerId: string;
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
  readonly skyLayerId: string;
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
    skyLayerId: createId(`${prefix}-tone`),
    landLayerId: createId(`${prefix}-land`),
  };
}

/** How the id of the area above the horizon begins. A kept mood is known by it: opening a file renews the ids of layers. */
const HORIZON_ID = 'horizon-';
const HORIZON_CHOICE_PATTERN = /^horizon-(clear|soft|golden|evening|dramatic)-(\d{1,3})-(\d{1,3})-/u;

function horizonChoiceId(choice: SkyMoodChoice): string {
  const s = Math.round(clamp(choice.strength, 0, 1) * 100);
  const l = Math.round(clamp(choice.landLight, 0, 1) * 100);
  return `${HORIZON_ID}${choice.mood}-${s}-${l}-${crypto.randomUUID()}`;
}

function parseHorizonChoice(id: string): SkyMoodChoice | null {
  const match = HORIZON_CHOICE_PATTERN.exec(id);
  if (!match) return null;
  const mood = match[1] as SkyMoodId;
  const strength = clamp(Number(match[2]) / 100, 0, 1);
  const landLight = clamp(Number(match[3]) / 100, 0, 1);
  return { mood, strength, landLight };
}

/** Recovers approximate slider values from a kept mood saved before choices were encoded in the horizon area id. */
function inferLegacySkyMoodChoice(mood: SkyMoodId, sky: Layer, land: Layer | undefined): SkyMoodChoice {
  const look = LOOKS[mood];
  const skyTritone = sky.effects.find((node) => node.type === 'tritone' && !node.area);
  const amount = typeof skyTritone?.params.amount === 'number' ? skyTritone.params.amount : null;
  const strength = amount !== null && look.amount > 0 ? clamp(Math.round((amount / look.amount) * 100) / 100, 0, 1) : FIRST_SKY_MOOD.strength;
  const landExposure = land?.effects.find((node) => node.type === 'exposure');
  const stops = typeof landExposure?.params.exposure === 'number' ? landExposure.params.exposure : null;
  const scale = look.land.stops * (0.25 + 0.75 * strength);
  const landLight = stops !== null && Math.abs(scale) > 1e-4 ? clamp(Math.round((stops / scale) * 100) / 100, 0, 1) : FIRST_SKY_MOOD.landLight;
  return { mood, strength, landLight };
}
const LAND_NAME = 'Land';
/** The adjustments the window makes. Every other one was added by a person. */
const SKY_TYPES: readonly AdjustmentOpType[] = ['color-temperature', 'levels', 'exposure', 'tritone', 'exposure', 'tritone'];
const LAND_TYPES: readonly AdjustmentOpType[] = ['exposure', 'color-temperature', 'vibrance'];

function addedByPerson(layer: Layer, own: readonly AdjustmentOpType[]): AdjustmentNode[] {
  const rest = [...layer.effects];
  for (const type of own) {
    const at = rest.findIndex((node) => node.type === type);
    if (at >= 0) rest.splice(at, 1);
  }
  return rest;
}

export interface KeptSkyMood {
  readonly groupId: string;
  readonly skyLayerId: string;
  /** Null when a person took the Land layer away. The land then stays as it is. */
  readonly landLayerId: string | null;
  /** The photo as it is under the mood. */
  readonly under: Document;
  readonly choice: SkyMoodChoice;
}

/**
 * The mood that was kept before, if it still shows. Another one takes its place: on top of it, the sky would be looked
 * for in colors that are no longer the photo's own.
 */
export function keptSkyMood(document: Document | null): KeptSkyMood | null {
  if (!document) return null;
  const { layers } = document;
  const shown = layers.filter((layer) => layer.visible && layer.hasMask);
  const horizonOf = (layer: Layer) => layer.effects.find((node) => node.area?.id.startsWith(HORIZON_ID))?.area?.id;
  const sky = shown.filter(horizonOf).at(-1);
  const group = layers.find((layer) => layer.id === sky?.parentId);
  if (!sky || !group?.visible) return null;
  const horizonId = horizonOf(sky)!;
  const land = shown.find((layer) => layer.parentId === group.id && layer.name === LAND_NAME);
  const fallbackMood = moodNamed(group.name) ?? LEGACY_SKY_MOOD;
  return {
    groupId: group.id,
    skyLayerId: sky.id,
    landLayerId: land?.id ?? null,
    under: replaceLayers(document, layers.slice(0, layers.indexOf(group)), null),
    choice: parseHorizonChoice(horizonId) ?? inferLegacySkyMoodChoice(fallbackMood, sky, land),
  };
}

/** Everything that is not sky, so that sky and land together cover each pixel exactly once. */
export function landMask8(sky: Uint8Array): Uint8Array {
  const out = new Uint8Array(sky.length);
  for (let i = 0; i < sky.length; i += 1) out[i] = 255 - sky[i]!;
  return out;
}

/** Chunked async sibling of {@link landMask8} so inverting a 24 MP mask yields between slices instead of stalling the UI. */
export async function landMask8Async(
  sky: Uint8Array,
  signal?: AbortSignal,
  chunkSize = 2_000_000,
): Promise<Uint8Array | null> {
  const n = sky.length;
  const out = new Uint8Array(n);
  const chunk = Math.max(1, chunkSize);
  for (let start = 0; start < n; start += chunk) {
    if (signal?.aborted) return null;
    const end = Math.min(n, start + chunk);
    for (let i = start; i < end; i += 1) out[i] = 255 - sky[i]!;
    if (end < n) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  }
  return signal?.aborted ? null : out;
}

/** Converts an 8-bit top-down mask (0..255) to normalized Float32Array (0..1) for `uploadMaskTopDown`. */
export function alpha8ToFloatMask(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

/**
 * Converts an 8-bit top-down mask (0..255) to WebGL bottom-up Float32Array (0..1)
 * for `bridge.uploadMask`, which expects row 0 at the bottom.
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

/** The colors of the dark, the middle and the bright tones. */
type Tones = readonly [dark: string, middle: string, bright: string];

interface SkyLook {
  /** How bright the sky and the strip above the horizon are on average, 0 to 1. */
  readonly light: Readonly<{ sky: number; horizon: number }>;
  /** How much of the way there is contrast, which makes the clouds stand out. The rest is exposure. */
  readonly contrast: number;
  readonly sky: Tones;
  readonly horizon: Tones;
  /** How much of these colors the sky takes on at full strength. The rest is its own. */
  readonly amount: number;
  /** How much of a warm cast goes first. At 0 a sky that is golden already keeps its gold. */
  readonly coolFirst: number;
  readonly land: Readonly<{ stops: number; temperature: number; saturation: number }>;
}

/**
 * A sky's color goes with its light: the open blue is darker than a cloud. So each look names the colors of the dark,
 * the middle and the bright tones, and the photo's own clouds decide where they go.
 */
const LOOKS: Readonly<Record<SkyMoodId, SkyLook>> = {
  clear: {
    light: { sky: 0.7, horizon: 0.86 },
    contrast: 0.5,
    sky: ['#061634', '#4e86c4', '#fdfeff'],
    horizon: ['#142842', '#749cc2', '#fdfefc'],
    amount: 0.8,
    coolFirst: 1,
    land: { stops: 0.15, temperature: -0.05, saturation: 0.1 },
  },
  soft: {
    light: { sky: 0.84, horizon: 0.9 },
    contrast: 0.3,
    sky: ['#282e38', '#808e9e', '#fcfaf6'],
    horizon: ['#3c3430', '#96908a', '#fefaf3'],
    amount: 0.6,
    coolFirst: 0.7,
    land: { stops: 0.1, temperature: 0, saturation: -0.12 },
  },
  golden: {
    light: { sky: 0.72, horizon: 0.78 },
    contrast: 0.5,
    sky: ['#18202e', '#768a9e', '#ffeccc'],
    horizon: ['#42200c', '#d0863c', '#ffe8b4'],
    amount: 0.8,
    coolFirst: 0,
    land: { stops: -0.25, temperature: 0.4, saturation: 0 },
  },
  evening: {
    light: { sky: 0.5, horizon: 0.64 },
    contrast: 0.5,
    sky: ['#081022', '#627ea2', '#d8d0cc'],
    horizon: ['#281812', '#b48264', '#ffe2bc'],
    amount: 0.8,
    coolFirst: 0.8,
    land: { stops: -1.6, temperature: -0.15, saturation: -0.1 },
  },
  dramatic: {
    light: { sky: 0.46, horizon: 0.64 },
    contrast: 0.8,
    sky: ['#080a0e', '#6e7984', '#e8ebec'],
    horizon: ['#181c20', '#80878c', '#fafaf6'],
    amount: 0.85,
    coolFirst: 1,
    land: { stops: -0.9, temperature: -0.12, saturation: -0.3 },
  },
};

/** Fine enough that its steps stay below one tone, small enough to cost nothing. */
const HORIZON_AREA_SIDE = 512;
const horizonSelections = new WeakMap<SkyMaskResult, ReturnType<typeof createSelectionFromNormalizedMask>>();
const previewHorizonAreas = new WeakMap<SkyMaskResult, AdjustmentArea | undefined>();

function horizonSelection(sky: SkyMaskResult): ReturnType<typeof createSelectionFromNormalizedMask> {
  let selection = horizonSelections.get(sky);
  if (!selection) {
    const side = HORIZON_AREA_SIDE;
    const share = new Float32Array(side * side);
    for (let x = 0; x < side; x += 1) {
      const at = Math.max(0, Math.min(sky.horizonProfile.length - 1, ((x + 0.5) / side) * sky.horizonProfile.length - 0.5));
      const left = sky.horizonProfile[Math.floor(at)]!;
      const bottom = left + (sky.horizonProfile[Math.ceil(at)]! - left) * (at % 1);
      for (let y = 0; y < side; y += 1) share[y * side + x] = nearHorizon((y + 0.5) / side, sky.skyTopY, bottom);
    }
    selection = createSelectionFromNormalizedMask(side, side, share);
    horizonSelections.set(sky, selection);
  }
  return selection;
}

/**
 * The strip above the horizon, for the adjustments of the Sky layer that light only that. Its mask does the rest.
 * Previews reuse one cached area per sky mask (zero mask allocations per slider drag); Keep encodes `choice` into the id.
 */
function horizonArea(sky: SkyMaskResult, choice: SkyMoodChoice, preview: boolean): AdjustmentArea | undefined {
  if (preview && previewHorizonAreas.has(sky)) return previewHorizonAreas.get(sky);
  const side = HORIZON_AREA_SIDE;
  const selection = horizonSelection(sky);
  const id = preview ? `${HORIZON_ID}preview-${crypto.randomUUID()}` : horizonChoiceId(choice);
  const record = createSavedSelection({ id, name: 'Area', selection });
  const area = record ? adjustmentAreaFor(rememberAdjustmentArea(record), unitRectMap(0, 0, side, side)) : undefined;
  if (preview) previewHorizonAreas.set(sky, area);
  return area;
}

function makeNode(type: AdjustmentOpType, params: AdjustmentNode['params']): AdjustmentNode {
  const node = createNewAdjustmentNode(type);
  Object.assign(node.params, params);
  return node;
}

/** Adjust shows these numbers, so they look like ones a person has set: two decimals, and no "-0". */
const tidy = (value: number) => Math.round(value * 100) / 100 || 0;
const exposure = (stops: number) => makeNode('exposure', { exposure: tidy(clamp(stops, -8, 8)) });
const whiteBalance = (temperature: number, tint = 0) =>
  makeNode('color-temperature', { temperature: tidy(clamp(temperature, -1, 1)), tint: tidy(clamp(tint, -1, 1)) });
const toneColors = ([shadow, midtone, highlight]: Tones, amount: number) =>
  makeNode('tritone', { shadow, midtone, highlight, amount: tidy(amount) });

/** The white balance that makes a warm color gray: what the shader of `color-temperature` does, the other way round. */
function balanceToGray([r, g, b]: readonly [number, number, number]): { temperature: number; tint: number } {
  if (r <= b) return { temperature: 0, tint: 0 };
  const gray = (2 * r * b) / (r + b);
  return { temperature: (b - r) / (0.3 * (r + b)), tint: (g - gray) / (0.12 * g + 0.06 * gray) };
}

interface MoodEffects {
  readonly sky: AdjustmentNode[];
  readonly land: AdjustmentNode[];
}

function buildMoodEffects(mood: SkyMoodId, strength: number, landLight: number, photo: SkyMaskResult, preview: boolean): MoodEffects {
  const look = LOOKS[mood];
  const skyMean = photo.skyMeanRgb.map((v) => v / 255) as [number, number, number];
  const horizonMean = photo.horizonMeanRgb.map((v) => v / 255) as [number, number, number];
  const skyLight = clamp(srgbLuma709(...skyMean), 0.02, 0.98);
  const horizonLight = clamp(srgbLuma709(...horizonMean), 0.02, 0.98);
  // A night sky stays as dark as it is and takes on only a little color.
  const isNight = skyLight < 0.36;
  const s = clamp(strength, 0, 1) * (isNight ? 0.4 : 1);
  const land = clamp(landLight, 0, 1) * (0.25 + 0.75 * clamp(strength, 0, 1)) * (isNight ? 0.3 : 1);

  // No sky gets much brighter than it was: that would only show its noise.
  const goal = (from: number, to: number) => (isNight ? from : from + (Math.min(from + 0.06, to) - from) * s);
  const skyGoal = goal(skyLight, look.light.sky);
  const gamma = tidy(1 / clamp(1 + look.contrast * (Math.log(skyGoal) / Math.log(skyLight) - 1), 0.75, 3));
  const power = 1 / gamma;
  const stops = Math.log2(srgbToLinear(skyGoal) / srgbToLinear(skyLight ** power));
  // By the time its own adjustments come, the strip above the horizon has changed with the rest of the sky.
  const horizonBefore = Math.min(1, srgbToLinear(horizonLight ** power) * 2 ** stops);
  const horizonStops = Math.log2(srgbToLinear(goal(horizonLight, look.light.horizon)) / horizonBefore);

  const cast = balanceToGray(skyMean);
  const cooled = Math.min(1, look.coolFirst * s * 1.2);
  const amount = (mean: readonly [number, number, number], from: number) => {
    const golden = look.coolFirst > 0 ? 0 : clamp((mean[0] - mean[2] - from) * 5, 0, 1);
    return look.amount * s * (1 - 0.75 * golden);
  };
  const levels = defaultLevelsMap();
  levels.value.gamma = gamma;
  const area = horizonArea(photo, { mood, strength, landLight }, preview);
  const glow = area ? [exposure(horizonStops), toneColors(look.horizon, amount(horizonMean, 0.15))] : [];

  return {
    sky: [
      ...(cast.temperature * cooled < 0 ? [whiteBalance(cast.temperature * cooled, cast.tint * cooled)] : []),
      makeNode('levels', { levels }),
      exposure(stops),
      toneColors(look.sky, amount(skyMean, 0)),
      ...glow.map((node) => ({ ...node, area })),
    ],
    land: [
      exposure(look.land.stops * land),
      ...(look.land.temperature ? [whiteBalance(look.land.temperature * land)] : []),
      ...(look.land.saturation ? [makeNode('vibrance', { saturation: tidy(look.land.saturation * land) })] : []),
    ],
  };
}

/**
 * The document with the sky's group on top, and the masks its layers need. A mood that was `kept` before stays where it
 * is, with its masks and all a person did to them, and only gets the new values.
 */
export function buildSkyMoodPlan(input: SkyMoodChoice & Readonly<{
  document: Document;
  sky: SkyMaskResult;
  /** What `landMask8` makes of the sky's mask, kept because a slider asks for a new plan with every step. */
  land8: Uint8Array;
  ids: SkyMoodLayerIds;
  kept?: KeptSkyMood | null;
  /** True while dragging sliders in the dialog so previews reuse one horizon area without allocating per step. */
  preview?: boolean;
}>): SkyMoodPlan {
  const { document, mood, strength, landLight, sky, land8, ids, kept, preview = false } = input;
  const { width, height } = document;
  const name = moodName(mood);
  const effects = buildMoodEffects(mood, strength, landLight, sky, preview);
  const affectedEffectNodeIds = [...effects.land, ...effects.sky].map((node) => node.id);

  if (kept) {
    return {
      after: replaceLayers(document, document.layers.map((layer) => {
        if (layer.id === kept.groupId) return moodNamed(layer.name) ? { ...layer, name } : layer;
        if (layer.id === kept.skyLayerId) return { ...layer, effects: [...effects.sky, ...addedByPerson(layer, SKY_TYPES)] };
        return layer.id === kept.landLayerId ? { ...layer, effects: [...effects.land, ...addedByPerson(layer, LAND_TYPES)] } : layer;
      }), kept.skyLayerId),
      groupId: kept.groupId,
      skyLayerId: kept.skyLayerId,
      affectedEffectNodeIds,
      masks: [],
      historyLabel: name,
    };
  }

  // On top of everything the masks were read from, and open, so that Adjust shows the sky's values at once.
  const group = createGroupLayer({
    id: ids.groupId,
    name,
    width,
    height,
    parentId: null,
    blendMode: 'pass-through',
    collapsed: false,
  });
  const parts = [
    { layerId: ids.landLayerId, name: LAND_NAME, effects: effects.land, alpha8: land8 },
    { layerId: ids.skyLayerId, name: 'Sky', effects: effects.sky, alpha8: sky.alpha8 },
  ];
  const children = parts.map((part): Layer => ({
    ...createAdjustmentLayer({ id: part.layerId, name: part.name, width, height, effects: part.effects, parentId: group.id }),
    hasMask: true,
    maskEnabled: true,
  }));

  return {
    // The group comes directly before its children, as `projectLayerGrouping` puts it.
    after: replaceLayers(document, [...document.layers, group, ...children], ids.skyLayerId),
    groupId: group.id,
    skyLayerId: ids.skyLayerId,
    affectedEffectNodeIds,
    masks: parts.map(({ layerId, alpha8 }) => ({ layerId, width, height, alpha8 })),
    historyLabel: name,
  };
}

/**
 * Checks session byte admission before allocating full-res GPU masks for Keep,
 * accounting for both the new masked adjustment layers and History mask retention.
 */
export function admitSkyMoodKeep(input: Readonly<{
  beforeDocument: Document;
  plan: SkyMoodPlan;
  historyBytes: number;
  history?: AdmissionHistoryStacks;
}>): DocumentByteAdmissionVerdict {
  const additionalCommandHistoryBytes = input.plan.masks.reduce(
    (sum, item) => sum + item.alpha8.byteLength,
    0,
  );
  const beforeBuffer = input.beforeDocument.selection?.data.buffer;
  return admitPredictedDocumentByteGrowth({
    beforeDocument: input.beforeDocument,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(input.plan.after),
    historyBytes: input.historyBytes,
    additionalCommandHistoryBytes,
    history: input.history,
    afterKeepsLiveSelection: beforeBuffer !== undefined && input.plan.after.selection?.data.buffer === beforeBuffer,
  });
}
