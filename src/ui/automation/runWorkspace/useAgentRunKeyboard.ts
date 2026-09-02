import { useCallback, useMemo, useState, type KeyboardEvent } from 'react';

import {
  agentRunKeyTargetKind,
  agentRunShortcutGroupsV1,
  resolveAgentRunKeyAction,
  type AgentRunKeyActionV1,
  type AgentRunKeyPlatformV1,
  type AgentRunKeyStageV1,
  type AgentRunShortcutGroupV1,
} from '@/lib/automation/agent/run/agentRunKeymap';
import { shortcutPlatform } from '@/lib/shell/keymap';

/**
 * The Agent Run surface's real keyboard handlers, one per bindable action.
 *
 * Each one is a handler the panel already exposes to a mouse; the keymap never
 * invents an action, and the hook never calls one whose gate is closed.
 */
export interface AgentRunKeyboardHandlersV1 {
  readonly onApproveProposal: () => void;
  readonly onDismissSheet: () => void;
  readonly onOpenFeedback: () => void;
  readonly onPreparePreview: () => void;
  readonly onRequestRevision: () => void;
  readonly onStopRun: () => void;
}

/** The live context the workspace computes for the resolver, minus the target. */
export interface AgentRunKeyboardStateV1 {
  readonly canPreparePreview: boolean;
  readonly canStopRun: boolean;
  readonly dismissableSheetOpen: boolean;
  readonly feedbackAvailable: boolean;
  /**
   * IMP35: true while Prepare Exact Preview is the current primary action —
   * what lets the layered Cmd/Ctrl+Enter chord mean "do the next thing"
   * without re-preparing over a live preview or a pending review.
   */
  readonly preparePrimary: boolean;
  readonly proposalPending: boolean;
  readonly stage: AgentRunKeyStageV1;
}

export interface AgentRunKeyboardV1 {
  /**
   * Attach to the Agent Run surface root, whatever shape that surface has —
   * the listener is scoped by the React tree, not by any particular layout.
   * See the invariant in this module's docblock.
   */
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly platform: AgentRunKeyPlatformV1;
  readonly setShortcutsOpen: (open: boolean) => void;
  /**
   * The cheat sheet's rows, grouped by phase of a run and marked with what is
   * live in *this* state. Handing them to `AgentRunShortcutsDialog` is what
   * lets the sheet answer "what can I press right now" instead of only "what
   * exists", and it comes from the same gate predicate the resolver uses, so
   * the sheet can never disagree with the keystroke.
   */
  readonly shortcutGroups: readonly AgentRunShortcutGroupV1[];
  readonly shortcutsOpen: boolean;
}

/**
 * Binds the pure Agent Run keymap to the workspace's own handlers.
 *
 * The listener belongs on the surface root rather than `document`: an
 * editor-focused keystroke is none of this surface's business, and scoping by
 * the React tree keeps it that way no matter how the surface is laid out.
 * React portals bubble through the React tree, so a keystroke inside a portaled
 * dialog does reach this handler — which is exactly why the resolver refuses a
 * modal-owned target.
 *
 * **Invariant this surface must keep, wherever it is rendered:** every element
 * a keystroke can land on has to sit inside an element carrying
 * `AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE` (`data-automation-workspace-host`,
 * `src/lib/shell/keymap.ts:435`). That attribute is what makes
 * `shouldIgnoreGlobalEditorKeymapEvent` hand the whole event to automation UI;
 * without it the editor's global keymap and tool shortcuts stay live while the
 * operator is working here — a bare letter typed into the goal field would
 * switch tools. The attribute travels with the surface, not with any one
 * layout, so a dock, a full-height column, and a mobile sheet all need it.
 *
 * **The boundary is DOM ancestry, not React ancestry**, because
 * `isAutomationWorkspaceTarget` walks `closest()`. Anything *portaled* out of
 * the workspace keeps its React parent and loses its DOM ancestor, so it
 * silently falls outside the boundary — which is precisely what makes it easy
 * to miss, since the note above about portals bubbling through the React tree
 * stays true for *events*: the keystroke still reaches this handler and the
 * surface feels correct while `closest()` disagrees. IMP30 lane A found a
 * shipped instance of exactly this (ledger drawer content written under the
 * boundary, portaled into shell chrome) and pinned it with a structural test.
 * A portaled subtree needs the attribute of its own.
 *
 * **A synthetic keystroke cannot prove this is safe.** Dispatched
 * `KeyboardEvent`s reach a plain `window` listener — that is how lane A
 * reproduced the resize-handle nudge collision — but they do not appear to
 * drive `useGlobalKeymap`'s tool shortcuts, so "I pressed a key and nothing
 * happened" is not evidence of anything. Verify positively, or assert the
 * structure: DOM ancestry is the only cheap proof.
 *
 * `preventDefault` runs only for a keystroke that actually resolved to an
 * available action, so a refused chord keeps its normal browser behaviour.
 */
