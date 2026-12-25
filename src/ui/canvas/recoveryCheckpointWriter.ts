import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { reportAutosaveOutcome } from '@/lib/platform/autosaveStatus';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld } from '@/lib/platform/recoveryHold';
import {
  clearRecoverySession, confirmUnchangedRecoveryCheckpoint, keepRecoveryPicture, saveTiledRecoverySession, type SaveTiledRecoverySessionOptions,
  type TiledRecoverySaveStatus,
} from '@/lib/platform/lazySessionRecovery';
import { storedAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';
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
  /** The tab's photo as a small stored picture; asked for once its pixels are safely written. */
  readonly takePicture?: (tab: DocumentTabSession, document: Document) => Promise<string | null>;
  /** True once a person goes to another photo, who then waits for what this write holds: it stops, and the next autosave repeats it. */
  readonly mustGiveWay?: () => boolean;
  prepareDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
  releaseDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
};

/** How a checkpoint reads one renderer. */
export function checkpointPixels(compositor: Compositor): Omit<Pixels, 'onLostMasks'> {
  return {
    readLayerPixels: layer => compositor.readLayerPixelsSrgbAsync(layer),
    readLayerPixelsRegion: (layer, rect) => compositor.readLayerRegionPixelsSrgbAsync(layer, rect),
    ...(compositor.caps?.colorBufferFloat ? { readLayerDeepPixels: async (layer, rect) => {
      const half = await compositor.readLayerHalfPixelsAsync(layer, rect);
      return half && { width: half.width * 2, height: half.height, data: new Uint8Array(half.data.buffer, half.data.byteOffset, half.data.byteLength) };
    } } satisfies Pick<Pixels, 'readLayerDeepPixels'> : {}),
    readMaskPixels: layer => compositor.readMaskPixelsSrgbAsync(layer),
    readLayerPixelRevision: layer => compositor.getLayerPixelRevisionToken(layer.id),
    readLayerDirtyRect: (layer, previousRevision) => compositor.getLayerDirtyRectSince(layer.id, previousRevision),
    readMaskPixelRevision: layer => compositor.getMaskPixelRevisionToken(layer.id),
    readMaskGeometry: layer => compositor.maskGeometryToken(layer.id),
    masks: compositor,
    transferReadbackBuffers: true,
  };
}

type ReadSession = (id: string) => DocumentTabSession['session'];

const TAB_TRANSITION_WAIT_MESSAGE = 'Recovery waits for the photo change.';

function isTabTransitionWaitError(error: unknown): boolean {
  return error instanceof Error && error.message === TAB_TRANSITION_WAIT_MESSAGE;
}

function isQuotaError(error: unknown): boolean {
  return isQuotaExceededError(error) || (error instanceof Error && isQuotaExceededError(error.cause));
}

/** A tab is protected only while its document, saved selections and project link still match the stored write. */
async function writeTab(tab: DocumentTabSession, readSession: ReadSession, { masks, mustGiveWay, onLostMasks, onTabSaved: _onTabSaved, takePicture, ...pixels }: Pixels) {
  const session = tab.session;
  // Project Keep can expose a tentative document while its Library write is pending.
  if (useEditorStore.getState().automationDocumentIsolationActive) return { tab, saved: false, current: () => false };
  // A held tab counts as saved, but its file may be about to lose its contents.
  if (!session?.document || !(session.dirty || recoveryCopyIsHeld(tab.id))) {
    void clearRecoverySession(tab.id);
    return { tab, saved: false, current: () => !readSession(tab.id)?.dirty };
  }
  const document = session.document;
  const selections = () => useEditorStore.getState().savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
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
    if (status === 'superseded' && !readSession(tab.id)?.dirty) void clearRecoverySession(tab.id);
    return { tab, saved: status === 'saved' || status === 'unchanged', current };
  };
  let gaveWay = false;
  const goesOn = () => {
    gaveWay ||= mustGiveWay?.() === true;
    return !gaveWay && current();
  };
  // A background tab whose stored copy already holds this document is not paged back in just to learn that.
  const held = await confirmUnchangedRecoveryCheckpoint({ document, savedSelections, isCurrent: current, tabId: tab.id, projectLink });
  if (held) return settled(held.status);
  try {
    await pixels.prepareDocument?.(document);
    const stored = await settleMissingMasks({ document, tabId: tab.id, masks, isCurrent: current });
    if (current()) onLostMasks(stored);
    const result = await saveTiledRecoverySession({
      document, storedDocument: stored.document, unreadMaskLayers: stored.unreadable, savedSelections, isCurrent: goesOn, tabId: tab.id, viewport: viewportToSave(session),
      projectLink, ...storedAdjustmentAreas(stored.document), ...pixels,
    });
    // Not waited for: the copy is whole without it.
    if (result.status === 'saved') void takePicture?.(tab, document).then(picture => picture && current() ? keepRecoveryPicture(tab.id, document, picture) : undefined).catch(() => undefined);
    return settled(result.status);
  } catch (error) {
    // CanvasView throws TAB_TRANSITION_WAIT_MESSAGE when a photo switch is mid-flight; that transient wait
    // retries after the switch and must not mark the tab unprotected.
    if (current() && !isTabTransitionWaitError(error)) {
      reportAutosaveOutcome(tab.id, isQuotaError(error) ? 'quota' : 'failed', document.name);
    }
    return { tab, saved: false, current };
  } finally {
    try { await pixels.releaseDocument?.(document); } catch { /* A failed resource release remains charged to the next visit. */ }
  }
}

export async function writeRecoveryCheckpointTabs(readTabs: () => readonly DocumentTabSession[], readSession: ReadSession, pixels: Pixels): Promise<RecoveryCheckpointResult> {
  const results = [];
  for (const tab of readTabs()) results.push(await writeTab(tab, readSession, pixels));
  const failed: string[] = [];
  let saved = 0;
  for (const tab of readTabs()) {
    if (!tab.session?.dirty) continue;
    const result = results.find((entry) => entry.tab.id === tab.id);
    if (result?.saved && result.current()) {
      saved += 1;
      // 'unchanged' also confirms the tab is held: its own stored copy matches, or a save covers it.
      pixels.onTabSaved?.(tab.id);
    } else failed.push(tab.title);
  }
  return { ok: failed.length === 0, saved, failed };
}
