import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { boundsOfPatches, layPatches, type Patch } from '@/lib/restoreOldPhoto/patches';
import { keptFrame, restoreLayers, type PixelRepairId, type RepairPicture } from '@/lib/restoreOldPhoto/restoreLayers';
import type { OldPhoto, RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';

import { commitWithPixels, dropPixels, freeLayerName, installPixels, noRoomFor, type KeptPixels } from './keptPixels';
import type { SeenPhoto } from './photoAsSeen';
import { RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';
import { layersInUse } from './restorePreview';

/** Undo keeps only the changed tiles of dust and lines; their layer is laid out from them when it is needed. */
function pixelsOf(layer: Layer, picture: RepairPicture, patches: readonly Patch[] | null, straight: Uint8Array | null): KeptPixels {
  const { columns, rows } = picture;
  if (!patches) return { layer, columns, rows, bytes: straight!.byteLength, lay: () => straight! };
  return {
    layer, columns, rows, bytes: patches.reduce((sum, { data }) => sum + data.byteLength, 0),
    lay: () => {
      const data = new Uint8Array(columns * rows * 4);
      layPatches({ width: columns, height: rows, data }, patches, picture);
      return data;
    },
  };
}

const isEditablePhotoLayer = (document: Document, layer: Layer | undefined): layer is Layer => Boolean(
  layer && layer.type === 'raster' && !layer.locked && !layer.text && !layer.vector && !layer.smartObject
  && layerHasVisibleAncestry(document, layer),
);

/** Keep an editable visible photo layer active so follow-up repair tools (Find Specks, Healing) stay ready without selecting the group box. */
function beforeActivePhotoId(document: Document, top: Layer): string | null {
  const current = document.layers.find((layer) => layer.id === document.activeLayerId);
  if (isEditablePhotoLayer(document, current)) return current.id;
  return isEditablePhotoLayer(document, top) ? top.id : null;
}

/** The document with the repairs in a group of their own over the photo, cropped to a print that is laid straight. */
function withRepairs({ document, top }: SeenPhoto, old: OldPhoto, settings: RestoreSettings) {
  const isStraight = old.corners !== null && settings.on.angle, picture = (patches: readonly Patch[]): RepairPicture | null => {
    const bounds = boundsOfPatches(patches);
    return bounds && { ...bounds, columns: bounds.width, rows: bounds.height };
  };
  const pictures: Record<PixelRepairId, RepairPicture | null> = { angle: { x: 0, y: 0, ...old.page, columns: old.page.width, rows: old.page.height }, dust: picture(old.dust), lines: picture(old.lines), faintLines: picture(old.faintLines), torn: picture(old.torn), stains: picture(old.stainRims) };
  const group = createGroupLayer({ name: freeLayerName(document, COPY.title), width: document.width, height: document.height });
  const repairs = layersInUse(restoreLayers(old, pictures, { width: document.width, height: document.height, parentId: group.id, isStraight }), settings);
  if (!repairs.length) return { after: document, group, kept: [], plan: null, isWhole: false };
  const layers = [...document.layers];
  layers.splice(insertionIndexAboveClippingRun(layers, top.id, null), 0, group, ...repairs.map(({ layer }) => layer));
  // When straightened, the new opaque 'angle' layer covers the tilted original, so follow-up repairs must target it.
  const angleLayerId = isStraight ? repairs.find(({ id }) => id === 'angle')?.layer.id ?? null : null;
  const activeAfterId = angleLayerId ?? beforeActivePhotoId(document, top) ?? group.id;
  const repaired = replaceLayers(document, layers, activeAfterId);
  const plan = isStraight ? planDocumentGeometry(repaired, { kind: 'crop', ...keptFrame(old, true) }) : null;
  const cropped = plan?.kind === 'planned' && planDocumentGeometryResources(plan).beforePlan.length === 0 ? materializeDocumentGeometryPlan(plan, repaired) : null;
  const after = cropped ?? repaired;
  const kept = repairs.flatMap(({ id }, index) => {
    const layer = after.layers.find((one) => one.id === repairs[index]!.layer.id);
    if (layer?.type !== 'raster' || (id !== 'angle' && id !== 'dust' && id !== 'lines' && id !== 'faintLines' && id !== 'torn' && id !== 'stains')) return [];
    return [pixelsOf(layer, pictures[id]!, id === 'angle' ? null : id === 'stains' ? old.stainRims : old[id], old.straight)];
  });
  return { after, group, kept, plan: cropped && plan?.kind === 'planned' ? plan : null, isWhole: plan === null || plan.kind === 'no-op' || cropped !== null };
}

/** Publishes the repairs as one step of History. Returns why it did not. */
export async function keepRestoredPhoto(photo: SeenPhoto, old: OldPhoto, settings: RestoreSettings, signal: AbortSignal, onProgress: (share: number) => void): Promise<string | null> {
  const before: Document = photo.document, { resourceBridge: bridge } = useEditorStore.getState();
  if (useEditorStore.getState().document !== before || !bridge?.installLayerPixelsCheckedAsync) return COPY.changed;
  const { after, group, kept, plan, isWhole } = withRepairs(photo, old, settings);
  if (!isWhole) return COPY.failed;
  const refusal = noRoomFor(before, after, kept);
  if (refusal) return refusal;

  const installed: KeptPixels[] = [];
  for (const one of kept) {
    const done = await installPixels(one, bridge, signal, (share) => onProgress((installed.length + share) / kept.length));
    if (done) installed.push(one);
    if (!done || signal.aborted || useEditorStore.getState().document !== before) {
      dropPixels(installed, bridge);
      return signal.aborted ? null : done ? COPY.changed : COPY.failed;
    }
  }
  const publish = () => commitWithPixels(COPY.title, before, after, kept, { selectedLayerIdsAfter: [after.activeLayerId ?? group.id], fitViewportOnAspectChange: plan !== null, fitViewportOnSizeChange: plan !== null });
  if (!(plan ? publishPointMove(plan, publish) : publish())) {
    dropPixels(installed, bridge);
    return COPY.changed;
  }
  shopReadyPort()?.markDirty();
  return null;
}
