/*
 * SHAPE2 lane C (2026-09-16) — the Instant window's closed inspect vocabulary,
 * moved out of `AgentRunWorkspace.tsx` module scope under ADR 0068 §4.4. The
 * comment below is the parent's: adding a tool here is a deliberate, reviewable
 * act, and it is now a one-file diff rather than a line inside a 13,000-line
 * coordinator.
 */

/**
 * CR4 § 3.4 — the closed inspect vocabulary an admitted window may auto-approve.
 *
 * A literal, named set rather than a `sideEffect` lookup: the two tools below
 * return bounded numeric statistics from one scoped local readback and create
 * no file, network, UI or spatial authority. Anything not in this set is
 * `'other'` and pauses, so adding a tool here is a deliberate, reviewable act.
 */
export const AGENT_INSTANT_READ_TOOLS_V1: ReadonlySet<string> = new Set([
  'gimpshop.inspect_image',
  'gimpshop.inspect_rect',
]);
