import type { GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkerBackend } from './service';

export interface GeneralImageImageService {
  status(signal: AbortSignal): Promise<NonNullable<GeneralImageWorkerStatus['imageService']>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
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
      return { ...status, imageService };
    },
    propose: (request, signal, deadlineAt) => options.planner.propose(request, signal, deadlineAt),
    imageEdit: (request, signal) => options.imageService.imageEdit(request, signal),
  };
}
