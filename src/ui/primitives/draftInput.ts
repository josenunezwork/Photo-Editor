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
