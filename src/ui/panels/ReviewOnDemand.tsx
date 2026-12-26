import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

/** One press on a review's button; a new object for every press. */
export interface ReviewPress {
  readonly opener: WeakRef<HTMLElement>;
  /** The setting the button belongs to, where one adjustment has several. */
  readonly parameter: string;
}

/** What the part that loads later gets beside the review's own context. */
export interface ReviewSessionProps {
  readonly press: ReviewPress | null;
  /** True from the press until the review is closed, so that its button waits. */
  readonly onBusyChange: (busy: boolean) => void;
}

/**
 * The button of a review stands in the panel from the start; the code that runs the review comes with its window, on
 * the first press. Until then the press counts only while the button keeps the focus, so a review that arrives late
 * never opens over something else.
 */
export function ReviewOnDemand<Context extends object>({ context, copy, load, children }: {
  readonly context: Context;
  readonly copy: { readonly loading: string; readonly closeLoading: string; readonly loadFailed: string };
  readonly load: () => Promise<ComponentType<Context & ReviewSessionProps>>;
  readonly children: (open: (opener: HTMLElement, parameter?: string) => void, busy: boolean) => ReactNode;
}) {
  const [Session, setSession] = useState<ComponentType<Context & ReviewSessionProps> | null>(null);
  const [press, setPress] = useState<ReviewPress | null>(null);
  const [status, setStatus] = useState<'loading' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const waitingRef = useRef<ReviewPress | null>(null);
  const openerRef = useRef<ReviewPress['opener'] | null>(null);
  useEffect(() => () => { waitingRef.current = null; }, []);

  const open = useCallback((opener: HTMLElement, parameter = '') => {
    if (busy || waitingRef.current) return;
    const next: ReviewPress = { opener: new WeakRef(opener), parameter };
    openerRef.current = next.opener;
    opener.focus({ preventScroll: true });
    if (Session) { setPress(next); return; }
    waitingRef.current = next;
    setStatus('loading');
    const settle = (loaded: ComponentType<Context & ReviewSessionProps> | null) => {
      if (waitingRef.current !== next) return;
      waitingRef.current = null;
      setStatus(loaded ? null : 'failed');
      if (!loaded) return;
      setSession(() => loaded);
      if (document.activeElement === next.opener.deref()) setPress(next);
    };
    load().then(settle, () => settle(null));
  }, [Session, busy, load]);
  const dismiss = () => {
    waitingRef.current = null;
    setStatus(null);
    openerRef.current?.deref()?.focus({ preventScroll: true });
  };

  return <div className="space-y-2">
    {children(open, busy || status === 'loading')}
    {status ? <>
      <p className="text-[12px] text-secondary" role="status">{status === 'loading' ? copy.loading : copy.loadFailed}</p>
      <button className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
        onClick={dismiss} type="button">{copy.closeLoading}</button>
    </> : null}
    {Session ? <Session {...context} onBusyChange={setBusy} press={press} /> : null}
  </div>;
}

/** Answers each press once, and tells the button while the review is open. */
export function useReviewPress({ onBusyChange, press }: ReviewSessionProps, busy: boolean, open: (press: ReviewPress) => void): void {
  const openRef = useRef(open);
  openRef.current = open;
  useLayoutEffect(() => { if (press) openRef.current(press); }, [press]);
  useLayoutEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
}
