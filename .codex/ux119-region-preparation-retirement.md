# UX119 — Region Preparation Retirement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux117-browser-grant-admission-cleanup.md. Baseline: clean codex/agent-engine-ux
at 83f24946; qualified main remains b2ddd3c1. Date: 2026-10-01.
One builder owns one product and necessary existing-reader migrations, then
returns ownership to root. Independent GPT-6.1 Sol architecture, adversarial,
product/accessibility and reader lanes inspect source. All executable
acceptance remains deferred under “also dont test until end”.

## Evidence and bounded goal

The common run prelude passes its final exact document/preview validation and
then awaits the private region opener. Library project creation/document add
can remain pending while non-controller Clear nulls runId/runDocument and sets
stopped. The old opener later publishes its region project/advice/open state
and timeline; the caller restores paused. UX117 cleans up an invalid local
grant but does not retire this presentation.

Retire obsolete region presentation and caller settlement for the two common
prelude sites. Preserve current region pauses and any already-issued Library
writes. This is presentation ownership, not additional execution authority.

## Suggested implementation and ownership

Falsify each seam before editing; report deviations to root for this spec.
Own only AgentRunWorkspace.tsx and the two affected existing source readers
hooks/useRegionPause.test.tsx and hooks/useRegionPause.reviewedRun.test.ts.

1. Extend the private opener ref and helper with an optional currentness
   callback. Existing execution-stage and pre-run callers remain one-argument
   calls with unchanged default behavior. No hook/target-helper/public API.
2. Inside the common prelude's regional branch after final validation, capture
   runId. Define currentness requiring captured nonnull runId, mountedRef,
   exact commonRunAdmission identity, matching live runId, runDocument equal
   to the reviewed document object, and the same live editor document object.
   Pass that callback only at both common-prelude opener calls. Do not use
   preview-consent validity: ordinary opening already withdraws consent.
3. In the opener check currentness at entry before advisory-ref consumption,
   busy or Library work, then immediately after target await before either
   failure timeline or target/advice/open/opened-timeline publication. Obsolete
   completion returns quietly. Keep busy cleanup in the existing finally.
4. In both common callers recheck immediately after await before interpreting
   the result, unsupported settlement, positive browser-grant transfer or
   paused state. This also fences the helper-return/caller-resume boundary.
   Keep ordinary ignored opener boolean and current task unsupported behavior.
5. Migrate only the existing source-reader assertions that require the literal
   one-argument call. Keep all four run-host sites, the one pre-run site, the
   unsupported-before-paused ordering and existing outcome/timeline assertions.
   Do not add cases/fixtures or weaken the readers into generic call matching.

No changes to useRegionPause, openRegionPauseTargetV1, Library writers or opaque
mask capabilities. Previously issued project/add work may complete and retain
its records; do not delete/roll it back. Preserve checked native mutations,
existing Stop/revocation, valid pause continuation/counters/grants, data/Undo,
consent/provider boundaries, resource accounting and fixed bundle limits.
The SECTION MAP and callback dependencies stay intact. This is a bounded
existing correction in the large file, not a new feature/subsystem.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/hooks/useRegionPause.test.tsx src/ui/automation/agentRun/hooks/useRegionPause.reviewedRun.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Hold create/add, Clear or Stop, then settle success and failure: no old region
  view, advice, opened/failure feedback, unsupported or paused restoration.
- Retire between helper completion and caller resumption; document replacement
  and unmount also suppress obsolete common-prelude presentation.
- Preserve current ordinary/task success, ordinary false/paused behavior,
  task unavailable/unsupported, continuation and other pre-run/execution sites.
- Written Library records remain available; counters/grants/mask capabilities,
  Stop and native focus retain existing behavior. Qualify typing/source readers
  and combined emitted fit under unchanged limits.

Other asynchronous opener callers, already-open pause settlement/cancellation,
broader foreground/early admission/effect and terminal grant lifetime remain
separate. No tests, quick/type/lint/docs/source checks, builds, browser/server
work, installs or gates run now. Main stays unchanged until one authorized
shared gate passes on the frozen combined tree.

## Outcome

Independent source discovery/architecture, adversarial and product design are
GO for the helper plus immediate caller guards. Two existing reader migrations
are identified and implemented. The three-file product/reader diff adds 26
lines and removes eleven. The capture sits immediately after final validation,
before the regional branch; only the two common regional calls use it. Final
independent architecture, adversarial, product/accessibility and reader
actual-source reviews are CLEAR; no required correction or further migration.
No new cases/fixtures or executable qualification. UX43–119 remain
local/unqualified and main stays unchanged.

## Continuation

Jobs exact-target discovery and independent architecture, adversarial and
product design are GO for a JobsDialog-local token/generation/status record.
Derive current-owned status inside its resolution effect after the preceding
refresh effect can advance generation. Preserve visible exact rows, protected
focus/Retry, shared hydration failures and one-use consumption. UX120 implements
that record with final independent actual-source clearance. Its refresh wrapper
still reports promise settlement rather
than proving visible snapshot admission; a distinct data-boundary source lane
examines that existing limit and UX121 records its prepared API design. Broader
foreground and other region callers stay outside this correction.

## Local commit receipt

Staged product/readers/changelog binary-diff SHA-256:
43bf2b3e2402143e0823e17523b392206efd7a42f40a434fbe17716e55dfe7d3
(one product, two existing readers and CHANGELOG only). This is bookkeeping,
not qualification. Hooks are bypassed under the owner's testing deferral; no
main integration, publication or executable acceptance is implied.
