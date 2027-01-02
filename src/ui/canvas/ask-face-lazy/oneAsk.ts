import { useEffect, useLayoutEffect } from 'react';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';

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
      // After Keep nothing of the bar is left: asking for Ask brings it, with the panels.
      if (!open && now.open && !before.open) useProgramBoxWindow.setState({ restsOn: null });
      if (!now.open || before.open || !open || wantsEarlier || !putAway()) return;
      // Whoever asks for Ask gets the one that is there.
      wasOpen = true;
      const bar = document.querySelector<HTMLElement>('[data-ask-draft-bar]');
      (bar?.querySelector<HTMLElement>('[data-ask-face-first]') ?? bar)?.focus({ preventScroll: true });
    });
    return () => { stop(); if (wasOpen && !useAgentWorkspaceStore.getState().open) useAgentWorkspaceStore.setState({ open: true }); };
  }, [isBarOnPhoto]);
}

/** Tools that are in the middle of something which only their options can end. */
const ENDS_IN_OPTIONS: ReadonlySet<string> = new Set(['crop', 'transform']);

/** Ask takes the stage: the panels and the tool's options stand aside for it, and come back with its end, by “Edit by Hand”, or as soon as anybody asks for one of them. */
export function useQuietStage(isBarOnPhoto: boolean): void {
  useLayoutEffect(() => {
    if (!isBarOnPhoto) return undefined;
    const { activeTool, effectDraft, opacityDraft } = useEditorStore.getState();
    if (effectDraft !== null || opacityDraft !== null || ENDS_IN_OPTIONS.has(activeTool)) return undefined;
    useProgramBoxWindow.setState({ isQuiet: true });
    const stop = useEditorStore.subscribe((now, before) => {
      if (!useProgramBoxWindow.getState().isQuiet) return;
      const isSame = now.activeTool === before.activeTool && now.showPanels === before.showPanels && now.activeEssentialPanel === before.activeEssentialPanel && now.collapsedPanels === before.collapsedPanels && now.panelDockFocusRequest === before.panelDockFocusRequest;
      // A filter that is on the photo already is chosen once more: its sliders are what was asked for.
      if (isSame && (now.selectedEffectId === null || now.selectedEffectId === before.selectedEffectId)) return;
      useProgramBoxWindow.setState({ isQuiet: false });
      // They were not in sight, so the press that turns them off was meant to bring them.
      if (before.showPanels && !now.showPanels) now.togglePanels();
    });
    return () => { stop(); useProgramBoxWindow.setState({ isQuiet: false }); };
  }, [isBarOnPhoto]);
}
