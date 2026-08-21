/** Copied deliberately from scripts/agent-run-evidence-ladder.ts. */
export const AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1 = Object.freeze([
  'model-quality',
  'cost',
  'deployment',
  'live-provider',
  'visual-quality',
] as const);

export const AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1 = Object.freeze([
  'This scoreboard is a measurement, not a gate. It records what the named planner or model did on a closed set of procedurally generated tasks, and nothing else.',
  'It does not upgrade evidence. It is not an R1-R5 evidence-ladder rung, it grants no browser credit to any rung, and no row here establishes model-quality, cost, deployment, live-provider, or visual-quality claims.',
  'No pass threshold exists. A row is a data point, never a bar to clear, until these numbers have history across at least three committed revisions; no milestone may cite a row as an acceptance criterion before then.',
  'Failures are the deliverable. The deterministic lexicon planner is expected to fail multi-step tasks, a failing row is an honest record of what the agent did, and tasks are never reshaped to make a baseline pass.',
] as const);
