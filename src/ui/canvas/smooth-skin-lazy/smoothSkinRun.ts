import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { ADJUSTMENT_AREA_LIMIT_MESSAGE, MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES } from '@/model/AdjustmentArea';
import { adjustmentAreaBytesTotal, adjustmentAreaFor, documentAdjustmentAreaRecords, rememberAdjustmentArea, type AdjustmentAreaRecord } from '@/model/adjustmentAreaRecords';
import { updateLayer, type Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { findSkin } from './findSkin';
import { enlarge, type SkinPhoto } from './skinArea';
import { SMOOTH_SKIN_COPY as COPY } from './smoothSkinCopy';

/** The size the skin is looked for at, and the most its area is kept at; both along the photo's long side. */
const LOOK_EDGE = 1600, AREA_EDGE = 4096;
/** A blotch is about this share of a face's width. */
const SPOT_SHARE = 1 / 25;

/** The skin, only where the person selected something. Where they selected and no skin is found, what they selected. */
function areaRecord(photo: SkinPhoto, skin: Float32Array | null, document: Document, layer: Layer): AdjustmentAreaRecord | null {
  const own = document.selection?.bounds ? documentSelectionToSource(document.selection, layer) : null;
  const source = layer.sourceSize ?? layer.size;
  const scale = Math.min(1, AREA_EDGE / Math.max(source.w, source.h));
  const width = Math.max(1, Math.round(source.w * scale)), height = Math.max(1, Math.round(source.h * scale));
  const coverage = skin ? enlarge(skin, photo.width, photo.height, width, height) : new Float32Array(width * height).fill(own ? 1 : 0);
  const selected = own && new Float32Array(coverage.length);
  let both = 0;
  if (own && selected) {
    for (let y = 0; y < height; y += 1) {
      const row = Math.min(own.height - 1, Math.floor((y + 0.5) * own.height / height)) * own.width;
      for (let x = 0; x < width; x += 1) selected[y * width + x] = own.data[row + Math.min(own.width - 1, Math.floor((x + 0.5) * own.width / width))]!;
    }
    for (let i = 0; i < coverage.length; i += 1) { coverage[i] = coverage[i]! * selected[i]!; both += coverage[i]!; }
  }
  const selection = createSelectionFromNormalizedMask(width, height, selected && both < 40 ? selected : coverage);
  return selection.bounds ? createSavedSelection({ id: `area-${crypto.randomUUID()}`, name: 'Area', selection, maxBytes: Infinity }) : null;
}

let looking = false;

/** Finds the skin on the photo in hand and puts Smooth Skin on it: one live filter, one step. Says why when it cannot. */
export async function addSmoothSkin(): Promise<void> {
  const port = shopReadyPort();
  const opened = useEditorStore.getState().document;
  if (!port || !opened || looking) return;
  const policy = { subject: { kind: 'document', documentId: opened.id }, ending: { kind: 'timed', delayMs: 5200 }, replaceKey: 'smooth-skin' } as const;
  const say = (message: string, tone: 'info' | 'refused' | 'error') => { port.notify(message, tone, undefined, undefined, tone === 'error' ? undefined : policy); };
  if (activeLayerOf(opened)?.type !== 'raster') { say(COPY.pickPhoto, 'refused'); return; }
  if (port.editIsActive() || hasPendingRasterCommit()) { say(COPY.busy, 'refused'); return; }
  const worn = activeLayerOf(opened)?.effects.filter((effect) => effect.type === 'smooth-skin' && effect.enabled).at(-1);
  // Chosen again, it shows the one that is there; with something selected it is for another place.
  if (worn && !opened.selection?.bounds) { openNewAdjustmentLayer(() => { useEditorStore.getState().selectEffect(worn.id); }); return; }
  looking = true;
  try {
    await awaitPendingFullResolutionUpgrade(opened.id);
    const document = useEditorStore.getState().document;
    const layer = activeLayerOf(document);
    if (document?.id !== opened.id || layer?.type !== 'raster') return;
    const pixels = port.renderer()?.readLayerSampleSrgb(layer, LOOK_EDGE)?.pixels;
    if (!pixels) { say(COPY.failed, 'error'); return; }
    say(COPY.finding, 'info');
    const photo: SkinPhoto = { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) };
    const skin = await findSkin(photo, document);
    // The photo moved on meanwhile: what was found may no longer lie where the skin is.
    if (useEditorStore.getState().document !== document) return;
    const found = areaRecord(photo, skin?.coverage ?? null, document, layer);
    if (!found) { say(COPY.none, 'refused'); return; }
    const record = rememberAdjustmentArea(found);
    const others = documentAdjustmentAreaRecords(document);
    if (others.length && adjustmentAreaBytesTotal([...others, record]) > MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES) { say(ADJUSTMENT_AREA_LIMIT_MESSAGE, 'refused'); return; }
    const node = createNewAdjustmentNode('smooth-skin');
    const source = layer.sourceSize ?? layer.size;
    if (skin) node.params.spotSize = Math.min(200, Math.max(2, Math.round(skin.face * SPOT_SHARE * source.w / photo.width)));
    const placed = { ...node, area: adjustmentAreaFor(record, [record.width, 0, 0, 0, record.height, 0, 0, 0, 1]) };
    const after = updateLayer(document, layer.id, (current) => ({ ...current, effects: [...current.effects, placed] }));
    openNewAdjustmentLayer(() => {
      const { commitDocumentChange, selectEffect } = useEditorStore.getState();
      if (!commitDocumentChange(COPY.history, document, after)) return;
      port.markDirty();
      selectEffect(node.id);
    });
  } catch (error) {
    say(needsConnection(await asLoadFailure(error)) ? COPY.offline : COPY.failed, 'error');
  } finally {
    looking = false;
  }
}
