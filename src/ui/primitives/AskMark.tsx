/**
 * Ask's one mark: a four-point spark drawn on a 16-unit grid. The points sit 0.75 inside the 1.5-unit frame and a
 * 1.5-unit round-joined stroke of the same colour closes them, so the tips stay solid at 14 px instead of thinning
 * to a hairline. `tone="ask"` fills it with the Ask hue (`--ask`, light and dark); `tone="current"` follows the
 * surrounding text colour. It is decoration: the control that holds it carries the name.
 */
const ASK_MARK_PATH = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';

export interface AskMarkProps {
  readonly size?: 14 | 16;
  readonly tone?: 'ask' | 'current';
  readonly className?: string;
}

export function AskMark({ size = 16, tone = 'ask', className }: AskMarkProps) {
  const paint = tone === 'ask' ? 'var(--ask)' : 'currentColor';
  return <svg data-ask-mark="true" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 16 16"
    className={className ? `shrink-0 ${className}` : 'shrink-0'}>
    <path d={ASK_MARK_PATH} fill={paint} stroke={paint} strokeWidth={1.5} strokeLinejoin="round" />
  </svg>;
}
