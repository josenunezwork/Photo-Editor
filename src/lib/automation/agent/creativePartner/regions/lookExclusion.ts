import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { SUBJECT_NOUN_RE } from './subjectNouns';

/** Where a look goes when the words leave one part of the photo out of it, or name the one part it is for. */
export type LookExclusionTargetV1 = 'subject' | 'background' | 'non-sky' | 'non-face' | 'left' | 'right' | 'top' | 'bottom';

/** The follow-up wording that builds each target's mask. */
export const LOOK_EXCLUSION_SCOPE_WORDS: Readonly<Record<LookExclusionTargetV1, string>> = Object.freeze({
  subject: 'only the subject', background: 'only the background', 'non-sky': 'not the sky', 'non-face': 'not the face',
  left: 'only the left side', right: 'only the right side', top: 'only the top', bottom: 'only the bottom',
});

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
const LEADING_ARTICLE_RE = new RegExp(`^${ARTICLE} `, 'u');
const BARE_EXCLUDED_PART_RE = new RegExp(`^${ARTICLE} \\p{L}[\\p{L}'-]*(?: \\p{L}[\\p{L}'-]*)?$`, 'u');

function partTarget(thing: string): LookExclusionTargetV1 | null {
  const name = thing.replace(LEADING_ARTICLE_RE, '').replace(/ (?:behind|around) (?:it|this|that|them)$/u, '');
  if (/^(?:original |whole |entire )?(?:background|backdrop)$/u.test(name)) return 'subject';
  if (name === 'sky') return 'non-sky';
  if (/^faces?$/u.test(name)) return 'non-face';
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
  // “Keep the lockers” and “without the product” can ask for something else; “keep the sky” only leaves the sky alone.
  return target && (target === 'subject' || target === 'non-sky' || target === 'non-face' || /ing$/u.test(bare!.verb!) || bare!.verb === 'preserve') ? { wording: clause.trim(), target } : null;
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
  if (!BARE_EXCLUDED_PART_RE.test(text)) return null;
  return { wording: clause.trim(), target: partTarget(text) };
}

const SIDE_WORDS = '(?:left|right|top|upper|bottom|lower)';
const SIDE_NOUN = '(?:side|half|part)';
const SIDE_TARGET_RE = new RegExp(`^(${SIDE_WORDS})(?: ${SIDE_NOUN})?$`, 'u');
const PLACE_ARTICLE = '(?:the |my |our )?';
/** “… (only) on the left side”, “… just the product”, “… to the background only”: the place closes the look. */
const PLACE_AFTER = new RegExp(`^(?<look>.+?),? (?<wording>(?:but )?(?:(?:only|just) (?:(?:on|in|to|for) )?|(?:on|in|to|for|at|near|around|along) (?:only |just )?)${PLACE_ARTICLE}(?<thing>[\\p{L}'-]+(?: [\\p{L}'-]+)?)(?: only)?)$`, 'u');
/** “Brighten the left side a bit”, “make the background warmer”: the place is the look's object. */
const PLACE_OBJECT = new RegExp(`^(?<verb>[\\p{L}]+(?: up| down)?) (?<wording>(?:the |my |our )(?<thing>${SIDE_WORDS} ${SIDE_NOUN}|[\\p{L}'-]+))(?<rest>(?: [\\p{L}'-]+){0,4})$`, 'u');

function placeTarget(thing: string): LookExclusionTargetV1 | null {
  const side = SIDE_TARGET_RE.exec(thing)?.[1];
  if (side) return side === 'upper' ? 'top' : side === 'lower' ? 'bottom' : side as 'left' | 'right' | 'top' | 'bottom';
  // The part a look is for is the one the opposite exclusion would leave it on.
  const left = partTarget(thing);
  return left === 'subject' ? 'background' : left === 'background' ? 'subject' : null;
}

/** “The mug looks a bit grey”, “the background is too dark”: how a named part is, which asks to put it right there. */
const PART_REMARK = new RegExp(`^(?<thing>${ARTICLE} [\\p{L}'-]+(?: [\\p{L}'-]+)?) (?<says>(?:looks?|is|are|seems?|feels?|came out) .+)$`, 'u');
export function readPartRemarkV1(clause: string): Readonly<{ look: string; target: LookExclusionTargetV1 }> | null {
  const groups = PART_REMARK.exec(stripConversationalEdgesV1(repairAskSpellingV1(clause).text))?.groups;
  const target = groups ? placeTarget(groups.thing!.replace(LEADING_ARTICLE_RE, '')) : null;
  return target ? { look: `it ${groups!.says!}`, target } : null;
}

/**
 * Splits one clause that says where its look goes: “more contrast only on the product” is “more contrast” on the
 * subject. A part without a mask (“the label”) is not a place Ask knows, so the clause stays whole. The caller checks
 * that what is left is a look.
 */
export function splitLookPlacementV1(clause: string): Readonly<{ look: string; exclusion: LookExclusionV1 }> | null {
  const text = stripConversationalEdgesV1(repairAskSpellingV1(clause).text, { keepLeadingJust: true });
  const after = PLACE_AFTER.exec(text)?.groups;
  const afterTarget = after ? placeTarget(after.thing!) : null;
  if (after && afterTarget) return { look: after.look!, exclusion: { wording: clause.trim(), target: afterTarget } };
  const remark = readPartRemarkV1(clause);
  if (remark) return { look: remark.look, exclusion: { wording: clause.trim(), target: remark.target } };
  const object = PLACE_OBJECT.exec(text)?.groups;
  const objectTarget = object ? placeTarget(object.thing!) : null;
  if (!object || !objectTarget || /^ of\b/u.test(object.rest!)) return null;
  return { look: `${object.verb!} it${object.rest!}`, exclusion: { wording: clause.trim(), target: objectTarget } };
}
