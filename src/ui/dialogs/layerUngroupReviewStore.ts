import { create } from 'zustand';

import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { layerUngroupLockedReason, projectLayerUngroup } from '@/lib/layer/layerUngroup';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { blendModeOptionGroupsForLayerType } from '@/lib/shell/blendModeOptions';
import { percentText } from '@/lib/shell/copyFormat';
import { useEditorStore, type ActiveEditTarget } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { LAYER_UNGROUP_COPY as COPY } from './layerUngroupCopy';

type Context = Pick<ReturnType<typeof useEditorStore.getState>, 'document' | 'documentReplacementEpoch' | 'activeLayerId' | 'activeEditTarget' | 'selectedLayerIds' | 'history'>;
interface Owner {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly revision: number;
  readonly epoch: number;
  readonly activeLayerId: string | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly selectedLayerIds: readonly string[];
}
export interface UngroupOrigin {
  readonly panel: WeakRef<HTMLElement>;
  readonly filters: WeakRef<HTMLButtonElement>;
  readonly query: string | null;
  readonly color: string | null;
  readonly filterKey: string | null;
}
interface Impact {
  readonly path: string;
  readonly destination: string;
  readonly children: readonly string[];
  readonly descendants: number;
  readonly settings: readonly string[];
  readonly outside: readonly string[];
  readonly inside: readonly string[];
}
export interface UngroupReview {
  readonly groupId: string;
  readonly impact: Impact;
  readonly origin: UngroupOrigin | null;
  readonly phase: 'review' | 'refused' | 'uncertain' | 'applied';
  readonly message: string | null;
}
export let owner: Owner | null = null;
let unsubscribe: (() => void) | null = null;
export let published: Readonly<{ document: WeakRef<Document>; command: WeakRef<Command>; epoch: number }> | null = null;
export function notePublished(next: NonNullable<typeof published>): void { published = next; }
export const useLayerUngroupReviewStore = create<{ review: UngroupReview | null }>(() => ({ review: null }));

