import { dimensionText } from '@/lib/shell/copyFormat';

export const LOCAL_FRAME_COPY = {
  title: 'On-Device Edit',
  draft: (width: number, height: number) => `Draft at ${dimensionText(width, height)}.`,
  checkedSize: 'Output size.',
  checkedPlacement: 'Output size and framing margins.',
  /** The margins asked for could not be met, and why; read over the photo and in the panel. */
  marginsMissed: {
    enlargement: 'The margins are wider than you asked: on your device a product is enlarged 4 times at most.',
    shadow: 'The margins are wider than you asked, to leave room for the product’s shadow.',
  },
  unavailable: 'This photo could not be framed on your device.',
};
