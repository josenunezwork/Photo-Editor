import { REPAIR_SOURCE_COPY } from './repairSourceCopy';
import { generalImageCohortStore } from '@/lib/automation/generalImage/cohortStore';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { OpenGeneralImageRepairSourceResult, RepairSourceRequest } from '@/lib/automation/generalImage/repairTypes';
import type { GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';

export async function openGeneralImageRepairSource(
  request: RepairSourceRequest, signal: AbortSignal,
  ports: Readonly<{
    open: (file: File, beforePublication: () => Promise<void>, stillAllowed: () => boolean, onPublication: (owner: DocumentTabTransitionOwner) => void) => Promise<boolean>;
    capture: GeneralImageCanvasPort['capture'];
    ownerIsCurrent: (owner: DocumentTabTransitionOwner) => boolean;
    generationIsCurrent: (generation: number) => boolean;
  }>,
): Promise<OpenGeneralImageRepairSourceResult> {
  let owner: DocumentTabTransitionOwner | undefined;
  try {
    const source = await generalImageCohortStore.readRepairSource(request);
    if (!source || signal.aborted) return { status: 'not-opened', reason: REPAIR_SOURCE_COPY.unavailable };
    const opened = await ports.open(new File([source.png], `${(source.name || 'Image').replace(/\.png$/i, '')}.png`, { type: 'image/png' }), async () => {
      if (signal.aborted || !await generalImageCohortStore.isRepairSourceCurrent(source) || signal.aborted) throw new Error(REPAIR_SOURCE_COPY.changed);
    }, () => !signal.aborted, witness => { owner = witness; });
    if (!owner) return { status: 'not-opened', reason: REPAIR_SOURCE_COPY.openFailed };
    if (!opened) return { status: 'opened-without-capture', owner, reason: REPAIR_SOURCE_COPY.captureFailed };
    const publishedOwner = owner;
    const isCurrent = () => ports.ownerIsCurrent(publishedOwner);
    if (signal.aborted || !isCurrent()) return { status: 'opened-without-capture', owner: publishedOwner, reason: REPAIR_SOURCE_COPY.documentChanged };
    const capture = await ports.capture(signal, { selection: 'ignore' });
    if (!capture || signal.aborted || !isCurrent() || !ports.generationIsCurrent(capture.binding.generation) || capture.binding.documentId !== publishedOwner.document?.deref()?.id
      || capture.binding.revision !== publishedOwner.document?.deref()?.revision || capture.asset.width !== source.width || capture.asset.height !== source.height) {
      return { status: 'opened-without-capture', owner: publishedOwner, reason: REPAIR_SOURCE_COPY.captureFailed };
    }
    const pixels = decodeGeneralImagePixels(capture.asset);
    if (!pixels || await digestGeneralImagePixelBytes(pixels) !== source.sourcePixelDigest || signal.aborted || !isCurrent() || !ports.generationIsCurrent(capture.binding.generation)) {
      return { status: 'opened-without-capture', owner: publishedOwner, reason: REPAIR_SOURCE_COPY.captureMismatch };
    }
    const captureIsCurrent = () => isCurrent() && ports.generationIsCurrent(capture.binding.generation)
      && publishedOwner.document?.deref()?.id === capture.binding.documentId
      && publishedOwner.document?.deref()?.revision === capture.binding.revision;
    return { status: 'ready', owner: publishedOwner, capture, context: source.context, isCurrent: captureIsCurrent };
  } catch {
    return owner ? { status: 'opened-without-capture', owner, reason: REPAIR_SOURCE_COPY.captureFailed }
      : { status: 'not-opened', reason: REPAIR_SOURCE_COPY.openFailed };
  }
}
