import { IMAGE_ENGINE_FALLBACK_COPY } from './imageEngineFallbackCopy';

/**
 * What Ask says to a request the device cannot do, naming the nearest thing that can. Each line is one plain
 * sentence and names a tool or a request that exists; a line that names nothing real is worse than the plain refusal.
 */
export const NEAREST_ON_DEVICE_COPY = Object.freeze({
  redEye: 'To fix red eyes, select around each eye, then use Remove Red-eye in the Edit menu.',
  reshape: 'To reshape a face or body by hand, use Liquify in the toolbar.',
  face: 'Changing a face needs the image engine; Liquify in the toolbar can reshape it by hand.',
  snow: 'Snow needs the image engine; here I can make it look like winter.',
  newContent: 'New things in the photo need the image engine; here I can change its light and colour.',
  newScene: `${IMAGE_ENGINE_FALLBACK_COPY.backgroundNeed} ${IMAGE_ENGINE_FALLBACK_COPY.backgroundOffers}`,
});

const PERSON = '(?:me|him|her|them|us|my|his|their|our|the (?:person|man|woman|girl|boy|guy|kid|child|model|people))';
const NEAREST: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bred[- ]?eyes?\b/iu, NEAREST_ON_DEVICE_COPY.redEye],
  [new RegExp(`\\b(?:make|making) ${PERSON} (?:look )?(?:a (?:bit|little) )?(?:thinner|slimmer|skinnier|taller|shorter|fatter|bigger|smaller)\\b|\\b(?:slim|thin) ${PERSON}(?: down)?\\b`, 'iu'), NEAREST_ON_DEVICE_COPY.reshape],
  [new RegExp(`\\b(?:open|close) ${PERSON} eyes\\b|\\bmake ${PERSON} (?:smile|laugh|look happ(?:y|ier))\\b|\\b(?:add|give \\w+) a smile\\b|\\bchange ${PERSON} (?:face|expression|hair ?style)\\b|\\bremove (?:the |my |his |her )?wrinkles\\b`, 'iu'), NEAREST_ON_DEVICE_COPY.face],
  [/^(?:please )?(?:add|put in|make it) (?:some )?snow(?:ing|y)?\b/iu, NEAREST_ON_DEVICE_COPY.snow],
  [/^(?:please )?(?:add|put in|insert|draw|paint in) (?:an? |some |the )?(?:rainbow|rain|fog|mist|sun|sunshine|moon|stars?|birds?|clouds?|people|person|flowers?|fireworks|lens flare|butterfl(?:y|ies)|trees?|reflection)\b/iu, NEAREST_ON_DEVICE_COPY.newContent],
  [/\b(?:put|place|set|show) (?:it|this|that|them|the \w+) (?:on|in|onto|at|against) (?:an?|the|some) (?!(?:layer|new layer|own layer|separate layer)\b)\w+/iu, NEAREST_ON_DEVICE_COPY.newScene],
];

/** The nearest on-device answer for a request the device cannot do, or null when none of these is about it. */
export function describeNearestOnDeviceV1(wording: string): string | null {
  return NEAREST.find(([pattern]) => pattern.test(wording))?.[1] ?? null;
}
