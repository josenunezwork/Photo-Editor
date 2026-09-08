import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import {
  isActiveRadixFocusGuard,
  isInsideOpenGimpshopFocusLayer,
} from '@/lib/shell/focusLayer';

const FOCUSABLE = [
  'a[href]', 'button:not(:disabled)', 'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)', 'summary', 'textarea:not(:disabled)',
  '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) =>
    !element.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

/** Stable sheet-only dialog frame. Its children may be replaced by lazy failure recovery. */
export function AgentWorkspaceModalFrame({
  children,
  frameRef,
  modalActive,
  returnFocusRef,
}: {
  readonly children: ReactNode;
  readonly frameRef: MutableRefObject<HTMLDivElement | null>;
  readonly modalActive: boolean;
  readonly returnFocusRef: MutableRefObject<HTMLElement | null>;
}) {
  const openerRef = useRef<HTMLElement | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const wasModalRef = useRef(false);
  wasModalRef.current ||= modalActive;

  useLayoutEffect(() => {
    if (!modalActive) return;
    const root = frameRef.current;
    if (!root) return;
    const carried = returnFocusRef.current;
    const active = document.activeElement;
    if (carried?.isConnected && !root.contains(carried)) openerRef.current = carried;
    else if (active instanceof HTMLElement && active !== document.body && !root.contains(active) && !isInsideOpenGimpshopFocusLayer(active)) openerRef.current = active;

    const focusDefault = () => {
      const target = focusables(root)[0] ?? root;
      target.focus({ preventScroll: true });
    };
    const frame = window.requestAnimationFrame(() => {
      const current = document.activeElement;
      if (!(current instanceof Node) || !root.contains(current)) focusDefault();
    });
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (root.contains(target)) {
        if (target instanceof HTMLElement) lastFocusRef.current = target;
        return;
      }
      if (isInsideOpenGimpshopFocusLayer(target) || isActiveRadixFocusGuard(target)) return;
      const previous = lastFocusRef.current;
      (previous?.isConnected && root.contains(previous) ? previous : focusables(root)[0] ?? root)
        .focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Tab' || !(event.target instanceof Node) || !root.contains(event.target)) return;
      const controls = focusables(root);
      if (!controls.length) { event.preventDefault(); root.focus({ preventScroll: true }); return; }
      const first = controls[0], last = controls[controls.length - 1], activeElement = document.activeElement;
      if (activeElement === root || (event.shiftKey && activeElement === first) || (!event.shiftKey && activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      }
    };
    document.addEventListener('focusin', onFocus);
    root.addEventListener('keydown', onKeyDown, true);
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener('focusin', onFocus); root.removeEventListener('keydown', onKeyDown, true); };
  }, [frameRef, modalActive, returnFocusRef]);

  useEffect(() => () => {
    const opener = openerRef.current;
    returnFocusRef.current = null;
    if (!wasModalRef.current) return;
    window.requestAnimationFrame(() => {
      (opener?.isConnected && !opener.closest('[inert]') ? opener
        : document.querySelector<HTMLElement>('[data-agent-run-topbar-shortcut]')
          ?? document.querySelector<HTMLElement>(`button[aria-label="${ASK_ENTRY_COPY.open}"]`)
          ?? document.querySelector<HTMLElement>('#canvas-workspace'))?.focus({ preventScroll: true });
    });
  }, [returnFocusRef]);

  return <div
    aria-labelledby={modalActive ? 'agent-workspace-modal-title' : undefined}
    aria-modal={modalActive ? true : undefined}
    className={modalActive ? 'focus-ring fixed inset-y-0 right-0 z-50 flex w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-strong bg-panel shadow-2xl shadow-black/45 outline-none' : 'contents'}
    data-agent-workspace-modal-frame={modalActive ? 'open' : undefined}
    data-automation-workspace-host="true"
    ref={frameRef}
    role={modalActive ? 'dialog' : undefined}
    tabIndex={modalActive ? -1 : undefined}
  >{children}</div>;
}
