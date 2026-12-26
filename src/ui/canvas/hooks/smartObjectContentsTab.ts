import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession, SmartObjectContentsEdit } from '@/lib/document/documentTabs';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document as EditorDocument } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';

import { createSmartObjectContents, writeSmartObjectContents } from './smartObjectContents';
import { smartObjectPreviewCopy } from './smartObjectPreviewCopy';

interface OpenTabs {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly compositorRef: { readonly current: Compositor | null };
  readonly documentTabsRef: { readonly current: DocumentTabSession[] };
  readonly showToast: ShowNotification;
}

/** The steps behind Edit Contents; the hook's action says what the contents tab is. */
export async function openSmartObjectContentsTab(
  layerId: string | undefined,
  { activeDocumentTabIdRef, compositorRef, documentTabsRef, runAsNewDocumentTab, setLoadedDocument, showToast }: OpenTabs & {
    readonly runAsNewDocumentTab: (title: string, operation: (transitionToken: DocumentTransitionToken) => Promise<unknown>) => Promise<boolean>;
    readonly setLoadedDocument: (
      document: EditorDocument,
      options: { dirty: boolean; savedProjectName: null; transitionToken: DocumentTransitionToken },
    ) => void;
  },
): Promise<void> {
  const compositor = compositorRef.current;
  const parentDocument = useEditorStore.getState().document;

  if (!compositor || !parentDocument) {
    throw new Error('Open or create a document before editing Smart Object contents.');
  }

  const targetId = layerId ?? parentDocument.activeLayerId;
  const layer = findLayerById(parentDocument.layers, targetId) ?? null;
  const smartObject = layer?.smartObject ?? null;

  if (!layer || !smartObject) {
    throw new Error('Select a Smart Object before editing its contents.');
  }

  if (layer.locked) {
    throw new Error(`"${layer.name}" is locked.`);
  }

  const pixels = useEditorStore.getState().resourceBridge?.readLayerPixels?.(layer) ?? null;

  const sourceMatches = pixels && compositor.captureLayerHistoryResourceProof(layer.id, pixels.width, pixels.height);
  if (!pixels || !sourceMatches) {
    throw new Error('The Smart Object contents could not be read back.');
  }

  const link: SmartObjectContentsEdit = {
    parentTabId: activeDocumentTabIdRef.current,
    parentDocumentId: parentDocument.id,
    layerId: layer.id,
    layerName: layer.name,
    parentSourceMatches: (allowPaged) => compositorRef.current === compositor && sourceMatches(allowPaged),
  };
  const title = smartObject.originalSourceId ? smartObjectPreviewCopy.previewTitle(smartObject.name) : `${smartObject.name} (contents)`;
  const opened = await runAsNewDocumentTab(title, async (transitionToken) => {
    const nextDocument = createSmartObjectContents(smartObject, title, pixels, layer.aiMade);

    setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null, transitionToken });
  });

  if (!opened) {
    return;
  }

  const activeId = activeDocumentTabIdRef.current;
  useDocumentTabsStore.getState().publish(
    documentTabsRef.current.map((tab) => (tab.id === activeId ? { ...tab, smartObjectEdit: link } : tab)),
    activeId,
  );
  showToast(
    smartObject.originalSourceId ? smartObjectPreviewCopy.editingOriginal : `Editing the contents of "${smartObject.name}". Use Layer ▸ Smart Object ▸ Commit Contents when you are done.`,
    'info',
  );
}

/** The steps behind Commit Contents; the hook's action says why every part of the link is checked again. */
export async function commitSmartObjectContentsTab({
  activeDocumentTabIdRef, closeDocumentTab, compositorRef, documentTabsRef, showToast, switchDocumentTab,
}: OpenTabs & {
  readonly closeDocumentTab: (tabId: string) => Promise<unknown>;
  readonly switchDocumentTab: (tabId: string) => Promise<unknown>;
}): Promise<'parent-source-changed' | undefined> {
  const compositor = compositorRef.current;
  const contentsDocument = useEditorStore.getState().document;
  const childTabId = activeDocumentTabIdRef.current;
  const link = documentTabsRef.current.find((tab) => tab.id === childTabId)?.smartObjectEdit ?? null;

  if (!compositor || !contentsDocument || !link) {
    throw new Error('This tab is not editing Smart Object contents.');
  }

  const parentTab = documentTabsRef.current.find((tab) => tab.id === link.parentTabId) ?? null;

  if (!parentTab) {
    throw new Error(`The document holding "${link.layerName}" is no longer open, so the contents cannot be committed.`);
  }

  if (!link.parentSourceMatches(true)) return 'parent-source-changed' as const;

  // An already-locked destination can refuse without flattening or leaving the contents tab.
  const savedParent = parentTab.session?.document;
  const savedLayer = savedParent?.id === link.parentDocumentId ? findLayerById(savedParent.layers, link.layerId) : undefined;
  if (savedLayer?.smartObject && savedLayer.locked) {
    throw new ConfirmDialogRefusal(smartObjectPreviewCopy.parentLocked(savedLayer.name));
  }

  const flattened = compositor.readCompositePixelsSrgb(contentsDocument);
  const nextAiMade = aiMadeIn(contentsDocument);
  await switchDocumentTab(link.parentTabId);

  const parentDocument = useEditorStore.getState().document;
  const layer = findLayerById(parentDocument?.layers, link.layerId) ?? null;

  if (activeDocumentTabIdRef.current !== link.parentTabId
    || documentTabsRef.current.find(tab => tab.id === childTabId)?.smartObjectEdit !== link
    || !parentDocument || parentDocument.id !== link.parentDocumentId || !layer?.smartObject) {
    throw new Error(`"${link.layerName}" is no longer a Smart Object in that document, so the contents were not committed.`);
  }

  if (!link.parentSourceMatches()) {
    await switchDocumentTab(childTabId);
    return 'parent-source-changed' as const;
  }

  // Confirm the live lock after the asynchronous tab switch, before taking a backup or writing pixels.
  if (layer.locked) {
    await switchDocumentTab(childTabId);
    throw new ConfirmDialogRefusal(smartObjectPreviewCopy.parentLocked(layer.name));
  }

  const witness = writeSmartObjectContents(parentDocument, layer, link, flattened, nextAiMade);
  // The contents tab's changes were just saved — into the parent — so closing it must not warn
  // that "unsaved changes will be lost". Clearing the link at the same time stops a stale one
  // from surviving if the close is somehow cancelled.
  useDocumentTabsStore.getState().publish(
    documentTabsRef.current.map((tab) => (
      tab.id === childTabId ? { ...tab, dirty: false, smartObjectEdit: undefined } : tab
    )),
    activeDocumentTabIdRef.current,
  );
  await closeDocumentTab(childTabId);
  showDocumentEditSuccess(showToast, `Committed the contents of "${link.layerName}"`, witness);
}
