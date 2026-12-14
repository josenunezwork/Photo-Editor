/**
 * The one sentence that says why a typed number became a different one, shared
 * by the size dialogs, the options bar and the Properties fields. A leaf module
 * (React only) so the options bar can use it without loading a dialog chunk.
 */

/**
 * "Width set to the 16,384 px maximum." `unit` is appended to the bound when
 * given.
 */
export function clampNoticeText(field: string, typed: number, committed: number, unit = ''): string {
  const bound = committed.toLocaleString('en-US') + (unit ? ' ' + unit : '');
  return field + ' set to the ' + bound + (typed > committed ? ' maximum.' : ' minimum.');
}

/** The one-line reason under a field that clamped a typed value. */
export function ClampNotice({ text }: { text: string | null }) {
  return text ? (
    <p aria-atomic="true" className="numeric text-[11px] leading-4 text-secondary" role="status">
      {text}
    </p>
  ) : null;
}