export function captureOwner(state: Context): Owner | null {
  return state.document ? { document: new WeakRef(state.document), history: new WeakRef(state.history), revision: state.document.revision,
    epoch: state.documentReplacementEpoch, activeLayerId: state.activeLayerId,
    activeEditTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null, selectedLayerIds: [...state.selectedLayerIds] } : null;
}
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
export function current(claim: Owner, state: Context): boolean {
  const document = claim.document.deref();
  return document !== undefined && state.document === document && document.revision === claim.revision && state.history === claim.history.deref()
    && state.documentReplacementEpoch === claim.epoch && state.activeLayerId === claim.activeLayerId
    && state.activeEditTarget?.kind === claim.activeEditTarget?.kind && state.activeEditTarget?.layerId === claim.activeEditTarget?.layerId
    && sameIds(state.selectedLayerIds, claim.selectedLayerIds);
}
export function stopWatching(): void {
  owner = null;
  const stop = unsubscribe;
  unsubscribe = null;
  stop?.();
}
export function closeLayerUngroupReview(): void {
  stopWatching();
  published = null;
  useLayerUngroupReviewStore.setState({ review: null });
}
export function watch(claim: Owner): void {
  owner = claim;
  unsubscribe = useEditorStore.subscribe((state) => {
    if (owner !== claim || current(claim, state)) return;
    const review = useLayerUngroupReviewStore.getState().review;
    stopWatching();
    published = null;
    if (review) {
      const terminal = review.phase === 'applied' || review.phase === 'uncertain';
      useLayerUngroupReviewStore.setState({ review: { ...review, phase: terminal ? 'uncertain' : 'refused', message: terminal ? COPY.departed : COPY.refused } });
    }
  });
}
function pathFor(document: Document, layer: Layer): string {
  const parts: string[] = [], seen = new Set<string>();
  let cursor: Layer | undefined = layer;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const siblings = document.layers.filter((entry) => entry.parentId === cursor?.parentId);
    parts.unshift(COPY.pathPart(cursor.name, siblings.length - siblings.findIndex((entry) => entry.id === cursor?.id)));
    cursor = document.layers.find((entry) => entry.id === cursor?.parentId);
  }
  return COPY.path(parts);
}
// Matches LayerTransformFields.normalizedDegrees; inlined so this boot-chunk store does not pull a React component into entry/boot.
function normalizedDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const turned = ((degrees % 360) + 360) % 360;
  const value = turned > 180 ? turned - 360 : turned;
  return Math.abs(value) < 1e-9 ? 0 : value;
}
function impactFor(document: Document, group: Layer): Impact {
  const projected = projectLayerUngroup(document, group.id);
  const children = new Set(document.layers.filter((layer) => layer.parentId === group.id).map((layer) => layer.id));
  const descendants = getLayerAndDescendantIds(document, group.id);
  const settings: string[] = [];
  if (group.hasMask) settings.push(COPY.mask + ' — ' + (group.maskEnabled ? COPY.enabled : COPY.disabled));
  group.effects.forEach((effect) => settings.push(COPY.effect(hasOp(effect.type) ? getOpDefinition(effect.type).label : effect.type, effect.enabled)));
  group.styles.forEach((style) => settings.push(COPY.effect(LAYER_STYLE_LABELS[style.type] ?? style.type, style.enabled)));
  if (group.opacity !== 1) settings.push(COPY.opacity + ': ' + percentText(group.opacity));
  if (group.blendMode !== 'pass-through') settings.push(COPY.blend + ': ' + (blendModeOptionGroupsForLayerType('group').flatMap((entry) => entry.options).find((entry) => entry.value === group.blendMode)?.label ?? group.blendMode));
  if (!group.visible) settings.push(COPY.visibility + ': ' + COPY.hidden);
  if (group.offset.x !== 0 || group.offset.y !== 0 || group.rotation !== 0 || group.size.w !== document.width || group.size.h !== document.height) {
    settings.push(COPY.transformValue(group.offset.x, group.offset.y, group.size.w, group.size.h, normalizedDegrees(group.rotation * 180 / Math.PI)));
  }
  if (!isDefaultBlendIf(group.blendIf)) settings.push(COPY.blendIf);
  if (group.clipToBelow) settings.push(COPY.clipping + ': ' + COPY.on);
  const inside: string[] = [], outside: string[] = [];
  projected.layers.forEach((layer) => {
    const before = document.layers.find((entry) => entry.id === layer.id);
    if (!before) return;
    const changes: string[] = [];
    if (before.clipToBelow !== layer.clipToBelow) changes.push(COPY.change(pathFor(document, before), COPY.clipping + ' ' + (before.clipToBelow ? COPY.on : COPY.off), COPY.clipping + ' ' + (layer.clipToBelow ? COPY.on : COPY.off)));
    if (before.adjustmentScope !== layer.adjustmentScope) changes.push(COPY.change(pathFor(document, before), COPY.scope(before.adjustmentScope), COPY.scope(layer.adjustmentScope)));
    const oldBase = clippingBaseForLayer(document.layers, before.id), newBase = clippingBaseForLayer(projected.layers, layer.id);
    if (oldBase?.id !== newBase?.id) changes.push(COPY.clippingBase + ' — ' + COPY.change(pathFor(document, before),
      oldBase ? pathFor(document, oldBase) : COPY.noClippingBase, newBase ? pathFor(projected, newBase) : COPY.noClippingBase));
    (descendants.has(layer.id) ? inside : outside).push(...changes);
  });
  const parent = document.layers.find((layer) => layer.id === group.parentId);
  return { path: pathFor(document, group), destination: parent ? pathFor(document, parent) : COPY.root,
    children: [...projected.layers].reverse().filter((layer) => children.has(layer.id)).map((layer) => pathFor(projected, layer)),
    descendants: descendants.size - 1, settings, inside, outside };
}
export function requestLayerUngroupReview(groupId: string, origin: UngroupOrigin | null = null): void {
  const state = useEditorStore.getState(), document = state.document;
  const group = document?.layers.find((layer) => layer.id === groupId);
  if (!document || group?.type !== 'group' || layerUngroupLockedReason(document, group)) {
    const review = useLayerUngroupReviewStore.getState().review;
    if (review?.phase === 'refused' && review.groupId === groupId) useLayerUngroupReviewStore.setState({ review: { ...review, message: COPY.unavailable } });
    return;
  }
  closeLayerUngroupReview();
  if (useLayerUngroupReviewStore.getState().review !== null) return;
  const claim = captureOwner(state);
  if (!claim || !current(claim, useEditorStore.getState())) return;
  const impact = impactFor(document, group);
  watch(claim);
  useLayerUngroupReviewStore.setState({ review: { groupId, impact, origin, phase: 'review', message: null } });
}

