/**
 * Non-destructive layer-group planner and byte-admission helper for Add Light.
 * Kept separate from `lightField.ts` so `lightField.worker.ts` never pulls `@/engine/ops/registry`,
 * `@/model/Document`, or `@/model/Layer` into the worker bundle.
 */
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import {
  admitPredictedDocumentByteGrowth,
  type AdmissionHistoryStacks,
  type DocumentByteAdmissionVerdict,
} from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { isReplacedAddedLightChild } from '@/lib/shell/addLightState';
import {
  ADDED_LIGHT_DEFAULTS,
  MAX_ADDED_LAMPS,
  createAddedLightContent,
  normalizeAddedLamp,
  type AddedLightContent,
  type AddedLightLamp,
} from '@/model/AddedLight';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import {
  OPEN_BLEND_IF_RANGE,
  createAdjustmentLayer,
  createGroupLayer,
  createId,
  findLayerById,
  type Layer,
} from '@/model/Layer';

import { lampExposureStops } from './lightField';

export interface LightMaskPayload {
  readonly layerId: string;
  readonly lampId: string;
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
}

export interface AddLightLayerIds {
  readonly groupId: string;
  readonly lampLayerIds: readonly string[];
}

export interface AddLightPlan {
  readonly after: Document;
  readonly groupId: string;
  readonly layerIds: readonly string[];
  readonly affectedEffectNodeIds: readonly string[];
  readonly masks: readonly LightMaskPayload[];
  readonly historyLabel: string;
  readonly addedLight: AddedLightContent;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createInitialLamp(position: Readonly<{ x: number; y: number }>, id = createId('lamp')): AddedLightLamp {
  return normalizeAddedLamp({
    id,
    x: position.x,
    y: position.y,
    strength: ADDED_LIGHT_DEFAULTS.strength,
    size: ADDED_LIGHT_DEFAULTS.size,
    warmth: ADDED_LIGHT_DEFAULTS.warmth,
    softness: ADDED_LIGHT_DEFAULTS.softness,
  });
}

export function createAddLightLayerIds(lampCount: number, prefix = 'add-light'): AddLightLayerIds {
  const count = Math.min(MAX_ADDED_LAMPS, Math.max(1, lampCount));
  const lampLayerIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    lampLayerIds.push(createId(`${prefix}-lamp-${i + 1}`));
  }
  return {
    groupId: createId(`${prefix}-group`),
    lampLayerIds,
  };
}

/** Builds the ordered adjustment nodes for one lamp (color/vibrance BEFORE linear exposure so HDR never clamps). */
function buildLampEffects(lamp: AddedLightLamp): AdjustmentNode[] {
  const ev = lampExposureStops(lamp.strength);
  if (ev <= 0.001) return [];
  const s = clamp(lamp.strength / 100, 0, 1);
  const effects: AdjustmentNode[] = [];

  // 1. Subtle shadow chroma preservation (runs on [0..1] input before exposure).
  const vibrance = createNewAdjustmentNode('vibrance');
  vibrance.params = { ...vibrance.params, vibrance: Math.round(0.14 * s * 1000) / 1000, saturation: 0 };
  effects.push(vibrance);

  // 2. Luminance-preserving warm/cool lamp tint (runs on [0..1] input before exposure).
  if (Math.abs(lamp.warmth) >= 1) {
    const tint = createNewAdjustmentNode('photo-filter');
    const isWarm = lamp.warmth > 0;
    const density = Math.round(((isWarm ? 0.50 : 0.46) * (Math.abs(lamp.warmth) / 100)) * 1000) / 1000;
    tint.params = {
      ...tint.params,
      color: isWarm ? '#ffae52' : '#7db8ff',
      density,
      preserveLuminosity: true,
    };
    effects.push(tint);
  }

  // 3. Pure multiplicative linear-light exposure gain (unclamped RGBA16F output into adjustmentMix).
  const exposure = createNewAdjustmentNode('exposure');
  exposure.params = { ...exposure.params, exposure: Math.round(ev * 1000) / 1000, blackLevel: 0 };
  effects.push(exposure);

  return effects;
}

/**
 * Constructs the updated document (with one pass-through Add Light group containing 1..3 masked
 * adjustment layers) and the matching mask payloads.
 *
 * When `existingGroupId` is supplied (reopening an earlier Add Light group), the group keeps its
 * stack position, parent, mask, and id (unless overridden by fresh preview ids), replaces ONLY its
 * direct lamp adjustment children (never touching any unrelated layers a person dragged inside),
 * and ensures the edited group is visible so both live preview and Keep show the new light.
 */
