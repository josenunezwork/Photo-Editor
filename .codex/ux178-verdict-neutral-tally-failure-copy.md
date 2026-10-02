# UX178 — Verdict Neutral Tally Failure Copy

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-01. Baseline engine 990a5fa2; main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and bounded contract

Mounted native History Undo puts an exact Instant-marked command in Redo; a manual
divergent commit clears that branch. Workspace observes Undo and drains the ledger's
undone verdict into the serialized preference tally. Real ambient Web Lock timeout/
rejection or unavailable/unwritable local storage returns ok:false. flushInstantVerdicts
publishes the same AGENT_INSTANT_TASTE_MEMORY_UNAVAILABLE_COPY for kept and undone;
it currently says Your Keep was applied even though no Keep gesture occurred.

Architecture source design is GO. Independent adversarial/readers and matching UX
confirmation, final indexed GO and actual-source reviews remain required.

Root owns only src/ui/automation/agentRun/workspace/copy.ts after the engine runtime
writer returns and its reviewed slice is committed. This tightly coupled copy change
uses the existing constant name, consumer and announcement surface:

1. Keep only the existing second sentence: “This device could not update its
   edit-preference tally just now.” Make the adjacent Keep-specific comment explain
   the settled verdict and lost aggregate tally. Add no copy key or flow.
2. Preserve native Undo/Redo, ledger settlement, persistence/locking, counts, provider,
   consent, Stop, focus, resources and limits. No Workspace logic/comment sweep,
   imports, public API, state or storage change.
3. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   installs/gates or new cases/assertions/fixtures. Report mandatory reader migration
   or falsification before widening; dated DEVIATION precedes corrective reliance.

Ordinary source inventory finds declaration and Workspace import/use only; no
mandatory reader migration is identified. Cost reduces existing copy bytes and changes
one adjacent mechanism comment. Rollback restores copy/comment without data repair.

At owner-authorized end, witness native Undo→divergent commit→real refused tally
write and current kept failure, Stream status/speech, existing ledger/lock/native
readers, appropriate quick checks, typing/fixed fit, one shared frozen-tree gate and
boot acceptance. New witnesses remain unwritten; all execution remains unrun.
Delayed tally feedback after Clear and broader Instant rewind eligibility remain
separate limits. This local copy correction does not qualify runtime or landing.

## Final indexed design review

Independent adversarial/readers and matching UX source design are GO. Indexed
47780fa6 receives architecture, adversarial/readers and matching UX GO before
source edit. The actual copy constant, direct plain-string
checkpoint consumer and unchanged status surface are confirmed. No mandatory
reader migration is identified; all execution and new material remain deferred.

## Local implementation and source review

After UX176 source commit 319e3fee and all indexed role confirmations, root returns
the frozen copy-only +2/−2 diff. The existing sentence is retained exactly; its
adjacent comment describes a settled verdict despite the failed aggregate tally.
Independent architecture, adversarial/readers and matching UX actual-source CLEAR
and root complete diff read find no correction or mandatory migration. Constant,
Workspace consumer, status announcement, native Undo and persistence stay intact.
No executable acceptance or new material is produced. Root commits the local
copy slice; delayed diagnostic ownership and all recorded acceptance remain open.
