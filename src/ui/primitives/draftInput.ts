/**
 * Pure helpers backing draft-then-commit inputs. Per-keystroke edits are held in
 * local component state and only pushed to the store on blur/Enter, so a burst of
 * keystrokes collapses into a single undo entry instead of one command per stroke.
 */

/**
 * Resolve a numeric draft into the value to commit on blur/Enter.
 *
 * Returns `null` when the edit should be skipped entirely — the draft never
 * started (`null`), the field is blank, the value is non-finite (e.g. a partial
 * `"-"`), or it is unchanged from the current value — so callers never push a
 * no-op command.
 */
export function resolveNumericDraft(draft: string | null, currentValue: number): number | null {
  if (draft === null) {
    return null;
  }

  const trimmed = draft.trim();
  if (trimmed === '') {
    return null;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed === currentValue) {
    return null;
  }

  return parsed;
}

/**
 * Resolve a text draft into the value to commit on blur.
 *
 * Returns `null` when the draft never started (`null`) or matches the current
 * value, so the store call (and its history entry) is skipped when nothing changed.
 */
export function resolveTextDraft(draft: string | null, currentValue: string): string | null {
  if (draft === null || draft === currentValue) {
    return null;
  }

  return draft;
}

/**
 * Marks the input a draft-then-commit field is currently holding an uncommitted
 * edit in. Present only while a draft exists, so it is a live fact about state
 * rather than a static description of the component.
 */
export const DRAFT_ACTIVE_ATTRIBUTE = 'data-draft-active';

/**
 * Marks a number field whose typing the app has not been given yet. Narrower than
 * {@link DRAFT_ACTIVE_ATTRIBUTE}, which a field may also carry only to own the first Escape while the
 * app already follows every keystroke.
 */
export const UNSETTLED_NUMBER_ATTRIBUTE = 'data-unsettled-number';

/**
 * True when an Escape keypress landed on a field that is holding a draft.
 *
 * Radix registers its Escape handler on the owner document with `capture: true`,
 * so the dismissable layer decides whether to close before any component's own
 * bubble-phase handler runs. A dialog that dismisses on that first Escape throws
 * away every other field the operator configured, which is the opposite of the
 * "Escape reverts to the committed value" promise the draft input documents.
 *
 * A dialog therefore asks this before dismissing: the first Escape belongs to
 * the draft, and the second — the attribute gone with the draft — closes the
 * dialog as before. Deliberately strict: it matches only the event's own target,
 * never an ancestor, so Escape keeps dismissing everywhere else.
 */
export function escapeBelongsToActiveDraft(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  return target.getAttribute(DRAFT_ACTIVE_ATTRIBUTE) === 'true';
}
