import { dimensionText } from '@/lib/shell/copyFormat';
import type { GeneralImageRemovalReceipt } from './operationRemoval';

export const GENERAL_IMAGE_OPERATION_COPY = Object.freeze({
  preparing: 'Preparing your draft on this device…',
  draft: (width: number, height: number) => `Draft at ${dimensionText(width, height)}.`,
  needsReview: 'Check the draft on your photo before keeping it.',
  checked: 'Edit measurements passed on this device.',
  skillReview: 'The draft is ready to keep while the visual review runs.',
  skillUnreviewed: 'The draft is ready to review.',
  multipleGlassPanes: 'I found several panes. I can’t make the reflections look consistent across them while preserving what’s behind the glass. Try asking for one pane at a time.',
  removal: (receipt: GeneralImageRemovalReceipt) => {
    switch (receipt.method) {
      case 'clean-sample-fill': return 'Filled the mark from the uniform surface around it.';
      case 'unmix': return 'Recovered detail using the measured transparency of the mark.';
      case 'lama': return 'Reconstructed texture where the mark covered it.';
      case 'patch-synthesis': return 'Rebuilt the texture from the intact area around the mark.';
    }
  },
});
