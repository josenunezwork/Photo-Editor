import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { decodeBlobToImageData, imageDataToMask } from '@/lib/export/exportFormats';
import { decodeBlobToSrgbBitmap } from '@/lib/image/open';
import { ArchiveLimitError } from '@/lib/platform/archiveLimits';
import { assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit, textureLimitError, TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { beginOpening } from '@/lib/platform/openingWait';
import type { ShowNotification } from '@/lib/platform/notifications';
import { planOversizedDocument, type OversizedBudget, type OversizedDocumentPlan, type OversizedKind, type OversizedPicture } from '@/lib/project/oversizedDocument';
import { decodeReducedPng } from '@/lib/project/oversizedPng';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedViewport } from '@/model/EditorValueTypes';
import type { Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import type { DocumentTransitionToken } from '@/state/editorStore';
import { OVERSIZED_FILE_COPY, oversizedFileReview, type SizeRefusal } from '@/ui/dialogs/oversizedFileCopy';
import { askToOpenOversizedCopy, showOversizedCopyDetails } from '@/ui/dialogs/oversizedFileStore';

import { FileOpenRefusal } from './fileOpenRefusal';
import { showMissingAreaNotice } from './missingAreaNotice';

export interface OversizedOpenPorts {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly runAsNewDocumentTab: (
    title: string,
    operation: (transitionToken: DocumentTransitionToken) => Promise<unknown>,
    options: { origin: { kind: 'opened-file'; name: string }; allowSessionByteCeiling: true },
  ) => Promise<boolean>;
  readonly setLoadedDocument: (document: Document, options: {
    dirty: true;
    savedProjectName: null;
    transitionToken: DocumentTransitionToken;
    initialSavedSelections: readonly SavedSelection[];
  }) => void;
  readonly setViewport: (viewport: SavedViewport) => void;
  readonly showToast: ShowNotification;
}

/**
 * Offers a copy of a file the normal open refused for its size. Nothing changes until the person agrees, and the copy
 * is a new unsaved document tied to no file, so saving it can never write over the original. Throws when the file
 * cannot be read this way either; the caller says so.
 */
export async function openOversizedCopy(
  file: File,
  kind: OversizedKind,
  refusal: SizeRefusal,
  ports: OversizedOpenPorts,
  budget?: OversizedBudget,
): Promise<boolean> {
  const plan = await planFor(file, kind, budget);
  const compositor = ports.compositorRef.current;
  if (!compositor) return false;
  assertDocumentFitsTextureLimit(plan.document, compositor.caps.maxTextureSize);

  const review = oversizedFileReview(plan, refusal);
  // The question is the person's to answer in their own time, so the opening card stays away meanwhile.
  const question = beginOpening(file.name);
  question.keep();
  try {
    if (!await askToOpenOversizedCopy(review)) return false;
  } finally {
    question.end();
  }

  let copy = null as Document | null;
  const opened = await ports.runAsNewDocumentTab(plan.document.name, async (transitionToken) => {
    copy = await loadCopy(file.name, plan, ports, transitionToken);
  }, { origin: { kind: 'opened-file', name: file.name }, allowSessionByteCeiling: true });
  if (opened) {
    ports.showToast(OVERSIZED_FILE_COPY.opened(plan), 'info', {
      label: OVERSIZED_FILE_COPY.showDetails,
      run: () => { showOversizedCopyDetails(review); },
    });
    if (copy) showMissingAreaNotice(copy, copy.id, ports.showToast);
  }
  return opened;
}

async function planFor(file: File, kind: OversizedKind, budget?: OversizedBudget): Promise<OversizedDocumentPlan> {
  let plan: OversizedDocumentPlan;
  try {
    plan = await planOversizedDocument(file, kind, budget);
  } catch (error) {
    if (error instanceof ArchiveLimitError) throw new FileOpenRefusal(OVERSIZED_FILE_COPY.refused(file.name));
    throw error;
  }
  const empty = plan.pictures.filter((picture) => picture.outcome === 'empty').length;
  // Groups and adjustments with no picture left to act on are not worth a copy.
  if (empty > 0 && empty === plan.document.layers.filter((layer) => layer.type === 'raster').length) throw new FileOpenRefusal(OVERSIZED_FILE_COPY.refused(file.name));
  return plan;
}

/**
 * Reads, decodes and uploads one picture at a time: at the sizes this file has, two together may not fit in memory.
 * Answers the document it put on the canvas.
 */
async function loadCopy(fileName: string, plan: OversizedDocumentPlan, ports: OversizedOpenPorts, transitionToken: DocumentTransitionToken): Promise<Document> {
  const compositor = ports.compositorRef.current;
  if (!compositor) throw new Error('The canvas is not ready.');
  const { document, sourceLayerIdByRuntimeId } = remapImportedDocumentIds(plan.document);
  const pictures = new Map(plan.pictures.map((picture) => [picture.layerId, picture]));
  const created: string[] = [];
  // Clears errors from before, so only this file's uploads are judged.
  compositor.uploadsSucceeded();
  try {
    for (const layer of document.layers) {
      if (layer.type !== 'raster' && !layer.hasMask) continue;
      const picture = pictures.get(sourceLayerIdByRuntimeId.get(layer.id) ?? layer.id);
      created.push(layer.id);
      compositor.resources.createLayerSourceTexture(layer);
      if (picture?.raster) await uploadRaster(plan, compositor, layer, picture, picture.raster);
      else compositor.clearLayer(layer.id, [0, 0, 0, 0]);
      if (picture?.mask) await uploadMask(plan, compositor, layer, picture, picture.mask);
      if (!compositor.uploadsSucceeded()) throw new FileOpenRefusal(OVERSIZED_FILE_COPY.noGraphicsMemory(fileName));
    }
    const selection = await readSelection(plan, compositor);
    const { documentWithProjectSelection } = await import('@/lib/project/gimpshop');
    const copy = plan.projectVersion === null ? { ...document, selection }
      : documentWithProjectSelection(document, { version: plan.projectVersion }, selection, plan.selectionLeftOut);
    ports.setLoadedDocument(copy, {
      dirty: true,
      savedProjectName: null,
      transitionToken,
      initialSavedSelections: plan.savedSelections,
    });
    if (plan.viewport) ports.setViewport(plan.viewport);
    return copy;
  } catch (error) {
    for (const id of created) compositor.disposeLayerResource(id);
    throw error;
  }
}

const expectedSize = ({ from }: OversizedPicture) => ({ width: from.w, height: from.h });

async function uploadRaster(plan: OversizedDocumentPlan, compositor: Compositor, layer: Layer, picture: OversizedPicture, asset: string): Promise<void> {
  if (picture.factor > 1) {
    const reduced = await decodeReducedPng(plan.archive.chunks(asset), expectedSize(picture), picture.factor, 'color');
    compositor.uploadPixelsToLayer(layer.id, reduced.width, reduced.height, reduced.data);
    return;
  }
  const blob = await plan.archive.blob(asset, 'image/png');
  const bitmap = plan.kind === 'openraster' ? await decodeBlobToSrgbBitmap(blob) : await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  });
  try {
    assertLayerAssetFitsTextureLimit(layer, bitmap, compositor.caps.maxTextureSize);
    assertDecodedSize(bitmap, picture);
    compositor.uploadImageToLayer(layer.id, bitmap);
  } finally {
    bitmap.close();
  }
}

