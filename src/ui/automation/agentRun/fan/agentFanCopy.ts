/**
 * CR5a — every string the refusal fan says (`.codex/cr5-the-fan.md` §3.2).
 *
 * Two rules run through all of it.
 *
 * **The refusal is not rewritten.** The planner's two closed sentences and the
 * `Show What It Can Do` redirect keep their own source constants; nothing here
 * replaces, paraphrases, or apologises for them. The fan is an additive
 * recovery underneath a refusal that stays exactly what ADR 0024 requires.
 *
 * **Nothing here promises Space.** The shipped Look-preview caption ends
 * “Press Enter or Space to apply, or Escape to restore.”, and Space is canvas
 * pan while the canvas has focus. The fan speaks through the caller-supplied
 * announcement seam instead, and its own ending names Enter alone.
 */
import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_CLEARED_COPY,
  AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

/**
 * The program's two verbs this surface uses, re-exported rather than restated.
 *
 * `Approve` is the pre-commit act of applying what the canvas is showing;
 * `Cancel` closes the audition. Neither is minted here — one constant per
 * action class lives in the workspace copy module, and a lane that restated a
 * verb would be the first step to nine words for one act.
 */
export {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_CLEARED_COPY,
  AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
};

/**
 * The one name for this surface: the heading, the radiogroup's accessible
 * name, and — when a lane mounts the chip host for this seat — its frame-group
 * label. It is deliberately not “Try These Looks”: the table's own namespace
 * carries plan presets too, and only the shipped half is Looks.
 */
export const AGENT_FAN_GROUP_LABEL = 'Try These Options';

export const AGENT_FAN_BODY_COPY =
  'Preview a shipped local option on the canvas, then approve it as one undoable edit.';

export const AGENT_FAN_EMPTY_BODY_COPY =
  'No safe preset suggestions match this goal. Browse local commands or use the manual editor.';

/** The canvas chip's visual-only text while a fan audition is showing. */
export const AGENT_FAN_VISUAL_LABEL_COPY = 'Trying an option · Not applied';

/** Before an audition: the press previews, and says so. */
export function agentFanPreviewLabelV1(label: string): string {
  return `Preview “${label}” on the canvas`;
}

/** While auditioned: the same control's name becomes the act it now performs. */
export function agentFanApproveLabelV1(label: string): string {
  return `Approve “${label}” as one undoable edit`;
}

/**
 * The measured audition caption (§3.2 and §5.3, one string).
 *
 * It names the option, its position in the set, and where the values came
 * from, then states the two facts that matter: nothing has been applied, and
 * Enter — not Space — is what approves it.
 */
export function agentFanAuditionCaptionV1(
  label: string,
  ordinal: number,
  count: number,
): string {
  return `Previewing “${label}” on the canvas, ${String(ordinal)} of ${String(count)}, shipped Look. Nothing has been applied. Press Enter to approve it, or Escape to restore.`;
}

/** The coarse-pointer half: the first tap auditioned, the second approves. */
export function agentFanArmedCaptionV1(label: string): string {
  return `“${label}” is showing on the canvas. Nothing has been applied. Tap it again to approve it as one undoable edit.`;
}

export function agentFanStaleCopyV1(label: string): string {
  return `The document changed while you previewed “${label}”. Nothing was applied. Try the option again.`;
}

export function agentFanKeptCopyV1(label: string): string {
  return `Kept “${label}” as one undoable edit.`;
}

/**
 * The closed failure sentence.
 *
 * It never guesses which of the refused reasons applied and never suggests a
 * retry the app cannot promise; it states what is true of all of them — the
 * document is untouched.
 */
export const AGENT_FAN_UNAVAILABLE_COPY =
  'That option could not be applied. Nothing changed in your document.';

/** The canvas is busy with a view the person chose; the option is still there. */
export const AGENT_FAN_OCCUPIED_COPY =
  'The canvas is showing another view right now. Close it, then try the option again.';
