import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { SmoothSkinSettings } from '@/lib/shell/smoothSkinRequest';
import { ADJUSTMENT_AREA_LIMIT_MESSAGE, MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES } from '@/model/AdjustmentArea';
import { adjustmentAreaBytesTotal, adjustmentAreaFor, documentAdjustmentAreaRecords, rememberAdjustmentArea, type AdjustmentAreaRecord } from '@/model/adjustmentAreaRecords';
import { updateLayer, type Document } from '@/model/Document';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { findSkin, type FoundSkin } from './findSkin';
import { enlarge, type SkinPhoto } from './skinArea';
import { SMOOTH_SKIN_COPY as COPY } from './smoothSkinCopy';

/** The size the skin is looked for at, and the most its area is kept at; both along the photo's long side. */
const LOOK_EDGE = 1600, AREA_EDGE = 4096;
/** The notice that it looks goes after this at the latest, should the look never end. */
const LONGEST_LOOK_MS = 60_000;
/** A blotch is about this share of a face's width. */
const SPOT_SHARE = 1 / 25;

function areaSizeFor(layer: Layer): { readonly width: number; readonly height: number } {
  const source = layer.sourceSize ?? layer.size;
  const scale = Math.min(1, AREA_EDGE / Math.max(source.w, source.h));
  return { width: Math.max(1, Math.round(source.w * scale)), height: Math.max(1, Math.round(source.h * scale)) };
}

/** The skin, only where the person selected something. Where they selected and no skin is found, what they selected. */
function areaRecord(photo: SkinPhoto, skin: FoundSkin | null, document: Document, layer: Layer): AdjustmentAreaRecord | null {
  const own = document.selection?.bounds ? documentSelectionToSource(document.selection, layer) : null;
  const { width, height } = areaSizeFor(layer);
  const preScaled = Boolean(skin && skin.width === width && skin.height === height);
  const coverage = skin
    ? (preScaled ? skin.coverage : enlarge(skin.coverage, skin.width ?? photo.width, skin.height ?? photo.height, width, height))
    : new Float32Array(width * height).fill(own ? 1 : 0);
  const selected = own && new Float32Array(coverage.length);
  let both = 0;
  if (own && selected) {
    for (let y = 0; y < height; y += 1) {
      const row = Math.min(own.height - 1, Math.floor((y + 0.5) * own.height / height)) * own.width;
      for (let x = 0; x < width; x += 1) selected[y * width + x] = own.data[row + Math.min(own.width - 1, Math.floor((x + 0.5) * own.width / width))]!;
    }
    for (let i = 0; i < coverage.length; i += 1) { coverage[i] = coverage[i]! * selected[i]!; both += coverage[i]!; }
  }
  const selection = createSelectionFromNormalizedMask(width, height, selected && both < 40 ? selected : coverage, 0);
  return selection.bounds ? createSavedSelection({ id: `area-${crypto.randomUUID()}`, name: 'Area', selection, maxBytes: Infinity }) : null;
}

const samePixels = (a: SkinPhoto, b: SkinPhoto): boolean =>
  a === b || (a.width === b.width && a.height === b.height && a.data.every((value, index) => value === b.data[index]));

/** The photos being looked at. They share one model, so each look waits for the one before. */
const looking = new Map<string, AbortController>();
let lastLook: Promise<unknown> = Promise.resolve();

