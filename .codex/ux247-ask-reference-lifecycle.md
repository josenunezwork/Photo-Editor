# UX247 — Ask Reference Lifecycle

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX138/160/243.
Date 2026-10-02; baseline b88c4a3f, products e35d93bf9. Root owns records/manual/Git.
One isolated reference-lifecycle writer owns only projectContextController.ts in
src/ui/automation/agentRun/creative/partner/context. Astra/Sol Fast only; every test,
check, build, browser run, install, new test material and landing gate is owner-deferred.

## Evidence and goal

The controller's selectLocalReference around 581 retains a released prior preview
while replacement runs; success lacks a post-await ownership fence and finally clears
shared busy unconditionally. Deactivate/Strict reconnect permits old work to settle
after a new operation. Older ordinary Context finalizers can also clear new reference
busy. Repair this complete ephemeral lifecycle without broadening saved Context or
provider authority. These are source counterexamples, not executed native witnesses.

## Suggested design and boundaries

1. Replace loose referenceAbort with an exact nullable retained owner record containing
   epoch, AbortController and pending. Currentness requires undisposed, active, exact
   slot identity, epoch match and non-aborted signal. Retain settled identity with
   pending false for a final post-notification success check.
2. Add ordinaryBusy. Existing update busy patches update that contribution; published
   busy always equals ordinaryBusy OR referenceOwner.pending. Reference operations
   never write ordinaryBusy. Preserve existing ordinary-operation ownership semantics.
3. Refuse selection if inactive/disposed/busy. Install the pending owner before any
   callback, capture old URL/owner, abort/release/revoke old ownership, publish null
   reference/URL and cleared failure with derived busy. Recheck after notification
   before admission. Protect potentially throwing work so pending cannot strand.
4. Fence all admission results. Stale admitted results clear the resource manager only
   if read() is exactly result.reference; never clear a newer resource or release
   behind a live manager pointer. Current refusal uses existing unavailable feedback.
5. Create a provisional URL, recheck owner/resource, transfer URL cleanup responsibility
   to snapshot before notification, then recheck exact published owner/reference/URL.
   On current URL/publication failure release only owned values, empty fields and use
   existing unavailable feedback; return false, without an unhandled fire-and-forget
   rejection. Retired work returns false quietly without replacing newer feedback.
6. Finally only the exact slot owner changes its pending false and republishes derived
   busy, including epoch-stale owners. Return true only after final notifications and
   exact current owner/resource/snapshot reference/URL checks. Reentrant removal,
   replacement or deactivation invalidates the result.
7. Remove retires slot before abort/notification, releases exact captured resource/URL,
   publishes null reference fields and preserves ordinary busy/failure/notice semantics.
8. Deactivate retires/aborts before external callbacks; pending references are cleared
   in the first notified snapshot, settled references survive same-owner Strict
   reconnect. Preserve epoch/Context invalidation/lease/ordinary-busy retirement.
9. Dispose retires/aborts before external invalidation, releases pending AND settled
   resources/URLs, leaves retained snapshot fields null, and preserves all direction,
   saved-preview, lease and listener cleanup. Synchronous notification reentry is part
   of ownership, not a reason to retain two images or add scheduling.
10. Preserve UX138 consumed display, UX160 saved-reference scope, model withholding,
    saved/included/consumed records, source/decoded 8 MiB caps, header-before-decode,
    pixels/Undo, Stop, consent, provider/Cloud boundaries and fixed emitted budgets.
    No resource-manager/adapter/admission/hook/DB edit, schema, migration or backfill.

## Costs, readers and closeout

One small owner record per selection replaces the controller slot; one ordinary busy
boolean and ownership helpers/cleanup branches. No additional image, timer, listener,
module/import, provider request or persistence. Actual closure inventories and emitted
cost must be reported honestly, without claiming unrun measurements.

Existing controller selection/removal and referenceResources readers retain outcomes.
Before grant inventory Strict lifecycle readers by symbol: the assumed sibling
useProjectContextController.test.tsx does not exist. No initial mandatory migration
identified. Root updates the existing session-reference paragraph in docs/manual/ask.md
to explain replacement clears the previous session image and refused selection must
be chosen again. Agent Run brief attachments remain separate. Source rollback cannot
restore a released transient image.

Independent indexed architecture/adversarial/UX GO precedes sole writer grant.
Falsified premises require a dated DEVIATION here before reliance. Explicit files AND
whole-checkout return precedes frozen actual three-role SOURCE CLEAR; root then commits
and integrates serially, followed by combined architecture and final records. All Git
mutations disable hooks. Primary main b2ddd3c1 stays unchanged; no publication.

At owner-authorized end: held inspect/decode/digest, post-admission promise settlement,
URL failures, notification reentry, remove, deactivate-refresh, dispose, newer ordinary
work/older finalizer, Strict reconnect, exact bitmap/URL release and native speech/fit.
Run the one combined frozen npm run gate (typecheck/build/vitest/both Playwright suites/
automation:check/automation:artifacts:check/docs:check and binding bundle limits).
No new acceptance material now. Source review is not qualification; report all limits.

## Indexed reader inventory

Architecture, adversarial and UX review identify ProjectContextWorkspaceAdapter.test.tsx
at153: real useProjectContextController under StrictMode, with reconnect and unmount
revocation. Additional adapter readers cover withdrawal and assignment replacement.
No sibling hook reader exists; no new reader is created during owner deferral.

> **DEVIATION (implementation, 2026-10-02): All three actual reviewers find a final
> notification can deactivate after pending becomes false. Teardown intentionally
> preserves that settled snapshot/resource/URL while retiring the owner slot. The
> returning old finalizer then clears the resource despite not owning its preserved
> URL, leaving false availability. Distinguish a transferred exact published snapshot
> retained by retirement from stale unpublished admission. Retired selection returns
> false but yields cleanup of the preserved snapshot; genuinely stale unpublished
> results still clear only their exact manager pointer. Repair is controller-only
> before commit; renewed actual source review required. No runtime witness run.**

## Source checkpoint, 2026-10-02

All three indexed roles approved before sole Sol writer context_refusal_implementation
received the isolated reference checkout. Initial actual reviews found the settled
retirement issue above. After the controller-only repair, combined_source_architecture,
native_controls_review and handoff_actual_ux independently returned SOURCE CLEAR.
The writer returned the entire checkout; root committed 22bab8f7c96aa35659a893238467684d4c66a620
and imported it serially as 152b75ee7. One product +106/-23; existing Ask paragraph and
Unreleased were aligned in d8b3866f. No mandatory reader migration was found.

Actual cost: seven helpers, ordinaryBusy, a three-field operation owner, and removal of
the startup AbortController allocation. Manual outer reads: selection 14, admission
callback 2, update 5, reference-current 4, published 3, snapshot 3, release 2, discard 4,
failure 3, retire 5, remove 2, deactivate 9, dispose 16. This controller is outside
ADR0068's satellite list. No new imports, listeners, timers, retained image, DB or
provider boundary. Source and decoded 8 MiB limits remain exact.

Ordinary Context operation finalizers retain their existing semantics; this package
owns reference pending state only. A retired selection returns false even when a
settled tuple intentionally survives reconnect. Native notification timing, decode/URL
release, Strict reconnect, formal captures and emitted costs remain unverified.
All acceptance and shared landing remain owner-deferred; combined final source review
and records follow the other workflow packages. Main remains unchanged.