async function uploadMask(plan: OversizedDocumentPlan, compositor: Compositor, layer: Layer, picture: OversizedPicture, asset: string): Promise<void> {
  let mask: { width: number; height: number; data: Float32Array };
  if (picture.factor > 1) {
    const { width, height, data } = await decodeReducedPng(plan.archive.chunks(asset), expectedSize(picture), picture.factor, 'coverage');
    const coverage = new Float32Array(width * height);
    for (let index = 0; index < coverage.length; index += 1) coverage[index] = data[index * 4]! / 255;
    mask = { width, height, data: coverage };
  } else {
    const image = await decodeBlobToImageData(await plan.archive.blob(asset, 'image/png'));
    assertLayerAssetFitsTextureLimit(layer, image, compositor.caps.maxTextureSize, 'mask');
    assertDecodedSize(image, picture);
    mask = { width: image.width, height: image.height, data: imageDataToMask(image) };
  }
  compositor.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
}

async function readSelection(plan: OversizedDocumentPlan, compositor: Compositor): Promise<Selection | null> {
  const { selection } = plan;
  if (!selection) return null;
  const limitError = textureLimitError(selection, compositor.caps.maxTextureSize, 'Project selection mask');
  if (limitError) throw new TextureLimitError(limitError);
  const image = await decodeBlobToImageData(await plan.archive.blob(selection.asset, 'image/png'));
  return createSelectionFromMask(selection.width, selection.height, imageDataToMask(image), selection.feather);
}

function assertDecodedSize(image: { readonly width: number; readonly height: number }, { from }: OversizedPicture): void {
  if (image.width !== from.w || image.height !== from.h) throw new Error('A picture in this file does not match its layer’s size.');
}
