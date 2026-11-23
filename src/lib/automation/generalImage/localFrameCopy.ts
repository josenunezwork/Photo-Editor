import { dimensionText } from '@/lib/shell/copyFormat';

export const LOCAL_FRAME_COPY = {
  title: 'On-Device Edit',
  draft: (width: number, height: number) => `Draft at ${dimensionText(width, height)}.`,
  checkedSize: 'Output size.',
  checkedPlacement: 'Output size and framing margins.',
  unavailable: 'This photo could not be framed on your device.',
};
