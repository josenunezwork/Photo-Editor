# UX187 — Planning Receipt Presentation

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md. Date: 2026-10-01.
Engine baseline 92ca0c88f8e820beef58b882f34899885a5d2cfd; qualified main b2ddd3c1
stays fixed. All executable acceptance/new test material remain owner-deferred.

## Evidence and goal

AutomationJobsDialog planningReceiptExports (:1905) deduplicates exact serialized
bytes but the first sorted planning-pass identity drives key/pending (:3295).
copyPlanningReceipt (:2203) holds a native clipboard promise and shared lock. Native
planning approval retains fingerprint/plannedAt (projectAutomationModel:136); export
serialization deliberately excludes them (planningReceipt:80–84/192), while internal
identity includes them (:186). Distinct valid plans can therefore export identical
bytes. Canonical runNext cleanup removes eligible unpinned terminal jobs; refresh/poll
publishes the surviving snapshot. Removing the representative while equal bytes
remain drops spinner/aria-busy with lock still active. If the copied export disappears
and a different receipt remains, generic completion feedback appears below unrelated
inventory. This is source-backed native asynchronous reachability, not reproduction.

Goal: busy/feedback presentation follows the exact exported receipt, preserving
equivalent-survivor continuity and suppressing unrelated receipt feedback.

## Ownership and suggested contract

Root alone owns src/ui/automation/jobs/AutomationJobsDialog.tsx in engine. Isolated
UX186 owns separate Context products. Final indexed architecture/adversarial/readers/
matching UX confirmations are recorded before root source; actual independent reviews
precede local commit. DATA confirms serializer/producer/GC identity boundary.

1. Use existing bounded serialized receipt string for the row React key and pending
   marker, matching established deduplication. Keep internal identities for counts,
   sort and canonical metadata. No serialization, bytes, filename or ordering change.
2. Existing feedback gains captured serialized text alongside id/text. All Copy and
   synchronous Download success/failure producers supply it. Render the existing
   single feedback only when current export membership contains those exact bytes.
   Preserve ID sequence and messages. Same safe bytes reappearing may display the
   factual historical acknowledgment; this is not a request for new execution.
3. Preserve native clipboard write and unconditional pending/lock finally cleanup.
   Existing shared lock admits no concurrent receipt action while Copy waits; Download
   is disabled then and otherwise synchronous. No cancellation, generation, effect,
   visit framework, hash, observer or public callback is needed. Native Jobs closes
   by unmount in AutomationWorkspaceHost:386–390; no cross-visit claim.
4. Preserve actual download/saveTextFile and Blob cleanup, receipt aggregate/dedup,
   exact current metadata, canonical GC/retention/Pin, schemas, authority/permissions,
   provider boundaries, Stop/Undo, resources/accounting/fixed limits and copy strings.
   No new control, focus, speech channel, import edge, persisted data or transport.
5. No tests/readers/config/scripts edits or new cases/assertions/fixtures. No tests,
   checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates. Falsified
   premise or mandatory migration stops implementation; dated DEVIATION and renewed
   review precede corrective reliance.

Suggested implementation may vary only with recorded evidence. Cost: existing state
references exact validated text capped at 8 KiB, string comparisons and one membership
scan; no new hook/ref/effect/module. Emitted cost unmeasured. Existing serializer and
Copy/Download browser positives retain exact JSON/filename/text/dedup; no mandatory
reader migration or data migration/backfill. Rollback is presentation-only.

## Deferred acceptance and report

Unwritten/unrun: held native Copy across representative removal with equal survivor,
origin bytes removed with different survivor, unchanged inventory, rejection, repeated
factual announcements, focus/busy/speech continuity, unconditional lock release and
unchanged exported bytes/download resource cleanup. Native close/reopen/typing/fit
remain deferred, without new lifecycle guarantee. Shared owner-authorized frozen
end gate includes typecheck/build/vitest/both Playwright suites/automation/artifact/
docs and current AGENTS requirements.

Report complete diff, indexed/actual dispositions, concrete serializer/GC scope,
cost/deviations/migration, coherent local commit and unrun witnesses. No qualification
or main publication is implied.

## Final indexed design review

Indexed 1dc3058f receives architecture, adversarial/readers and matching UX GO with
no correction or mandatory migration. DATA confirms valid equal-byte producers and
canonical cleanup. Membership-only feedback preserves factual historical semantics;
no generation/visit/ABA framework is justified. Root records all three confirmations
before the sole Jobs source edit. f244430d changes only UX186's prerequisite name.

## Actual source checkpoint

Root's complete frozen delta over 09ca0126 is one Jobs product +17/−13.
Independent architecture/adversarial/readers/matching UX actual-source reviews are
CLEAR with no correction/deviation/mandatory migration. All four producers carry
captured bytes; key/pending/membership consistently use serialized text. Internal
identities/counts/sort and serializer remain exact. Native clipboard/download and
unconditional shared-lock/pending cleanup retain their paths. No new hooks/refs/
effects/imports/authority/resource owner. Root records and commits locally; native
focus/busy/speech/timing/typing/export/fit and shared qualification remain deferred.
