/**
 * CR7 Cut 1 — every user-facing Circle It sentence, in one place.
 *
 * Tests import these constants; they never quote the sentence. The state
 * colours carry state as a border, an icon, or a fill and never as label text,
 * so nothing here encodes a colour. Complete toasts end in a period; controls
 * and tooltips do not.
 *
 * Two labels are deliberately *not* declared here. `Back to Review` is CR1's —
 * it is re-exported below so a reader finds it, and renaming it is CR1's
 * decision, not CR7's. And `Approve`, the program's pre-commit verb, does not
 * appear at all: decision 3 makes the peek strip's primary commit label
 * caller-supplied, and CR7 supplies `Apply to Selection` because it carries
 * the target — which is the whole point of the control.
 */

export { AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY as CIRCLE_IT_BACK_TO_REVIEW_COPY } from './copy';

/** The feature's name, as the operator sees it. */
export const CIRCLE_IT_TITLE_COPY = 'Circle It';

/**
 * The identity/summary slot CR7 registers with CR1's strip.
 *
 * "3 History steps" is stated up front, before anything is applied, because
 * the count is the honest price of the composite and not a footnote about it.
 */
export function circleItPlanChipCopy(adjustmentLabel: string): string {
  return `${adjustmentLabel} on current selection · 3 History steps`;
}

export function circleItPreviewBodyCopy(adjustmentLabel: string): string {
  return `Previewing ${adjustmentLabel} on the accepted selection.`;
}

/** The caller-supplied primary commit label (orchestrator decision 3). */
export const CIRCLE_IT_APPLY_COPY = 'Apply to Selection';

/** Cancel-and-close, the program verb. Never "Cancel Preview". */
export const CIRCLE_IT_CANCEL_COPY = 'Cancel';

/**
 * The result is a masked duplicate carrying a non-destructive adjustment, and
 * it is never called an adjustment layer: the compositor samples raster-family
 * masks in its texture-layer branch and does not consume a layer mask in the
 * adjustment-layer branch, so the shorter name would be a false promise about
 * rendering and a migration ambiguity later.
 */
export const CIRCLE_IT_RESULT_NOUN_COPY = 'masked duplicate';

export const CIRCLE_IT_PRECONDITION_COPY = 'Open or create a document before circling a region.';

export const CIRCLE_IT_UNSUPPORTED_TARGET_COPY =
  'Circle It currently needs one unlocked raster layer without an existing mask or clipping relationship.';

export const CIRCLE_IT_VALUE_REFUSAL_COPY =
  'Choose one adjustment value or a shipped preset before applying it to the selection.';

export const CIRCLE_IT_CHANGED_SELECTION_COPY =
  'The selection changed. Review a fresh preview before applying it.';

/**
 * The truthful partial result. Three native commands can partially complete,
 * and the product says how many landed and offers ordinary Undo rather than
 * claiming an atomic rollback it cannot perform.
 */
export function circleItPartialResultCopy(completed: number): string {
  return `${completed} of 3 History steps completed. Review the document or use Undo.`;
}

export function circleItCompletionCopy(adjustmentLabel: string): string {
  return `${adjustmentLabel} was applied to a masked duplicate in 3 History steps.`;
}

/**
 * The exact-preview refusal.
 *
 * A duplicate rendered without its mask is not an exact preview: it shows the
 * adjustment over the whole layer, which is the opposite of the region under
 * review. When either half of the two-step admission fails, the product says
 * so and shows nothing rather than shipping a decorative outline as exact.
 */
export const CIRCLE_IT_PREVIEW_UNAVAILABLE_COPY =
  'The exact preview is not available right now. Try again, or continue without Circle It.';

/**
 * The announcements, on CR1's one shared transient announcer. Only state
 * transitions — never a pointer move, never a recalculation.
 */
export function circleItPreviewAnnouncement(adjustmentLabel: string): string {
  return `Previewing ${adjustmentLabel} on the accepted selection. Enter applies; Escape cancels.`;
}

export function circleItAppliedAnnouncement(adjustmentLabel: string): string {
  return circleItCompletionCopy(adjustmentLabel);
}
