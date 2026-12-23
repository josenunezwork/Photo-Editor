import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProject } from '@/lib/library/types';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';

/** A line that holds something as it is, and what a light, color or background change would alter. */
const HOLDS = /\b(?:never|unchanged|preserve|protect|keep|avoid|leave|same|original|maintain|not|no|without|don[’']?t)\b/iu;
const LIGHT_OR_COLOR = /\b(?:colou?r\w*|hues?|tints?|tones?|white balance|temperature|exposure|bright\w*|dark\w*|light\w*)\b/iu;
const BACKGROUND = /\bback(?:grounds?|drops?)\b/iu;

/**
 * Why the project's Instructions for Ask refuse a Check Consistency fix, or null. Labels cannot be located here, so
 * protected label colors refuse every fix; a protected white background allows only the white fill it asks for. The
 * shared rules only note a line such as "Keep colors unchanged"; a measured correction would break it unasked, so it
 * refuses too.
 */
export function askMeasuredFixBlocked(brief: LibraryProject['brief'], intent: AskSetCompiledIntent): string | null {
  const rules = mapProjectBriefRules(brief), fill = intent.backgroundFill;
  if (rules.protectLabelColours) return ASK_PROJECT_COPY.briefBlocked;
  const white = fill !== null && !fill.transparent && !fill.preserveBackground && fill.rgb.every(channel => channel === 255);
  if (rules.protectWhiteBackground && !(rules.asksForWhiteBackground && white)) return ASK_PROJECT_COPY.whiteBlocked;
  const touched = intent.photoOperations ? LIGHT_OR_COLOR : fill && !fill.preserveBackground ? BACKGROUND : null;
  const line = touched && rules.noted.find(entry => HOLDS.test(entry) && touched.test(entry));
  return line ? ASK_SET_REVIEW_COPY.replyMeasuredInstructed(line) : null;
}
