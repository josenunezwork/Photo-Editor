import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { AutoCorrectionKind, PhotoStatistics } from './photoStatistics';
import { repairAskSpellingV1 } from './spellingRepair';
import { askPartsV1, isVagueBackdropAskV1, readVagueAsk } from './vagueAskReading';

// Ask's reading of an everyday "fix it" request. It lives apart from `photoStatistics.ts`, which the
// editor's built-in looks install-precache, so the spelling repair and request wording stay in the
// Ask download.

const AUTO_CORRECTION_TARGET = '(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot))';
const AUTO_CORRECTION_ALL_RE = new RegExp(
  `^(?:enhance|auto enhance|auto|auto fix|enhance ${AUTO_CORRECTION_TARGET}|(?:fix|improve) ${AUTO_CORRECTION_TARGET}|make ${AUTO_CORRECTION_TARGET} (?:better|look (?:good|better|great|nice|professional))|(?:(?:the|its) )?colou?rs? (?:look|looks|seem|seems|are|feel|feels) (?:(?:a (?:little )?bit|slightly|really|so|very|kind of|kinda) )?(?:off|wrong|weird|odd|strange))$`,
  'u',
);

/** The words that name the correction, on any photo. Whole phrases only: unconsumed meaning must keep the existing unserved response. */
export function namedCorrectionKind(text: string): AutoCorrectionKind | null {
  const words = stripConversationalEdgesV1(repairAskSpellingV1(text).text);
  if (AUTO_CORRECTION_ALL_RE.test(words)) return 'all';
  if (/^(?:fix|correct|balance|even out) (?:the )?(?:light|lighting|exposure)$/u.test(words)) return 'light';
  if (
    /^(?:(?:remove|fix|correct|clear|neutrali[sz]e|get rid of) (?:the |a |any )?(?:(?:colou?r|fluorescent|tungsten) )?cast|(?:fix|correct|balance|even out|neutrali[sz]e) (?:the )?(?:colou?rs?|white balance|colou?r balance)|(?:auto[- ]?)?white balance|(?:make (?:the |its |their )?)?colou?rs? (?:look )?(?:more )?(?:true[- ]to[- ]life|accurate|realistic)|true[- ]to[- ]life colou?rs?)$/u.test(words)
  ) return 'colour';
  return null;
}

/**
 * A message that says only that something is wrong, or only "make it better", in one part or several ("it looks bad, fix
 * it"). One part that names a change or a thing makes the whole message specific, so this never picks out a vague part:
 * read alone, "it looks bad" beside "darken it" would lift a photo the person wants darker.
 */
export function readVagueMessageV1(text: string): Readonly<{ kind: 'all' | 'light'; complaint: boolean }> | null {
  const parts = readVagueAsk(text) ? [text] : askPartsV1(text), vague = parts.map(readVagueAsk), said = vague.filter(Boolean);
  if (parts.length === 0 || parts.some((part, index) => !vague[index] && namedCorrectionKind(part) !== 'all')) return null;
  return { kind: said.length > 0 && said.every(reading => reading === 'lighting') ? 'light' : 'all',
    complaint: said.some(reading => reading === 'complaint' || reading === 'lighting') };
}

/** What a whole message asks the measured correction for. Never pass one clause of a longer message: use `namedCorrectionKind`. */
export const autoCorrectionKind = (text: string): AutoCorrectionKind | null => namedCorrectionKind(text) ?? readVagueMessageV1(text)?.kind ?? null;

/**
 * `autoCorrectionKind` on one photo or marked area. The vague words need the photo open in Ask, which carries exposure
 * evidence: on a set of project photos "clean it up" keeps its fixed recipe, because without a measurement here the
 * whole set would go to the image engine.
 */
export const measuredCorrectionKind = (text: string, statistics: PhotoStatistics | null | undefined): AutoCorrectionKind | null =>
  statistics?.exposureEvidence ? autoCorrectionKind(text) : namedCorrectionKind(text);

/**
 * The statistics Ask reads one message with. The exposure evidence is what turns the vague words on, so it goes only
 * with a message that is vague as a whole; beside anything specific each part keeps the reading a batch gives it.
 */
export function statisticsForAskV1<T extends PhotoStatistics | null | undefined>(text: string, statistics: T): T {
  if (!statistics?.exposureEvidence || autoCorrectionKind(text) !== null || isVagueBackdropAskV1(text)) return statistics;
  const { exposureEvidence: _evidence, ...plain } = statistics;
  return plain as PhotoStatistics as T;
}
