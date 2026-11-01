import type { CollectionLearningOpenReason } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';

export interface CheckedCollectionOpenPorts {
  readonly open: (file: File, beforePublication: () => Promise<void>, stillAllowed: () => boolean, onPublication: (owner: DocumentTabTransitionOwner) => void) => Promise<boolean>;
  readonly capture: GeneralImageCanvasPort['capture'];
  readonly ownerIsCurrent: (owner: DocumentTabTransitionOwner) => boolean;
  readonly generationIsCurrent: (generation: number) => boolean;
}
export interface CheckedCollectionOpenSource<Context> {
  readonly pngBlob: Blob;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  readonly context: Context;
  readonly isCurrent: () => boolean;
  readonly validateCurrent: () => Promise<boolean>;
  readonly release: () => void;
}
type CheckedCollectionOpenResult<Context> =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture; context: Context; isCurrent: () => boolean; validateCurrent: () => Promise<boolean> }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: CollectionLearningOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: CollectionLearningOpenReason }>;

/** The publication callback owns the new document identity; source leases never create execution authority. */
export async function openCheckedGeneralImageCollectionSource<Context>(acquire: () => Promise<CheckedCollectionOpenSource<Context> | null>, signal: AbortSignal, ports: CheckedCollectionOpenPorts): Promise<CheckedCollectionOpenResult<Context>> {
  let owner: DocumentTabTransitionOwner | undefined;
  let publishedDocumentId: string | undefined;
  let publishedRevision: number | undefined;
  let source: CheckedCollectionOpenSource<Context> | null = null;
  try {
    source = await acquire();
    if (!source) return { status: 'not-opened', reason: 'source-unavailable' };
    const admitted = source;
    const current = () => !signal.aborted && admitted.isCurrent();
    const checkedCurrent = async () => current() && await admitted.validateCurrent() && current();
    if (!await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
    const png = admitted.pngBlob;
    const encoded = new Uint8Array(await png.arrayBuffer());
    if (!await checkedCurrent()) { encoded.fill(0); return { status: 'not-opened', reason: 'source-changed' }; }
    let pixels: Awaited<ReturnType<typeof decodeRgba8Png>>;
    try { pixels = await decodeRgba8Png(encoded); } finally { encoded.fill(0); }
    try {
      if (!await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
      const expected = admitted;
      if (pixels.width !== expected.width || pixels.height !== expected.height || await digestGeneralImagePixelBytes(pixels.data) !== expected.sourcePixelDigest || !await checkedCurrent()) return { status: 'not-opened', reason: 'source-changed' };
    } finally { pixels.data.fill(0); }
    const opened = await ports.open(new File([png], `${(admitted.name || 'Image').replace(/\.png$/i, '')}.png`, { type: 'image/png' }), async () => {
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
    const expected = admitted;
    if (!capture || !current() || !ownerCurrent() || !ports.generationIsCurrent(capture.binding.generation)
      || capture.binding.documentId !== publishedDocumentId || capture.binding.revision !== publishedRevision || capture.asset.role !== 'source'
      || capture.asset.width !== expected.width || capture.asset.height !== expected.height) return { status: 'opened-without-capture', owner: publishedOwner, reason: 'capture-unavailable' };
    const capturedPixels = decodeGeneralImagePixels(capture.asset);
    if (!capturedPixels || await digestGeneralImagePixelBytes(capturedPixels) !== expected.sourcePixelDigest || !await checkedCurrent()
      || !ownerCurrent() || !ports.generationIsCurrent(capture.binding.generation)) return { status: 'opened-without-capture', owner: publishedOwner, reason: 'capture-mismatch' };
    const captureIsCurrent = () => current() && ownerCurrent() && ports.generationIsCurrent(capture.binding.generation)
      && capture.binding.documentId === publishedDocumentId && capture.binding.revision === publishedRevision;
    return { status: 'ready', owner: publishedOwner, capture, context: admitted.context, isCurrent: captureIsCurrent,
      validateCurrent: async () => captureIsCurrent() && await checkedCurrent() && captureIsCurrent() };
  } catch {
    return owner ? { status: 'opened-without-capture', owner, reason: 'capture-unavailable' } : { status: 'not-opened', reason: 'open-failed' };
  } finally { source?.release(); }
}
