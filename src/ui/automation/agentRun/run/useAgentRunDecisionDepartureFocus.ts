import { useLayoutEffect, useRef, type RefObject } from 'react';

import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

interface AgentRunDecisionDepartureFocusInput<Name extends string> {
  readonly focus: Pick<FocusHandoffs<Name>, 'afterFrame'>;
  readonly regionRef: RefObject<HTMLElement | null>;
  readonly streamHeading: Name;
  readonly visible: boolean;
}

/**
 * Returns focus to the always-mounted Watch heading only when the disappearing
 * Decide region owned it. The handoff resolves in the next frame so a newly
 * focused connected control stays in charge.
 */
export function useAgentRunDecisionDepartureFocus<Name extends string>({
  focus,
  regionRef,
  streamHeading,
  visible,
}: AgentRunDecisionDepartureFocusInput<Name>) {
  const departureOwnedFocusRef = useRef(false);

  useLayoutEffect(() => {
    if (!visible) return;
    const region = regionRef.current;
    if (!region) return;
    const trackFocusIn = (event: FocusEvent) => {
      departureOwnedFocusRef.current =
        event.target instanceof Node && region.contains(event.target);
    };
    const trackFocusOut = (event: FocusEvent) => {
      departureOwnedFocusRef.current =
        event.relatedTarget instanceof Node && region.contains(event.relatedTarget);
    };
    departureOwnedFocusRef.current = region.contains(document.activeElement);
    document.addEventListener('focusin', trackFocusIn);
    document.addEventListener('focusout', trackFocusOut);
    return () => {
      document.removeEventListener('focusin', trackFocusIn);
      document.removeEventListener('focusout', trackFocusOut);
    };
  }, [regionRef, visible]);

  useLayoutEffect(() => {
    if (visible || !departureOwnedFocusRef.current) return;
    focus.afterFrame(() => {
      const ownedFocus = departureOwnedFocusRef.current;
      departureOwnedFocusRef.current = false;
      if (!ownedFocus) return null;
      const active = document.activeElement;
      return active === null || active === document.body || !active.isConnected
        ? { preventScroll: true, target: streamHeading }
        : null;
    });
  }, [focus, streamHeading, visible]);
}
