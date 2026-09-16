/*
 * SHAPE2 lane C (2026-09-16) — the Prepare Exact Preview teaching note's
 * session memory, moved out of `AgentRunWorkspace.tsx` module scope under ADR
 * 0068 §4.4. A module-scope `let` cannot be read or written from another
 * module, so the flag keeps its comment and its name and gains exactly the two
 * accessors the workspace's two call sites need. `resetAgentRunPrepareTeaching-
 * SessionState` is unchanged and is re-exported from the workspace under the
 * same name, so `AgentRunWorkspace.goalComposer.test.tsx` is unchanged.
 */

/**
 * IMP35 (ux lens #7): whether this tab has already prepared its first exact
 * preview, so the one-line teaching note under Prepare Exact Preview shows
 * only before it. Session-only in the `StepExplanationCard` idiom — module
 * memory for exactly as long as the tab lives, never localStorage, IndexedDB,
 * a receipt, or a provider request.
 */
let sessionFirstPreviewPrepared = false;

/** Test-only reset of the in-tab teaching-note state. It carries no authority. */
export function resetAgentRunPrepareTeachingSessionState(): void {
  sessionFirstPreviewPrepared = false;
}

/** Whether this tab has already prepared its first exact preview. */
export function agentRunFirstPreviewPreparedV1(): boolean {
  return sessionFirstPreviewPrepared;
}

/** Records this tab's first preparation. It carries no authority. */
export function markAgentRunFirstPreviewPreparedV1(): void {
  sessionFirstPreviewPrepared = true;
}
