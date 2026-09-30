# UX68 — Working Status Announcements

Read AGENTS.md, PLAN.md and UX67 first. Start from clean local aeab1fb7
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol source specialists are read-only. The owner says not to test until
the end. Defer all tests, quick/type/lint/docs checks, builds, browsers, servers,
smoke, installs and gates. Keep qualified published main b2ddd3c1 unchanged.
This is a local, unqualified candidate.

## Source evidence and goal

AgentRunStatusPanel's failed predicate excludes active working stages and
newly available review. Its visible label, indicator and frame already use
that current-state predicate. At baseline, its live-region branch separately
tests latestOutcome === 'failed' and !reviewReady, omitting the working-stage
exclusion. It can display Working while retaining an urgent alert role from
the previous step. This is source evidence, not observed speech behavior.

The route is supported by production recovery. Exact native execution can
publish a committed command with an unavailable renderer. Workspace preserves
the exact document/revision recovery witness, appends a failed
renderer-unavailable-after-commit timeline entry and pauses. Prepare Recovery
Preview invokes prepareFromButton, whose recovery branch skips the fresh-run
timeline reset. prepareExactPreview then sets preparing-preview and awaits
capture while the earlier failed entry remains. AgentRunStreamRegion passes
that old outcome and the new working stage to the panel. The existing mounted
workspace recovery fixture exercises this gesture and its fresh consent.

Make the live-region role follow the same current failure predicate as the
visible state. Preserve old failure receipts and separate renderer warnings.
Current failure alerts and review-ready polite status keep their meaning.

## Suggested correction and constraints

Replace only the live-role branch condition with the existing failed boolean.
Record justified deviations here. Add no state, ref, hook, API, copy, module,
focus movement or execution authority.

1. Keep failed, reviewReady, stage/activity maps, labels, indicators, frames,
   stream/status sentences and every host-read data attribute unchanged.
2. Preserve the current alert branch for a current failure and polite status
   branch for other current states. Do not alter separate diagnostic alerts,
   history, telemetry, preview/consent or native recovery behavior.
3. Preserve data, Undo, Stop revocation, provider/consent boundaries, resource
   accounting, lazy loading and fixed budgets. No failure is removed or marked
   successful. This is presentation of current activity only.

## Ownership and reader inventory

Root owns the single condition change in run/AgentRunStatusPanel.tsx, two
observable role/live assertions in its existing working-after-failure fixture,
CHANGELOG.md, this spec/index, UX67's follow-up note and appended PLAN entry.
The component is outside ADR 0068's seven large files. Workspace and Stream
source are evidence only and stay untouched.

Relevant readers include the existing status fixture, Stream membership,
workspace status/recovery acceptance and geometry/legible browser status-data
readers. Names, sentences, selectors, mounts and data attributes stay stable.
Source review must confirm no current reader pins the old branch expression.
The small reversible role correction gets no new fixture or test case now.
Keep the existing paused/stopped failure and review-ready assertions intact.

## Deferred acceptance and report

All existing fixtures stay unrun. At the authorized end, verify each current
working stage with a prior failed outcome presents Working and polite status;
verify current non-working failures still alert and review-ready remains
polite. Hold the recovery snapshot after the native Prepare Recovery Preview
gesture: require preparing-preview and polite status while the failed receipt
and exact recovery witness remain, then settle capture and verify the existing
fresh-preview/consent outcome with no extra provider request or mutation. Add
a focused mounted timing witness then if executable evidence is needed.

Inspect native live-region announcement and focus behavior. Run the focused
status, membership, workspace recovery and relevant browser acceptance, then
npm run verify:quick and one npm run gate on the combined frozen tree under
the qualified runtime with fixed limits. UX42 had only 0.29 kB gzip Agent Run
headroom; current emitted fit is unknown. Record commands/results, source
reviews, changed files and staged product/changelog fingerprint. Source
clearance and prepared assertions supply no qualification. Local commits
bypass hooks under the owner's deferral; main stays unchanged until the
authorized end gate passes.

## Local candidate and deferred qualification

The sole product change uses the existing failed boolean in the live-role
branch. It adds no hook, state, copy, focus behavior, handler, API or authority.
The existing requesting-after-failure fixture gains two observable role/live
assertions. It still checks Working and neutral styling; the old role branch
would not satisfy the new assertions. No fixture or test case is added.
Existing current-failure and ready-review expectations stay intact. The
separate renderer-warning alert and its focus binding remain untouched.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. Each confirms the current-state role alignment,
unchanged recovery/failure boundaries and compatible readers. No reader found
pins the old branch expression. No necessary correction was found. This is
source clearance only; the existing requesting case and broader native
recovery/lifecycle behavior still need their authorized end acceptance.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
All fixtures remain unrun. Preparing/executing coverage, held mounted recovery,
native announcements/focus, typing, reader execution and fixed combined emitted
fit remain unverified. UX43–68 remain local and unqualified. Qualified main
stays unchanged; the local commit bypasses hooks under the owner's deferral.

Product and changelog staged diff SHA-256:
244d0d32005d6b55ec091d544c0038b0aaa57b00351c4a0e58403ce1d306d057.

## Retained source discoveries

Independent product discovery found a separate preview-trigger naming issue.
AgentCanvasReplyControls derives showing/busy/reshow triggerLabel, then uses
only caller triggerAccessibleName as aria-label. The visible action/state is
therefore omitted from the name. Four production callers use the host: proposal
and plan review, Instant history, phone Look and Fan. A later bounded slice can
compose existing triggerLabel first and caller context second using the host's
existing em-dash action/group naming pattern. Keep visible text, hold/release,
listbox, focus and approval boundaries unchanged. Exact readers to migrate
include the Controls fixture's showing/busy queries, Workspace.localPlanner's
plan chip, and four Instant-local browser history-chip queries. Other current
unanchored context queries and data-marker readers remain compatible. No
implementation or native qualification of this finding belongs to UX68.

Root discovery separately found that Run source's collapsed summary shows
effectiveLabel but IntakeDisclosure's short aria-label excludes that visible
source. Both Agent intake and CreativePlanner use this selector. A later design
must preserve effective source versus retained choice, auto fallback, locked
fieldset, provider recipient/consent and empty-label behavior. Its exact-name
reader footprint is broader: the direct fixture and numerous native summary
selectors/helpers, including the current SHA-pinned live-Gemini evaluator.
Any migration must preserve dated provenance and bind only the current source
digest; do not casually edit historical pins. Current source/pin inventory must
be refreshed before implementation. This finding remains source-only and
unimplemented. No native accessibility or bundle evidence is implied.

## Follow-up selected

UX69 owns the preview-trigger naming correction and its seven exact reader
migrations. Its separate specification records implementation, source review
and deferred acceptance. The Run source summary finding remains unimplemented
and needs its own refreshed design and reader/digest inventory.
