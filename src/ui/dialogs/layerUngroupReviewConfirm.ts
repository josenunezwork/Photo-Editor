import { projectLayerUngroup, ungroupSelectionIds } from '@/lib/layer/layerUngroup';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore, commandPublishedForDocument } from '@/state/editorStore';
import { normalizeSelectedLayerIds } from '@/state/layerStateHelpers';
import { LAYER_UNGROUP_COPY as COPY } from '@/ui/dialogs/layerUngroupCopy';
import { useLayerUngroupReviewStore, owner, current, stopWatching, sameIds, notePublished, published, captureOwner, watch, UngroupReview } from '@/ui/dialogs/layerUngroupReviewStore';

function samePostimage(actual: Document, expected: Document): boolean {
  return Object.keys(actual).length === Object.keys(expected).length
    && (Object.keys(actual) as (keyof Document)[]).every((key) => Object.prototype.hasOwnProperty.call(expected, key)
      && (key === 'layers' || key === 'lutAssets' || actual[key] === expected[key]))
    && actual.layers.length === expected.layers.length
    && actual.layers.every((layer, index) => {
      const other = expected.layers[index];
      return other !== undefined && (Object.keys(layer) as (keyof Layer)[]).every((key) => {
        if (!Object.prototype.hasOwnProperty.call(other, key)) return false;
        if (key === 'sourceSize') return layer.sourceSize?.w === other.sourceSize?.w && layer.sourceSize?.h === other.sourceSize?.h;
        if (key === 'blendIf') return layer.blendIf === other.blendIf || (layer.blendIf !== undefined && other.blendIf !== undefined
          && layer.blendIf.channel === other.blendIf.channel && (['thisLayer', 'underlying'] as const).every((band) => (['blackFull', 'blackFade', 'whiteFade', 'whiteFull'] as const).every((stop) => layer.blendIf?.[band][stop] === other.blendIf?.[band][stop])));
        return layer[key] === other[key];
      })
        && Object.keys(layer).length === Object.keys(other).length;
    })
    && Object.keys(actual.lutAssets).length === Object.keys(expected.lutAssets).length
    && Object.entries(actual.lutAssets).every(([key, asset]) => Object.prototype.hasOwnProperty.call(expected.lutAssets, key) && asset === expected.lutAssets[key]);
}
export function confirmLayerUngroupReview(): void {
  const review = useLayerUngroupReviewStore.getState().review, claim = owner, before = useEditorStore.getState();
  if (!review || review.phase !== 'review' || consumedAttempts.has(review)) return;
  if (!claim || !current(claim, before) || !before.document) {
    stopWatching();
    useLayerUngroupReviewStore.setState({ review: { ...review, phase: 'refused', message: COPY.refused } });
    return;
  }
  const projected = projectLayerUngroup(before.document, review.groupId);
  const undoBefore = [...before.history.undoStack], redoBefore = [...before.history.redoStack];
  const prior = new Set([...undoBefore, ...redoBefore]);
  consumedAttempts.add(review);
  stopWatching();
  let threw = false;
  try { before.ungroupLayer(review.groupId); } catch { threw = true; }
  const after = useEditorStore.getState(), document = after.document;
  const newest = after.history.undoStack.at(-1), prefix = after.history.undoStack.slice(0, -1);
  const expectedSelection = normalizeSelectedLayerIds(projected,
    ungroupSelectionIds(before.document, projected, review.groupId, normalizeSelectedLayerIds(before.document, before.selectedLayerIds)));
  const target = projected.layers.find((layer) => layer.id === before.activeEditTarget?.layerId);
  const expectedTarget = target && (before.activeEditTarget?.kind === 'layer' || target.hasMask) ? before.activeEditTarget
    : projected.activeLayerId ? { kind: 'layer', layerId: projected.activeLayerId } : null;
  const applied = projected !== before.document && document !== null && document !== before.document
    && samePostimage(document, projected) && after.documentReplacementEpoch === claim.epoch
    && after.activeLayerId === projected.activeLayerId && sameIds(after.selectedLayerIds, expectedSelection)
    && after.activeEditTarget?.kind === expectedTarget?.kind && after.activeEditTarget?.layerId === expectedTarget?.layerId
    && newest !== undefined && newest.label === 'Ungroup layer' && !prior.has(newest)
    && commandPublishedForDocument(document) === newest && after.history.redoStack.length === 0
    && prefix.length <= undoBefore.length && prefix.every((command, index) => command === undoBefore[undoBefore.length - prefix.length + index]);
  const unchanged = current(claim, after) && after.history === before.history;
  if (useLayerUngroupReviewStore.getState().review !== review) return;
  if (applied && document && newest) notePublished({ document: new WeakRef(document), command: new WeakRef(newest), epoch: claim.epoch });
  const postOwner = captureOwner(after);
  if (postOwner) watch(postOwner);
  useLayerUngroupReviewStore.setState({
    review: {
      ...review, phase: applied ? 'applied' : unchanged ? 'refused' : 'uncertain',
      message: applied ? threw ? COPY.appliedFailure : COPY.applied : unchanged ? COPY.notApplied : COPY.uncertain
    }
  });
}
export function ungroupFocusPublicationIsCurrent(): boolean {
  const state = useEditorStore.getState();
  return published !== null && state.document === published.document.deref()
    && state.documentReplacementEpoch === published.epoch && commandPublishedForDocument(state.document) === published.command.deref()
    && state.history.undoStack.at(-1) === published.command.deref();
}
export const consumedAttempts = new WeakSet<UngroupReview>();
