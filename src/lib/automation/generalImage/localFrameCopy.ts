import { dimensionText } from '@/lib/shell/copyFormat';

/** As `localFrameRunner` caps it: a product is drawn at most this many times its own pixels. */
export const LOCAL_FRAME_ENLARGEMENT_LIMIT = 4;

export const LOCAL_FRAME_COPY = {
  title: 'On-Device Edit',
  draft: (width: number, height: number) => `Draft at ${dimensionText(width, height)}.`,
  checkedSize: 'Output size.',
  checkedPlacement: 'Output size and framing margins.',
  /** The margins asked for could not be met, and why; read over the photo and in the panel. */
  marginsMissed: {
    enlargement: `The margins are wider than you asked: on your device a product is enlarged ${LOCAL_FRAME_ENLARGEMENT_LIMIT} times at most.`,
    shadow: 'The margins are wider than you asked, to leave room for the product’s shadow.',
  },
  unavailable: 'This photo could not be framed on your device.',
};
