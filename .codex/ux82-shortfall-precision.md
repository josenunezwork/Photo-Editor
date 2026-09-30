# UX82 — Shortfall Precision

Read AGENTS.md, PLAN.md, UX81 and docs/agents/spec-authoring.md first.
Start at clean 1a8d502c in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists independently review source.
The owner says not to test until the end. Defer tests, quick/type/lint/docs/
source checks, builds, browser/server/smoke, installs and gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

agentShortfallSummary calls the general one-decimal agentBpAsPercent, so a
nonzero signed 1–4 bp gap displays 0%. An admitted governing value of 99 or
501 against [100, 500] produces +1 or -1 bp. The two product callers are
AgentRepairOfferCard's rows and RevertedAttemptShortfall, both supplied by
agentRepairFailureContextV1 through the ordinary offer or proven-revert path.
This is source-supported evidence, not native reproduction.

The producer omits satisfied/unmeasurable assertions and null governing
values. Produced gaps are nonzero signed integers, conservatively -10000
to 20000 bp. The sign describes the governing comparator value; for decrease,
that is before minus after. Preserve existing short/past branches and exact
raw fields. Direct-call zero remains supported. No relative-error denominator
exists; these are absolute gaps on normalized measurement scales.

Preserve small nonzero misses and align their explicit percentage-point units
with UX81's aggregate, without changing general expected-range formatting.

## Suggested design, constraints and ownership

Within agentShortfallSummary, compute Math.abs(shortfallBp) / 100 directly.
Use percentage point only at absolute 100 bp, otherwise percentage points.
Keep the short/past suffixes. Update shortfall-specific comments/manual to
describe the current units. Record justified design deviations.

1. Keep agentBpAsPercent and its one-decimal range behavior byte-for-byte.
   Add no threshold, clamp, validator, fallback or changed absent-value policy.
2. Preserve producer/caller flows, metric labels, observed/delta/shortfall raw
   fields, null/zero omission, trend, corrections, retry/accounting and ports.
3. Preserve classes, DOM/focus order, disclosure and touch targets, data/Undo,
   consent/Stop, provider/resource boundaries, lazy residency and fixed limits.
   Introduce no module/dependency, state, hook, control or authority.
4. Root owns humanization, shortfall comments in Card/DecisionPresentation,
   existing humanization/Card/DecisionPresentation/Workspace-repair fixtures,
   browser direction-reader comment, manual, CHANGELOG and this spec/index/
   UX81 disposition/appended PLAN.
   The two renderers' JSX and Workspace product are inspected seams only.

## Readers and deferred acceptance

Migrate exact shortfall readers in humanization's signed-summary case,
Card's signed rows, Workspace.repair's -500 bp row and manual example.
Update current shortfall-specific comments; leave dated plan history intact.
The browser direction regex retains its exact short/past suffixes. No
structural, touch, SHA, source-routing or exemption migration is selected.

Extend existing helper and signed-card cases with independent numeric/unit/
direction witnesses at small signed gaps, singular boundaries, fractional
values, zero and domain endpoints. Preserve coherent observed/target/delta
fields, exact signed raw attributes and zero Card callbacks on render.
Keep the general formatter's 125 → 1.3% assertion. Add one real
RevertedAttemptShortfall case in its existing presentation fixture, with
small opposite-signed gaps, raw attributes and collapsed detail. Add no
fixture file. These are prepared component witnesses, not full Workspace
or native qualification; all remain unrun.

At the authorized end, run:

```sh
npm test -- src/ui/automation/agentRun/agentProposalHumanization.test.ts src/ui/automation/agentRun/repair/AgentRepairOfferCard.test.tsx src/ui/automation/agentRun/run/AgentRunDecisionPresentation.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.repair.test.tsx src/lib/automation/agent/review/agentRepairLoop.test.ts
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and one shared gate on the frozen combined tree.
The shared gate owns full verify/build/unit/default and Agent Run browser/
census/budget acceptance. Inspect native speech/comprehension, tiny gaps versus
zero, narrow/zoom wrapping and disclosure/keyboard/decision behavior. Source/
typing/docs and combined emitted fit remain unknown; prior Agent Run headroom
was 0.29 kB. Increase no budget. Record actual-diff source reviews, unrun
acceptance and staged product/changelog/manual fingerprint. Commit locally
with hooks bypassed under the owner's deferral; UX43–82 remain unqualified.

## Local implementation and source review

The only functional product change is agentShortfallSummary's exact absolute
magnitude and percentage-point units. Singular applies at either signed
100 bp. Its short/past branches and zero behavior remain; agentBpAsPercent
and its expected-range contract are unchanged. The two renderers' JSX is
untouched; their edits update comments. No state, focus, raw field, validator,
dependency, producer/caller, retry/resource or authority change is introduced.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. Current helper/Card/Workspace/manual
readers migrate. Review finds one additional stale current browser comment;
only its unit phrase changes, with regex/actions unchanged. Ownership records
that comment. No structural, source/SHA or exemption correction is needed.
UX81's retained finding is selected; there is no product design deviation.

Prepared acceptance stays unrun: 19 independent helper numeric/unit/direction
values and five coherent Card row pairs extend two existing cases. The Card
checks exact signed/observed metadata and zero render callbacks. One new
case in the existing presentation fixture mounts real RevertedAttemptShortfall
with +1/-4 bp, independent visible precision/direction, exact raw attributes
and collapsed details. No new fixture file is added. General formatter,
raw-detail/null, callback routing and control/focus coverage remain unchanged.
Workspace has only a reader/comment migration; no execution claim follows.

Root alone changes the owned source/comments, fixtures, manual, CHANGELOG
and records. No test, quick/type/lint/docs/source check, build, browser/server/
smoke, install or gate ran. Native speech/comprehension, longer-unit wrapping
at narrow widths/zoom, focus visibility, actual Workspace decision behavior,
typing/source/docs acceptance and fixed combined emitted fit remain unverified.
Commit locally with hooks bypassed under the owner's deferral; qualified main
b2ddd3c1 stays unchanged. UX43–82 remain local/unqualified until one authorized
shared gate passes on the frozen combined tree.

Staged product/changelog/manual binary-diff SHA-256:
`70b6759fe9f2bb8858e3727da971a5f728fb448e0485f33cbcbc90597f6d225d`

The fingerprint covers agentProposalHumanization.ts, the two renderer comment
changes, docs/manual/agent-run.md and CHANGELOG only; fixtures, the browser
comment and records are excluded. It identifies this reviewed local slice,
not qualification evidence.
