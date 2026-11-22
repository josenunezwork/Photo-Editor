import { dimensionText } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_OPERATION_COPY = Object.freeze({
  preparing: 'Preparing your draft on this device…',
  ready: (width: number, height: number) => `Your ${dimensionText(width, height)} draft is ready to review.`,
  checked: 'Checked the edit measurements on this device.',
});
