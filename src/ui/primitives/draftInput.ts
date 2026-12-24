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

export type NumberEntryReader = (text: string, current: number) => number | null;

interface NumberEntryField {
  readonly min?: number | string;
  readonly max?: number | string;
  readonly step?: number | string;
  readonly unit?: string;
}

const boundOf = (bound: number | string | undefined): number => (bound === undefined || bound === '' ? Number.NaN : Number(bound));

/**
 * What typed text means in a number field, around the field's own `read`:
 * - "-5" takes five away where the field cannot hold a negative number (where it can, it is minus five);
 * - the field's own unit may be typed back ("64 px", "45 deg"), and "px" where the field prints none;
 * - "50%" is halfway along the range of a bounded field that does not count in percent itself.
 * The last two are asked only when `read` cannot read the text, so a field with its own units keeps their meaning.
 */
export function readNumberEntry(text: string, current: number, read: NumberEntryReader, field: NumberEntryField): number | null {
  const typed = text.trim().replace(/−/g, '-');
  const min = boundOf(field.min);
  const direct = read(text, current);
  if (direct !== null) {
    const takesAway = direct < 0 && min >= 0 && typed.startsWith('-') && Number.isFinite(current);
    return takesAway ? read('+' + typed, current) ?? direct : direct;
  }

  const unit = field.unit?.trim().toLowerCase();
  const own = unit === '°' || unit === 'deg' ? ['°', 'deg'] : [unit || 'px'];
  const suffix = own.find((name) => typed.length > name.length && typed.toLowerCase().endsWith(name));
  if (suffix) return readNumberEntry(typed.slice(0, -suffix.length), current, read, { min: field.min });

  const share = /^(\d+\.?\d*|\.\d+)\s*%$/.exec(typed);
  const max = boundOf(field.max);
  if (!share || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  const step = boundOf(field.step);
  const along = ((max - min) * Number(share[1])) / 100;
  return Number((min + (step > 0 ? Math.round(along / step) * step : along)).toFixed(6));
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
