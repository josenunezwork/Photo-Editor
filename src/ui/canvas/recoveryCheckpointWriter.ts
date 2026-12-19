import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { clearRecoverySession, saveTiledRecoverySession, type SaveTiledRecoverySessionOptions } from '@/lib/platform/sessionRecovery';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { settleMissingMasks, type LayerMaskStore, type SettledMasks } from './missingLayerMasks';
import { recoveryProjectLinkCopy } from './recoveryProjectLink';

type Pixels = Pick<
  SaveTiledRecoverySessionOptions,
  | 'readLayerPixels'
  | 'readLayerPixelsRegion'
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
  prepareDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
  releaseDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
};

/** How a checkpoint reads one renderer. */
export function checkpointPixels(compositor: Compositor): Omit<Pixels, 'onLostMasks'> {
  return {
    readLayerPixels: layer => compositor.readLayerPixelsSrgbAsync(layer),
    readLayerPixelsRegion: (layer, rect) => compositor.readLayerRegionPixelsSrgbAsync(layer, rect),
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

/** A tab is protected only while its document, saved selections and project link still match the stored write. */
async function writeTab(tab: DocumentTabSession, readSession: ReadSession, { masks, onLostMasks, onTabSaved: _onTabSaved, ...pixels }: Pixels) {
  const session = tab.session;
  // Project Keep can expose a tentative document while its Library write is pending.
  if (useEditorStore.getState().automationDocumentIsolationActive) return { tab, saved: false, committed: false, current: () => false };
  if (!session?.document || !session.dirty) {
    void clearRecoverySession(tab.id);
    return { tab, saved: false, committed: false, current: () => !readSession(tab.id)?.dirty };
  }
  const document = session.document;
  const selections = () => useEditorStore.getState().savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
  const savedSelections = selections();
  // Every link change replaces the entry, so identity tells whether the stored copy is still the live link.
  const link = getProjectDocumentLink(document.id);
  const current = () => {
    const latest = readSession(tab.id);
    return !useEditorStore.getState().automationDocumentIsolationActive
      && latest?.dirty === true && latest.document === document && selections() === savedSelections
      && getProjectDocumentLink(document.id) === link;
  };
  try {
    await pixels.prepareDocument?.(document);
    const stored = await settleMissingMasks({ document, tabId: tab.id, masks, isCurrent: current });
    if (current()) onLostMasks(stored);
    const result = await saveTiledRecoverySession({
      document, storedDocument: stored.document, unreadMaskLayers: stored.unreadable, savedSelections, isCurrent: current, tabId: tab.id, viewport: session.viewport,
      projectLink: recoveryProjectLinkCopy(link), ...pixels,
    });
    if (result.status === 'superseded' && !readSession(tab.id)?.dirty) void clearRecoverySession(tab.id);
    return { tab, saved: result.status === 'saved' || result.status === 'unchanged', committed: result.status === 'saved', current };
  } catch {
    return { tab, saved: false, committed: false, current };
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
      if (result.committed) pixels.onTabSaved?.(tab.id);
    } else failed.push(tab.title);
  }
  return { ok: failed.length === 0, saved, failed };
}
