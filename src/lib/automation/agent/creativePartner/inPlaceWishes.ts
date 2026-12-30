import { EVERYDAY_OBJECT_WORDS } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { SUBJECT_PRODUCT_NOUN_SOURCE } from '@/lib/automation/agent/creativePartner/regions/subjectNouns';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/**
 * Wishes Ask carries out as soon as they are sent, because nothing of the photo changes: a selection, and a window that
 * shows its result before it is kept. And the whole photo turned or mirrored: that can mean only one thing, loses no pixel,
 * and one Undo turns it back.
 */
export type InPlaceWish =
  | Readonly<{ kind: 'page' }>
  | Readonly<{ kind: 'turn'; how: PhotoTurn }>
  /** `but`: everything else. `noun`: the person's own word, where the app cannot check that it found just that. */
  | Readonly<{ kind: 'select'; what: 'sky' | 'subject' | 'thing'; but: boolean; noun: string | null }>;

const TURNS = { 'editor.image.rotate-90-ccw': 'left', 'editor.image.rotate-90-cw': 'right', 'editor.image.rotate-180': 'half', 'editor.image.flip-horizontal': 'horizontal', 'editor.image.flip-vertical': 'vertical' } as const;
export type PhotoTurn = (typeof TURNS)[keyof typeof TURNS];
const isTurn = (id: string | null): id is keyof typeof TURNS => id !== null && Object.hasOwn(TURNS, id);

const FLAT_THING = '(?:(?:the|this|that|my|our|a) (?:\\p{L}+ )?(?:page|poster|screen|sign|receipt|document|letter|whiteboard|book page))';
const PAGE_WISHES = [
  new RegExp(`^(?:make|get|turn|lay|have) ${FLAT_THING} (?:look |be |lie |all |completely |perfectly |nice and )*(?:flat|straight|square|rectangular)(?: again)?$`, 'u'),
  new RegExp(`^(?:straighten|square) (?:out |up )?${FLAT_THING}(?: out| up)?$`, 'u'),
  // "Flatten the document" merges its layers.
  new RegExp(`^flatten (?:out )?(?!\\p{L}+ document)${FLAT_THING}(?: out)?$`, 'u'),
  new RegExp(`^(?:show|see|view|make|turn|get) (?:me )?${FLAT_THING} (?:look |to look |as |like |if |it is |it's |it was |seen |taken |shot |straight )*(?:from the front|head[- ]on)$`, 'u'),
];

const PICKS = /^(?:select|pick out) (?:only |just )?/u;
const ALL_BUT = /^(?:everything|all)(?: (?:in|on) (?:the|this) (?:photo|picture|image))? (?:but|except(?: for)?|apart from|other than|besides|around) /u;
const ARTICLE = /^(?:the|this|that|my|our|a|an) /u;
const SUBJECT = /^(?:(?:main )?(?:subject|product|object|item|thing)|foreground)$/u;
/** People and animals are what Select Subject knows best. */
const LIVING = /^(?:person|man|woman|girl|boy|child|kid|baby|model|people|couple|bride|dog|puppy|cat|kitten|pet|animal|horse|bird)$/u;
const THING = new RegExp(`^(?:\\p{L}+ )?(?:${SUBJECT_PRODUCT_NOUN_SOURCE}|${EVERYDAY_OBJECT_WORDS.join('|')}|car|flowers?|plant|hat|plate|cake|statue)$`, 'u');

/** "Drop it": the open draft goes, and not only its last change. */
export const dropsTheDraft = (message: string): boolean =>
  /^(?:drop|discard|bin|trash|throw (?:it |this |that )?away|get rid of)(?: (?:it|this|that|the draft|this draft|everything))?$/u.test(stripConversationalEdgesV1(message).toLowerCase().replace(/[.!?]+$/u, ''));

export function readInPlaceWish(message: string): InPlaceWish | null {
  const words = stripConversationalEdgesV1(message).toLowerCase().replace(/[.!?]+$/u, '');
  if (PAGE_WISHES.some(form => form.test(words))) return { kind: 'page' };
  const tool = sureToolIdForAsk(words);
  if (isTurn(tool)) return { kind: 'turn', how: TURNS[tool] };
  if (!PICKS.test(words)) return null;
  const asked = words.replace(PICKS, ''), but = ALL_BUT.test(asked), noun = asked.replace(ALL_BUT, '').replace(ARTICLE, '');
  if (/^(?:whole |entire |blue )?sky$/u.test(noun)) return { kind: 'select', what: 'sky', but, noun: null };
  if (/^background$/u.test(noun)) return { kind: 'select', what: 'subject', but: !but, noun: null };
  if (SUBJECT.test(noun)) return { kind: 'select', what: 'subject', but, noun: null };
  if (LIVING.test(noun)) return { kind: 'select', what: 'subject', but, noun };
  // Everything around a thing is the way Select Background looks at the photo; one thing by its name needs the finder.
  return THING.test(noun) ? { kind: 'select', what: but ? 'subject' : 'thing', but, noun } : null;
}
