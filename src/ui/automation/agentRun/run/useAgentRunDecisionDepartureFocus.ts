import {
  useCallback,
  useLayoutEffect,
  useRef,
  type RefCallback,
} from 'react';

import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

interface AgentRunDecisionDepartureFocusInput<Name extends string> {
  readonly focus: Pick<FocusHandoffs<Name>, 'afterFrame'>;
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
  streamHeading,
  visible,
}: AgentRunDecisionDepartureFocusInput<Name>): RefCallback<HTMLElement> {
  const departureOwnedFocusRef = useRef(false);
  const regionRef = useRef<HTMLElement | null>(null);
  const regionRefCallback = useCallback<RefCallback<HTMLElement>>((node) => {
    const previousRegion = regionRef.current;
    if (node === null && previousRegion) {
      departureOwnedFocusRef.current = previousRegion.contains(document.activeElement);
    }
    regionRef.current = node;
  }, []);

  useLayoutEffect(() => {
    if (visible) departureOwnedFocusRef.current = false;
  }, [visible]);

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

  return regionRefCallback;
}
