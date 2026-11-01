# Eight-Hour Image Harness Implementation

## Owner cadence and baseline

Implementation phase: 2026-11-01 16:57 UTC to approximately 2026-11-02 00:57 UTC.
The owner explicitly requests less testing now, many parallel Sol — latest lanes,
and broad testing around eight hours later. Write regression coverage but defer
suite execution and verify:quick. WIP commits stay in isolated worktrees and this
integration branch; qualified main retains the previous executable source.

Baseline production is 6bf3cdd66; continuation notes are on main48a26791a. Original
cumulative caps remain $100 OpenAI and $50 Gemini. Retained reservations at phase
start are $97.06 / $16.50, leaving $2.94 / $33.50; no resets or refunds. No new paid
calls are scheduled during implementation. Model/catalog/documentation reads may
be performed without exposing credentials. Source/recipient/Stop/Undo/protection
boundaries remain mandatory despite the test deferral.

## Accepted independent packages

1. Mask coverage/completeness guidance and truthful service availability: governed
   by gia-mask-coverage-availability.md; WIP commits already integrated, untested.
2. Failed invocation equivalence: composition and image-service named parameters
   and reference identities compare in canonical name order only for repeat-failure
   suppression. Keep wire/proof digests and Python ordering semantics unchanged.
3. Automatic method selection: filter known unavailable structural inputs before
   the top-eight truncation, leaving unknown capability and manual selection alone.
   One reference may satisfy multiple named slots; semantic excludes remain hints.
4. Fresh subset set creation: read explicitly selected retained originals through
   currentness-checked issued inputs, retain original parameters/goal as drafts,
   choose a method and obtain a fresh project ticket/grant/disclosure/canary. Never
   resume an old execution grant, carry acceptance or charges into fresh authority,
   mutate old outcomes, or silently delete sets to bypass quota.
5. Batch review: state counts/filters and selected-item full-size source/result
   inspection. Use checked retained-result readers and release object URLs. Failed
   candidates are not stored; show failed original/reason without inventing output.
6. Recovery UI: show current task blockers separately from candidate critique,
   expose a retained incumbent using existing selection, and provide explicit
   original-goal draft filling for clarification. Submission/continuation remain
   existing user actions; no automatic answers, retries or capability changes.
7. Optional Gemini planner/critic: prepare a single fixed planner recipient per
   worker, selected before pairing, with OpenAI default unchanged and independent
   image-provider selection. First bind provider+adapter revision into routing
   policy identity. Extract a shared admitted proposal contract, add a separate
   documented/priced Gemini adapter, then launcher integration. No cross-recipient
   fallback or mixed-provider stages. Amend ADR0093 to reflect the bounded option;
   ADR0092 task sharing/recipient and budget constraints continue to apply. Unknown
   model, price or usage semantics must disable readiness. Paid trials await a
   separately reviewed cumulative Gemini model ledger within the original $50.

## Ownership and integration

Each package gets an isolated worktree and explicit sole ownership. Cohort store
and UI lanes agree one checked subset interface; only the UI lane edits CohortTask.
Only the recovery lane edits GeneralImageTaskPanel. Provider contract extraction
follows the completed guidance commit; policy identity owns type/parser surfaces;
Gemini adapter owns new Node modules; launcher integration follows their public
interfaces. Root owns specs, ADR amendment, CHANGELOG, integration and final
qualification. No broad staging, unrelated cleanup or tests masquerading as proof.

## Qualification boundary

All implementation remains WIP until the deferred combined pass. Capture changes,
write meaningful regression cases, and perform read-only reviews while building.
At the deferred checkpoint freeze the combined source, run the unchanged landing
gate and relevant new browser/provider checks, inspect real outputs only within
remaining caps, boot actual main after qualification, and report unresolved limits.
The prior external harness lineage branch is implemented but lacks a fresh live
repaired-candidate Keep/Undo/Redo proof; do not silently call that gap closed.


## Accepted compatibility follow-up

Mandatory planner identity would otherwise reject old persisted cohort policies.
Add a storage-only discriminated legacy reader, preserve original manifest/digest
bytes and labels, and prohibit old policy use in any live admission. Historical
originals/results and fresh subset intake stay readable. Bump peer protocol V11 to
V12 so old peers use the existing update-required path; storage version and digest
domain remain unchanged. No retrospective adapter revision or Gemini recipient is
invented. This follow-up is part of the provider package, not optional cleanup.
