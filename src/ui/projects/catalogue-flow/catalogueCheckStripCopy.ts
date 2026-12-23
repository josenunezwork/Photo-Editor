import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_METHOD_FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisionCopy';

// The group buttons' own words without the count, so the confirmation names the decision the person pressed.
const GROUP_ORIGINAL_NAME = GROUP.original(0).replace(/ \(0\)$/, '');
const GROUP_OMIT_NAME = GROUP.omit(0).replace(/ \(0\)$/, '');

/** What the project grid's "need you" row says after a press. */
export const CATALOGUE_CHECK_STRIP_COPY = {
  notSaved: PROJECT_METHOD_FIX_COPY.notSaved,
  undoNotSaved: 'The choice could not be taken back on this device. Try again.',
  undoChanged: 'That decision changed since. Open the full review to see it.',
  needYouDecided: (count: number, kind: 'original' | 'left-out', skipped: number) =>
    `${count} set to ${kind === 'original' ? GROUP_ORIGINAL_NAME : GROUP_OMIT_NAME}${skipped > 0 ? ` · ${skipped} could not be decided here` : ''}.`,
  needYouNothingDecided: 'These photos cannot be decided here yet. Open Full Review in Details.',
  needYouUndo: 'Undo',
  needYouAskUnavailable: 'Ask is not available here. Open Full Review in Details to fix this photo.',
  groupUndone: (count: number, changed = 0) => `${countNoun(count, 'photo')} ${count === 1 ? 'needs' : 'need'} you again.${changed > 0
    ? ` ${countNoun(changed, 'photo')} decided again since ${changed === 1 ? 'was' : 'were'} left as ${changed === 1 ? 'it is' : 'they are'}.` : ''}`,
} as const;
