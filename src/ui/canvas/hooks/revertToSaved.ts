/**
 * File ▸ Revert to Saved: reads the saved copy again and swaps it in as one History step (`commitDocumentRevert`).
 * Loaded on first use; the menu's enablement lives in `savedRevertSource.ts`.
 *
 * The saved layers always arrive under new ids, beside the edited ones. Uploading over the edited layers' textures
 * would destroy the pixels Undo has to bring back.
 */
import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { ShowNotification } from '@/lib/platform/notifications';
import { assertDocumentFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import { showMissingAreaNotice } from './missingAreaNotice';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';
import { projectDocumentsAtOpen, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { installPreparedReopen, prepareContextReopen } from './contextRestoreSource';
import { recordOpenedLayers } from './openedLayers';
import { readRevertToSavedRefusal, REVERT_COPY, savedRevertSource, type SavedRevertFile, type SavedRevertSource } from './savedRevertSource';

export interface RevertToSavedPorts {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly deferHeavyWork: (label: string, work: () => void | Promise<void>) => Promise<void>;
  /** No canvas edit, tab action or other heavy work is under way. */
  readonly editorReady: () => boolean;
  /** The part of `editorReady` this command's own deferred run does not trip. */
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
}

interface ReloadedDocument {
  readonly document: Document;
  /** Undefined when the saved copy's format holds none, so the current ones stay. */
  readonly savedSelections?: readonly SavedSelection[];
}

class RevertRefusal extends Error {}

function sameSource(read: SavedRevertSource, now: ReturnType<typeof savedRevertSource>): boolean {
  if (typeof now === 'string' || now.link !== read.link) return false;
  return read.kind === 'version' ? now.kind === 'version' && now.tileDocumentId === read.tileDocumentId
    : now.kind === 'file' && now.saved === read.saved;
}

/** A `File` names the bytes it was picked with: once another app rewrites, moves or deletes the file, reading it fails. */
async function assertFileUnchanged(file: File): Promise<void> {
  try {
    await file.slice(0, 1).arrayBuffer();
  } catch {
    throw new RevertRefusal(REVERT_COPY.fileChanged);
  }
}

/** Reads one saved source onto the GPU under new layer ids. `onCreated` names each layer, so a failure can free them. */
async function reload(
  source: SavedRevertSource,
  compositor: Compositor,
  onCreated: (layerId: string) => void,
  admit: (reloaded: Document) => void,
): Promise<ReloadedDocument> {
  return source.kind === 'version'
    ? reloadVersion(source, compositor, onCreated, admit)
    : reloadFile(source.saved, compositor, onCreated, admit);
}

async function reloadVersion(
  source: Extract<SavedRevertSource, { kind: 'version' }>,
  compositor: Compositor,
  onCreated: (layerId: string) => void,
  admit: (reloaded: Document) => void,
): Promise<ReloadedDocument> {
  const { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource } = await import('@/lib/library/projectDocuments');
  const header = await loadProjectDocumentSnapshotHeader(source.tileDocumentId);
  if (!header) throw new Error('The saved version is not on this device.');
  assertDocumentFitsTextureLimit(header.document, compositor.caps.maxTextureSize);
  const runtime = remapImportedDocumentIds(header.document);
  // The stored selection belongs to the snapshot cache; the photo needs its own copy, as when it is opened.
  const document: Document = {
    ...runtime.document,
    name: source.title.trim() || runtime.document.name,
    selection: runtime.document.selection
      ? { ...runtime.document.selection, data: new Float32Array(runtime.document.selection.data) }
      : null,
  };
  if (document.selection && (document.selection.width !== document.width || document.selection.height !== document.height)) {
    throw new Error('The saved selection does not match its photo.');
  }
  admit(document);
  await uploadSnapshotLayers(compositor, header, { ...runtime, document },
    (resourceId) => loadProjectDocumentSnapshotResource(source.tileDocumentId, resourceId),
    { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, onCreated);
  return { document };
}

async function reloadFile(
  saved: SavedRevertFile,
  compositor: Compositor,
  onCreated: (layerId: string) => void,
  admit: (reloaded: Document) => void,
): Promise<ReloadedDocument> {
  const { maxTextureSize } = compositor.caps;
  await assertFileUnchanged(saved.file);
  if (saved.kind === 'image') {
    const { decodeToDocument } = await import('@/lib/image/open');
    const { document } = await decodeToDocument(saved.file, compositor.resources, (layerId, bitmap) => {
      onCreated(layerId);
      compositor.uploadImageToLayer(layerId, bitmap);
    }, {
      maxTextureSize, allowTextureLimitResize: saved.allowTextureLimitResize, preserveExistingResources: true,
      uploadDeepToLayer: compositor.caps.colorBufferFloat ? (layerId, pixels) => {
        onCreated(layerId);
        compositor.uploadDeepPixelsToLayer(layerId, pixels);
      } : undefined,
    });
    admit(document);
    return { document, savedSelections: [] };
  }
  const prepared = await prepareContextReopen(saved, { maxTextureSize });
  if (prepared.kind !== 'layers') throw new Error('The saved file did not open as layers.');
  try {
    const selections = await prepared.readSelections?.();
    let source = prepared.document;
    if (saved.kind === 'photoshop') {
      const { createRasterSourceProvenance } = await import('@/lib/image/sourceProvenance');
      const sourceProvenance = await createRasterSourceProvenance(saved.file, 'open', await saved.file.arrayBuffer());
      source = { ...source, layers: source.layers.map((layer) => (layer.type === 'raster' ? { ...layer, sourceProvenance } : layer)) };
    }
    const { document: remapped } = remapImportedDocumentIds(source);
    const document = selections ? selections.select(remapped) : remapped;
    admit(document);
    for (const layer of document.layers) onCreated(layer.id);
    installPreparedReopen(prepared, document, compositor);
    return { document, savedSelections: selections?.saved ?? [] };
  } finally {
    prepared.close();
  }
}

export async function revertToSaved(ports: RevertToSavedPorts): Promise<void> {
  const { compositorRef, showToast } = ports;
  const refusal = readRevertToSavedRefusal();
  if (refusal !== null) {
    showToast(refusal, 'info');
    return;
  }
  const busy = () => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return state.hubOpen || state.effectDraft !== null || state.opacityDraft !== null || tabs.busy || tabs.transitioning
      || tabs.automationLease !== null || tabs.automationIsolation !== null;
  };
  if (!ports.editorReady() || busy()) {
    showToast(REVERT_COPY.finishEditing, 'info');
    return;
  }
  // A released stroke still waiting for its History step is work Undo must bring back, so it lands first.
  flushPendingRasterCommit();
  await ports.deferHeavyWork(REVERT_COPY.busy, async () => {
    const compositor = compositorRef.current;
    const { document: before, documentReplacementEpoch: epoch } = useEditorStore.getState();
    const tabId = useDocumentTabsStore.getState().activeTabId;
    const source = before && savedRevertSource(before, useLibraryStore.getState().projects);
    if (!compositor || !before || !source || typeof source === 'string') {
      showToast(REVERT_COPY.changedMeanwhile, 'info');
      return;
    }
    const current = () => {
      const state = useEditorStore.getState();
      return state.document === before && state.documentReplacementEpoch === epoch && compositorRef.current === compositor
        && !compositor.isContextLost() && useDocumentTabsStore.getState().activeTabId === tabId && !busy() && !ports.editIsActive();
    };
    const created = new Set<string>();
    const disposeLayer = (layerId: string) => compositorRef.current?.disposeLayerResource(layerId);
    const disposeReloaded = () => { for (const layerId of created) disposeLayer(layerId); };
    let landed = false;
    const retainedBytes = estimateDocumentRetainedBytes(before);
    try {
      const reloaded = await reload(source, compositor, (layerId) => { created.add(layerId); }, (document) => {
        const { history } = useEditorStore.getState();
        const admission = admitPredictedDocumentByteGrowth({ beforeDocument: before, historyBytes: history.estimatedMemoryBytes, history,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(document), additionalCommandHistoryBytes: retainedBytes });
        if (!admission.admitted) throw new RevertRefusal(REVERT_COPY.tooLarge);
      });
      // Another window can save the project photo during the reload; what was read is then no longer the saved version.
      if (!current() || !sameSource(source, savedRevertSource(before, useLibraryStore.getState().projects))) {
        throw new RevertRefusal(REVERT_COPY.changedMeanwhile);
      }
      recordOpenedLayers(before.id, reloaded.document.layers, source.kind === 'version' ? source : source.saved);
      const result = useEditorStore.getState().commitDocumentRevert(before, { ...reloaded.document, id: before.id }, {
        savedSelections: reloaded.savedSelections,
        memoryBytes: retainedBytes,
        disposeBeforeLayer: disposeLayer,
        disposeReloaded,
      });
      landed = result.status === 'committed' || result.status === 'unconfirmed';
      if (result.status === 'unconfirmed') {
        showToast(REVERT_COPY.unconfirmed, 'error');
        return;
      }
      if (result.status !== 'committed') {
        throw new RevertRefusal(result.status === 'too-large' ? REVERT_COPY.tooLarge : REVERT_COPY.changedMeanwhile);
      }
      const published = useEditorStore.getState().document;
      if (source.link && published?.id === before.id && published.revision === result.witness.revision) {
        // The photo is the project's version again: the tab, the project card and Close all read this.
        projectDocumentsAtOpen.set(published, source.link);
        useProjectDocumentLinkStore.setState((state) => ({ epoch: state.epoch + 1 }));
      }
      compositor.invalidate();
      showDocumentEditSuccess(showToast, REVERT_COPY.done, result.witness);
      showMissingAreaNotice(reloaded.document, before.id, showToast);
    } catch (error) {
      // Once the step is in History the reloaded layers are the photo; only its command may free them.
      if (landed) {
        showToast(REVERT_COPY.unconfirmed, 'error');
        return;
      }
      disposeReloaded();
      compositor.invalidate();
      showToast(error instanceof RevertRefusal ? error.message : REVERT_COPY.failed, error instanceof RevertRefusal ? 'info' : 'error');
    }
  });
}
