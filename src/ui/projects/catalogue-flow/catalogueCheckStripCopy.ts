import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_METHOD_FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisionCopy';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';

// The group buttons' own words without the count, so the confirmation names the decision the person pressed.
const GROUP_ORIGINAL_NAME = GROUP.original(0).replace(/ \(0\)$/, '');
const GROUP_OMIT_NAME = GROUP.omit(0).replace(/ \(0\)$/, '');
const KEEP_OR_OUT = `${PROJECT_METHOD_FIX_COPY.original} or ${PROJECT_METHOD_FIX_COPY.leftOut}`;
const WITH_ASK = (what: string) => `${what}, ${PROJECT_METHOD_FIX_COPY.original}, or ${PROJECT_METHOD_FIX_COPY.leftOut}.`;

/**
 * One line per check reason, naming only what the strip itself offers (its decisions, Fix with Ask, Open Full
 * Review, and the Looks button on the page). Review's own lines say "open in the editor", which has no button here.
 */
export function catalogueCheckAdvice(kind: ProjectMethodNeedCheckGroupKind, askOffered: boolean, clickFixable = false): string {
  // A photo the full review can fix by a click on the product says so first; the strip has no picker of its own.
  if (clickFixable) {
    const lead = kind === 'person-or-animal' ? 'This may show a person or animal. ' : '';
    return `${lead}Open the full review and click the product to fix this photo. Or ${KEEP_OR_OUT.replace(/^./, c => c.toLowerCase())}.`;
  }
  // Without Ask the line still says what each choice means for this reason, so two reasons never read the same.
  const ask = (what: string, plain: string) => askOffered ? WITH_ASK(what) : plain;
  const O = PROJECT_METHOD_FIX_COPY.original;
  const L = PROJECT_METHOD_FIX_COPY.leftOut;
  switch (kind) {
    case 'busy-background': return ask(PROJECT_METHOD_FIX_COPY.ask, `${O} keeps its own background, or ${L}.`);
    case 'low-contrast': return `The product is too close in tone to its background to cut out. ${KEEP_OR_OUT}.`;
    case 'multiple-products': return ask(PROJECT_METHOD_FIX_COPY.ask, `${O} keeps every product in it, or ${L}.`);
    case 'outline-uncertain': return ask(PROJECT_METHOD_FIX_COPY.ask, `${O} skips the cutout, or ${L}.`);
    case 'no-product-found': return ask(PROJECT_METHOD_FIX_COPY.ask, `${O} if it belongs in the catalogue, or ${L}.`);
    case 'overlay-text': case 'possible-overlay-text': case 'edge-text-or-marks': case 'adjacent-text-or-marks':
      return ask('Clean it up with Ask', `${O} keeps the text and marks as they are, or ${L}.`);
    case 'person-or-animal':
      return `This may show a person or animal. ${KEEP_OR_OUT}, or leave out lifestyle photos like this one.`;
    case 'margin-text':
      return `${KEEP_OR_OUT}. To choose which text to leave out, open the full review.`;
    case 'would-enlarge': case 'cropped-at-edge': case 'framing-check': case 'background-check': case 'tone-check':
    case 'output-size-check': case 'logo-overlap': case 'logo-check':
      return `${KEEP_OR_OUT}, or change the look’s settings under Looks… and try again.`;
    case 'source-changed': case 'uncertain': case 'source-unreadable':
      return `${KEEP_OR_OUT}. Open the full review to see what changed.`;
    case 'not-processed': case 'peer-busy': case 'storage-full':
      return 'Open the full review to try again or settle it.';
    case 'capability-held':
      return `A step held this photo so the look wouldn’t change it. ${KEEP_OR_OUT}.`;
    case 'other-check':
      return ask(PROJECT_METHOD_FIX_COPY.ask, `${KEEP_OR_OUT}.`);
  }
}

/** The check strip under the project's status band: one flagged photo at a time, one key per decision,
 * Shift with it for every photo held for the same reason. */
export const CATALOGUE_CHECK_STRIP_COPY = {
  region: (position: number, total: number, reason: string) => `Check ${position} of ${total}: ${reason}`,
  progress: (position: number, total: number) => `Check ${position} of ${total}`,
  loading: 'Reading the photos that need you…',
  unavailable: 'These photos could not be read here. Open the full review instead.',
  // The same names Review's Fix This Photo menu uses, so one decision has one name.
  original: PROJECT_METHOD_FIX_COPY.original,
  leftOut: PROJECT_METHOD_FIX_COPY.leftOut,
  ask: PROJECT_METHOD_FIX_COPY.ask,
  askNote: PROJECT_METHOD_FIX_COPY.askNote,
  askNotConnected: 'Connect Ask on this device to fix a photo with it.',
  cannotDecide: 'This photo changed since the run. Open the full review to settle it.',
  move: 'Move',
  undo: 'Undo',
  undoLast: 'Undo Last',
  allChecked: 'All checked',
  close: 'Close',
  closeLabel: 'Close checks',
  previous: 'Previous photo',
  next: 'Next photo',
  fullReview: 'Open Full Review',
  fullReviewClickFix: 'Open Full Review to click the product',
  originalLabel: 'Original',
  beforeLabel: 'Before',
  draftLabel: 'Result so far',
  size: (width: number, height: number) => `${width} × ${height} px`,
  decided: (title: string, kind: 'original' | 'left-out') => `${title}: ${PROJECT_METHOD_FIX_COPY.recorded[kind].toLowerCase()}. Press U to undo.`,
  undone: (title: string) => `${title} needs you again.`,
  askOpened: (title: string) => `${title} is open in Ask. It leaves this list once its fix is saved.`,
  notSaved: PROJECT_METHOD_FIX_COPY.notSaved,
  undoNotSaved: 'The choice could not be taken back on this device. Try again.',
  undoChanged: 'That decision changed since. Open the full review to see it.',
  legend: 'Keys',
  // One press for every open photo held for the same reason.
  group: 'Every photo like this',
  groupOriginal: (count: number) => GROUP.original(count),
  groupLeftOut: (count: number) => GROUP.omit(count),
  groupDecided: (count: number, kind: 'original' | 'left-out', skipped: number) =>
    `${count} set to ${kind === 'original' ? GROUP_ORIGINAL_NAME : GROUP_OMIT_NAME}${skipped > 0 ? ` · ${skipped} could not be decided here` : ''}. Press U to undo.`,
  // The project grid's grouped "need you" row: the same decisions, with no keys.
  needYouDecided: (count: number, kind: 'original' | 'left-out', skipped: number) =>
    `${count} set to ${kind === 'original' ? GROUP_ORIGINAL_NAME : GROUP_OMIT_NAME}${skipped > 0 ? ` · ${skipped} could not be decided here` : ''}.`,
  needYouNothingDecided: 'These photos cannot be decided here yet. Open Full Review in Details.',
  needYouUndo: 'Undo',
  needYouAskUnavailable: 'Ask is not available here. Open Full Review in Details to fix this photo.',
  groupUndone: (count: number, changed = 0) => `${countNoun(count, 'photo')} ${count === 1 ? 'needs' : 'need'} you again.${changed > 0
    ? ` ${countNoun(changed, 'photo')} decided again since ${changed === 1 ? 'was' : 'were'} left as ${changed === 1 ? 'it is' : 'they are'}.` : ''}`,
} as const;
