/**
 * The one sentence that says why a typed number became a different one, shared
 * by the size dialogs, the options bar and the Properties fields. A leaf module
 * (React only) so the options bar can use it without loading a dialog chunk.
 */

export type DraftNumberProblem =
  | { readonly kind: 'invalid'; readonly text: string }
  | { readonly kind: 'below-min' | 'above-max'; readonly typed: number; readonly bound: number };

function boundWithUnit(value: number, unit: string): string {
  return value.toLocaleString('en-US') + (unit ? (/^[%°]/.test(unit) ? '' : ' ') + unit : '');
}

/**
 * "Width set to the 16,384 px maximum." `unit` is appended to the bound when
 * given, a sign tight against it; `shown` is the bound to print when the field counts in another unit.
 */
export function clampNoticeText(field: string, typed: number, committed: number, unit = '', shown = committed): string {
  const bound = boundWithUnit(shown, unit);
  return field + ' set to the ' + bound + (typed > committed ? ' maximum.' : ' minimum.');
}

/** Live feedback while an invalid or out-of-range value is typed in a number field. */
export function draftProblemText(field: string, problem: DraftNumberProblem, unit = '', shownBound?: number): string {
  if (problem.kind === 'invalid') return `Enter a number for ${field}.`;
  const value = shownBound ?? problem.bound;
  const bound = boundWithUnit(value, unit);
  if (problem.kind === 'below-min') {
    return value === 0 ? `${field} must be ${bound} or more.` : `${field} must be at least ${bound}.`;
  }
  return `${field} can be at most ${bound}.`;
}

/** The same reason said on the field itself, whose name is read just before it. */
export function clampRangeText(typed: number, kept: number): string {
  return 'You typed ' + typed.toLocaleString('en-US') + '. The ' + (typed > kept ? 'maximum' : 'minimum') + ' is ' + kept.toLocaleString('en-US') + '.';
}

/** A clamp's reason with the number it left in the field, so it can be dropped once the field moves on. */
export interface HeldClampNotice { committed: number; field: string; text: string }

export function heldClampNotice(field: string, typed: number, committed: number, unit = ''): HeldClampNotice {
  return { committed, field, text: clampNoticeText(field, typed, committed, unit) };
}

/** The reason, only while its field still shows that number: a preset can change the size without a commit. */
export function heldClampText(notice: HeldClampNotice | null, shown: Readonly<Record<string, number | null>>): string | null {
  return notice && shown[notice.field] === notice.committed ? notice.text : null;
}

/** The one-line reason under a field that clamped or rejected a typed value. */
export function ClampNotice({ text, tone = 'info' }: { text: string | null; tone?: 'info' | 'error' }) {
  return text ? (
    <p
      aria-atomic="true"
      className={'numeric text-[11px] leading-4 ' + (tone === 'error' ? 'text-ai-error-raised' : 'text-secondary')}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {text}
    </p>
  ) : null;
}
