/**
 * The one place the reviewed rectangle count for a marked region is written down.
 *
 * It lives in its own zero-import leaf beside `regionalBlurSourceBound.ts` for
 * the same reason: two modules must agree on it and neither may import the
 * other. The region pause's UI model
 * (`src/ui/automation/agentRun/autopilot/regions/localRegionCleanupModel.ts`)
 * enforces it on every authored rectangle set and re-exports it for the
 * region workspace, and ADR 0088's per-rung ceilings table
 * (`src/lib/automation/agent/run/agentAutopilotProofRuleCeilings.ts`) declares
 * it under `marked-region` by identity, never as a re-typed literal.
 *
 * Eight rectangles is the reviewed envelope: enough for the fill, cover and
 * regional-blur goals a person marks by hand, and few enough that every one of
 * them is on screen at review. Widening this is a safety decision, not a
 * refactor.
 *
 * This is a number, not authority. Importing it grants nothing.
 */
export const LOCAL_REGION_CLEANUP_MAX_REGIONS = 8;
