import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from './methodRecipeTypes';

/**
 * What a person answers once for a whole run of a Look, instead of photo by photo. An answer is never part of a saved Look: it
 * belongs to the run's settings, so a run with another answer is another run. `ask` holds the photo, as without an answer.
 */
export const SMALL_PHOTOS_ANSWERS = ['ask', 'finish', 'larger', 'keep-size'] as const;
/** For a photo whose product would need more enlargement than the Look allows. */
export type SmallPhotosAnswer = typeof SMALL_PHOTOS_ANSWERS[number];
/** For words on the background beside the product. */
export type BesideAnswer = 'ask' | 'leave-out';
/** For a photo with several loose pieces. */
export type PiecesAnswer = 'ask' | 'together';

export interface MethodRunAnswers {
  readonly smallPhotos?: SmallPhotosAnswer;
  readonly beside?: BesideAnswer;
  readonly pieces?: PiecesAnswer;
}

/** The words for each answer, for every place that offers them. */
export const SMALL_PHOTOS_WORDS: Readonly<Record<SmallPhotosAnswer, string>> = {
  ask: 'Hold the photo for a person.',
  finish: 'The size asked for, with the product smaller in the frame.',
  larger: `Enlarge the product up to ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxEnlargement} times. It can look softer.`,
  'keep-size': 'Keep the product at the size it has in the photo.',
};

/** `finish` moves the margin that a ground line (`baseline`) is placed in, so a run with one takes only the other answers. */
export const smallPhotosAnswerFits = (answer: SmallPhotosAnswer | undefined, baseline: number | undefined): boolean =>
  answer !== 'finish' || baseline === undefined;

export const isSmallPhotosAnswer = (value: unknown): value is SmallPhotosAnswer =>
  (SMALL_PHOTOS_ANSWERS as readonly unknown[]).includes(value);

/**
 * How a small photo came out in a run that nobody answers: only what is known from this one picture. Shares of the frame are
 * along the side that the product fills most.
 */
export interface StandsSmaller {
  /** `enlarged`: as large as the Look asks for, by enlarging it more than the Look allows. */
  readonly why: 'stands-smaller' | 'enlarged';
  readonly scale: number;
  readonly fills: number;
  /** What the Look asks for with this product in this frame, beside a logo too. It is no measure of the other photos. */
  readonly asked: number;
  /** Enlarged more than the Look allows, so it may look soft. */
  readonly pastLook?: true;
}

/** The answers as run settings, without `ask`: a run that nobody answered keeps the settings it had before there were answers. */
export function givenMethodRunAnswers({ smallPhotos, beside, pieces }: MethodRunAnswers = {}): MethodRunAnswers | undefined {
  const given: MethodRunAnswers = {
    ...(smallPhotos && smallPhotos !== 'ask' ? { smallPhotos } : {}),
    ...(beside && beside !== 'ask' ? { beside } : {}),
    ...(pieces && pieces !== 'ask' ? { pieces } : {}),
  };
  return Object.keys(given).length ? given : undefined;
}
