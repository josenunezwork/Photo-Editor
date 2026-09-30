# UX44 — Result Saving

Read AGENTS.md, PLAN.md, UX42 and UX43 first. Use the attached agent-engine-ux
worktree. Main remains at published b2ddd3c1. Root is the sole writer; design and
adversarial review remain read-only. The owner says not to test until the end:
defer tests, quick/type/lint/docs checks, builds, browsers, servers, smoke,
installs and gates. Keep local coherent commits and record unrun acceptance.

## Source evidence and intended result

Keep marks the current result eligibility used before awaiting an explicitly
opted-in local planning-example write. The card and checkbox remain actionable.
A second Keep clears the card with an ineligible status; Undo clears eligibility
with a history-moved status. Changing the checkbox also misrepresents the choice
already consumed. Native behavior has not been reproduced in this round.

During this optional save, retain visible gesture feedback and make Keep, Undo
and the checkbox inert. Preserve Stop and the existing exact native/history
fences. Show a static saving label and use the existing decision-status live
region, with copy in the current module. Add no spinner or new notification.

## Suggested design and boundaries

Reuse eligibility.used for synchronous repeated-gesture no-ops. A presentation
state holds the captured pending eligibility identity; derive busy only while it
equals the current eligibility. Existing Clear, document replacement, fresh
Prepare, editable-goal reset and new-result paths already retire that identity.
Use the identity to guard late completion and clear only its own pending state
in finally. No new generation counter, invalidator or busy authority ref is needed.

Keep's local write still follows explicit opt-in and writes only its existing
closed classifications. A started write may finish after Stop; this presentation
repair promises no database cancellation. Late completion must not overwrite a
newer result, cleared workspace or switched document. Preserve the opt-in-off
immediate path, actual edit/undo/history, accounting, provider and trust rules.

Thread a default-false resultSettlementBusy presentation prop only through the
existing result seat in AgentRunDecisionRegion to AgentConversationThread and
the checkbox. Preserve the proposal seat. Use aria-disabled with click suppression
for Keep and Undo so their focused button remains available to keyboard users;
disable the checkbox through its native property. Leave Stop operable.

Root owns Workspace, ConversationThread, DecisionRegion, DecisionPresentation,
the existing copy module, changelog and small existing test seams if needed.
Record any ADR 0068 seam implications before landing. Independent review checks
closure, identity, Stop and stale completion without dynamic checks.

## Deferred acceptance

Hold the local write: Keep immediately reports saving; repeat pointer/Enter/Space
or direct calls produce one write and no false refusal. Undo and the checkbox
stay inert while Stop/Clear works. Success, ineligible and failure outcomes each
settle once with the edit intact. Clear, replacement document, changed goal or a
new result prevents late updates to its stage, status, timeline and card. Opt-in
off remains immediate; ordinary Undo still proves its reversal. Confirm visible
focus, phone layout and announcements when testing is authorized, then run one
shared frozen gate on the combined tree with unchanged bundle limits. The prior
Agent Run bundle has only 0.29 kB headroom; no fit is claimed without measurement.
