/**
 * Copy shared by the local planner's coded refusal and the advisory goal
 * preflight. Keeping this one sentence in a dependency-free module prevents
 * the lightweight preflight surface from importing the planner state machine
 * merely to repeat the exact runtime explanation.
 */
export const AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1 =
  'This goal asks for a fixed treatment and also forbids part of it (“not”, “without”, “except”, …). The local planner cannot carve a region or condition out of its fixed treatments, so nothing was proposed rather than quietly ignoring the constraint. Remove the constraint, or protect that area yourself in the manual editor and run the treatment as its own goal.' as const;
