# IMP15 Lane I — "Why this step?" explanation card

Read `.codex/imp15-common.md` first. Branch: **`imp15-i-step-explanation`**.

## Problem

The review card asks a person to approve a proposal, but the facts needed to
decide are scattered: what the tool actually does, what it touches, whether it is
destructive, whether it is reversible, which operation class it belongs to under
ADR 0010, whether the trust dial will defer its review, and how the model's
expectation will be scored. Some of that is nowhere on screen. ADR 0009 gave the
model a voice (`intent`); this lane gives the *system* one — derived, local,
verifiable, and impossible for a model to influence.

## Deliverables

### 1. `src/lib/automation/agent/agentStepExplanation.ts` (+ `.test.ts`)

Pure derivation. Inputs: the `AgentProposalV1` under review, the capability
catalog, the active trust policy state, the active operation allowlist state, and
the parsed expectation (if any). Output: frozen `AgentStepExplanationV1`.

```ts
export const AGENT_STEP_EXPLANATION_VERSION = 'agent-step-explanation-v1' as const;
```

Fields, every one derived from an existing authoritative source — never restated
prose that can drift:

- **What it does**: enum copy keyed by tool + operation, sourced from the
  capability catalog's own labels.
- **Scope**: which layer/target descriptor the proposal names, and whether it is
  whole-document, active-layer, or selection-bounded — derived from the proposal
  arguments, not guessed.
- **Operation class** (`AgentOperationClassV1`) and whether it is allowlistable.
- **Authority** and **availability** from the catalog.
- **Destructive?** — derive from the catalog/class metadata, not a hand-kept list.
- **Reversibility**: whether it creates one native undoable command, and that a
  per-mutation checkpoint is taken regardless.
- **Review timing**: call the existing `evaluateAgentProposalReviewV1`
  (`agentTrustPolicy.ts`) and report `review-now` vs `defer-to-milestone` *with
  the reason* — this is exactly the thing people currently cannot see.
- **Expectation**: if present, the metrics it predicts and how they will be
  scored, sourced from `agentOutcomeAssertion.ts`'s own metric vocabulary and
  copy. If absent, say plainly that this step makes no measurable prediction.
- **Provenance**: the exact catalog entry id backing the explanation.

Rules:
- **Zero model text.** The proposal's `intent`/`expectation` prose never enters
  this card; only the *structured* expectation's metric names do. Add a test.
- **Zero authority**: the module exports no function that approves, defers, or
  changes policy. Add a test asserting the public surface is read-only.
- Fail closed: an unknown tool/class yields an explicit
  `{ status: 'unexplained', reason }` rather than a vague card. Unknown means
  unknown.
- Exhaustive copy tables over closed unions; a new tool must not compile without
  copy.

### 2. `src/ui/automation/runWorkspace/StepExplanationCard.tsx` (+ `.test.tsx`)

- A disclosure ("Why this step?") that is **collapsed by default** — the review
  card must not get taller for people who already know — with its state
  remembered for the session only.
- Inside: a compact definition list of the fields above, with the destructive and
  review-timing facts given the most visual weight (they are the decision-
  relevant ones).
- Text labels alongside any colour/iconography.
- Renders the `unexplained` state honestly.

### 3. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: the pending-proposal review card, between `<ProposalPreviewControls …/>`
(~4789) and the outcome/verdict region (~4832).** One element; all logic inside
the component. Do not restructure the review card.

## Out of scope

Explaining completed steps in history (Lane B owns replay), any model-authored
explanation, and changing what is proposed or how it is reviewed.
