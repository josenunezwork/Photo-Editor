import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { AutoCorrectionKind, PhotoStatistics } from './photoStatistics';
import { repairAskSpellingV1 } from './spellingRepair';
import { readVagueAsk } from './vagueAskReading';

// Ask's reading of an everyday "fix it" request. It lives apart from `photoStatistics.ts`, which the
// editor's built-in looks install-precache, so the spelling repair and request wording stay in the
// Ask download.

const AUTO_CORRECTION_TARGET = '(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot))';
const AUTO_CORRECTION_ALL_RE = new RegExp(
  `^(?:enhance|auto enhance|auto|auto fix|enhance ${AUTO_CORRECTION_TARGET}|(?:fix|improve) ${AUTO_CORRECTION_TARGET}|make ${AUTO_CORRECTION_TARGET} (?:better|look (?:good|better|great|nice|professional)))$`,
  'u',
);

/** Whole phrases only: unconsumed meaning must keep the existing unserved response. */
export function autoCorrectionKind(text: string): AutoCorrectionKind | null {
  const words = stripConversationalEdgesV1(repairAskSpellingV1(text).text);
  if (AUTO_CORRECTION_ALL_RE.test(words)) return 'all';
  if (/^(?:fix|correct|balance|even out) (?:the )?(?:lighting|exposure)$/u.test(words)) return 'light';
  if (
    /^(?:(?:remove|fix|correct|clear|neutrali[sz]e|get rid of) (?:the |a |any )?(?:(?:colou?r|fluorescent|tungsten) )?cast|(?:fix|correct|balance|even out|neutrali[sz]e) (?:the )?(?:colou?rs?|white balance|colou?r balance)|(?:auto[- ]?)?white balance|(?:make (?:the |its |their )?)?colou?rs? (?:look )?(?:more )?(?:true[- ]to[- ]life|accurate|realistic)|true[- ]to[- ]life colou?rs?)$/u.test(words)
  ) return 'colour';
  const vague = readVagueAsk(text);
  return vague && (vague === 'lighting' ? 'light' : 'all');
}

/**
 * `autoCorrectionKind` for one clause on one photo or marked area. The vague words need the photo open in Ask, which
 * carries exposure evidence: on a set of project photos "clean it up" keeps its fixed recipe, because without a
 * measurement here the whole set would go to the image engine.
 */
export function measuredCorrectionKind(text: string, statistics: PhotoStatistics | null | undefined): AutoCorrectionKind | null {
  return readVagueAsk(text) && !statistics?.exposureEvidence ? null : autoCorrectionKind(text);
}
