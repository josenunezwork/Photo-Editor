import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ButtonHTMLAttributes } from 'react';

interface ProjectUndoButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-disabled' | 'disabled' | 'type'> {
  busy: boolean | 'held';
  onUndo: () => void;
  onFocusLost: () => void;
}

/**
 * An Undo button that goes once its change is undone or is no longer the newest. It stays focusable while busy, because
 * a disabled button drops focus to the page. If it goes with focus on it, `onFocusLost` places focus; a person who has
 * already moved on is left alone. The ref and other props let a Tooltip use it as its trigger.
 */
export const ProjectUndoButton = forwardRef<HTMLButtonElement, ProjectUndoButtonProps>(function ProjectUndoButton(
  { busy, onUndo, onFocusLost, onClick, ...props }, forwarded,
) {
  const button = useRef<HTMLButtonElement>(null);
  useImperativeHandle(forwarded, () => button.current!, []);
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
  return <button {...props} aria-disabled={Boolean(busy) || undefined} data-swap-held={busy === 'held' ? 'true' : undefined} onClick={event => { onClick?.(event); if (!busy) onUndo(); }} ref={button} type="button" />;
});
