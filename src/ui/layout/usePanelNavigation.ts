import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

import { useEditorStore } from '@/state/editorStore';
import type { PanelDockFocusTarget } from '@/state/slices/workspaceSlice';
import {
  agentWorkspaceDockPresentationChanged,
  agentWorkspaceLeavesDockShown,
  revealEditorDockFromAsk,
  useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { isEssentialPanelDockPanelId, type PanelDockPanelId } from '@/lib/shell/panelDock';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PANEL_NAVIGATION_COPY } from './panelNavigationCopy';

type EditorPresentation = Pick<ReturnType<typeof useEditorStore.getState>,
  'hubOpen' | 'zenMode' | 'showPanels' | 'experienceMode' | 'activeEssentialPanel' | 'collapsedPanels'>;
type AgentPresentation = Pick<ReturnType<typeof useAgentWorkspaceStore.getState>, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk' | 'askDockExpanded'>;
type StudioPresentation = Pick<ReturnType<typeof useCreativeStudioLayoutStore.getState>, 'open'>;

interface PanelNavigationOwner {
  panel: PanelDockPanelId;
  mode: ExperienceMode;
  baseGeneration: number;
  generation: number | null;
  stage: 'promoting' | 'revealing' | 'requesting' | 'pending';
  unsubscribe: Array<() => void>;
}

function presentationAllowsNavigation(editor: EditorPresentation, agent: AgentPresentation, studio: StudioPresentation): boolean {
  return !editor.hubOpen && !editor.zenMode && !studio.open
    && (!__AGENT_RUNS__ || agentWorkspaceLeavesDockShown(agent));
}

function panelIsRevealed(editor: EditorPresentation, panel: PanelDockPanelId): boolean {
  return editor.experienceMode === 'essentials'
    ? isEssentialPanelDockPanelId(panel) && editor.activeEssentialPanel === panel
    : !editor.collapsedPanels[panel];
}

function canRestoreNavigationFocus(target: HTMLElement | null): target is HTMLElement {
  return target !== null && target.isConnected && target.getClientRects().length > 0
    && !target.matches(':disabled')
    && !target.closest('[hidden], [inert], [aria-hidden="true"], [data-gimpshop-focus-layer="true"][data-state="closed"]');
}

function reportNavigationRefusal(showToast: CanvasActions['showToast'] | undefined, message: string): void {
  try {
    showToast?.(message, 'error');
  } catch {
    // Reporting cannot republish a retired focus request or interrupt a native notification.
  }
}

function drawerWasHidden(records: MutationRecord[]): boolean {
  const nextValues = new Map<Element, string | null>();
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (record.type === 'childList') {
      for (const removed of record.removedNodes) {
        if (removed instanceof Element && (removed.matches('[data-narrow-panel-sheet]')
          || removed.querySelector('[data-narrow-panel-sheet]'))) return true;
      }
    }
    if (record.type !== 'attributes' || !(record.target instanceof Element)) continue;
    const nextValue = nextValues.has(record.target)
      ? nextValues.get(record.target) : record.target.getAttribute('data-narrow-panel-sheet');
    // Reverse traversal preserves a closed interval even when the drawer reopens in this batch.
    if (record.oldValue === 'open' && nextValue !== 'open') return true;
    nextValues.set(record.target, record.oldValue);
  }
  return false;
}

