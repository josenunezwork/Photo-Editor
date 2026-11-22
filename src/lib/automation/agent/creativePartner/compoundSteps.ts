import type { CreativeAssignmentSourceV1 } from './assignmentTypes';
import { splitLocalCreativeAssignmentSubmissionV1 } from './intentCompiler';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';

const PRESERVE = /^(?:(?:keep|leave|preserve|keeping|leaving|preserving) (?!only\b)|without (?:changing|affecting|touching)\b|(?:do not|don’t|don't) (?:change|affect|touch)\b|while (?:keeping|leaving|preserving)\b)/iu;

/** Keep qualifications bound to the edit they constrain; apply no edit whose protection cannot be expressed. */
export function readCreativeAssignmentCompoundStepsV1(
  text: string,
  size?: Pick<CreativeAssignmentSourceV1, 'width' | 'height'>,
): Readonly<{ steps: readonly string[]; unboundProtection: string | null }> {
  const parts = splitLocalCreativeAssignmentSubmissionV1(text, true);
  const steps: string[] = [];
  let unboundProtection: string | null = null;
  for (const part of parts) {
    if (!PRESERVE.test(part) || steps.length === 0) {
      steps.push(part);
      continue;
    }
    const previous = steps.at(-1)!;
    // Recolor owns a color exclusion. A separate background-only step cannot recolor the hardware.
    const recolorIndex = steps.findIndex((step, index) => {
      if (!readSubjectBackgroundRequest(step, 'local', size)?.some(target => target.recolor)) return false;
      return steps.every((other, otherIndex) => index === otherIndex
        || readSubjectBackgroundRequest(other, 'local', size)?.every(target => target.target === 'background'));
    });
    const owner = recolorIndex >= 0 ? recolorIndex : steps.length - 1;
    const combined = `${steps[owner]} but ${part}`;
    const safeBackground = owner === 0 && steps.length === 1
      && /^\s*(?:darken|dim) (?:the )?background\b/iu.test(previous);
    if ((recolorIndex >= 0 || safeBackground) && readSubjectBackgroundRequest(combined, 'local', size)) {
      steps[owner] = combined;
    } else {
      unboundProtection = part;
    }
  }
  return { steps, unboundProtection };
}
