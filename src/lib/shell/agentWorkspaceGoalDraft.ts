/*
 * IMP39 — the goal-draft mailbox for the Agent workspace.
 *
 * The command palette's "Plan this with the agent…" row (and any future
 * front-door entry point) needs to open the Agent Run workspace with the
 * person's own sentence already drafted as the goal. The only drafting path
 * that existed before this module — Run History's "Use as New Goal" — is a
 * callback internal to `AgentRunWorkspace`, unreachable from the palette. This
 * store is the external seam: a producer publishes exactly one pending draft,
 * and the workspace consumes it once when it opens (or is already open).
 *
 * ## Draft only — the "Use as New Goal" contract, verbatim
 * Publishing a draft starts nothing. No run begins, no plan is prepared, no
 * consent is granted, and no authority of any kind is transferred. The text
 * lands in the goal composer exactly as if the person had typed it, and every
 * existing preview/consent/review step still stands between the draft and any
 * edit. Consumers must route the text through the workspace's ordinary
 * goal-edit path (the same one "Use as New Goal" uses) and nothing else.
 *
 * ## Deliberately tiny, deliberately import-free
 * The palette sits on the eager boot path, so this module must not import
 * anything from `src/lib/automation/agent/**` or `src/ui/automation/**`
 * (ADR 0024 keeps that graph on demand). It holds a trimmed string and a
 * sequence number; nothing here is persisted, sent anywhere, or retained after
 * consumption.
 */
import { create } from 'zustand';

/**
 * Mirrors `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP` / the composer textarea's
 * `maxLength` (2 000). Written out literally because importing the agent
 * module here would pull the on-demand agent graph into the boot chunk;
 * `agentWorkspaceGoalDraft.test.ts` pins the two constants to each other.
 */
export const AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP = 2_000;

export interface AgentWorkspaceGoalDraftPending {
  /** Trimmed, cap-bounded goal text, exactly as the person phrased it. */
  readonly goalText: string;
  /** Bumped per publish so an open workspace can watch for a fresh draft. */
  readonly seq: number;
}

interface AgentWorkspaceGoalDraftStore {
  pending: AgentWorkspaceGoalDraftPending | null;
  /** Read-only occupancy signal from the mounted composer; prevents draft replacement. */
  composerOccupied: boolean;
  publish: (goalText: string) => void;
  setComposerOccupied: (occupied: boolean) => void;
  /** One-shot take: returns the draft and clears it so it can never re-apply. */
  consume: () => string | null;
}

export const useAgentWorkspaceGoalDraftStore = create<AgentWorkspaceGoalDraftStore>(
  (set, get) => ({
    pending: null,
    composerOccupied: false,
    publish: (goalText) => {
      const text = goalText.trim().slice(0, AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP);

      if (text.length === 0) {
        return;
      }

      set((state) => ({
        pending: { goalText: text, seq: (state.pending?.seq ?? 0) + 1 },
      }));
    },
    consume: () => {
      const pending = get().pending;

      if (!pending) {
        return null;
      }

      set({ pending: null });
      return pending.goalText;
    },
    setComposerOccupied: (composerOccupied) => set({ composerOccupied }),
  }),
);

/** Publish a pending goal draft. Draft only — see the module contract above. */
export function publishAgentWorkspaceGoalDraft(goalText: string): void {
  useAgentWorkspaceGoalDraftStore.getState().publish(goalText);
}

/** One-shot consume for the workspace side. Returns `null` when nothing waits. */
export function consumeAgentWorkspaceGoalDraft(): string | null {
  return useAgentWorkspaceGoalDraftStore.getState().consume();
}

/** Mounted composer reports occupancy only; this is never run/plan authority. */
export function setAgentWorkspaceComposerOccupied(occupied: boolean): void {
  useAgentWorkspaceGoalDraftStore.getState().setComposerOccupied(occupied);
}