export function useAgentRunKeyboard(
  state: AgentRunKeyboardStateV1,
  handlers: AgentRunKeyboardHandlersV1,
): AgentRunKeyboardV1 {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Read once per mount: the platform cannot change under a running tab, and
  // the pure keymap must never read `navigator` itself.
  const platform = useMemo<AgentRunKeyPlatformV1>(() => shortcutPlatform(), []);

  const perform = useCallback(
    (action: AgentRunKeyActionV1) => {
      switch (action) {
        case 'approve-proposal':
          handlers.onApproveProposal();
          return;
        case 'request-revision':
          handlers.onRequestRevision();
          return;
        case 'stop-run':
          handlers.onStopRun();
          return;
        case 'prepare-preview':
          handlers.onPreparePreview();
          return;
        case 'open-feedback':
          handlers.onOpenFeedback();
          return;
        case 'open-shortcuts':
          setShortcutsOpen(true);
          return;
        case 'dismiss':
          handlers.onDismissSheet();
          return;
      }
    },
    [handlers],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const target = event.target;
      const action = resolveAgentRunKeyAction(
        {
          altKey: event.altKey,
          code: event.code,
          ctrlKey: event.ctrlKey,
          isComposing: event.nativeEvent.isComposing,
          metaKey: event.metaKey,
          repeat: event.repeat,
          shiftKey: event.shiftKey,
        },
        {
          canPreparePreview: state.canPreparePreview,
          canStopRun: state.canStopRun,
          dismissableSheetOpen: state.dismissableSheetOpen,
          feedbackAvailable: state.feedbackAvailable,
          preparePrimary: state.preparePrimary,
          proposalPending: state.proposalPending,
          stage: state.stage,
          targetKind: agentRunKeyTargetKind(
            typeof Element !== 'undefined' && target instanceof Element
              ? target
              : null,
          ),
        },
        platform,
      );
      if (!action) return;
      event.preventDefault();
      perform(action);
    },
    [
      perform,
      platform,
      state.canPreparePreview,
      state.canStopRun,
      state.dismissableSheetOpen,
      state.feedbackAvailable,
      state.preparePrimary,
      state.proposalPending,
      state.stage,
    ],
  );

  const shortcutGroups = useMemo(
    () =>
      agentRunShortcutGroupsV1(platform, {
        canPreparePreview: state.canPreparePreview,
        canStopRun: state.canStopRun,
        dismissableSheetOpen: state.dismissableSheetOpen,
        feedbackAvailable: state.feedbackAvailable,
        preparePrimary: state.preparePrimary,
        proposalPending: state.proposalPending,
        stage: state.stage,
      }),
    [
      platform,
      state.canPreparePreview,
      state.canStopRun,
      state.dismissableSheetOpen,
      state.feedbackAvailable,
      state.preparePrimary,
      state.proposalPending,
      state.stage,
    ],
  );

  return {
    onKeyDown,
    platform,
    setShortcutsOpen,
    shortcutGroups,
    shortcutsOpen,
  };
}
