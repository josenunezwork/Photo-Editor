import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import './askStage.css';

// Motion grammar tokens this file uses; a later lane swaps this const for the shared motion module.
const MO = { enter: 240 } as const;

export type AskStage = 'rest' | 'typing' | 'folding';

/**
 * Keeps Ask's starting points on stage while the person types, dimmed rather than gone, and folds them away when a
 * request is sent. `shown` is the gate without the words-in-the-box clause; `typing` is that clause. `foldOnHide` is the
 * gate without its no-request-yet clause: when it still holds as the block leaves, a request is the only reason, and the
 * block folds. Any other leaving (the photo closed, a set review opened) is immediate, so nothing stale lingers where no
 * request explains it.
 *
 * The fold is presentation only: the parent's state has already moved on when it starts, so nothing waits on it. The
 * folding copy is inert, so a click or a Tab cannot reach a starter that is on its way out. It unmounts on the row's
 * transitionend, or after twice the duration if that event never comes (a hidden tab, jsdom). Under reduced motion it
 * unmounts at once. The wrapper element is the same in every stage, so a change of `data-ask-stage` is a transition,
 * never a remount: emptying the box brings the looks back to full strength without a flash.
 */
export function AskStageFold({ shown, typing, foldOnHide, className, children }: {
  shown: boolean;
  typing: boolean;
  foldOnHide: boolean;
  /** Classes for the inner box, which is the one that scrolls when the caller caps its height. */
  className?: string;
  children: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const [wasShown, setWasShown] = useState(shown);
  const [folding, setFolding] = useState(false);
  if (shown !== wasShown) {
    setWasShown(shown);
    setFolding(!shown && !reduced && foldOnHide);
  }
  if (folding && reduced) setFolding(false);
  const ref = useRef<HTMLDivElement>(null);
  // React 18 has no `inert` prop; the attribute is written directly so the folding copy leaves the tab order at once.
  useLayoutEffect(() => { ref.current?.toggleAttribute('inert', folding); }, [folding]);
  useEffect(() => {
    if (!folding) return;
    const timer = window.setTimeout(() => setFolding(false), MO.enter * 2);
    return () => window.clearTimeout(timer);
  }, [folding]);
  if (!shown && !folding) return null;
  const stage: AskStage = folding ? 'folding' : typing ? 'typing' : 'rest';
  return <div ref={ref} className="ask-stage" data-ask-stage={stage} aria-hidden={folding || undefined}
    onTransitionEnd={event => { if (folding && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') setFolding(false); }}>
    <div className={className ? `ask-stage-inner ${className}` : 'ask-stage-inner'}>{children}</div>
  </div>;
}
