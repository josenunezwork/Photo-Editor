import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from './spellingRepair';

const AGAIN_RE = /^(?:(?:do|apply) (?:it|that|this|the same(?: thing)?) )?(?:again|once more|one more time)$|^(?:the )?same again$/u;
const OTHER_SIDE_RE = /^(?:do |apply |put )?(?:(?:the same|it|that|this) )?(?:(?:only|now) )?(?:(?:on|to|for|in) )?(?:the )?(?:other|opposite) (?:side|half|end)(?: instead)?(?<also>,? (?:too|as well|also))?$/u;
const OPPOSITE: Readonly<Record<string, string>> = Object.freeze({
  left: 'right', right: 'left', top: 'bottom', bottom: 'top', upper: 'lower', lower: 'upper',
});
const SIDE_RE = /\b(?:left|right|top|bottom|upper|lower)\b/giu;

/**
 * Words that only point back at an earlier request, as the request they stand for: “again” is the last one said again,
 * “the other side” moves the last side named to its opposite, and “the other side too” asks for the same there as well.
 * `earlier` is newest first. Words that say what to do themselves come back unchanged.
 */
export function resolveAskBackReferenceV1(text: string, earlier: readonly string[]): string {
  const words = stripConversationalEdgesV1(repairAskSpellingV1(text).text, { keepAdditiveTail: true });
  if (AGAIN_RE.test(words)) return earlier[0] ?? text;
  const other = OTHER_SIDE_RE.exec(words);
  if (!other) return text;
  const sided = earlier.find(item => new RegExp(SIDE_RE.source, 'iu').test(item));
  if (!sided) return text;
  const flipped = sided.replace(SIDE_RE, side => OPPOSITE[side.toLowerCase()]!);
  if (other.groups?.also) return flipped;
  return `only the ${new RegExp(SIDE_RE.source, 'iu').exec(flipped)![0].toLowerCase()} side`;
}
