import type { AskVagueSeen } from './askNextWordsChoiceReadings';

/** The answer where a vague request changed nothing. "Already looks balanced" would contradict "it looks bad". */
export const ASK_VAGUE_SEEN_COPY: Readonly<Record<AskVagueSeen, string>> = Object.freeze({
  dim: 'Almost nothing in this photo is white, so it may be too dark.',
  leans: 'Nothing to fix in the light or color, but the photo leans a little.',
  settled: 'Nothing to fix in the light or color. Say what looks off.',
});

/** Words for the next-step row after Keep and Discard (`AskNextWords`). */
export const ASK_NEXT_WORDS_COPY = Object.freeze({
  group: 'Next steps',
  sameOnOtherPhotos: 'Apply to Other Photos…',
  exportPhoto: 'Export…',
  exportPng: 'Export PNG…',
  /** `ASK_COPY.keptInThisTab` after the line saying where the turn ran; the row's Export… is right under it. */
  keptInThisTabShort: 'kept in this tab only',
  brighter: 'Brighter',
  warmer: 'Warmer',
  contrast: 'More Contrast',
  vibrant: 'More Vibrant',
  sharper: 'Sharper',
  shadows: 'Lift the Shadows',
  clarity: 'Add Clarity',
  denoise: 'Reduce Noise',
  vignette: 'Vignette',
  straighten: 'Straighten',
});
