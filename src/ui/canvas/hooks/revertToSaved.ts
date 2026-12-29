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
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { assertDocumentFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import { showMissingAreaNotice } from './missingAreaNotice';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { hydratedSnapshotDocument, uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';
import { getProjectDocumentLink, linkedProjectPhoto, projectDocumentsAtOpen, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { readLayers } from './layeredFile';
import { recordOpenedLayers } from './openedLayers';
import { DOCUMENT_DEPTH_COPY } from './projectSaveCopy';
import { readRevertToSavedRefusal, recordSavedRevertFile, REVERT_COPY, savedRevertFileFor, savedRevertSource, type SavedRevertFile, type SavedRevertSource } from './savedRevertSource';

export interface RevertToSavedPorts {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly deferHeavyWork: (label: string, work: () => void | Promise<void>) => Promise<void>;
  /** No canvas edit, tab action or other heavy work is under way. */
  readonly editorReady: () => boolean;
  /** The part of `editorReady` this command's own deferred run does not trip. */
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
  /** The open photo goes to the version its project shows now, also behind the project page; says nothing when it cannot. */
  readonly follow?: FollowedProjectPhoto;
}

export interface FollowedProjectPhoto {
  readonly projectId: string;
  readonly photoId: string;
  /** The person just asked for it in the project, which answers there. */
  readonly quiet?: boolean;
  /** The photo holds something its project does not, which a step to another version would drop or step over. */
  readonly holdsOwnWork: () => boolean;
  /** Links the photo now open to that version. */
  readonly link: (document: Document, project: LibraryProject, photo: LibraryDocumentRef) => void;
}

interface ReloadedDocument {
  readonly document: Document;
  /** Undefined when the saved copy's format holds none, so the current ones stay. */
  readonly savedSelections?: readonly SavedSelection[];
  readonly depthNotice?: string;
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
  const uploadResult = await uploadSnapshotLayers(compositor, header, { ...runtime, document },
    (resourceId) => loadProjectDocumentSnapshotResource(source.tileDocumentId, resourceId),
    { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, onCreated);
  const hydrated = hydratedSnapshotDocument(document, uploadResult);
  const depthNotice = uploadResult.deviceEditsIn8Bit
    ? DOCUMENT_DEPTH_COPY.deviceEditsIn8Bit
    : uploadResult.unusableDepthLayers > 0
      ? DOCUMENT_DEPTH_COPY.depthUnusable(uploadResult.unusableDepthLayers)
      : undefined;
  return {
    document: hydrated,
    ...(header.savedSelections !== undefined ? { savedSelections: header.savedSelections } : {}),
    ...(depthNotice ? { depthNotice } : {}),
  };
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
  const { close, document, savedSelections, upload } = await readLayers(saved, maxTextureSize);
  try {
    admit(document);
    upload(compositor, onCreated);
    return { document, savedSelections };
  } finally {
    close();
  }
}

/** Files that open as one picture; a file with layers is opened again through the notice's Reload Latest. */
const PLAIN_PICTURE = /^image\/(?:avif|jpeg|png|webp)$/u;

function followedPhoto(document: Document, follow: FollowedProjectPhoto) {
  const link = getProjectDocumentLink(document.id);
  const project = useLibraryStore.getState().projects.find((item) => item.id === follow.projectId);
  const photo = link?.projectId === follow.projectId && link.refId === follow.photoId ? linkedProjectPhoto(project, link) : undefined;
  return project && photo ? { project, photo } : null;
}

/** A photo opened from a stored version has no file yet when its project goes back to the linked one. */
async function findLinkedFile(document: Document, follow: FollowedProjectPhoto): Promise<void> {
  const source = followedPhoto(document, follow)?.photo.source;
  if (savedRevertFileFor(document.id) || (source?.kind !== 'handle' && source?.kind !== 'folder')) return;
  const { readLinkedFile } = await import('@/lib/library/linkedSource');
  const read = await readLinkedFile(source, { prompt: false });
  if (read.ok && PLAIN_PICTURE.test(read.file.type)) recordSavedRevertFile(document.id, { kind: 'image', file: read.file });
}

export async function revertToSaved(ports: RevertToSavedPorts): Promise<void> {
  const { compositorRef, follow } = ports;
  // Nobody pressed Revert when a photo follows its project, and one that cannot keeps the editor's notice.
  const showToast: ShowNotification = follow ? () => undefined : ports.showToast;
  const refusal = follow ? null : readRevertToSavedRefusal();
  if (refusal !== null) {
    showToast(refusal, 'info');
    return;
  }
  const busy = () => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return (state.hubOpen && !follow) || state.effectDraft !== null || state.opacityDraft !== null || tabs.busy || tabs.transitioning
      || tabs.automationLease !== null || tabs.automationIsolation !== null || follow?.holdsOwnWork() === true;
  };
  if (!ports.editorReady() || busy()) {
    showToast(REVERT_COPY.finishEditing, 'info');
    return;
  }
  // A released stroke still waiting for its History step is work Undo must bring back, so it lands first.
  flushPendingRasterCommit();
  await ports.deferHeavyWork(follow ? REVERT_COPY.following : REVERT_COPY.busy, async () => {
    const compositor = compositorRef.current;
    const { document: before, documentReplacementEpoch: epoch } = useEditorStore.getState();
    const tabId = useDocumentTabsStore.getState().activeTabId;
    if (before && follow) await findLinkedFile(before, follow).catch(() => undefined);
    const readSource = (document: Document) => savedRevertSource(document, useLibraryStore.getState().projects, follow !== undefined);
    const source = before && readSource(before);
    const followed = before && follow ? followedPhoto(before, follow) : null;
    if (!compositor || !before || !source || typeof source === 'string' || (follow && (!followed || busy()))) {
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
      if (!current() || !sameSource(source, readSource(before))) {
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
        if (followed) follow?.link(published, followed.project, followed.photo);
        projectDocumentsAtOpen.set(published, getProjectDocumentLink(published.id) ?? source.link);
        useProjectDocumentLinkStore.setState((state) => ({ epoch: state.epoch + 1 }));
      }
      compositor.invalidate();
      if (!follow?.quiet) showDocumentEditSuccess(ports.showToast, follow ? REVERT_COPY.followed : REVERT_COPY.done, result.witness);
      if (reloaded.depthNotice) showToast(reloaded.depthNotice, 'info');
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
