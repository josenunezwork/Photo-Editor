import { useCallback, type MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { assertDocumentFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { hydrateRecoverySavedSelections } from '@/lib/platform/recoverySavedSelections';
import { getRecoveryResourcePoolSize } from '@/lib/platform/recoveryResourcePoolSize';
import { loadTiledRecoveryMaskFloat32, loadTiledRecoveryDepth, loadTiledRecoveryPixels, loadTiledRecoverySnapshot, migrateRecoveryDocumentMetadata, type StoredTiledSession } from '@/lib/platform/lazySessionRecovery';
import { restoreStoredAdjustmentAreas } from '@/model/AdjustmentArea';
import { remapImportedDocumentIds as remapImportedProjectIds, type Document as EditorDocument } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import type { DocumentTransitionToken } from '@/state/editorStore';
import { reportLostMasks, settleRestoredMasks } from '@/ui/canvas/missingLayerMasks';
import { prepareRecoveryProjectLink } from '@/ui/canvas/recoveryProjectLink';
import { recoveryCheckpointUnavailableMessage } from '@/ui/canvas/recoverySessionCopy';
import { installRecoveredDocument } from '@/ui/canvas/recoverySessionView';
import type { DocumentIOPorts } from './documentIoContracts';
import { DOCUMENT_DEPTH_COPY } from './projectSaveCopy';

interface TiledSessionRestorePorts extends Pick<DocumentIOPorts, 'setLoadedDocument'> {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly showToast: ShowNotification;
}

/** Opens a recovery checkpoint stored as tiles: its pixels, masks, selection and project link, or nothing at all. */
export function useTiledSessionRestore({ compositorRef, setLoadedDocument, showToast }: TiledSessionRestorePorts) {
  const restoreTiledSession = useCallback(async (offered: StoredTiledSession, transitionToken?: DocumentTransitionToken) => {
    const compositor = compositorRef.current;

    if (!compositor) {
      throw new Error('The editor is not ready to restore this recovery copy. Wait a moment and try again.');
    }

    const snapshot = await loadTiledRecoverySnapshot(offered);
    if (!snapshot) throw new Error(recoveryCheckpointUnavailableMessage);

    try {
      const session = snapshot.session;
      const initialSavedSelections = await hydrateRecoverySavedSelections(session);
      const storedSelection = session.document.selection;
      let selection: Selection | null = null;

      if (storedSelection) {
        if (!session.selectionResource) {
          throw new Error('The recovery checkpoint is missing its selection tile manifest.');
        }

        const selectionMask = await loadTiledRecoveryMaskFloat32(snapshot, session.selectionResource);

        if (!selectionMask) {
          throw new Error('The recovery selection tiles are incomplete.');
        }

        selection = createSelectionFromMask(
          storedSelection.width,
          storedSelection.height,
          selectionMask.data,
          storedSelection.feather,
        );
      }

      // Read before the document goes live; a missing project or photo restores unlinked.
      const linkRestoredDocument = await prepareRecoveryProjectLink(session.projectLink);
      const settled = await settleRestoredMasks(session, restoreStoredAdjustmentAreas({
        ...migrateRecoveryDocumentMetadata(session.document),
        selection,
      }));
      const sourceDocument: EditorDocument = settled.document;
      assertDocumentFitsTextureLimit(sourceDocument, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(sourceDocument);
      const referencesByLayerId = new Map(session.layerResources.map((references) => [references.layerId, references]));
      const createdResourceIds: string[] = [];

      try {
        const layers = runtimeProject.document.layers;
        for (const layer of layers) {
          const storedLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const references = storedLayerId ? referencesByLayerId.get(storedLayerId) : null;
          if (layer.type === 'raster' && !references?.source) {
            throw new Error(`The recovery checkpoint is missing pixels for layer "${layer.name}".`);
          }
          const keptMask = storedLayerId ? settled.pixels.get(storedLayerId) : undefined;
          if (!keptMask && layer.hasMask && !references?.mask) {
            throw new Error(`The recovery checkpoint is missing the mask for layer "${layer.name}".`);
          }
        }

        // Decode up to poolSize layers concurrently and upload + null each buffer on
        // arrival so peak transient RAM stays bounded near 450 MB on 24 MP documents.
        const concurrency = Math.min(getRecoveryResourcePoolSize(), layers.length);
        let nextLayerIndex = 0;
        let firstError: unknown = null;
        let restoredIn8Bit = false;

        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (firstError === null && nextLayerIndex < layers.length) {
              const layer = layers[nextLayerIndex]!;
              nextLayerIndex += 1;
              const storedLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
              const references = storedLayerId ? referencesByLayerId.get(storedLayerId) : null;
              const sourceSize = layerSourceSize(layer);
              let source = null as Uint8Array | null;
              let mask = null as Float32Array | null;
              let resourceTracked = false;

              try {
                if (layer.type === 'raster') {
                  if (!references?.source) {
                    throw new Error(`The recovery checkpoint is missing pixels for layer "${layer.name}".`);
                  }
                  const pixels = await loadTiledRecoveryPixels(snapshot, references.source);
                  if (firstError !== null) {
                    return;
                  }
                  if (!pixels || pixels.width !== sourceSize.w || pixels.height !== sourceSize.h) {
                    throw new Error(`The recovery tiles for layer "${layer.name}" are incomplete.`);
                  }
                  source = pixels.data;
                  createdResourceIds.push(layer.id);
                  resourceTracked = true;
                  const deep = references.deepSource && compositor.caps.colorBufferFloat ? await loadTiledRecoveryDepth(snapshot, references.deepSource) : null;
                  if (firstError !== null) return;
                  if (deep) compositor.uploadDeepPixelsToLayer(layer.id, deep);
                  else {
                    compositor.uploadPixelsToLayer(layer.id, sourceSize.w, sourceSize.h, source);
                    if (sourceDocument.bitDepth === 16) restoredIn8Bit = true;
                  }
                  source = null;
                }

                const keptMask = storedLayerId ? settled.pixels.get(storedLayerId) : undefined;
                if (keptMask) {
                  mask = keptMask;
                } else if (layer.hasMask) {
                  if (!references?.mask) {
                    throw new Error(`The recovery checkpoint is missing the mask for layer "${layer.name}".`);
                  }
                  const maskPixels = await loadTiledRecoveryMaskFloat32(snapshot, references.mask);
                  if (firstError !== null) {
                    return;
                  }
                  if (!maskPixels || maskPixels.width !== sourceSize.w || maskPixels.height !== sourceSize.h) {
                    throw new Error(`The recovery mask tiles for layer "${layer.name}" are incomplete.`);
                  }
                  mask = maskPixels.data;
                }

                if (mask) {
                  if (!resourceTracked) {
                    createdResourceIds.push(layer.id);
                    compositor.resources.ensureLayerSourceTexture(layer);
                  }
                  compositor.resources.uploadMaskDataTopDown(
                    layer.id,
                    sourceSize.w,
                    sourceSize.h,
                    mask,
                  );
                  mask = null;
                }
              } catch (error) {
                source = null;
                mask = null;
                if (firstError === null) {
                  firstError = error;
                }
                return;
              }
            }
          }),
        );

        if (firstError !== null) {
          throw firstError;
        }

        compositor.resources.updateSelectionTexture(
          runtimeProject.document.width,
          runtimeProject.document.height,
          runtimeProject.document.selection?.data ?? null,
        );
        installRecoveredDocument(runtimeProject.document, { dirty: true, savedProjectName: null, transitionToken, initialSavedSelections },
          { install: setLoadedDocument, link: linkRestoredDocument, showToast });
        compositor.invalidate();
        if (restoredIn8Bit) {
          showToast(compositor.caps.colorBufferFloat ? DOCUMENT_DEPTH_COPY.recoveredIn8Bit : DOCUMENT_DEPTH_COPY.recoveredOn8BitDevice, 'info', undefined, undefined, { ...operationNotificationPolicy(null, 'info'), subject: { kind: 'application', key: 'restored-depth' } });
        }
        // Not tied to a document: a notice for the one open before the restore is dropped as soon as this one opens.
        reportLostMasks(settled, 'restored', (message, tone) => {
          showToast(message, tone, undefined, undefined, { ...operationNotificationPolicy(null, 'error'), subject: { kind: 'application', key: 'restored-mask' } });
        });
        return { keepCheckpoint: settled.unreadable.length > 0 };
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }

        throw error;
      }
    } finally {
      snapshot.release();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
  }, [setLoadedDocument, showToast]);

  return restoreTiledSession;
}
