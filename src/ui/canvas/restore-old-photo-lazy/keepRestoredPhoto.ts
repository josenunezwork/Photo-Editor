import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { boundsOfPatches, layPatches, type Patch } from '@/lib/restoreOldPhoto/patches';
import { keptFrame, restoreLayers, type PixelRepairId, type RepairPicture } from '@/lib/restoreOldPhoto/restoreLayers';
import type { OldPhoto, RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import type { SeenPhoto } from './photoAsSeen';
import { RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';
import { layersInUse } from './restorePreview';

/** Undo keeps only the changed tiles of dust and lines; their layer is laid out from them when it is needed. */
interface KeptPixels { readonly layer: Layer; readonly picture: RepairPicture; readonly bytes: number; readonly lay: () => Uint8Array }

function pixelsOf(layer: Layer, picture: RepairPicture, patches: readonly Patch[] | null, straight: Uint8Array | null): KeptPixels {
  if (!patches) return { layer, picture, bytes: straight!.byteLength, lay: () => straight! };
  return {
    layer, picture, bytes: patches.reduce((sum, { data }) => sum + data.byteLength, 0),
    lay: () => {
      const data = new Uint8Array(picture.columns * picture.rows * 4);
      layPatches({ width: picture.columns, height: picture.rows, data }, patches, picture);
      return data;
    },
  };
}

const drop = (kept: readonly KeptPixels[], bridge: LayerResourceBridge): void => { for (const { layer } of kept) bridge.disposeLayer(layer.id); };

/** All of them or none. */
function installAgain(kept: readonly KeptPixels[], bridge: LayerResourceBridge): void {
  kept.forEach((one, index) => {
    if (bridge.installLayerPixelsChecked?.(one.layer, one.picture.columns, one.picture.rows, one.lay())) return;
    drop(kept.slice(0, index), bridge);
    throw new Error('A repaired layer was not put back.');
  });
}

/** The document with the repairs in a group of their own over the photo, cropped to a print that is laid straight. */
function withRepairs({ document, top }: SeenPhoto, old: OldPhoto, settings: RestoreSettings) {
  const isStraight = old.corners !== null && settings.on.angle, picture = (patches: readonly Patch[]): RepairPicture | null => {
    const bounds = boundsOfPatches(patches);
    return bounds && { ...bounds, columns: bounds.width, rows: bounds.height };
  };
  const pictures: Record<PixelRepairId, RepairPicture | null> = { angle: { x: 0, y: 0, ...old.page, columns: old.page.width, rows: old.page.height }, dust: picture(old.dust), lines: picture(old.lines) };
  const taken = new Set(document.layers.map(({ name }) => name));
  let name: string = COPY.title;
  for (let count = 2; taken.has(name); count += 1) name = `${COPY.title} ${String(count)}`;
  const group = createGroupLayer({ name, width: document.width, height: document.height });
  const repairs = layersInUse(restoreLayers(old, pictures, { width: document.width, height: document.height, parentId: group.id, isStraight }), settings);
  const layers = [...document.layers];
  layers.splice(insertionIndexAboveClippingRun(layers, top.id, null), 0, group, ...repairs.map(({ layer }) => layer));
  const repaired = replaceLayers(document, layers, group.id);
  const plan = isStraight ? planDocumentGeometry(repaired, { kind: 'crop', ...keptFrame(old, true) }) : null;
  const cropped = plan?.kind === 'planned' && planDocumentGeometryResources(plan).beforePlan.length === 0 ? materializeDocumentGeometryPlan(plan, repaired) : null;
  const after = cropped ?? repaired;
  const kept = repairs.flatMap(({ id }, index) => {
    const layer = after.layers.find((one) => one.id === repairs[index]!.layer.id);
    if (!layer || (id !== 'angle' && id !== 'dust' && id !== 'lines')) return [];
    return [pixelsOf(layer, pictures[id]!, id === 'angle' ? null : old[id], old.straight)];
  });
  return { after, group, kept, plan: cropped && plan?.kind === 'planned' ? plan : null, isWhole: plan === null || plan.kind === 'no-op' || cropped !== null };
}

/** Publishes the repairs as one step of History. Returns why it did not. */
export async function keepRestoredPhoto(photo: SeenPhoto, old: OldPhoto, settings: RestoreSettings, signal: AbortSignal, onProgress: (share: number) => void): Promise<string | null> {
  const before: Document = photo.document, { history, resourceBridge: bridge, commitCompletedDocumentResourceCommand } = useEditorStore.getState();
  if (useEditorStore.getState().document !== before || !bridge?.installLayerPixelsCheckedAsync) return COPY.changed;
  const { after, group, kept, plan, isWhole } = withRepairs(photo, old, settings);
  if (!isWhole) return COPY.failed;
  const memoryBytes = kept.reduce((sum, { bytes }) => sum + bytes, 0);
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: before, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after), historyBytes: history.estimatedMemoryBytes, additionalCommandHistoryBytes: memoryBytes, history,
  });
  if (!admission.admitted) return admission.refusal.message;

  const installed: KeptPixels[] = [];
  for (const one of kept) {
    const done = await bridge.installLayerPixelsCheckedAsync(one.layer, one.picture.columns, one.picture.rows, one.lay(), {
      signal, stripRows: 256, onProgress: (share) => onProgress((installed.length + share) / kept.length),
    }).catch(() => false);
    if (done) installed.push(one);
    if (!done || signal.aborted || useEditorStore.getState().document !== before) {
      drop(installed, bridge);
      return signal.aborted ? null : done ? COPY.changed : COPY.failed;
    }
  }
  const live = (): LayerResourceBridge => {
    const { resourceBridge } = useEditorStore.getState();
    if (!resourceBridge) throw new Error('The photo is not ready to be changed.');
    return resourceBridge;
  };
  const publish = () => commitCompletedDocumentResourceCommand(COPY.title, before, after, () => installAgain(kept, live()), () => drop(kept, live()), [], memoryBytes, {
    selectedLayerIdsAfter: [group.id], fitViewportOnAspectChange: plan !== null, fitViewportOnSizeChange: plan !== null,
  });
  if (!(plan ? publishPointMove(plan, publish) : publish())) {
    drop(installed, bridge);
    return COPY.changed;
  }
  shopReadyPort()?.markDirty();
  return null;
}
