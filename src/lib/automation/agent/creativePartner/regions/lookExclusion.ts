import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { SUBJECT_NOUN_RE } from './subjectNouns';

/** Where a look goes when the words leave one part of the photo out of it. */
export type LookExclusionTargetV1 = 'subject' | 'background' | 'non-sky';

export interface LookExclusionV1 {
  /** The person's own words for what to leave alone. */
  readonly wording: string;
  /** Null when Ask has no mask for the part, as for “the label”: the look must wait for an area. */
  readonly target: LookExclusionTargetV1 | null;
}

const ARTICLE = '(?:the|my|our|this|that|its|their|his|her)';
const THING = String.raw`(?<thing>(?:${ARTICLE} )?\p{L}[\p{L}'-]*(?: \p{L}[\p{L}'-]*){0,4}?)`;
const UNTOUCHED = '(?:as (?:it|they) (?:is|are|was|were)|as is|(?:just )?the way (?:it|they) (?:is|are|was|were)|alone|unchanged|untouched|intact|the same)';
const FORMS: readonly RegExp[] = [
  new RegExp(`^(?:not|except(?: for)?|excluding|apart from) (?:on |to |in )?${THING}$`, 'u'),
  new RegExp(`^(?:without|(?:do not|don't)) (?:chang(?:e|ing)|affect(?:ing)?|touch(?:ing)?|alter(?:ing)?) ${THING}$`, 'u'),
  new RegExp(`^(?:while )?(?:keep|keeping|leave|leaving|preserve|preserving) ${THING} ${UNTOUCHED}$`, 'u'),
];
/** Said with a look, a bare “and keep the background” or “preserving the product” leaves that part out too. */
const BARE_FORM = new RegExp(`^(?:while )?(?<verb>keep|keeping|leave|leaving|preserve|preserving|without) ${THING}$`, 'u');
const INSIDE = /^(?<head>.+?),? (?<excluded>(?:but not|except(?: for)?|excluding|apart from|without (?:changing|affecting|touching|altering)) .+)$/iu;

function partTarget(thing: string): LookExclusionTargetV1 | null {
  const name = thing.replace(new RegExp(`^${ARTICLE} `, 'u'), '').replace(/ (?:behind|around) (?:it|this|that|them)$/u, '');
  if (/^(?:original |whole |entire )?(?:background|backdrop)$/u.test(name)) return 'subject';
  if (name === 'sky') return 'non-sky';
  return name === 'foreground' || name === 'main subject' || SUBJECT_NOUN_RE.test(name) ? 'background' : null;
}

/** Reads a clause that only leaves a part out: “not the background”, “keep the product as it is”. */
export function readLookExclusionV1(clause: string): LookExclusionV1 | null {
  const text = stripConversationalEdgesV1(repairAskSpellingV1(clause).text).replace(/ instead$/u, '');
  for (const form of FORMS) {
    const thing = form.exec(text)?.groups?.thing;
    if (!thing) continue;
    const target = partTarget(thing);
    // “Not too much” and “not that dark” describe the look. An unknown part needs an article to be a part.
    if (target || /^(?:the|my|our|its|their|his|her) /u.test(thing)) return { wording: clause.trim(), target };
  }
  return null;
}

/** As above, for a clause beside a look, where naming the part alone is enough. */
export function readLookExclusionBesideLookV1(clause: string): LookExclusionV1 | null {
  const full = readLookExclusionV1(clause);
  if (full) return full;
  const bare = BARE_FORM.exec(stripConversationalEdgesV1(clause))?.groups;
  const target = bare ? partTarget(bare.thing!) : null;
  // “Keep the lockers” and “without the product” can ask for something else.
  return target && (target === 'subject' || /ing$/u.test(bare!.verb!) || bare!.verb === 'preserve') ? { wording: clause.trim(), target } : null;
}

/** Splits an exclusion said inside one clause: “darken it except the background”. */
export function splitLookExclusionV1(clause: string): Readonly<{ look: string; exclusion: LookExclusionV1 }> | null {
  const groups = INSIDE.exec(clause.trim())?.groups;
  const exclusion = groups ? readLookExclusionV1(groups.excluded!) : null;
  return exclusion ? { look: groups!.head!.replace(/\b(?:everything|everywhere)$/iu, 'it'), exclusion } : null;
}

/** “… and the label” after an exclusion, or “everything but the background”: a bare part, left out as well. */
export function readBareExcludedPartV1(clause: string): LookExclusionV1 | null {
  const text = stripConversationalEdgesV1(clause);
  if (!new RegExp(`^${ARTICLE} \\p{L}[\\p{L}'-]*(?: \\p{L}[\\p{L}'-]*)?$`, 'u').test(text)) return null;
  return { wording: clause.trim(), target: partTarget(text) };
}
