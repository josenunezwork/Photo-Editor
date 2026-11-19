/**
 * Distinguishes part-scoped (local) requests from whole-photo requests so the engine never silently
 * falls back to an unmasked whole-photo edit when the person asked to change only a part of the photo.
 */
import { PIXEL_LOCK_COPY } from './pixelLockCopy';

export interface GeneralImageRequestScope {
  readonly scope: 'local' | 'whole-photo';
  readonly matchedPhrase: string | null;
  readonly wholePhotoConfirmed: boolean;
}

const WHOLE_PHOTO_OVERRIDE_RE = /\b(edit whole photo instead|whole photo instead|edit the whole photo|allow whole photo)\b/i;

const EXPLICIT_LOCAL_PREFIX_RE = /^\s*LOCAL EDIT:/i;

const LOCAL_GOAL_PATTERNS: readonly RegExp[] = [
  /\b(?:inside|through|behind)\s+(?:the\s+)?[a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*){0,3}/i,
  /\bthe\s+background\s+(?:behind|around|of)\b/i,
  /\b(?:only|just)\s+the\s+(?!whole\b|entire\b)[a-z][a-z0-9-]*/i,
  /\b(?:don['’]?t|do not|never)\s+(?:change|touch|alter|edit|modify)\s+(?:the\s+)?[a-z][a-z0-9-]*/i,
  /\b(?:leave|keep)\s+(?:the\s+)?[a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*){0,3}\s+(?:unchanged|untouched|as is|the same)\b/i,
  /\bwithout\s+changing\s+(?:the\s+)?[a-z][a-z0-9-]*/i,
  /\b(?:fix|change|replace|remove|erase|clean(?:\s+up)?|retouch|brighten|darken|recolor|recolour|sharpen|blur)\s+the\s+(?:label|logo|sign|badge|text|sticker|keypad|lock|handle|window|windows|pane|panes|glass|door|doors|locker|lockers|cubby|cubbies|sleeve|shirt|jacket|face|person|people|sky|floor|wall|ceiling|table|shelf|shelves|reflection|reflections|shadow|shadows|bottle|box|helmet|hat|bag)\b/i,
];

const WHOLE_PHOTO_GOAL_RE = /\b(?:whole|entire)\s+(?:photo|image|picture|frame)\b/i;

/**
 * Classifies whether a request targets a bounded part of the photo (`local`) or the whole photo (`whole-photo`).
 * An explicit user override (e.g. choosing "Edit Whole Photo Instead") confirms whole-photo scope.
 */
export function classifyGeneralImageRequestScope(
  goal: string,
  prompt?: string,
  userDirections: readonly string[] = [],
): GeneralImageRequestScope {
  const wholePhotoConfirmed = userDirections.some(direction =>
    direction.trim() === PIXEL_LOCK_COPY.showAreaWholePhotoOption || WHOLE_PHOTO_OVERRIDE_RE.test(direction),
  );
  if (wholePhotoConfirmed) {
    return { scope: 'whole-photo', matchedPhrase: null, wholePhotoConfirmed: true };
  }

  if (typeof prompt === 'string' && EXPLICIT_LOCAL_PREFIX_RE.test(prompt)) {
    return { scope: 'local', matchedPhrase: 'LOCAL EDIT:', wholePhotoConfirmed: false };
  }

  const trimmedGoal = goal.trim();
  if (trimmedGoal.length > 0 && !WHOLE_PHOTO_GOAL_RE.test(trimmedGoal)) {
    for (const pattern of LOCAL_GOAL_PATTERNS) {
      const match = pattern.exec(trimmedGoal);
      if (match) {
        return { scope: 'local', matchedPhrase: match[0], wholePhotoConfirmed: false };
      }
    }
  }

  return { scope: 'whole-photo', matchedPhrase: null, wholePhotoConfirmed: false };
}
