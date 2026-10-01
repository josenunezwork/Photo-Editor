# UX109 — Acknowledged Start Fresh

Read first: AGENTS.md, PLAN.md and ux108-saved-review-destination.md.
Baseline: clean codex/agent-engine-ux at 35a993ff; main remains b2ddd3c1.
Date: 2026-10-01. One builder owns the implementation and existing reader
migrations, then returns ownership to root for serial correction and records.
Independent GPT-6.1 Sol architecture, adversarial, product/accessibility and
reader lanes inspect the actual source. All executable acceptance remains
deferred under the owner's “also dont test until end”.

## Evidence and goal

The mounted Ask Context surface passes controller.startFresh through
ProjectContextWorkspaceAdapter. Its previous implementation calls the shared
invalidation helper, clears local inclusion and displays the fresh notice.
The private ContextHost sends context-invalidated; the assignment coordinator
retains the chosen context and sets contextCurrent=false. assignmentLifecycle
then refuses Submit and Steer as stale-context. With includedManifest already
null, the Context button cannot acknowledge an explicit context-free choice.

The existing coordinator already admits an acknowledged context-installed
event with manifest:null and material:null. Use that exact private path for
deliberate Start Fresh. Automatic storage/context invalidation keeps its stale
fence. No coordinator, database, provider or execution-authority change.

## Ownership and written behavior

Three product files and one necessary existing reader migration:

- creative/partner/context/projectContextController.ts: retain the positive
  five-argument installation tuple and add only the exact null tuple
  (null, null, [], null, null). startFresh returns Promise<boolean>. It retires
  its operation epoch and marks busy while retaining inclusion, private ticket,
  selections and form input. Clear them and publish fresh only after acceptance
  by the same live owner. Refusal preserves inclusion and uses existing generic
  stale feedback. Retired success cannot replace a newer snapshot.
- canvas/agent/partner/creativePartnerContextHost.ts: validate the exact null
  tuple, require a live non-committing/non-uncertain owner and its acknowledging
  installContext channel, and send the canonical null event. Never use generic
  notify for the clear. Check host ownership after synchronous acknowledgement
  and after changed cleanup. Every accepted null, including unchanged, clears
  private selection and advances the host epoch to retire held publication
  captures. Positive unchanged retains its original private ticket; its ticket
  type remains non-null.
- creative/partner/context/ProjectContextReturnAdapter.tsx: invoke the outward
  Fresh callback only after awaited true. This adapter has no current production
  mount; the public Ask route remains the existing WorkspaceAdapter button.
- creative/partner/context/projectContextController.test.ts: narrow the whole
  positive installation mock tuple before dereferencing its manifest/ticket,
  and await the two existing Fresh calls before assertions or mock reset.
  Preserve all existing storage and invalidation assertions. Add no cases.

The existing hook forwards correlated rest arguments; the Canvas session's
derived type follows the same seam. No new member or forwarding edit is needed.
Save, deletion, cross-tab observation, deactivation and disposal retain ordinary
invalidation. Clearing context does not dispatch work, delete saved records,
undo kept edits, reconcile a source, resume stopped work or renew sharing consent.
Preserve data, Undo, accessibility, Stop, provider boundaries, accounting and
fixed budgets. Emitted fit remains unmeasured.

## Actual-source corrections

Initial architecture and adversarial review identify two concrete overlaps:

1. A pending inventory refusal, stale-ticket verdict or refresh catch can retire
   the operation epoch while Fresh awaits its synchronous boolean callback.
   Epoch-only finalization leaves the mounted controller permanently busy.
   Give Fresh a separate private busy-owner token, claimed before pending
   publication. Ordinary invalidation retains it; finalization retires that
   exact token before publishing busy:false, independently of context validity.
   Deactivate/dispose retire it before their own handling. A successor started
   by synchronous subscribers keeps its ownership. The final success return
   follows all busy-release subscribers and still checks epoch/disposal.
2. A refresh can capture an included ticket, then receive a stale verdict after
   Fresh or a new selection replaces it. Apply that verdict only while both
   privateTicket and includedManifest retain their captured identities, with
   existing disposed/refresh-generation guards. Continue inventory/dependency/
   URL publication. Shared epoch is not inclusion identity: refused Fresh and
   Prepare Direction advance it while preserving the same included context.
   Root removes the initial epoch predicate so genuine stale storage evidence
   still retires that unchanged inclusion.

The builder writes the busy owner and initial ticket guard; root serially
refines the guard to exact ticket/manifest identity after independent review.
The final product/reader diff is four files, 77 insertions and 15 deletions.
Final actual-source reviews and deferred witnesses are recorded below; no
runtime, typing or emitted-fit qualification is inferred from those reviews.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextReturnAdapter.test.tsx src/ui/canvas/agent/partner/creativePartnerContextHost.test.ts src/automationRuntime/creativePartner/assignmentCoordinator.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun. At the authorized end:

1. Join real controller, private ContextHost and coordinator. Include real saved
   context, invoke the public Ask Fresh button, then submit a new request with
   brief.context and contextMaterial both null. Fresh itself starts no stage.
   Saved rows/previews and kept document edits remain; subsequent Undo is exact.
