import type { ProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import type { AskPhotoFacts } from '@/ui/canvas/agent/partner/askPhotoFacts';
import type { AskStarterSubjectStatus } from './askPresentationTypes';

/**
 * Which jobs an empty box offers for the open photo, and in what order. It only chooses among the catalogue's jobs by
 * id: a job's words, route and Paid badge never change here, and a job left out is still found by typing its name.
 */
export type AskStarterFit = Readonly<{
  photoId: string;
  /** Jobs that would do nothing, or only be refused, on this photo. */
  hide: readonly string[];
  /** Jobs that would be refused on this device without the image engine. */
  hideOnDevice?: readonly string[];
  /** Jobs that come first, most likely first; the rest keep the catalogue's order. */
  first: readonly string[];
  /** Jobs the project's Look argues against: after every other job. */
  last: readonly string[];
  /** The photo itself has been read, so the order is final for as long as it is open. */
  read?: boolean;
}>;

/** What the project's instructions and saved Look ask for, as far as the starters can serve it. */
export type AskProjectWants = Readonly<{
  background: 'white' | 'other' | null;
  shadow: 'add' | 'remove' | null;
}>;

const NEGATED = /\b(?:avoid|no|not|never|without|don[’']t|instead of|off[- ]white)\b/iu;

/**
 * Reads the instructions no check enforces (`rules.noted`) and the Look's words ("White · Square · soft shadow", or its
 * saved name). A Look is the more exact of the two, so it wins. Wording that is not understood changes nothing.
 */
export function readAskProjectWants(noted: readonly string[], look: string | null): AskProjectWants {
  // An "Avoid …" line is negative to its end; any other line is read one phrase at a time.
  const asked = noted.flatMap(line => (/^avoid\b/iu.test(line) ? [] : line.split(/[\n.,;]+/u))).filter(phrase => !NEGATED.test(phrase));
  const lookName = look?.split('·')[0]!.trim() ?? '';
  const lookWhite = /^white$/iu.test(lookName) || /\bwhite\s+(?:background|backdrop|studio)\b/iu.test(lookName) && !NEGATED.test(lookName);
  const background = lookWhite ? 'white'
    : /^(?:light gr[ea]y|#[\da-f]{6})$/iu.test(lookName) ? 'other'
      : asked.some(phrase => /\bwhite\s+(?:background|backdrop)s?\b|\b(?:background|backdrop)s?\b.*\bwhite\b|\bon\s+(?:a\s+)?(?:pure\s+|plain\s+)?white\b/iu.test(phrase)) ? 'white' : null;
  const shadow = look && /\bshadow removed\b|\bno shadows?\b/iu.test(look) ? 'remove'
    : look && /\bsoft shadow\b/iu.test(look) || asked.some(phrase => /\b(?:add|soft|natural|contact)\b.*\bshadows?\b/iu.test(phrase)) ? 'add' : null;
  return { background, shadow };
}

/** Everything the device itself does to colour or tone; `looks` opens more of the same. */
const DEVICE_JOBS = ['clean-up', 'white-background', 'blur-background', 'brighter', 'warmer', 'contrast', 'looks'];

export function fitAskStarters({ photoId, facts, subjectStatus, rules, wants }: Readonly<{
  photoId: string;
  /** Null until the photo's thumbnail has been read; then only the project decides. */
  facts: AskPhotoFacts | null;
  subjectStatus: AskStarterSubjectStatus | null;
  /** The instructions the device enforces (`projectBriefGraphBlock`): a job they always refuse is not offered. */
  rules: Pick<ProjectBriefRules, 'protectLabelColours' | 'protectWhiteBackground'>;
  wants: AskProjectWants;
}>): AskStarterFit {
  const hide = new Set<string>();
  const hideOnDevice = new Set<string>();
  if (facts?.empty) {
    DEVICE_JOBS.forEach(id => hide.add(id));
    hide.add('shadow').add('remove');
  }
  const plain = facts !== null && facts.backdrop !== null;
  if (facts?.backdrop === 'white') hide.add('white-background');
  // An even or empty backdrop has no detail to blur.
  if (plain || facts?.transparent) hide.add('blur-background');
  // A shadow falls under a subject; a plain backdrop or a cutout is a product even where the subject search failed.
  if (subjectStatus === 'no-subject' && !plain && !facts?.transparent) hide.add('shadow');
  if (facts?.shadowEligible === false) hideOnDevice.add('shadow');
  if (rules.protectLabelColours) DEVICE_JOBS.forEach(id => hide.add(id));
  if (rules.protectWhiteBackground) {
    // Only an edit confined to the product on a light backdrop passes this rule, so both background jobs are refused.
    hide.add('white-background').add('blur-background');
    if (facts && !plain) DEVICE_JOBS.forEach(id => hide.add(id));
  }
  const first: string[] = [];
  if (wants.background === 'white' || wants.background === null && (facts?.transparent || facts?.backdrop === 'light')) {
    first.push('white-background');
  }
  if (wants.shadow === 'add') first.push(...(first.length === 0 ? ['clean-up'] : []), 'shadow');
  return {
    photoId, read: facts !== null, hide: [...hide], ...(hideOnDevice.size > 0 ? { hideOnDevice: [...hideOnDevice] } : {}),
    first: first.filter(id => !hide.has(id)),
    last: [...(wants.background === 'other' ? ['white-background'] : []), ...(wants.shadow === 'remove' ? ['shadow'] : [])],
  };
}
