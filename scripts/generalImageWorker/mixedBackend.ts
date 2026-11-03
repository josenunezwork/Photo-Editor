import type { GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkerBackend } from './service';
import type { GeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceTypes';
import { parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import type { OriginalReferenceCall } from './originalReferenceBinding';

export interface GeneralImageImageService {
  status(signal: AbortSignal): Promise<NonNullable<GeneralImageWorkerStatus['imageService']>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  originalReferenceCapability?():GeneralImageOriginalReferenceCapability;
  imageEditWithOriginalReference?(request:GeneralImageServiceRequest,signal:AbortSignal,reference:OriginalReferenceCall):Promise<GeneralImageServiceResult>;
}

/** A task chooses one image service; planner failure or image failure never changes recipients. */
export function createGeneralImageMixedBackend(options: Readonly<{ planner: GeneralImageWorkerBackend; imageService: GeneralImageImageService }>): GeneralImageWorkerBackend {
  return {
    async status(signal) {
      const status = await options.planner.status(signal);
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      let imageService: GeneralImageWorkerStatus['imageService'] = null;
      try { imageService = await options.imageService.status(signal); }
      catch (error) { if (signal.aborted) throw error; }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const {originalReference:_plannerReference,...plannerStatus}=status;
      const reference=options.imageService.imageEditWithOriginalReference?parseGeneralImageOriginalReferenceCapability(options.imageService.originalReferenceCapability?.()):null;
      return { ...plannerStatus, ...(reference&&imageService&&reference.executionRevision===imageService.executionRevision?{originalReference:reference}:{}), ...(status.cohortSelection ? { cohortSelection: { ...status.cohortSelection, ready: status.cohortSelection.ready && typeof options.planner.selectRepresentative === 'function' } } : {}), ...(status.collectionSelection ? { collectionSelection: { ...status.collectionSelection, ready: status.collectionSelection.ready && typeof options.planner.selectRepresentative === 'function' } } : {}), imageService };
    },
    ...(options.planner.selectImageVariant ? { selectImageVariant: (request, signal, deadlineAt) => options.planner.selectImageVariant!(request, signal, deadlineAt) } satisfies Pick<GeneralImageWorkerBackend, 'selectImageVariant'> : {}),
    ...(options.planner.selectRepresentative ? { selectRepresentative: (request, signal) => options.planner.selectRepresentative!(request, signal) } satisfies Pick<GeneralImageWorkerBackend, 'selectRepresentative'> : {}),
    ...(options.planner.proposeCollectionRepair ? { proposeCollectionRepair: (request, signal, deadlineAt) => options.planner.proposeCollectionRepair!(request, signal, deadlineAt) } satisfies Pick<GeneralImageWorkerBackend, 'proposeCollectionRepair'> : {}),
    ...(options.planner.reviewIntermediate ? { reviewIntermediate: (request, signal, deadlineAt) => options.planner.reviewIntermediate!(request, signal, deadlineAt) } satisfies Pick<GeneralImageWorkerBackend, 'reviewIntermediate'> : {}),
    propose: (request, signal, deadlineAt) => options.planner.propose(request, signal, deadlineAt),
    ...(options.imageService.imageEditWithOriginalReference?{imageEditWithOriginalReference:(request,signal,reference)=>options.imageService.imageEditWithOriginalReference!(request,signal,reference)} satisfies Pick<GeneralImageWorkerBackend,'imageEditWithOriginalReference'>:{}),
    imageEdit: (request, signal) => options.imageService.imageEdit(request, signal),
  };
}
