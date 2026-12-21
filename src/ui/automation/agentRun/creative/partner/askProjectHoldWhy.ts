/**
 * Pure: whether the words ask why the open project photo was held, and Ask's answer from that photo's held note.
 * The question list is closed so no edit request ever matches; the answer only restates what the device recorded.
 * The scene sentence comes in already worded (`sceneHoldLine`): its copy lives in the lazy project-methods chunk, which
 * a static import from Ask would pull onto the Ask-open path.
 */
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { reasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';

export const ASK_HOLD_WHY_COPY = {
  heldFor: (phrase: string) => `It was held for ${phrase}.`,
  notHeld: 'This photo was not held in its last project run.',
} as const;

const SUBJECT = String.raw`(?:this|it)(?: (?:photo|one|image|picture))?`;
const HELD = String.raw`(?:held(?: back)?|flagged|left out|in need a check|in needs a check|needing a check|sent to need a check|in need you|in needs you|sent to need you|sent to needs you)`;
const HOLD_WHY_QUESTIONS: readonly RegExp[] = [
  new RegExp(String.raw`^why (?:was|is|has) ${SUBJECT}(?: been)? ${HELD}$`, 'u'),
  new RegExp(String.raw`^why (?:did|does) ${SUBJECT} need (?:a check|me|you)$`, 'u'),
];

/** Lower case, straight apostrophes, no closing punctuation, single spaces. */
function normaliseWords(text: string): string {
  return text.toLowerCase().replace(/[‘’]/gu, '\'').replace(/[?.!,]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/** True only for the closed list of "why was this photo held?" questions; never for an edit request. */
export function isAskHoldWhyQuestion(text: string): boolean {
  const words = normaliseWords(text);
  if (words.length === 0 || words.length > 80) return false;
  return HOLD_WHY_QUESTIONS.some(pattern => pattern.test(words));
}

export interface AskHoldWhyInput {
  /** This photo's note from its newest Method run; null when it was not held there. */
  readonly note: ContextNoteV1 | null;
  /** `sceneHoldLine(note.holdReason, note.scene)` when the note has a scene and it explains the reason. */
  readonly sceneLine: string | null;
  /** The earlier-choices line for the same note, when the project has one. */
  readonly earlierLine: string | null;
}

/** The reason, the measured scene sentence when it explains the reason, then the earlier-choices line. */
export function askHoldWhyAnswer({ note, sceneLine, earlierLine }: AskHoldWhyInput): string {
  if (!note) return ASK_HOLD_WHY_COPY.notHeld;
  return [ASK_HOLD_WHY_COPY.heldFor(reasonPhrase(note.holdReason)), sceneLine, earlierLine].filter(Boolean).join(' ');
}
