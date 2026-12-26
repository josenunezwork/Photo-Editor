import type { GeneralImagePartialPreviewListener, GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkerBackend } from './service';
import type { GeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceTypes';
import { parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import type { OriginalReferenceCall } from './originalReferenceBinding';
import type { GeneralImageProviderRefusal } from '@/lib/automation/generalImage/imageProviderRefusal';
import type { DirectPictureCall } from './geminiDirectPicture';

export interface GeneralImageImageService {
  /** With the service a running task was approved for, says that one while it can still take the task. */
  status(signal: AbortSignal, approvedService?: GeneralImageWorkerStatus['imageService']): Promise<NonNullable<GeneralImageWorkerStatus['imageService']>>;
  imageEditMany?(request: GeneralImageServiceRequest, count: 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<GeneralImageServiceResult>;
  originalReferenceCapability?():GeneralImageOriginalReferenceCapability;
  imageEditWithOriginalReference?(request:GeneralImageServiceRequest,signal:AbortSignal,reference:OriginalReferenceCall):Promise<GeneralImageServiceResult>;
  /** One call with the person's own words (ADR draft-quickedit). Absent where the service has no such call. */
  directPicture?: DirectPictureCall;
}

/** A task chooses one image service; planner failure or image failure never changes recipients. */
export function createGeneralImageMixedBackend(options: Readonly<{
  planner: GeneralImageWorkerBackend;
  imageService: GeneralImageImageService;
  providerRefusal?: (activeProvider: string | undefined) => GeneralImageProviderRefusal | undefined;
  /** A newer, unpriced image model seen in the Gemini list; told only while Gemini is the image recipient. */
  newerGeminiImageModel?: () => string | null;
  picturesInUse?: GeneralImageWorkerBackend['picturesInUse'];
}>): GeneralImageWorkerBackend {
  return {
    ...(options.providerRefusal ? { orderedImageProviders: true } : {}),
    ...(options.picturesInUse ? { picturesInUse: options.picturesInUse } : {}),
    async status(signal, approvedService) {
      const status = await options.planner.status(signal);
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      let imageService: GeneralImageWorkerStatus['imageService'] = null;
      try { imageService = await (approvedService ? options.imageService.status(signal, approvedService) : options.imageService.status(signal)); }
      catch (error) { if (signal.aborted) throw error; }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const {originalReference:_plannerReference,...plannerStatus}=status;
      const reference=options.imageService.imageEditWithOriginalReference?parseGeneralImageOriginalReferenceCapability(options.imageService.originalReferenceCapability?.()):null;
      const imageProviderRefusal = options.providerRefusal?.(imageService?.provider);
      const newerImageModel = imageService?.provider === 'gemini' ? options.newerGeminiImageModel?.() : null;
      return { ...plannerStatus, ...(newerImageModel ? { newerModels: [...status.newerModels ?? [], newerImageModel] } : {}), ...(reference&&imageService&&reference.executionRevision===imageService.executionRevision?{originalReference:reference}:{}), ...(status.collectionSelection ? { collectionSelection: { ...status.collectionSelection, ready: status.collectionSelection.ready && typeof options.planner.selectRepresentative === 'function' } } : {}), imageService, ...(imageProviderRefusal ? { imageProviderRefusal } : {}) };
    },
    ...(options.planner.selectRepresentative ? { selectRepresentative: (request, signal) => options.planner.selectRepresentative!(request, signal) } satisfies Pick<GeneralImageWorkerBackend, 'selectRepresentative'> : {}),
    ...(options.planner.proposeCollectionRepair ? { proposeCollectionRepair: (request, signal, deadlineAt) => options.planner.proposeCollectionRepair!(request, signal, deadlineAt) } satisfies Pick<GeneralImageWorkerBackend, 'proposeCollectionRepair'> : {}),
    propose: (request, signal, deadlineAt) => options.planner.propose(request, signal, deadlineAt),
    ...(options.imageService.imageEditWithOriginalReference?{imageEditWithOriginalReference:(request,signal,reference)=>options.imageService.imageEditWithOriginalReference!(request,signal,reference)} satisfies Pick<GeneralImageWorkerBackend,'imageEditWithOriginalReference'>:{}),
    ...(options.imageService.imageEditMany ? { imageEditMany: (request, count, signal, onPartial) => onPartial ? options.imageService.imageEditMany!(request, count, signal, onPartial) : options.imageService.imageEditMany!(request, count, signal) } satisfies Pick<GeneralImageWorkerBackend, 'imageEditMany'> : {}),
    imageEdit: (request, signal, onPartial) => onPartial ? options.imageService.imageEdit(request, signal, onPartial) : options.imageService.imageEdit(request, signal),
    ...(options.imageService.directPicture ? { directPicture: options.imageService.directPicture } : {}),
    ...(options.planner.warmup ? { warmup: () => options.planner.warmup!() } satisfies Pick<GeneralImageWorkerBackend, 'warmup'> : {}),
    ...(options.planner.close ? { close: () => options.planner.close!() } satisfies Pick<GeneralImageWorkerBackend, 'close'> : {}),
  };
}
