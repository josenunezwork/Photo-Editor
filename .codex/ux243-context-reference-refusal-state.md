# UX243 — Ask Context Reference Refusal State

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX138, UX160,
projectContextController, referenceResources/referenceAdmission and Context adapter.
Date 2026-10-02; baseline 598c46f7, prior products 2e2c51bff. Root owns records/Git.
Sole isolated writer follows final indexed GOs. No initial source grant. Primary
main b2ddd3c1 stays fixed; Fast configured, all execution/new test material deferred.

## Evidence and goal

referenceResources.select clears reference A before admitting replacement B. For
example, a PNG/JPEG/WebP exceeding the existing 8 MiB encoded allowance is refused,
leaving its resource owner empty. projectContextController.selectLocalReference's
refusal branch publishes only reference-unavailable, retaining A's preview URL and
metadata. The adapter continues displaying A as available for comparison. This is
session inspection presentation, not evidence of saved-context or provider sharing.
Goal: align a current refusal's presentation with the already empty resource owner.

## Ownership and suggested design

1. Sole intake writer owns only src/ui/automation/agentRun/creative/partner/context/
   projectContextController.ts on a branch from the final indexed engine receipt.
   Root owns records/Unreleased, commits and serial import after UX242. One writer per
   checkout; no shared primitive, resource owner, adapter or test edits.
2. After replacing referenceAbort, capture its signal in a method-local binding with
   requestEpoch BEFORE busy update notifies synchronous listeners. Pass the captured
   signal to referenceResources.select, never reread a later controller for that input.
3. After the busy publication, before resource selection, require !disposed, matching
   epoch, exact current referenceAbort.signal identity and a non-aborted captured
   signal. Return false if stale. Resource selection clears synchronously, so a retired
   invocation must not clear an owner installed by reentrant listener work.
4. Keep the existing admission isCurrent callback and its disposal/epoch conditions;
   add exact captured/current signal identity. Admission retains its own abort check.
   No new helper closure is needed.
5. On a refused result apply the same four-part current-operation fence. Only a current
   refusal revokes snapshot.localReferenceUrl and includes localReference: null and
   localReferenceUrl: null in its existing failure update. Return false. Stale/cancelled
   refusal must not revoke a newer URL or publish a failure. removeLocalReference aborts
   the same controller without advancing epoch; identity/epoch alone are insufficient.
6. Preserve current success publication, removal, thrown-error behavior and existing
   finally busy release. Do not claim whole-operation reentrancy protection: success
   currently lacks a post-promise controller fence, and finally releases shared busy
   unconditionally. Stale-success/busy serialization is separate future work, not solved
   here. Add no catch/retry or extra publication.
7. Preserve resource release/admission, 8 MiB encoded and decoded caps, header-before-
   decode, captured references, saved/included/consumed Context, Stop/deactivation and
   provider consent boundaries. No schema/backfill, persistence, pixel/Undo, authority
   or resource-budget change. Keeping A during admission would require a different
   resource-residency design and is outside this scope.
8. Cost: one local signal, two current-operation fences, two null patch fields and
   conditional existing URL revocation. No new ref/effect/controller/listener/timer/
   import/helper closure. Method outer reads stay 7; existing admission callback 3→5.
   Formal/emitted cost remains unknown. Rollback is controller-only; it cannot restore
   a resource A already released by the existing owner. No data repair or migration.
9. Relevant readers: controller, Context adapter, ReferenceTray/provenance, admission/
   resources and Strict lifecycle hook. No initial mandatory reader migration or manual
   edit: Ask's session-reference paragraph does not promise retention on refusal. The
   separate Agent Run Local Reference Descriptions brief attachments keep their own
   preservation contract and must remain untouched.
10. Final indexed architecture/adversarial-readers/matching UX GOs precede source grant.
    Whole-checkout return and frozen actual three-role SOURCE CLEAR precede commit/
    import; combined architecture and independent final records follow. Falsified
    premises get dated DEVIATION here and renewed GOs before reliance. Hooks disabled
    for every Git mutation; no main integration or publication.

## Deferred acceptance and report

Unwritten/unrun: oversized/invalid replacement, old preview removal and URL release,
success, removal/abort, deactivation/disposal, listener reentrancy, native file input,
focus/speech, Strict lifecycle, existing readers, typing and formal/emitted costs.
At owner-authorized end, use one shared frozen npm run gate per AGENTS including
typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check, plus native acceptance. No tests/checks/scanners/
type/lint/docs/whitespace/build/browser/server/install/gate/new material now.
Report actual scope/cost/readers/receipts/deviations/ownership/commit/import and every
unrun limit. Prior required reader work remains unmade; broader loop ACTIVE.

## Indexed approvals (2026-10-02)

Architecture /root/combined_source_architecture, adversarial/readers
/root/native_controls_review and matching UX /root/handoff_actual_ux return GO at
1d08494a7ece6d0afd58a9c6464375672360eccb. No falsified premise, correction or additional
migration. Place the preselection fence inside the existing try so early false
preserves the existing finally release. This follows the indexed preservation rule;
the inherited success/finally limitations stay explicit. Root records before sole
isolated grant to an explicitly routed GPT-6.1 Sol worker with Fast/priority configured.
Initial no-grant wording is historical after grant; actual review remains required.

## Actual source review (2026-10-02)

Sole GPT-6.1 Sol worker /root/context_refusal_implementation returns its one product
and the entire intake checkout at base 21c0feb3e4242ca8419e24fded5a166098db0a32.
Frozen projectContextController +8/−3 receives SOURCE CLEAR from architecture
/root/combined_source_architecture, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux. No correction, deviation or new migration.

Signal capture precedes busy notification; both exact current-operation fences,
captured admission signal/identity callback and current-refusal URL/null cleanup
match the contract. The preselection fence remains inside try. One local signal,
two inline fences and two patch fields; method outer reads 7, admission callback
3→5, no new imports/helpers/controllers/effects/listeners/timers/buffers. Existing
resource limits and saved/included/consumed/provider boundaries stay exact. The
inherited success/finally limitations remain open; no whole-operation safety claim.
No mandatory reader/manual migration. Native/refusal/reentry/Strict/type/formal/
emitted/end acceptance stays deferred. Root owns isolated commit and serial import
after UX242, then combined architecture and final records. Broader loop ACTIVE.
