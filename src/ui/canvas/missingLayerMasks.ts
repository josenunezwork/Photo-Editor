import type { Compositor } from '@/engine/Compositor';
import { loadRecoveryLayerMasks, loadUnreadRecoveryMasks, type RecoveryMaskAnswer, type StoredTiledSession } from '@/lib/platform/lazySessionRecovery';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { planDocumentGeometry } from '@/lib/document/documentGeometry';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { MISSING_MASK_COPY } from './hooks/projectSaveCopy';

export type LayerMaskStore = Pick<Compositor, 'maskIsGone' | 'reinstallMask' | 'maskGeometryToken'>;

export interface SettledMasks {
  /** The live document, or a copy of it without the masks that are lost or unreadable. */
  readonly document: Document;
  /** No stored mask fits the layer any more. */
  readonly lost: readonly Layer[];
  /** Still stored, but not readable now. Whoever stores `document` must leave the recovery copy of these in place. */
  readonly unreadable: readonly Layer[];
  /** Put back from a checkpoint of an earlier revision, so later painting on the mask may be missing. */
  readonly older: readonly Layer[];
}

/**
 * The one answer to "this layer names a mask the renderer does not hold", for every save and for geometry.
 * A mask in the tab's recovery copy goes back on the canvas if it was captured for the pixels the layer has
 * now. A read or an upload that fails is `unreadable`, never `lost`: only a lost mask may be forgotten. A mask
 * that is paged out, loading, or in a lost context is not missing: the caller's own read of it returns null
 * and refuses.
 */
export async function settleMissingMasks({ document, tabId, masks, isCurrent }: {
  document: Document;
  tabId: string;
  masks: LayerMaskStore;
  isCurrent: () => boolean;
}): Promise<SettledMasks> {
  const missing = document.layers.filter(layer => layer.hasMask && masks.maskIsGone(layer));
  const lost: Layer[] = [], unreadable: Layer[] = [], older: Layer[] = [];
  if (missing.length === 0) return { document, lost, unreadable, older };
  const answers = await loadRecoveryLayerMasks(tabId, document.id, missing).catch(() => null);
  const readable = answers !== null && isCurrent();
  for (const layer of missing) {
    if (!masks.maskIsGone(layer)) continue;
    const answer = answers?.get(layer.id);
    if (readable && (!answer || (answer.geometry !== undefined && answer.geometry !== masks.maskGeometryToken(layer.id)))) lost.push(layer);
    else if (!readable || !answer || !putBack(masks, layer, answer)) unreadable.push(layer);
    else if (answer.documentRevision !== document.revision) older.push(layer);
  }
  return { document: withoutMasks(document, [...lost, ...unreadable]), lost, unreadable, older };
}

function putBack(masks: LayerMaskStore, layer: Layer, answer: RecoveryMaskAnswer): boolean {
  // Without a known geometry the mask may belong to other pixels.
  if (answer.kind !== 'recovered' || answer.geometry === undefined) return false;
  try {
    masks.reinstallMask(layer, answer.mask.width, answer.mask.height, answer.mask.data);
    return true;
  } catch { return false; }
}

/**
 * Plans a crop, resize, flip or turn without the masks that are lost, as the photo is drawn, while the edit still
 * answers for the live document. An unreadable mask stops it: the edit would leave the stored mask at the old
 * geometry, and no later read could fit it.
 */
export function planGeometryOfSettled(
  plan: typeof planDocumentGeometry, settled: SettledMasks, live: Document, operation: Parameters<typeof planDocumentGeometry>[1],
) {
  if (settled.unreadable.length > 0) {
    return { kind: 'unreadable-mask' as const, message: MISSING_MASK_COPY.unreadGeometry(settled.unreadable.map(layer => layer.name)) };
  }
  const planned = plan(settled.document, operation);
  return planned.kind === 'planned' ? { ...planned, expectedDocument: live } : planned;
}

/** The document a restore opens: masks its checkpoint kept by reference are added back when they can be read now. */
export async function settleRestoredMasks(session: StoredTiledSession, document: Document) {
  const pixels = new Map<string, Float32Array>();
  const lost: Layer[] = [], unreadable: Layer[] = [], older: Layer[] = [];
  let layers = document.layers;
  for (const { layerId, pixels: mask, maskEnabled, blendMode, documentRevision } of await loadUnreadRecoveryMasks(session)) {
    const layer = layers.find(candidate => candidate.id === layerId);
    if (!layer || layer.hasMask) continue;
    if (mask === 'missing') lost.push(layer);
    else if (!mask) unreadable.push(layer);
    else {
      pixels.set(layerId, mask.data);
      layers = layers.map(candidate => candidate === layer ? { ...layer, hasMask: true, maskEnabled, blendMode } : candidate);
      if (documentRevision !== document.revision) older.push(layer);
    }
  }
  return { document: layers === document.layers ? document : { ...document, layers }, lost, unreadable, older, pixels };
}

function withoutMasks(document: Document, left: readonly Layer[]): Document {
  if (left.length === 0) return document;
  return {
    ...document,
    layers: document.layers.map(layer => !left.includes(layer) ? layer : {
      ...layer,
      hasMask: false,
      maskEnabled: true,
      // An enabled mask also isolates a pass-through group, so the group would blend differently once it has none.
      ...(layer.type === 'group' && layer.blendMode === 'pass-through' && layer.maskEnabled ? { blendMode: 'normal' as const } : {}),
    }),
  };
}

/** Why a finished save is not the whole photo, or undefined when it is. A save that left a mask out never counts as settled. */
export function savedWithoutMasksReason({ lost, unreadable }: Pick<SettledMasks, 'lost' | 'unreadable'>): string | undefined {
  const reasons = [
    ...(lost.length > 0 ? [MISSING_MASK_COPY.saved(lost.map(layer => layer.name))] : []),
    ...(unreadable.length > 0 ? [MISSING_MASK_COPY.unreadSaved(unreadable.map(layer => layer.name))] : []),
  ];
  return reasons.length > 0 ? reasons.join(' ') : undefined;
}

const told = new Set<string>();

/**
 * Says what happened to the masks that were missing. A lost one is told once per layer when an autosave notices,
 * and once when a save leaves it out. An unreadable one is told only where something was saved or opened
 * without it: autosave keeps trying, so it stays quiet.
 */
export function reportLostMasks({ lost, unreadable, older }: Omit<SettledMasks, 'document'>, moment: 'noticed' | 'saved' | 'restored', showToast: ShowNotification): void {
  const tell = (copy: (names: readonly string[]) => string, layers: readonly Layer[]) => {
    if (layers.length > 0) showToast(copy(layers.map(layer => layer.name)), 'info');
  };
  const moments = moment === 'saved' ? 'saved' : 'noticed';
  const untold = lost.filter(layer => !told.has(`${moments}:${layer.id}`));
  for (const layer of untold) told.add(`${moments}:${layer.id}`);
  tell(MISSING_MASK_COPY[moments], untold);
  tell(MISSING_MASK_COPY.older, older);
  if (moment === 'saved') tell(MISSING_MASK_COPY.unreadSaved, unreadable);
  if (moment === 'restored') tell(MISSING_MASK_COPY.unreadRestored, unreadable);
}