2. Hold an old render/provider response and publication capture, clear context,
   then release them. No old preview, Keep or queued words become current.
   Accepted null unchanged also retires an older no-context capture.
3. Keep committing/uncertain, missing acknowledgement or explicit refusal
   returns false, preserves current inclusion/ticket/forms, and produces no
   fresh notice or outward action. Explicit retry after settlement works.
4. Hold refresh inventory refusal/rejection while Fresh is pending. Retire its
   eligibility and settle busy without replacing a newer operation. Deactivate
   and admit a busy successor before old settlement; preserve successor busy.
5. Hold a ticket verdict across accepted Fresh/new inclusion: an obsolete stale
   result cannot withdraw it. Across refused Fresh or Prepare Direction with
   the SAME inclusion, a genuine stale result must still withdraw that ticket.
6. Exercise synchronous pending, acknowledgement, changed, fresh and final-busy
   subscribers that deactivate or supersede the owner. The retired result is
   false and cannot navigate or publish old feedback.
7. Preserve Stop, stale/unavailable source fences, exact provider review and
   spent counters. Inspect native keyboard focus/status speech when controls
   become busy, narrow layout and zoom through the production Ask route.

Existing tests prove their existing serial/mocked contracts only. ReturnAdapter
source correction does not establish mounted production navigation coverage.
No tests, checks, builds, browser/server work, installs or gates ran in UX109.
Storage/native scheduling, typing/source/docs and combined fixed-budget fit
remain unverified. Keep qualified main unchanged until an authorized shared
gate passes on the frozen combined tree with the qualified runtime and limits.

## Remaining product limits and continuation

Generic stale feedback can describe a committing/uncertain refusal as context
changed; exact publication-specific availability/reason is a separate product
improvement. Offering explicit clear after automatic invalidation has already
removed the local manifest also remains separate. Retained captured-direction
forms may become stale; currentness presentation is queued below.

Expanded independent lanes provide these bounded source designs, with no writes
or executable acceptance. Review each actual implementation before committing:

- Captured direction: product GO for a pure isDirectionCaptureCurrent query
  over the exact retained capture, evaluated during Adapter render. Supply
  direction-only stale-attempt availability after existing busy/storage
  precedence, retaining name, preview, Cancel and the checked save guard.
  Existing host/store notifications cover supported Undo/source/new-candidate/
  Fresh transitions; unannounced native transitions remain a limitation.
  Own controller and WorkspaceAdapter serially after UX109. No reader migration
  identified. Held A → Undo/B/Fresh, refused Fresh with current A, and explicit
  recapture B/save witnesses remain unwritten/unrun.
- Jobs cancellation: adversarial GO for one exact confirmed-attempt owner on
  the existing single transient notice. Both fulfillment and rejection may
  replace it only while owning that slot, including same-job retries. Retain
  every authorized durable write and shared mutation health result. Committed
  close clears transient confirmation/notice ownership; ordinary refresh or
  row reclassification does not. Own JobsDialog only. Held A/B/retry settlement
  and close/reopen witnesses remain unwritten/unrun; add no per-job collection.
- Jobs recovery: architecture GO for dialog latest-request/open-lifetime
  ownership and one host recovery/foreground predicate across checkpoint
  hydration, parked-goal lookup and deferred focus. A blocked newer request
  still retires the older one. Include accepted run preflight occupancy before
  controller acquisition, Instant/Autopilot/procedure admission, goal/source/
  preview/Stop retirement and unchanged goal-mailbox/document identity. Capture
  post-hydration revision for the parked-goal stage. Own JobsDialog/Workspace
  together; keep bridge/storage/locator/digests/authorityGranted:false unchanged.
  Further independent design review precedes implementation. Held A/B reversal,
  close/reopen, foreground edit/work and parked-goal overwrite remain unrun.
- Retained earlier series review: Activity product GO for an optional per-card
  unavailable reason supplied only to a retained live series while the current
  child is busy. Match exact otherSeries identity; current and saved review
  stay available. Reuse ASK_REFUSAL_COPY.busy and existing useId for the visible
  explanation/aria-describedby; preserve action-first naming, Stop and Return.
  Own SeriesWorkspace/ActivityPanel/ActivityCard; no migration identified.
  Real held child preparation, settlement and exact earlier-review navigation
  remain unwritten/unrun, including native disabled-control discovery.

UX108's exact saved-title capture and missing-vs-unreadable explanation remain
separate. UX43–109 are local/unqualified; qualified main is unchanged.

## Outcome

The three-product-file reset correction and existing reader migrations are
written. Final architecture, adversarial, product/accessibility and reader
actual-source reviews are CLEAR after both ownership corrections and root's
ticket-identity refinement. All reviewers use source reads only; this clears
the written design for local retention, with executable acceptance deferred.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
a89e43828883922736e20042c3b86b2d065a861d713010a293dd1ddbb67543c4
(the four source/reader files and CHANGELOG only). This is bookkeeping, not
qualification. Commit hooks are bypassed under the owner's testing deferral;
no main integration, publication or acceptance is implied.

## Continuation note (2026-10-01)

UX110 implements the retained captured-direction currentness query and
direction-only Save availability. Final architecture, product/accessibility,
adversarial and reader actual-source reviews are CLEAR. Executable acceptance
remains deferred, with Jobs notice and recovery design proceeding separately.
