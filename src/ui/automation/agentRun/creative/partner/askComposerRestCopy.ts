/** Words of the resting composer: the example lines, the recall key's name and the recalled request's place. */
export const ASK_COMPOSER_REST_COPY = Object.freeze({
  /** Shown as an example of words Ask serves; the first letter drops to lower case so it reads mid-sentence. */
  tryExample: (words: string) => `Try “${words.charAt(0).toLowerCase()}${words.slice(1)}”`,
  recall: 'Earlier requests',
  acceptExample: 'Use this example',
  recallPosition: (n: number, of: number) => `${n} / ${of}`,
});
