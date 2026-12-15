import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * An Undo button that goes once its change is undone or is no longer the newest. It stays focusable while busy, because
 * a disabled button drops focus to the page. If it goes with focus on it, `onFocusLost` places focus; a person who has
 * already moved on is left alone.
 */
export function ProjectUndoButton({ busy, className, children, onUndo, onFocusLost }: {
  busy: boolean; className: string; children: ReactNode; onUndo: () => void; onFocusLost: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const focusLost = useRef(onFocusLost);
  focusLost.current = onFocusLost;
  useLayoutEffect(() => {
    const node = button.current!;
    return () => {
      const { ownerDocument } = node;
      if (ownerDocument.activeElement !== node) return;
      // React removes the node after this cleanup, so only then is it known where focus went.
      queueMicrotask(() => { if (ownerDocument.activeElement === ownerDocument.body) focusLost.current(); });
    };
  }, []);
  return <button aria-disabled={busy || undefined} className={className} onClick={() => { if (!busy) onUndo(); }} ref={button} type="button">{children}</button>;
}
