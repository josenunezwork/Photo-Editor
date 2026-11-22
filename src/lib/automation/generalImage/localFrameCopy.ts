import { dimensionText } from '@/lib/shell/copyFormat';

export const LOCAL_FRAME_COPY = {
  title: 'On-Device Edit',
  ready: (width: number, height: number) => `Draft ready at ${dimensionText(width, height)}.`,
  unavailable: 'This photo could not be framed on your device.',
};
