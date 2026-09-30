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

## Accepted design and boundaries

Reuse eligibility.used for synchronous repeated-gesture no-ops. A presentation
hook holds the captured pending eligibility identity; derive busy only while it
equals the current eligibility on the same current document. Existing Clear, document replacement, fresh
Prepare, editable-goal reset and new-result paths already retire that identity.
Use the identity and the live store's document to guard late completion and clear
only its own pending state in finally. No new generation counter, invalidator or
busy authority ref is needed. Render the saving sentence as a transient override
of the existing decision-status line, so an abandoned save leaves no durable
“Saving…” status in a cleared or newer workspace.

Keep's local write still follows explicit opt-in and writes only its existing
closed classifications. A started write may finish after Stop; this presentation
repair promises no database cancellation. Late completion must not overwrite a
newer result, cleared workspace or switched document. Preserve the opt-in-off
immediate path, actual edit/undo/history, accounting, provider and trust rules.

Thread a default-false resultSettlementBusy presentation prop only through the
existing result seat in AgentRunDecisionRegion to AgentConversationThread and
the checkbox. Preserve the proposal seat. Use aria-disabled with click suppression
for Keep and Undo so their focused button remains available to keyboard users;
disable the checkbox through its native property. Leave Stop operable. An admitted
Keep retires the repair offer because its shared one-use decision has been consumed;
a competing repair activation against that used eligibility is a quiet no-op.

Root owns Workspace, ConversationThread, DecisionRegion, DecisionPresentation,
workspace/useResultExampleSaving, the existing copy module, changelog and small
existing test seams if needed. The opaque-identity hook owns only pending
presentation and conditional cleanup. Workspace retains exact admission and
native settlement. This is the ADR 0068 satellite; it adds no authority fields
or exported eligibility type. The state remains at its original hook position,
with a stable finish callback added inside the satellite. Existing hooks keep
their relative order. Closure measurement remains deferred with all other checks.
Independent review checks identity, Stop and stale completion through source.

## Deferred acceptance

Hold the local write: Keep immediately reports saving; repeat pointer/Enter/Space
or direct calls produce one write and no false refusal. Undo and the checkbox
stay inert while Stop/Clear works; a stale repair callback cannot retire the
pending result. Success, ineligible and failure outcomes each
settle once with the edit intact. Clear, replacement document, changed goal or a
new result prevents late updates to its stage, status, timeline and card. Opt-in
off remains immediate; ordinary Undo still proves its reversal. Confirm visible
focus, phone layout and announcements when testing is authorized, then run one
shared frozen gate on the combined tree with unchanged bundle limits. The prior
Agent Run bundle has only 0.29 kB headroom; no fit is claimed without measurement.

## Implemented candidate

The hook keeps pending save presentation separate from the result's authority
fields. Keep and Undo retain their focusable controls with aria-disabled and
suppressed activation; Keep has a static saving label and the native checkbox is
disabled. The proposal seat and Stop are unchanged. Keep, Undo and repair
activation return quietly when the current eligibility is already consumed.
An admitted Keep clears its now-unusable repair offer. Optional save completion
checks mounting, current eligibility and the live document before publishing
status, stage, timeline or card changes. Its finally cleanup only clears the
captured pending identity, preserving a newer save.

Source review identified and corrected two interactions: a co-rendered repair
action could invalidate the pending Keep, and persistent saving copy could
outlive Clear or a document switch. The saving line is now derived only while
the exact result remains current. The existing ConversationThread callback test
has unrun busy-action, keyboard and Stop assertions. Deferred-write workspace,
checkbox, Clear/replacement and rendered-focus acceptance remain unrun. No
dynamic checks, runtime behavior or emitted bundle fit are qualified.
Independent adversarial source review is CLEAR after those corrections.
Product/test/changelog diff SHA-256:
d6ffc8d29aa0bf1761815acf040d5e977d1c0eb6a67a91cb721e4437dc2f0d17.
