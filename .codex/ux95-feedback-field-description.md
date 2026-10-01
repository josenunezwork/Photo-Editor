# UX95 — Feedback Field Description

Read first: AGENTS.md, PLAN.md and ux94-feedback-recipient-clarity.md.
Baseline: clean codex/agent-engine-ux at b36a01f5; qualified main remains
b2ddd3c1. Root owns Thread, CHANGELOG, PLAN, this indexed spec and UX94's
dated disposition. Specialists read only. Tests/checks/builds/browser/
installs/gates remain deferred under “also dont test until end”.

## Evidence and scope

AgentConversationThread labels its feedback textarea, but the adjacent
recipient/sharing/turn/authority explanation is not its description.
DecisionRegion's feedbackFieldRef registers focus only. Derive a detail ID
from the existing unconditional feedbackId useId, assign it to the paragraph
and reference it with the textarea's aria-describedby. Both already share
one render condition. No hook, copy, prop, ref, effect or layout change is
needed; preserve the existing field ID/name, limits, callback and focus.

Leave the dynamic feedbackNotice role=status unchanged. Appending it to the
description would change refusal announcement policy and may repeat speech.
Keep local feedback suppression, consent/Stop, provider admission, execution,
resources, data/Undo and fixed limits intact. No reader, membership, touch,
live evaluator SHA or routing migration is identified by source inspection.
Independent GPT-6.1 Sol architecture and adversarial designs are GO.

## Deferred acceptance

No new or modified fixture is needed for this reversible attribute wiring.
Reuse existing Thread proposal-only/recipient/typed-feedback/refusal cases,
Workspace companion/OpenAI/local/Stop cases and browser feedback acceptance.
Existing cases do not prove the computed description or native speech.

```sh
npm test -- src/ui/automation/agentRun/AgentConversationThread.test.tsx src/ui/automation/agentRun/provider/providerRecipientCopy.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end inspect description resolution, per-instance IDs,
retained OpenAI/Gemini/fallback recipient, keyboard focus and native speech.
Check unchanged name, proposal-only visibility and refusal announcements.
Run one shared gate on the frozen combined tree with the qualified Node
runtime and fixed budgets. Current combined emitted fit remains unknown.

## Outcome

The three-part association and records are written. Independent GPT-6.1 Sol
architecture, adversarial and product/accessibility actual-diff source reviews
are CLEAR. No correction or design deviation was required. All acceptance
remains unrun; native speech/focus,
typing/source/docs and emitted fit remain unverified. UX43–95 stay local/
unqualified; main stays unchanged. UX94's unused allowed-feedback copy
remains separately retained debt.

## Local commit receipt

2026-09-30 follow-up: UX96 aligns the Onion-skin range's accessible name
with its visible label and migrates existing name readers. UX95 remains
unchanged and unqualified; no acceptance ran.

Staged product/changelog binary-diff SHA-256:
bcc558659eebc8e50961b14ebba28201c4ceab99b245ec6f70c07b7cbb3b14f1
(Thread and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the owner's testing deferral.
