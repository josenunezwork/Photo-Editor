import type { MutableRefObject, RefObject } from 'react';

import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import type { PlaceDocumentCompositeCopyRequest, PlaceDocumentCompositeCopyResult } from './CanvasActionsContext';
import { compositeSnapshotIdentityMatches } from './compositeSnapshotIdentity';
import {
  digestPlacedDocumentCompositePixels,
  placeDocumentCompositeCopyFitsReadbackBound,
  placeDocumentCompositeCopyIsCurrent,
  retainPlacedDocumentCompositeResource,
} from './placeDocumentCompositeCopy';

/** Places one open photo's flattened picture as a new layer in another, as one History command. */
export async function runPlaceDocumentCompositeCopy(
  request: PlaceDocumentCompositeCopyRequest,
  { compositorRef, documentTabsRef }: {
    readonly compositorRef: RefObject<Compositor | null>;
    readonly documentTabsRef: MutableRefObject<DocumentTabSession[]>;
  },
): Promise<PlaceDocumentCompositeCopyResult> {
  return automationExecutionGate.runExclusive(async () => {
    const compositor = compositorRef.current;
    const source = request.expectedSourceDocument;
    const target = request.expectedTargetDocument;
    const targetCurrent = useEditorStore.getState().document;
    const sourceResident = documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision);
    if (!compositor || !sourceResident || source === target || !compositeSnapshotIdentityMatches(targetCurrent, target, target.id, request.expectedTargetRevision)) return Object.freeze({ status: 'stale' as const });
    if (!placeDocumentCompositeCopyFitsReadbackBound(source.width, source.height)) return Object.freeze({ status: 'limit-exceeded' as const });
    const historyBefore = useEditorStore.getState().history;
    const initialBridge = useEditorStore.getState().resourceBridge;
    if (!initialBridge || typeof initialBridge.installLayerPixelsChecked !== 'function') return Object.freeze({ status: 'unavailable' as const });
    let pixels: ReadbackPixels;
    try {
      pixels = readPixelOnlyDocumentOutput(
        'inter-document-composite-copy',
        source,
        (target) => compositor.readCompositePixelsSrgb(target),
      );
      checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Placed document composite');
      if (pixels.width !== source.width || pixels.height !== source.height || !placeDocumentCompositeCopyFitsReadbackBound(pixels.width, pixels.height)) return Object.freeze({ status: 'limit-exceeded' as const });
    } catch { return Object.freeze({ status: 'failed' as const }); }
    const sourceDigest = await digestPlacedDocumentCompositePixels(pixels.data);
    const targetStillCurrent = useEditorStore.getState().document;
    const sourceStillResident = documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision);
    if (!sourceStillResident || !compositeSnapshotIdentityMatches(targetStillCurrent, target, target.id, request.expectedTargetRevision)) return Object.freeze({ status: 'stale' as const });
    // This caller-owned predicate is a one-shot revocation fence only. It
    // is checked after async readback/digest work and before every point
    // that could install a resource or publish history.
    if (!placeDocumentCompositeCopyIsCurrent(request.assertCurrent)) return Object.freeze({ status: 'stale' as const });
    const layer = createRasterLayer({ name: sanitizeFileName(request.layerName?.trim() || 'Placed composite'), width: pixels.width, height: pixels.height, aiMade: aiMadeIn(source) });
    const draft = addLayer(target, layer);
    const after = { ...draft, revision: target.revision };
    const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
    const install = () => {
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge || bridge.installLayerPixelsChecked?.(layer, pixels.width, pixels.height, pixels.data) !== true) throw new Error('The placed composite could not be installed exactly.');
      installedBridgeRef.current = bridge;
    };
    const undo = () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id);
    if (!placeDocumentCompositeCopyIsCurrent(request.assertCurrent)) return Object.freeze({ status: 'stale' as const });
    try { install(); } catch { return Object.freeze({ status: 'failed' as const }); }
    if (!retainPlacedDocumentCompositeResource(request.assertCurrent, () => installedBridgeRef.current?.disposeLayer(layer.id))) {
      return Object.freeze({ status: 'stale' as const });
    }
    if (useEditorStore.getState().resourceBridge !== initialBridge || !documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision) || !compositeSnapshotIdentityMatches(useEditorStore.getState().document, target, target.id, request.expectedTargetRevision)) {
      try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* checked installer already owns best-effort cleanup */ }
      return Object.freeze({ status: 'stale' as const });
    }
    const label = 'Place document composite';
    if (!retainPlacedDocumentCompositeResource(request.assertCurrent, () => installedBridgeRef.current?.disposeLayer(layer.id))) {
      return Object.freeze({ status: 'stale' as const });
    }
    try {
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(label, target, after, install, undo, undefined, pixels.data.byteLength);
      const publishedState = useEditorStore.getState();
      const publishedTarget = publishedState.document;
      const publishedCommand = publishedState.history.undoStack[publishedState.history.undoStack.length - 1];
      // Return the document published by this exact synchronous command,
      // together with its immediately-adjacent history transition. Do not
      // ask a tab/session mirror to reconstruct this after React catches up.
      if (witness?.documentId === target.id
        && witness.revision === target.revision + 1
        && publishedTarget
        && publishedTarget !== target
        && publishedTarget.id === target.id
        && publishedTarget.revision === witness.revision
        && publishedState.history.undoStack.length === historyBefore.undoStack.length + 1
        && publishedCommand?.label === label) {
        return Object.freeze({ status: 'placed' as const, historyLabel: label, sourceDigest, targetRevisionAfter: witness.revision, publicationWitness: Object.freeze({ targetAfter: publishedTarget, documentId: target.id, revisionBefore: target.revision, revisionAfter: witness.revision, generationBefore: request.expectedTargetGeneration, generationAfter: request.expectedTargetGeneration + 1, historyEntryId: `place-document-composite-${witness.revision}` }) });
      }
      const live = useEditorStore.getState();
      if (live.document?.id === target.id && live.document.revision === target.revision + 1 && live.document.layers.some((candidate) => candidate.id === layer.id) && live.history !== historyBefore) return Object.freeze({ status: 'uncertain' as const });
    } catch {
      const live = useEditorStore.getState();
      if (live.document?.id === target.id && live.document.revision === target.revision + 1 && live.document.layers.some((candidate) => candidate.id === layer.id) && live.history !== historyBefore) return Object.freeze({ status: 'uncertain' as const });
    }
    try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* no publication witness: clean provisional resource */ }
    return Object.freeze({ status: 'failed' as const });
  }).catch(() => Object.freeze({ status: 'unavailable' as const }));
}
