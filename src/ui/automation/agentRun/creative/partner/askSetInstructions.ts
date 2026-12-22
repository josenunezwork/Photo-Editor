import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setPhotoOperations';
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

/**
 * What a project's Instructions for Ask say about a set this device drafts, by the same closed rules one photo's Ask
 * uses (`projectBriefGraphBlock`): protected label colors refuse every pixel change, because labels cannot be located
 * here, and a protected white background refuses all but a crop or a white fill the instructions themselves ask for.
 * `blocked` refuses the request before a photo is read; `line` joins its reply. Nothing here is sent anywhere.
 */
export function askSetInstructions(brief: Brief, intent: AskSetCompiledIntent): { readonly blocked: string | null; readonly line: string | null } {
  if (!brief) return { blocked: null, line: null };
  const rules = mapProjectBriefRules(brief);
  const reshapes = askSetIntentReshapes(intent) && intent.directAdjustmentWords !== null && setWordsReshapePhotos(intent.directAdjustmentWords);
  const fill = intent.backgroundFill;
  const whiteFillAlone = fill !== null && !fill.transparent && !fill.preserveBackground && /^#?(?:fff|ffffff)$/iu.test(fill.hex)
    && !intent.directAdjustmentWords && intent.toneMatch === 'none' && !intent.referenceLook && !intent.reusedOperations?.length;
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
  if (!brief || setWordsReshapePhotos(words)) return null;
  const rules = mapProjectBriefRules(brief);
  return rules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked : rules.protectWhiteBackground ? ASK_PROJECT_COPY.whiteBlocked : null;
}
