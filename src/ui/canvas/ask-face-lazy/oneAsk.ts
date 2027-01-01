import { useEffect } from 'react';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

/** While the bar stands under the photo, the Ask panel beside it is put away: one place listens. It comes back with the bar's end, and what stood in it is still there. */
export function useOneAsk(isBarOnPhoto: boolean): void {
  useEffect(() => {
    if (!isBarOnPhoto) return undefined;
    const putAway = (): boolean => {
      const { liveRunGuard, open, surface } = useAgentWorkspaceStore.getState();
      // Work of the panel's own stays in sight.
      if (!open || surface !== 'ask' || liveRunGuard) return false;
      useAgentWorkspaceStore.setState({ open: false });
      return true;
    };
    let wasOpen = putAway();
    const stop = useAgentWorkspaceStore.subscribe((now, before) => {
      const { open, wantsEarlier } = useProgramBoxWindow.getState();
      if (!now.open || before.open || !open || wantsEarlier || !putAway()) return;
      // Whoever asks for Ask gets the one that is there.
      wasOpen = true;
      const bar = document.querySelector<HTMLElement>('[data-ask-draft-bar]');
      (bar?.querySelector<HTMLElement>('[data-ask-face-first]') ?? bar)?.focus({ preventScroll: true });
    });
    return () => { stop(); if (wasOpen && !useAgentWorkspaceStore.getState().open) useAgentWorkspaceStore.setState({ open: true }); };
  }, [isBarOnPhoto]);
}
