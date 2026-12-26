/**
 * Non-destructive layer-group planner and byte-admission helper for Add Light.
 * Kept separate from `lightField.ts` so `lightField.worker.ts` never pulls `@/engine/ops/registry`,
 * `@/model/Document`, or `@/model/Layer` into the worker bundle.
 */
import {
  admitPredictedDocumentByteGrowth,
  type AdmissionHistoryStacks,
  type DocumentByteAdmissionVerdict,
} from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { isLightLayer } from '@/lib/shell/addLightState';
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
  createAdjustmentLayer,
  createGroupLayer,
  createId,
  findLayerById,
  type Layer,
} from '@/model/Layer';

import { LIT_TONES, lightEffects } from './lightTones';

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

/** The lights to open again: those whose layer is still in the group, and those at 0%, which have none. */
export function lightsInGroup(document: Pick<Document, 'layers'>, group: Layer): readonly AddedLightLamp[] {
  const lamps = group.addedLight?.lamps ?? [];
  const there = new Set(document.layers.filter((layer) => isLightLayer(layer, group.id)).map((layer) => layer.addedLight?.lamps[0]?.id));
  const left = lamps.filter(({ id, strength }) => strength <= 0 || there.has(id));
  return left.length > 0 ? left : lamps;
}

/** What a person added to a light's layer: every adjustment but the light's own two. */
function addedByPerson(layer: Layer | undefined): AdjustmentNode[] {
  const rest = [...(layer?.effects ?? [])];
  for (const own of ['vibrance', 'curves']) {
    const at = rest.findIndex(({ type }) => type === own);
    if (at >= 0) rest.splice(at, 1);
  }
  return rest;
}

/**
 * Constructs the updated document (with one pass-through Add Light group containing 1..3 masked
 * adjustment layers) and the matching mask payloads.
 *
 * When `existingGroupId` is supplied (reopening an earlier Add Light group), the group keeps its
 * stack position, parent, mask, and id (unless overridden by fresh preview ids), and shows again if
 * it was hidden. Only the lights' own layers are made anew, with what a person changed on them:
 * opacity, blending, a name, further adjustments. Other layers in the group are never touched.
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
  const former = existingGroup ? document.layers.filter((layer) => isLightLayer(layer, existingGroup.id)) : [];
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
    const effects = lightEffects(lamp);
    if (effects.length === 0) continue;
    const alpha8 = alpha8ByLampId.get(lamp.id);
    if (!alpha8) continue;

    const id = ids.lampLayerIds[i] ?? createId(isPreview ? 'light-preview-lamp' : 'add-light-lamp');
    const name = multiple ? `Light ${i + 1}` : 'Light';
    const size = { w: maskWidth, h: maskHeight };
    const before = former.find((layer) => layer.addedLight?.lamps[0]?.id === lamp.id);
    const lampLayer: Layer = {
      ...(before ?? createAdjustmentLayer({ id, name, width: maskWidth, height: maskHeight, effects, blendIf: LIT_TONES })),
      id,
      name: before && !/^Light( \d)?$/.test(before.name) ? before.name : name,
      parentId: group.id,
      effects: [...effects, ...addedByPerson(before)],
      addedLight: createAddedLightContent([lamp]),
      sourceSize: size,
      size,
      offset: { x: 0, y: 0 },
      rotation: 0,
      visible: true,
      hasMask: true,
      maskEnabled: true,
    };
    children.push(lampLayer);
    masks.push({ layerId: lampLayer.id, lampId: lamp.id, width: maskWidth, height: maskHeight, alpha8 });
    for (const node of lampLayer.effects) affectedEffectNodeIds.push(node.id);
  }

  let nextLayers: Layer[];
  if (existingGroup) {
    // Only the group header and the lights' own layers are replaced. What a person put into the group stays.
    const dropIds = new Set<string>([existingGroup, ...former].map((layer) => layer.id));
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

  // What was chosen stays chosen, so the next brush or look works on the photo and not on the light.
  const chosen = nextLayers.some((layer) => layer.id === document.activeLayerId) ? document.activeLayerId : group.id;
  const after = replaceLayers(document, nextLayers, chosen);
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
