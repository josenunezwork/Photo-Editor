/**
 * ADR 0031: closed harness-side teaching copy, keyed by policy-feedback hint
 * id. Deliberately a separate module from `agentPolicyFeedback`: the wire
 * parser (precached protocol chunk) needs only the code→hint-id mapping,
 * while these strings are resolved by the Agent Run surfaces that live in the
 * on-demand agent chunk. The wire carries only the id — model-authored text
 * must never be merged into this table.
 */
import type { AgentPolicyFeedbackHintIdV1 } from '@/lib/automation/agent/agentPolicyFeedback';

export const AGENT_POLICY_FEEDBACK_HINT_TEXT_V1: Readonly<Record<AgentPolicyFeedbackHintIdV1, string>> = Object.freeze({
  'policy-hint-goal-unproven':
    'The rejected call named an operation or value the reviewed goal text does not literally state. Use only values the goal states, propose a plan-proposal so the operator can approve the treatment, or finish with needs-user-input.',
  'policy-hint-target-unavailable':
    'The rejected call targeted something the current document state does not have. Re-read the latest observation (documentGraph and summary) and re-target an element that exists at the current revision.',
  'policy-hint-stale-state':
    'The rejected call was based on an outdated observation. Base the next proposal on the latest observationDigest and current document revision.',
  'policy-hint-document-required':
    'No document is open. Finish with needs-user-input; the operator must open or create a document first.',
  'policy-hint-malformed-call':
    'The rejected call did not match the declared tool schema. Re-send the same intent with exactly the declared argument names, closed enum values, and bounded numbers.',
  'policy-hint-unsupported-tool':
    'The rejected call named a tool outside the declared surface. Use only the declared tools; if none can express the intent, finish with needs-user-input.',
  'policy-hint-authority-not-accepted':
    'The rejected call carried a confirmation, UI, or narration field where an executable argument belongs. Remove it: authority always comes from the local operator, and narration rides only the envelope intent/expectation fields.',
  'policy-hint-recipe-invalid':
    'The rejected recipe step was malformed, empty, too long, or named a disallowed action. Propose exactly one closed, allowed recipe step with bounded values.',
  'policy-hint-whole-image-scope-unavailable':
    'Whole-image photo actions need a single raster layer here. Target the active layer directly or finish with needs-user-input.',
  'policy-hint-review-required':
    'This intent needs a human decision. Propose local-region-review (or request the review surface) instead of retrying the same call.',
  'policy-hint-visual-check-required':
    'A consented visual observation must come before this step. Propose a visual-check first, then continue.',
  'policy-hint-receipt-mismatch':
    'The local execution receipt did not prove this call against the expected document and revision. Re-observe and re-propose from the current state; never assume an unproven edit landed.',
});
