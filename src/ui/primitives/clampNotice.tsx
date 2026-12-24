/**
 * The one sentence that says why a typed number became a different one, shared
 * by the size dialogs, the options bar and the Properties fields. A leaf module
 * (React only) so the options bar can use it without loading a dialog chunk.
 */

/**
 * "Width set to the 16,384 px maximum." `unit` is appended to the bound when
 * given, a sign tight against it; `shown` is the bound to print when the field counts in another unit.
 */
export function clampNoticeText(field: string, typed: number, committed: number, unit = '', shown = committed): string {
  const bound = shown.toLocaleString('en-US') + (unit ? (/^[%°]/.test(unit) ? '' : ' ') + unit : '');
  return field + ' set to the ' + bound + (typed > committed ? ' maximum.' : ' minimum.');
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

/** The one-line reason under a field that clamped a typed value. */
export function ClampNotice({ text }: { text: string | null }) {
  return text ? (
    <p aria-atomic="true" className="numeric text-[11px] leading-4 text-secondary" role="status">
      {text}
    </p>
  ) : null;
}
