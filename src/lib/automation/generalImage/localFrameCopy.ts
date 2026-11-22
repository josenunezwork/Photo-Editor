import { dimensionText } from '@/lib/shell/copyFormat';

export const LOCAL_FRAME_COPY = {
  title: 'On-Device Edit',
  ready: (width: number, height: number) => `Draft ready at ${dimensionText(width, height)}.`,
  checkedSize: 'Output size.',
  checkedPlacement: 'Output size and framing margins.',
  unavailable: 'This photo could not be framed on your device.',
};