/** Native reveal precedes the exact focus generation; departure retires it without restoring layout. */
export function usePanelNavigation(showToast: CanvasActions['showToast'] | undefined, fallback: RefObject<HTMLButtonElement>) {
  const lifecycle = useRef<{
    alive: boolean;
    intent: number;
    owner: PanelNavigationOwner | null;
    restoreFrame: number | null;
  }>({ alive: false, intent: 0, owner: null, restoreFrame: null });

  const retire = useCallback((owner: PanelNavigationOwner) => {
    if (lifecycle.current.owner !== owner) return;
    lifecycle.current.owner = null;
    while (owner.unsubscribe.length) owner.unsubscribe.pop()?.();
    if (owner.generation !== null) {
      try {
        useEditorStore.getState().acknowledgePanelDockFocus(owner.generation);
      } catch {
        // The native setter may publish before a subscriber throws; ownership is already retired.
      }
    }
  }, []);

  const restoreLostFocus = useCallback(() => {
    if (lifecycle.current.restoreFrame !== null) window.cancelAnimationFrame(lifecycle.current.restoreFrame);
    lifecycle.current.restoreFrame = window.requestAnimationFrame(() => {
      lifecycle.current.restoreFrame = null;
      if (!lifecycle.current.alive || lifecycle.current.owner) return;
      const active = globalThis.document.activeElement;
      if (active instanceof HTMLElement && active !== globalThis.document.body
        && active !== globalThis.document.documentElement && canRestoreNavigationFocus(active)) return;
      const target = canRestoreNavigationFocus(fallback.current)
        ? fallback.current : globalThis.document.getElementById('canvas-workspace');
      if (canRestoreNavigationFocus(target)) {
        try {
          target.focus({ preventScroll: true });
        } catch {
          // A refused focus leaves the current surface in control.
        }
      }
    });
  }, [fallback]);

  const announceRefusal = useCallback((message: string) => {
    reportNavigationRefusal(showToast, message);
  }, [showToast]);

  useLayoutEffect(() => {
    const lifetime = lifecycle.current;
    lifetime.alive = true;
    return () => {
      lifetime.alive = false;
      if (lifetime.restoreFrame !== null) window.cancelAnimationFrame(lifetime.restoreFrame);
      lifetime.restoreFrame = null;
      if (lifetime.owner) retire(lifetime.owner);
    };
  }, [retire]);

  const goToPanel = useCallback((panel: PanelDockPanelId, target?: PanelDockFocusTarget) => {
    if (!lifecycle.current.alive) return;
    const intent = ++lifecycle.current.intent;
    if (lifecycle.current.restoreFrame !== null) window.cancelAnimationFrame(lifecycle.current.restoreFrame);
    lifecycle.current.restoreFrame = null;
    if (lifecycle.current.owner) retire(lifecycle.current.owner);
    // Acknowledgement may notify a newer navigation command synchronously.
    if (lifecycle.current.intent !== intent || lifecycle.current.owner || !lifecycle.current.alive) return;
    const initial = useEditorStore.getState();
    const studio = useCreativeStudioLayoutStore.getState();
    if (!initial.hubOpen && !initial.zenMode && !studio.open) {
      revealEditorDockFromAsk(initial);
    }
    if (!presentationAllowsNavigation(initial, useAgentWorkspaceStore.getState(), studio)) {
      restoreLostFocus();
      announceRefusal(PANEL_NAVIGATION_COPY.unavailable);
      return;
    }

    const promote = initial.experienceMode === 'essentials' && !isEssentialPanelDockPanelId(panel);
    const owner: PanelNavigationOwner = {
      panel, mode: promote ? 'pro' : initial.experienceMode,
      baseGeneration: initial.panelDockFocusGeneration, generation: null,
      stage: promote ? 'promoting' : 'revealing', unsubscribe: [],
    };
    lifecycle.current.owner = owner;

    const current = (): boolean => {
      if (!lifecycle.current.alive || lifecycle.current.owner !== owner) return false;
      const editor = useEditorStore.getState();
      const expectedGeneration = owner.generation ?? owner.baseGeneration;
      if (!presentationAllowsNavigation(editor, useAgentWorkspaceStore.getState(), useCreativeStudioLayoutStore.getState())
        || editor.experienceMode !== owner.mode || editor.panelDockFocusGeneration !== expectedGeneration
        || (owner.generation !== null && (editor.panelDockFocusRequest?.generation !== owner.generation
          || editor.panelDockFocusRequest.panel !== panel))) {
        retire(owner);
        return false;
      }
      return true;
    };

    owner.unsubscribe.push(
      useEditorStore.subscribe((next, previous) => {
        if (lifecycle.current.owner !== owner) return;
        if (next.hubOpen === previous.hubOpen && next.zenMode === previous.zenMode
          && next.showPanels === previous.showPanels && next.experienceMode === previous.experienceMode
          && next.activeEssentialPanel === previous.activeEssentialPanel
          && next.collapsedPanels[panel] === previous.collapsedPanels[panel]
          && next.panelDockFocusGeneration === previous.panelDockFocusGeneration
          && next.panelDockFocusRequest === previous.panelDockFocusRequest) return;
        const agent = useAgentWorkspaceStore.getState();
        const studio = useCreativeStudioLayoutStore.getState();
        const ownPromotion = owner.stage === 'promoting' && previous.experienceMode === 'essentials'
          && next.experienceMode === 'pro';
        if (!presentationAllowsNavigation(previous, agent, studio) || !presentationAllowsNavigation(next, agent, studio)
          || (previous.showPanels && !next.showPanels)
          || (previous.experienceMode !== next.experienceMode && !ownPromotion)
          || (panelIsRevealed(previous, panel) && !panelIsRevealed(next, panel))) {
          retire(owner);
          return;
        }
        current();
      }),
      useAgentWorkspaceStore.subscribe((next, previous) => {
        if (!agentWorkspaceDockPresentationChanged(next, previous)) return;
        const editor = useEditorStore.getState();
        const studio = useCreativeStudioLayoutStore.getState();
        if (!presentationAllowsNavigation(editor, previous, studio) || !presentationAllowsNavigation(editor, next, studio)) retire(owner);
        else current();
      }),
      useCreativeStudioLayoutStore.subscribe((next, previous) => {
        if (next.open === previous.open) return;
        const editor = useEditorStore.getState();
        const agent = useAgentWorkspaceStore.getState();
        if (!presentationAllowsNavigation(editor, agent, previous) || !presentationAllowsNavigation(editor, agent, next)) retire(owner);
        else current();
      }),
    );

    try {
      // AppShell owns drawer visibility outside the stores; observe its existing marker only while transferring focus.
      const drawerObserver = new MutationObserver((records) => {
        if (lifecycle.current.owner !== owner) return;
        if (drawerWasHidden(records)) retire(owner);
        else current();
      });
      owner.unsubscribe.push(() => drawerObserver.disconnect());
      drawerObserver.observe(globalThis.document.body, {
        attributes: true, attributeFilter: ['data-narrow-panel-sheet'], attributeOldValue: true,
        childList: true, subtree: true,
      });
      if (promote) {
        useEditorStore.getState().setExperienceMode('pro');
        if (!current()) return;
      }
      owner.stage = 'revealing';
      if (!current()) return;
      if (!useEditorStore.getState().showPanels) {
        useEditorStore.getState().togglePanels();
        if (!current() || !useEditorStore.getState().showPanels) {
          retire(owner);
          return;
        }
      }
      const editor = useEditorStore.getState();
      if (!panelIsRevealed(editor, panel)) {
        if (editor.experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) editor.setActiveEssentialPanel(panel);
        else editor.togglePanel(panel);
        if (!current()) return;
      }
      if (!current() || !panelIsRevealed(useEditorStore.getState(), panel)) {
        retire(owner);
        return;
      }
      owner.stage = 'requesting';
      owner.generation = owner.baseGeneration + 1;
      useEditorStore.getState().requestPanelDockFocus(panel, target);
      if (current()) owner.stage = 'pending';
    } catch {
      if (lifecycle.current.owner !== owner) return;
      retire(owner);
      if (lifecycle.current.intent !== intent || !lifecycle.current.alive) return;
      restoreLostFocus();
      announceRefusal(PANEL_NAVIGATION_COPY.interrupted);
    }
  }, [announceRefusal, restoreLostFocus, retire]);

  return goToPanel;
}
