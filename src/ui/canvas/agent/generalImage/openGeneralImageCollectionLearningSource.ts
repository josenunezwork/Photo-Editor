import { consumeCollectionLearningSourceRequest, isCollectionLearningDraftLifecycleCurrent } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import type { CollectionStagedSource } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { CollectionLearningSourceRequest, OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';

export interface CollectionLearningOpenPorts {
  readonly open: (file: File, beforePublication: () => Promise<void>, stillAllowed: () => boolean, onPublication: (owner: DocumentTabTransitionOwner) => void) => Promise<boolean>;
  readonly capture: GeneralImageCanvasPort['capture'];
  readonly ownerIsCurrent: (owner: DocumentTabTransitionOwner) => boolean;
  readonly generationIsCurrent: (generation: number) => boolean;
}

/** Opens only the selected draft original; the native publication witness owns the new document identity. */
export async function openGeneralImageCollectionLearningSource(request: CollectionLearningSourceRequest, signal: AbortSignal, ports: CollectionLearningOpenPorts): Promise<OpenCollectionLearningSourceResult> {
  let owner: DocumentTabTransitionOwner | undefined;
  let publishedDocumentId: string | undefined;
  let publishedRevision: number | undefined;
  let staged: CollectionStagedSource | undefined;
  try {
    const source = consumeCollectionLearningSourceRequest(request);
    if (!source) return { status: 'not-opened', reason: 'source-unavailable' };
    const current = () => !signal.aborted && source.isCurrent() && source.sourceIsCurrent();
    const checkedCurrent = async () => current() && await isCollectionLearningDraftLifecycleCurrent(source.lifecycle) && current();
    if (!await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
    staged = await source.registry.stage(source.descriptor.memberId, source.descriptor, { signal, isCurrent: current });
    if (!await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
    const png = staged.pngBlob;
    const pixels = await decodeRgba8Png(new Uint8Array(await png.arrayBuffer()));
    try {
      const expected = source.descriptor.sourceIdentity;
      if (pixels.width !== expected.width || pixels.height !== expected.height || await digestGeneralImagePixelBytes(pixels.data) !== expected.sourcePixelDigest || !await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
    } finally { pixels.data.fill(0); }
    const opened = await ports.open(new File([png], `${(source.name || 'Image').replace(/\.png$/i, '')}.png`, { type: 'image/png' }), async () => {
      if (!await checkedCurrent()) throw new Error('The document tab could not be opened.');
    }, current, witness => {
      if (owner) { publishedDocumentId = undefined; publishedRevision = undefined; return; }
      owner = Object.freeze({ ...witness });
      const document = witness.document?.deref();
      publishedDocumentId = document?.id;
      publishedRevision = document?.revision;
    });
    if (!owner) return { status: 'not-opened', reason: 'open-failed' };
    const publishedOwner = owner;
    const ownerCurrent = () => ports.ownerIsCurrent(publishedOwner) && publishedDocumentId !== undefined && publishedRevision !== undefined
      && publishedOwner.document?.deref()?.id === publishedDocumentId && publishedOwner.document?.deref()?.revision === publishedRevision;
    if (!opened || !await checkedCurrent() || !ownerCurrent()) return { status: 'opened-without-capture', owner: publishedOwner, reason: 'document-changed' };
    const capture = await ports.capture(signal, { selection: 'ignore' });
    const expected = source.descriptor.sourceIdentity;
    if (!capture || !current() || !ownerCurrent() || !ports.generationIsCurrent(capture.binding.generation)
      || capture.binding.documentId !== publishedDocumentId || capture.binding.revision !== publishedRevision || capture.asset.role !== 'source'
      || capture.asset.width !== expected.width || capture.asset.height !== expected.height) return { status: 'opened-without-capture', owner: publishedOwner, reason: 'capture-unavailable' };
    const capturedPixels = decodeGeneralImagePixels(capture.asset);
    if (!capturedPixels || await digestGeneralImagePixelBytes(capturedPixels) !== expected.sourcePixelDigest || !await checkedCurrent()
      || !ownerCurrent() || !ports.generationIsCurrent(capture.binding.generation)) return { status: 'opened-without-capture', owner: publishedOwner, reason: 'capture-mismatch' };
    const captureIsCurrent = () => current() && ownerCurrent() && ports.generationIsCurrent(capture.binding.generation)
      && capture.binding.documentId === publishedDocumentId && capture.binding.revision === publishedRevision;
    return { status: 'ready', owner: publishedOwner, capture, context: source.context, isCurrent: captureIsCurrent,
      validateCurrent: async () => captureIsCurrent() && await checkedCurrent() && captureIsCurrent() };
  } catch {
    return owner ? { status: 'opened-without-capture', owner, reason: 'capture-unavailable' } : { status: 'not-opened', reason: 'open-failed' };
  } finally { staged?.release(); }
}
