import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { reportAutosaveOutcome } from '@/lib/platform/autosaveStatus';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld } from '@/lib/platform/recoveryHold';
import {
  clearRecoverySession, confirmUnchangedRecoveryCheckpoint, keepRecoveryPicture, recoveryCopyIsStored, recoveryCopyIsWhole, saveTiledRecoverySession, type SaveTiledRecoverySessionOptions,
  type TiledRecoverySaveStatus,
} from '@/lib/platform/lazySessionRecovery';
import { storageOutlivesWindow } from '@/lib/platform/storageOutlivesWindow';
import { storedAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { recoveryCopyHoldsDocument, useEditorStore } from '@/state/editorStore';
import { viewportToSave } from '@/state/slices/viewportSlice';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { settleMissingMasks, type LayerMaskStore, type SettledMasks } from './missingLayerMasks';
import { recoveryProjectLinkCopy } from './recoveryProjectLink';

type Pixels = Pick<
  SaveTiledRecoverySessionOptions,
  | 'readLayerPixels'
  | 'readLayerPixelsRegion'
  | 'readLayerDeepPixels'
  | 'readMaskPixels'
  | 'readLayerPixelRevision'
  | 'readLayerDirtyRect'
  | 'readMaskPixelRevision'
  | 'readMaskGeometry'
  | 'transferReadbackBuffers'
> & {
  readonly masks: LayerMaskStore;
  readonly onLostMasks: (settled: SettledMasks) => void;
  readonly onTabSaved?: (tabId: string) => void;
  /** A copy landed, perhaps of a moment before the photo's latest change. */
  readonly onTabStored?: (tabId: string) => void;
  /** Its pixels are stored and its copy is about to land. False when an older session has come back meanwhile: that one would replace it. */
  readonly beforeLanding?: (document: Document) => boolean;
  /** Said after every try, whether or not it came as far as `beforeLanding`. */
  readonly afterLanding?: (landed: boolean) => void;
  /** The tab's photo as a small stored picture; asked for once its pixels are safely written. */
  readonly takePicture?: (tab: DocumentTabSession, document: Document) => Promise<string | null>;
  /** True once a person goes to another photo, who then waits for the renderer: the write lets it go after the layer it reads, and goes on later. */
  readonly mustGiveWay?: () => boolean;
  /** A person is drawing on it: its pixels are not those of the document, and a stroke taken back would stay in the copy. */
  readonly isBeingEdited?: (tabId: string) => boolean;
  /** Waits until the renderer is free and the photo's pixels are in it. Nobody else moves them until `releaseDocument`, called once they are read. */
  prepareDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
  releaseDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
};

const rendererMarks = new WeakMap<object, string>();
let renderers = 0;

/** A renderer made after a lost display counts its pixel states from the start again, so each state is named with its renderer. */
function rendererMark(compositor: Compositor): string {
  const mark = rendererMarks.get(compositor) ?? `${renderers += 1}/`;
  rendererMarks.set(compositor, mark);
  return mark;
}

/** How a checkpoint reads one renderer. */
export function checkpointPixels(compositor: Compositor): Omit<Pixels, 'onLostMasks'> {
  const mark = rendererMark(compositor), marked = (state: string | null) => state === null ? null : mark + state;
  return {
    readLayerPixels: layer => compositor.readLayerPixelsSrgbAsync(layer),
    readLayerPixelsRegion: (layer, rect) => compositor.readLayerRegionPixelsSrgbAsync(layer, rect),
    ...(compositor.caps?.colorBufferFloat ? { readLayerDeepPixels: async (layer, rect) => {
      const half = await compositor.readLayerHalfPixelsAsync(layer, rect);
      return half && { width: half.width * 2, height: half.height, data: new Uint8Array(half.data.buffer, half.data.byteOffset, half.data.byteLength) };
    } } satisfies Pick<Pixels, 'readLayerDeepPixels'> : {}),
    readMaskPixels: layer => compositor.readMaskPixelsSrgbAsync(layer),
    readLayerPixelRevision: layer => marked(compositor.getLayerPixelRevisionToken(layer.id)),
    readLayerDirtyRect: (layer, previousRevision) => previousRevision.startsWith(mark) ? compositor.getLayerDirtyRectSince(layer.id, previousRevision.slice(mark.length)) : null,
    readMaskPixelRevision: layer => marked(compositor.getMaskPixelRevisionToken(layer.id)),
    readMaskGeometry: layer => compositor.maskGeometryToken(layer.id),
    masks: compositor,
    transferReadbackBuffers: true,
  };
}

type ReadSession = (id: string) => DocumentTabSession['session'];

const savedSelectionsOf = (document: Document) => useEditorStore.getState().savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;

/** All that a copy of this photo holds. Every link change replaces the entry, so each part can be compared by identity. */
export const copiedState = (document: Document): readonly unknown[] => [document, savedSelectionsOf(document), getProjectDocumentLink(document.id)];

/** Whether a copy on this device, or a save, holds this photo as it is now. */
export const copyHoldsPhoto = (tabId: string, document: Document): boolean => recoveryCopyIsStored(tabId, document,
  (captured) => recoveryCopyHoldsDocument(document, captured), savedSelectionsOf(document), recoveryProjectLinkCopy(getProjectDocumentLink(document.id)));

/** Whether this photo comes back whole when the page is left now. A copy that may go with the window, or holds less than the photo, does not count. */
export const photoComesBack = (tabId: string, document: Document): boolean =>
  storageOutlivesWindow() && copyHoldsPhoto(tabId, document) && recoveryCopyIsWhole(tabId);

/** The renderer holds no whole photo just now. Nothing failed: the copy is written once it does. */
export class RecoveryCopyWaits extends Error {}

/** Every try reads at least one more layer, so this is far more than any photo needs. */
const MOST_TRIES = 200;

function isQuotaError(error: unknown): boolean {
  return isQuotaExceededError(error) || (error instanceof Error && isQuotaExceededError(error.cause));
}

/** A tab is protected only while its document, saved selections and project link still match the stored write. */
async function writeTab(tab: DocumentTabSession, readSession: ReadSession, { afterLanding, beforeLanding, isBeingEdited, masks, mustGiveWay, onLostMasks, onTabSaved: _onTabSaved, onTabStored, takePicture, ...pixels }: Pixels) {
  const session = tab.session;
  // Project Keep can expose a tentative document while its Library write is pending.
  if (useEditorStore.getState().automationDocumentIsolationActive) return { tab, saved: false, current: () => false };
  // A held tab counts as saved, but its file may be about to lose its contents.
  if (!session?.document || !(session.dirty || recoveryCopyIsHeld(tab.id))) {
    void clearRecoverySession(tab.id);
    return { tab, saved: false, current: () => !readSession(tab.id)?.dirty };
  }
  const document = session.document;
  const selections = () => savedSelectionsOf(document);
  const savedSelections = selections();
  // Every link change replaces the entry, so identity tells whether the stored copy is still the live link.
  const link = getProjectDocumentLink(document.id);
  const current = () => {
    const latest = readSession(tab.id);
    return !useEditorStore.getState().automationDocumentIsolationActive
      && (latest?.dirty === true || recoveryCopyIsHeld(tab.id)) && latest?.document === document && selections() === savedSelections
      && getProjectDocumentLink(document.id) === link;
  };
  const projectLink = recoveryProjectLinkCopy(link);
  const settled = (status: TiledRecoverySaveStatus) => {
    if (status === 'saved' || status === 'unchanged') onTabStored?.(tab.id);
    if (status === 'superseded' && !readSession(tab.id)?.dirty) void clearRecoverySession(tab.id);
    return { tab, saved: status === 'saved' || status === 'unchanged', current };
  };
  // The copy may be of a moment ago, but never of a photo that is saved, closed or linked elsewhere by now.
  const isStillWanted = () => !useEditorStore.getState().automationDocumentIsolationActive
    && (readSession(tab.id)?.dirty === true || recoveryCopyIsHeld(tab.id)) && getProjectDocumentLink(document.id) === link;
  // A background tab whose stored copy already holds this document is not paged back in just to learn that.
  const held = await confirmUnchangedRecoveryCheckpoint({ document, savedSelections, isCurrent: current, tabId: tab.id, projectLink });
  if (held) return settled(held.status);
  const { prepareDocument, releaseDocument, ...reads } = pixels;
  for (let tries = 0; ; tries += 1) {
    let gaveWay = false, landed = false;
    let release = null as Promise<void> | null;
    // A failed resource release remains charged to the next visit.
    const letGo = () => (release ??= Promise.resolve(releaseDocument?.(document)).catch(() => undefined));
    try {
      await prepareDocument?.(document);
      const stored = await settleMissingMasks({ document, tabId: tab.id, masks, isCurrent: current });
      if (current()) onLostMasks(stored);
      const result = await saveTiledRecoverySession({
        document, storedDocument: stored.document, unreadMaskLayers: stored.unreadable, savedSelections, isCurrent: () => current() && !isBeingEdited?.(tab.id), isStillWanted, tabId: tab.id,
        mayReadNextLayer: () => !(gaveWay ||= mustGiveWay?.() === true), onPixelsRead: () => { void letGo(); }, mayLand: () => beforeLanding?.(document) ?? true,
        viewport: viewportToSave(session), projectLink, ...storedAdjustmentAreas(stored.document), ...reads,
      });
      landed = result.status === 'saved' || result.status === 'unchanged';
      if (result.status === 'superseded' && gaveWay && current() && tries < MOST_TRIES) continue;
      // Not waited for: the copy is whole without it.
      if (result.status === 'saved') void takePicture?.(tab, document).then(picture => picture && current() ? keepRecoveryPicture(tab.id, document, picture) : undefined).catch(() => undefined);
      return settled(result.status);
    } catch (error) {
      if (current() && !(error instanceof RecoveryCopyWaits)) reportAutosaveOutcome(tab.id, isQuotaError(error) ? 'quota' : 'failed', document.name);
      return { tab, saved: false, current };
    } finally { afterLanding?.(landed); await letGo(); }
  }
}

/** Writes the copies of all open photos, or of `tabIds` in that order. */
export async function writeRecoveryCheckpointTabs(readTabs: () => readonly DocumentTabSession[], readSession: ReadSession, pixels: Pixels, tabIds?: readonly string[]): Promise<RecoveryCheckpointResult> {
  const results = [];
  for (const id of tabIds ?? readTabs().map((tab) => tab.id)) {
    const tab = readTabs().find((open) => open.id === id);
    if (tab) results.push(await writeTab(tab, readSession, pixels));
  }
  const failed: string[] = [];
  let saved = 0;
  for (const tab of readTabs()) {
    if (!tab.session?.dirty || (tabIds && !tabIds.includes(tab.id))) continue;
    const result = results.find((entry) => entry.tab.id === tab.id);
    if (result?.saved && result.current()) {
      saved += 1;
      // 'unchanged' also confirms the tab is held: its own stored copy matches, or a save covers it.
      pixels.onTabSaved?.(tab.id);
    } else failed.push(tab.title);
  }
  return { ok: failed.length === 0, saved, failed };
}
