import './controlMarks.css';

/** The tick and the dash of a checkbox, laid over the native input it follows. */
export function TickMark() {
  return (
    <svg aria-hidden="true" fill="none" height="16" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 16 16" width="16">
      <path className="mark-line mark-tick" d="M4.5 8.4 6.9 10.8 11.5 5.5" pathLength="1" />
      <path className="mark-line mark-dash" d="M5 8H11" pathLength="1" />
    </svg>
  );
}

/** The dot of a radio, laid over the native input it follows. */
export function DotMark() {
  return <svg aria-hidden="true" height="16" viewBox="0 0 16 16" width="16"><circle className="mark-dot" cx="8" cy="8" r="3" /></svg>;
}

/** The knob of a switch. Over a native input the input's state moves it; a button that owns its state passes `on`. */
export function KnobMark({ on = false }: { readonly on?: boolean }) {
  return <svg aria-hidden="true" data-on={on ? '' : undefined} height="18" viewBox="0 0 30 18" width="30"><rect className="mark-knob" /></svg>;
}

/**
 * The one mark of a fold: points right when folded, turns down when open. Inside a `<summary>` it follows its own
 * `<details>`; anywhere else pass `open`.
 */
export function FoldMark({ className = 'h-3.5 w-3.5 shrink-0', open = false }: { readonly className?: string; readonly open?: boolean }) {
  return (
    <svg aria-hidden="true" className={'mark-fold ' + className} data-open={open ? '' : undefined} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 16 16">
      <path d="M6.25 4.25 10 8 6.25 11.75" />
    </svg>
  );
}
