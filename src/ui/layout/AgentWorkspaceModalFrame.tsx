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

const PREFERRED_FOCUS =
  '[data-agent-run-sheet-focus-target="true"], ' +
  '[data-creative-session-composer="true"], ' +
  '#agent-run-goal:not([readonly]), ' +
  '[data-agent-run-primary-action]:not(:disabled), #agent-run-goal';

function focusables(root: HTMLElement): HTMLElement[] {
  const rootHasLayout = root.getClientRects().length > 0;
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) =>
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    (!rootHasLayout || element.getClientRects().length > 0) &&
    (typeof element.checkVisibility !== 'function' || element.checkVisibility()),
  );
}

function preferredFocus(root: HTMLElement): HTMLElement | null {
  for (const selector of PREFERRED_FOCUS.split(', ')) {
    const target = Array.from(root.querySelectorAll<HTMLElement>(selector)).find((element) =>
      !element.closest('[hidden], [inert], [aria-hidden="true"]'),
    );
    if (target) return target;
  }
  return null;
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
  const modalActiveRef = useRef(modalActive);
  modalActiveRef.current = modalActive;

  useLayoutEffect(() => {
    if (!modalActive) return;
    const root = frameRef.current;
    if (!root) return;
    openerRef.current = null;
    const carried = returnFocusRef.current;
    const active = document.activeElement;
    if (carried?.isConnected && !root.contains(carried)) openerRef.current = carried;
    else if (active instanceof HTMLElement && active !== document.body && !root.contains(active) && !isInsideOpenGimpshopFocusLayer(active)) openerRef.current = active;
    let automaticFallback: HTMLElement | null = null;

    const focusDefault = () => {
      if (root.closest('[inert]')) return;
      const preferred = preferredFocus(root);
      const target = preferred ?? focusables(root)[0] ?? root;
      automaticFallback = preferred ? null : target;
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'nearest' });
    };
    const promoteAutomaticFallback = () => {
      const fallback = automaticFallback;
      if (!fallback) return;
      const active = document.activeElement;
      const focusMayMove = active === fallback || active === document.body || active === null;
      if (!focusMayMove) {
        automaticFallback = null;
        return;
      }
      const preferred = preferredFocus(root);
      if (!preferred) return;
      automaticFallback = null;
      preferred.focus({ preventScroll: true });
      preferred.scrollIntoView?.({ block: 'nearest' });
    };
    const ownsFocus = (target: Element | null) =>
      target !== null &&
      (root.contains(target) ||
        isInsideOpenGimpshopFocusLayer(target) ||
        isActiveRadixFocusGuard(target));
    const reclaimFocus = () => {
      const current = document.activeElement;
      if (current instanceof Element && ownsFocus(current)) return;
      const previous = lastFocusRef.current;
      if (previous?.isConnected && root.contains(previous)) {
        previous.focus({ preventScroll: true });
        previous.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      focusDefault();
    };
    const frame = window.requestAnimationFrame(() => {
      const current = document.activeElement;
      if (!(current instanceof Element) || !ownsFocus(current)) focusDefault();
    });
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (root.contains(target)) {
        if (target instanceof HTMLElement) lastFocusRef.current = target;
        if (target !== automaticFallback) automaticFallback = null;
        return;
      }
      if (isInsideOpenGimpshopFocusLayer(target) || isActiveRadixFocusGuard(target)) {
        automaticFallback = null;
        return;
      }
      reclaimFocus();
    };
    let recoveryFrame = 0;
    const scheduleRecovery = (promoteFallback = false) => {
      window.cancelAnimationFrame(recoveryFrame);
      recoveryFrame = window.requestAnimationFrame(() => {
        if (promoteFallback) promoteAutomaticFallback();
        reclaimFocus();
      });
    };
    const onFocusOut = () => scheduleRecovery();
    const observer = new MutationObserver(() => scheduleRecovery(true));
    observer.observe(root, { childList: true, subtree: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Node && root.contains(event.target)) {
        automaticFallback = null;
      }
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
    document.addEventListener('focusout', onFocusOut);
    root.addEventListener('keydown', onKeyDown, true);
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && root.contains(event.target)) {
        automaticFallback = null;
      }
    };
    root.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      automaticFallback = null;
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(recoveryFrame);
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocusOut);
      root.removeEventListener('keydown', onKeyDown, true);
      root.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [frameRef, modalActive, returnFocusRef]);

  const restoreFocus = useRef(() => {
    const opener = openerRef.current;
    const restoreTargets = [
      opener,
      document.querySelector<HTMLElement>('[data-agent-run-topbar-shortcut]'),
      document.querySelector<HTMLElement>('[data-hub-open-ask]'),
      document.querySelector<HTMLElement>(`button[aria-label="${ASK_ENTRY_COPY.open}"]`),
      document.querySelector<HTMLElement>('#canvas-workspace'),
    ];
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      const focusHiddenInsideFrame =
        frameRef.current !== null &&
        active instanceof Element &&
        frameRef.current.contains(active) &&
        Boolean(active.closest('.hidden, [hidden], [inert], [aria-hidden="true"]'));
      const focusLost = active === document.body || active === null || focusHiddenInsideFrame;
      const restoreTarget = restoreTargets.find(
        (target): target is HTMLElement => Boolean(target?.isConnected && !target.closest('.hidden, [hidden], [inert], [aria-hidden="true"]')),
      );
      if (focusLost && restoreTarget) {
        restoreTarget.focus({ preventScroll: true });
      }
    });
  });

  // A closed Ask may stay mounted to keep its session, so leaving the modal state is a close too:
  // focus goes back to what opened it, exactly as when the frame unmounts.
  const wasModalActive = useRef(modalActive);
  useEffect(() => {
    if (wasModalActive.current && !modalActive) restoreFocus.current();
    wasModalActive.current = modalActive;
  }, [modalActive]);

  useEffect(() => () => {
    returnFocusRef.current = null;
    if (!modalActiveRef.current) return;
    restoreFocus.current();
  }, [returnFocusRef]);

  return <div
    aria-labelledby={modalActive ? 'agent-workspace-modal-title' : undefined}
    aria-modal={modalActive ? true : undefined}
    className={modalActive ? 'focus-ring fixed inset-y-0 right-0 z-50 flex w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-strong bg-panel shadow-2xl shadow-black/45 outline-none' : 'contents'}
    data-agent-workspace-modal-frame={modalActive ? 'open' : undefined}
    data-agent-workspace-sheet={modalActive ? 'open' : undefined}
    data-automation-workspace-host="true"
    ref={frameRef}
    role={modalActive ? 'dialog' : undefined}
    tabIndex={modalActive ? -1 : undefined}
  >{children}</div>;
}