export function buildAddLightPlan(input: Readonly<{
  document: Document;
  lamps: readonly AddedLightLamp[];
  alpha8ByLampId: ReadonlyMap<string, Uint8Array>;
  maskWidth: number;
  maskHeight: number;
  ids?: AddLightLayerIds;
  /** Existing Add Light group being replaced (re-edited in place, or hidden during preview). */
  existingGroupId?: string | null;
  /** True during transient preview so fresh uncommitted ids are used even when editing an existing group. */
  isPreview?: boolean;
}>): AddLightPlan {
  const { document, alpha8ByLampId, maskWidth, maskHeight, existingGroupId, isPreview = false } = input;
  const normalizedLamps = input.lamps.slice(0, MAX_ADDED_LAMPS).map(normalizeAddedLamp);
  const addedLight = createAddedLightContent(normalizedLamps);
  const ids = input.ids ?? createAddLightLayerIds(normalizedLamps.length, isPreview ? 'light-preview' : 'add-light');
  const existingGroup = existingGroupId ? findLayerById(document.layers, existingGroupId) : undefined;
  const targetGroupId = !isPreview && existingGroup ? existingGroup.id : ids.groupId;

  const group: Layer = existingGroup
    ? {
        ...existingGroup,
        id: targetGroupId,
        blendMode: 'pass-through',
        visible: true,
        opacity: existingGroup.opacity > 0 ? existingGroup.opacity : 1,
        addedLight,
      }
    : createGroupLayer({
        id: targetGroupId,
        name: 'Add Light',
        width: document.width,
        height: document.height,
        parentId: null,
        blendMode: 'pass-through',
        collapsed: true,
        addedLight,
      });

  const children: Layer[] = [];
  const masks: LightMaskPayload[] = [];
  const affectedEffectNodeIds: string[] = [];
  const multiple = normalizedLamps.length > 1;

  for (let i = 0; i < normalizedLamps.length; i += 1) {
    const lamp = normalizedLamps[i]!;
    const effects = buildLampEffects(lamp);
    if (effects.length === 0) continue;
    const alpha8 = alpha8ByLampId.get(lamp.id);
    if (!alpha8) continue;

    const layerId = ids.lampLayerIds[i] ?? createId(isPreview ? 'light-preview-lamp' : 'add-light-lamp');
    const lampLayer: Layer = {
      ...createAdjustmentLayer({
        id: layerId,
        name: multiple ? `Light ${i + 1}` : 'Light',
        width: maskWidth,
        height: maskHeight,
        effects,
        parentId: group.id,
        blendIf: {
          channel: 'gray',
          thisLayer: OPEN_BLEND_IF_RANGE,
          underlying: { blackFull: 0, blackFade: 0, whiteFade: 232, whiteFull: 254 },
        },
      }),
      hasMask: true,
      maskEnabled: true,
    };
    children.push(lampLayer);
    masks.push({ layerId: lampLayer.id, lampId: lamp.id, width: maskWidth, height: maskHeight, alpha8 });
    for (const node of effects) affectedEffectNodeIds.push(node.id);
  }

  let nextLayers: Layer[];
  if (existingGroup) {
    // Only drop the existing group header and its direct lamp adjustment children.
    // Any non-adjustment layers (e.g. a raster layer manually dragged into the group) stay intact.
    const dropIds = new Set<string>([existingGroup.id]);
    for (const candidate of document.layers) {
      if (isReplacedAddedLightChild(candidate, existingGroup.id)) {
        dropIds.add(candidate.id);
      }
    }
    const remapParent = (layer: Layer): Layer => (
      isPreview && layer.parentId === existingGroup.id ? { ...layer, parentId: group.id } : layer
    );
    const insertIndex = document.layers.findIndex((layer) => layer.id === existingGroup.id);
    const before = document.layers.slice(0, insertIndex).filter((layer) => !dropIds.has(layer.id)).map(remapParent);
    const after = document.layers.slice(insertIndex).filter((layer) => !dropIds.has(layer.id)).map(remapParent);
    nextLayers = [...before, group, ...children, ...after];
  } else {
    nextLayers = [...document.layers, group, ...children];
  }

  const after = replaceLayers(document, nextLayers, group.id);
  return {
    after,
    groupId: group.id,
    layerIds: [group.id, ...children.map((layer) => layer.id)],
    affectedEffectNodeIds,
    masks,
    historyLabel: existingGroup ? 'Edit Light' : 'Add Light',
    addedLight,
  };
}

/** Verifies the new lamp masks and Undo retention fit inside the session memory budget before GPU allocation. */
export function admitAddLightKeep(input: Readonly<{
  beforeDocument: Document;
  plan: AddLightPlan;
  retainedOldMaskBytes: number;
  historyBytes: number;
  history?: AdmissionHistoryStacks;
}>): DocumentByteAdmissionVerdict {
  const newMaskBytes = input.plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
  const additionalCommandHistoryBytes = newMaskBytes + Math.max(0, input.retainedOldMaskBytes);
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
