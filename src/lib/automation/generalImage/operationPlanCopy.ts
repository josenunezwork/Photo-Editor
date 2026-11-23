import { dimensionText } from '@/lib/shell/copyFormat';
import type { GeneralImageRemovalReceipt } from './operationRemoval';

export const GENERAL_IMAGE_OPERATION_COPY = Object.freeze({
  preparing: 'Preparing your draft on this device…',
  ready: (width: number, height: number) => `Your ${dimensionText(width, height)} draft is ready to review.`,
  checked: 'Edit measurements passed on this device.',
  skillReview: 'The draft is ready to keep while the visual review runs.',
  skillUnreviewed: 'The draft is ready to review.',
  removal: (receipt: GeneralImageRemovalReceipt) => {
    switch (receipt.method) {
      case 'clean-sample-fill': return 'Filled the mark from the uniform surface around it.';
      case 'unmix': return 'Recovered detail using the measured transparency of the mark.';
      case 'lama': return 'Reconstructed texture where the mark covered it.';
    }
  },
});