/** Finds the skin on the photo in hand and puts Smooth Skin on it: one live filter, one step. Says why when it cannot. */
export async function addSmoothSkin(settings?: SmoothSkinSettings): Promise<void> {
  const port = shopReadyPort();
  const opened = useEditorStore.getState().document;
  const chosen = activeLayerOf(opened);
  if (!port || !opened || looking.has(opened.id)) return;
  const policy = { subject: { kind: 'document', documentId: opened.id }, ending: { kind: 'timed', delayMs: 5200 }, replaceKey: 'smooth-skin' } as const;
  // Up while it looks, however long: the step it adds ends it, or the notice that says why there is none takes its place.
  const looksPolicy = { ...policy, ending: { kind: 'timed', delayMs: LONGEST_LOOK_MS }, untilNextEdit: true } as const;
  const say = (message: string, tone: 'info' | 'refused' | 'error', action?: { label: string; run: () => void }) => {
    // A notice about this photo is not shown over another one.
    const isHere = useEditorStore.getState().document?.id === opened.id;
    port.notify(message, tone, action, undefined, !isHere ? undefined : message === COPY.finding ? looksPolicy
      : tone === 'error' ? { ...operationNotificationPolicy(opened.id, tone), replaceKey: policy.replaceKey } : policy);
  };
  const isBusy = () => {
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    return port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine);
  };
  /** The photo as it is now; null when it has gone. */
  const inHand = () => {
    const { document } = useEditorStore.getState();
    const layer = document?.id === opened.id ? findLayerById(document.layers, chosen!.id) : null;
    return document && layer?.type === 'raster' ? { document, layer } : null;
  };
  const read = (layer: Layer): SkinPhoto | null => {
    const pixels = port.renderer()?.readLayerSampleSrgb(layer, LOOK_EDGE)?.pixels;
    return pixels ? { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) } : null;
  };
  if (chosen?.type !== 'raster') { say(COPY.pickPhoto, 'refused'); return; }
  if (isBusy()) { say(COPY.busy, 'refused'); return; }
  const worn = chosen.effects.filter((effect) => effect.type === 'smooth-skin' && effect.enabled).at(-1);
  // Chosen again, it shows the one that is there; with something selected it is for another place.
  if (worn && !opened.selection?.bounds) { openNewAdjustmentLayer(() => { useEditorStore.getState().selectEffect(worn.id); }); return; }
  const controller = new AbortController();
  looking.set(opened.id, controller);
  const release = () => { if (looking.get(opened.id) === controller) looking.delete(opened.id); };
  let resolveAborted!: (value: null) => void;
  const aborted = new Promise<null>((resolve) => { resolveAborted = resolve; });
  const onAbort = () => { release(); resolveAborted(null); };
  controller.signal.addEventListener('abort', onAbort, { once: true });
  try {
    await Promise.race([awaitPendingFullResolutionUpgrade(opened.id), aborted]);
    if (controller.signal.aborted) return;
    const asked = inHand();
    if (!asked) { say(COPY.moved, 'refused'); return; }
    const photo = read(asked.layer);
    if (!photo) { say(COPY.failed, 'error'); return; }
    say(COPY.finding, 'info', { label: COPY.cancel, run: () => controller.abort() });
    const areaSize = areaSizeFor(asked.layer);
    const look = lastLook.then(() => (controller.signal.aborted ? null : findSkin(photo, asked.document, controller.signal, areaSize)));
    lastLook = look.catch(() => null);
    const skin = await Promise.race([look, aborted]);
    if (controller.signal.aborted) return;
    const now = inHand();
    // A selection made, a layer moved, an adjustment added meanwhile: the skin lies where it was found, and the step goes
    // on with the photo as it is. Only other pixels would make it wrong.
    const after = now && now.document !== asked.document ? read(now.layer) : photo;
    if (!now || isBusy() || !after || !samePixels(photo, after)) { say(COPY.moved, 'refused'); return; }
    const { document, layer } = now;
    const found = areaRecord(photo, skin, document, layer);
    if (!found) { say(COPY.none, 'refused'); return; }
    const record = rememberAdjustmentArea(found);
    const others = documentAdjustmentAreaRecords(document);
    if (others.length && adjustmentAreaBytesTotal([...others, record]) > MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES) { say(ADJUSTMENT_AREA_LIMIT_MESSAGE, 'refused'); return; }
    const node = createNewAdjustmentNode('smooth-skin');
    const source = layer.sourceSize ?? layer.size;
    if (skin) node.params.spotSize = Math.min(200, Math.max(2, Math.round(skin.face * SPOT_SHARE * source.w / photo.width)));
    if (settings) { node.params.amount = settings.amount; node.opacity = settings.opacity; }
    const placed = { ...node, area: adjustmentAreaFor(record, [record.width, 0, 0, 0, record.height, 0, 0, 0, 1]) };
    const edited = updateLayer(document, layer.id, (current) => ({ ...current, effects: [...current.effects, placed] }));
    openNewAdjustmentLayer(() => {
      const { commitDocumentChange, selectEffect } = useEditorStore.getState();
      if (!commitDocumentChange(COPY.history, document, edited)) { say(COPY.moved, 'refused'); return; }
      port.markDirty();
      if (document.activeLayerId === layer.id) selectEffect(node.id);
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    say(needsConnection(await asLoadFailure(error)) ? COPY.offline : COPY.failed, 'error');
  } finally {
    controller.signal.removeEventListener('abort', onAbort);
    release();
  }
}
