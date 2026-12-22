import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { withoutSetGeometry } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { setWordsOnlyReshapePhotos } from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { askSetIntentReshapes } from './askSetTilePure';

type Brief = LibraryProjectBriefV1 | undefined;

export const ASK_SET_INSTRUCTIONS_COPY = {
  colorsKept: 'Your Instructions for Ask were followed: colors stay as they are.',
  whiteKept: 'Your Instructions for Ask were followed: the background is white.',
  /** Lines no check on this device can read, in the person's own words; the panel lists them all. */
  noted: (lines: readonly string[]) => `${ASK_PROJECT_COPY.noted}: ${lines.slice(0, 2).map(line => `“${line}”`).join(', ')}${lines.length > 2 ? ` and ${lines.length - 2} more` : ''}.`,
};

const fillsWhite = (fill: AskSetCompiledIntent['backgroundFill']): boolean =>
  fill !== null && !fill.transparent && !fill.preserveBackground && /^#?(?:fff|ffffff)$/iu.test(fill.hex);

/**
 * What a project's Instructions for Ask say about a set this device drafts, by the same closed rules one photo's Ask
 * uses (`projectBriefGraphBlock`): protected label colors refuse every pixel change, because labels cannot be located
 * here, and a protected white background refuses all but a crop or a white fill the instructions themselves ask for.
 * `blocked` refuses the request before a photo is read; `line` joins its reply. Nothing here is sent anywhere.
 */
export function askSetInstructions(brief: Brief, intent: AskSetCompiledIntent): { readonly blocked: string | null; readonly line: string | null } {
  if (!brief) return { blocked: null, line: null };
  const rules = mapProjectBriefRules(brief);
  const reshapes = askSetIntentReshapes(intent) && intent.directAdjustmentWords !== null && setWordsOnlyReshapePhotos(intent.directAdjustmentWords);
  const fill = intent.backgroundFill;
  const whiteFillAlone = fillsWhite(fill)
    && !intent.directAdjustmentWords && intent.toneMatch === 'none' && !intent.referenceLook && !intent.reusedOperations?.length && !intent.photoOperations;
  const blocked = reshapes ? null
    : rules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked
      : rules.protectWhiteBackground && !(rules.asksForWhiteBackground && whiteFillAlone) ? ASK_PROJECT_COPY.whiteBlocked : null;
  if (blocked) return { blocked, line: null };
  const followed = rules.protectLabelColours || rules.protectWhiteBackground
    ? reshapes ? ASK_SET_INSTRUCTIONS_COPY.colorsKept : ASK_SET_INSTRUCTIONS_COPY.whiteKept : null;
  const noted = rules.noted.length > 0 ? ASK_SET_INSTRUCTIONS_COPY.noted(rules.noted) : null;
  return { blocked: null, line: [followed, noted].filter(Boolean).join(' ') || null };
}

/** Words that change drafts already made: a crop or straighten keeps every color, anything else is a pixel change. */
export function askSetInstructionsBlockWords(brief: Brief, words: string): string | null {
  if (!brief || setWordsOnlyReshapePhotos(words)) return null;
  const rules = mapProjectBriefRules(brief);
  return rules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked : rules.protectWhiteBackground ? ASK_PROJECT_COPY.whiteBlocked : null;
}

/**
 * The same lines at Keep, against what the draft would write: the instructions can be edited while drafts wait, and a
 * draft made before a line was added must not be kept past it. Null when nothing protected would change.
 */
export function askSetInstructionsBlockKeep(brief: Brief, draft: {
  readonly operations: readonly CreativeAssignmentOperationValueV1[]; readonly backgroundFill: AskSetCompiledIntent['backgroundFill']; readonly toned: boolean;
}): string | null {
  if (!brief) return null;
  const adjusts = withoutSetGeometry(draft.operations).length > 0 || draft.toned;
  if (!adjusts && !draft.backgroundFill) return null;
  const rules = mapProjectBriefRules(brief);
  if (rules.protectLabelColours) return ASK_PROJECT_COPY.briefBlocked;
  return rules.protectWhiteBackground && !(rules.asksForWhiteBackground && !adjusts && fillsWhite(draft.backgroundFill)) ? ASK_PROJECT_COPY.whiteBlocked : null;
}
