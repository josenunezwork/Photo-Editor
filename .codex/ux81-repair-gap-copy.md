# UX81 — Repair Gap Copy

Read AGENTS.md, PLAN.md, UX79/80 and docs/agents/spec-authoring.md first.
Start at clean fdd69893 in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists independently inspect source.
The owner says not to test until the end: defer all tests, quick/type/lint/
docs/source checks, builds, browser/server/smoke, installs and gates. Keep
qualified main b2ddd3c1 unchanged and the resumed candidate local/unqualified.

## Source evidence and goal

AgentRepairOfferCard shows per-metric percentages, then an aggregate in
unexplained bp described as outside one expected band overall. In
agentRepairLoop.ts, agentAssertionDistanceBpV1 measures a nonnegative miss
to an assertion's nearer bound; agentOutcomeDistanceBpV1 sums these misses
and returns null if any assertion is unmeasurable. Its existing fixture
explicitly totals 150 + 30 = 180 bp. Workspace forwards that total through
DecisionRegion unchanged. It is not an average or relative percentage error.

Production observations/ranges are integer bp from 0 to 10000. Signed change
can reach -10000, giving one gap up to 20000; six assertions give a conservative
total bound of 120000. A total above 100 percentage points is possible.
This is source-supported numerical evidence, not runtime qualification.

Explain the sum in familiar units without hiding a small positive gap or
implying one target band or a measure of overall photo quality.

## Suggested design, constraints and ownership

Add agentRepairDistanceSummary to existing agentRepairMeasurementCopy.ts:
“Total gap across measurements: {distanceBp / 100} percentage point(s).”
Divide directly, without rounding; singular applies only at 100 bp. Do not
reuse agentBpAsPercent, which rounds 1–4 bp to 0%, or countNoun, which floors
fractions. Replace only the aggregate sentence and retain its exact raw total
in data-distance-bp on the existing paragraph. Record justified deviations.

1. Preserve null omission and numeric domain; introduce no clamp, validator,
   display-time aggregate recomputation or new absent/invalid-value behavior.
2. Preserve raw signed per-metric attributes/details, observed null/zero,
   trend, correction directions, attempt counts and stop-rule.
3. Preserve classes, DOM/focus order, disclosure, touch targets, callbacks,
   consent/Stop, data/Undo/Redo, providers, resource accounting and fixed limits.
   Add no wrapper/control, ID, state, hook, dependency or execution authority.
4. Root owns only the two presentation modules, the existing card fixture,
   CHANGELOG and this spec/index/UX79 disposition/appended PLAN. Producer,
   grammar, Workspace, DecisionRegion and retry behavior are inspected seams.

## Readers and deferred acceptance

The direct aggregate sentence assertion in AgentRepairOfferCard.test.tsx
requires migration to the imported template. Inspected source, membership,
touch, comment and native readers need no structural or exemption changes.
Extend the current distance case without a new case/file: 0, 1, 4, 99, 100,
101, 125, 150, 650 and 20000 bp. Query the actual paragraph, require independent
numeric/unit fragments, exact raw metadata and zero callbacks on render.
Require null to omit the paragraph. Preserve existing raw details, signed
shortfalls, trend, exact callback routing and focus-order acceptance.

This is prepared component-boundary acceptance. The producer's existing sum
fixture and caller provenance remain inspected; no new parsing/evaluation
fixture or full Workspace proof is claimed. All fixtures remain unrun.

At the authorized end, run:

```sh
npm test -- src/ui/automation/agentRun/repair/AgentRepairOfferCard.test.tsx src/ui/automation/agentRun/repair/repairOutlook.test.ts src/lib/automation/agent/review/agentRepairLoop.test.ts
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and one shared frozen-tree gate for all
accumulated changes. The shared gate owns full verify/build/unit/default
and Agent Run browser/census/budget acceptance. Inspect native comprehension/
speech, narrow/zoomed wrapping and actual decision behavior. Typing/source/
docs and fixed combined emitted fit remain unknown; UX42's Agent Run
headroom was 0.29 kB. Increase no budget. Record actual-diff source reviews,
unrun acceptance and staged product/changelog fingerprint; commit locally
with hooks bypassed under the owner's deferral. UX43–81 remain unqualified.

## Separate retained discovery

agentShortfallSummary still uses agentBpAsPercent for signed per-metric
gaps. Its one-decimal rounding can display 0% for a nonzero 1–4 bp magnitude,
even when the aggregate now retains that small gap. The shared per-metric
path is outside this slice. Require fresh caller, domain, wording and reader
review before a bounded precision change; preserve exact raw signed telemetry.
This is source evidence, not native reproduction or a selected follow-up.

## Local implementation and source review

The product adds one pure helper to the existing copy owner, replaces the
aggregate sentence and adds exact raw data-distance-bp to the same paragraph.
No rounding, clamp, domain/caller/trend change, per-metric formatting change,
new module/dependency, state, focus behavior or authority is introduced.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. The single old aggregate sentence
reader migrates. No routing, source-reader or exemption correction is needed.
UX79's retained unit finding is selected; the separate per-metric precision
finding remains retained. No product design deviation is introduced.

One existing actual-card distance case is extended and unrun. Ten independent
numeric/unit endings cover zero, 1/4 bp, singular threshold, fractions and
20000 bp. Imported template association, exact raw metadata and zero callbacks
on every render accompany them; null still omits the paragraph. No new case
or fixture file is added. Existing signed raw details, trend, callback routing,
touch and focus-order acceptance remain unchanged. Producer/caller semantics
and the 150 + 30 sum fixture are source evidence, not executed integration.

Root alone changes the two presentation modules, existing fixture, CHANGELOG
and records. No test, quick/type/lint/docs/source check, build, browser/server/
smoke, install or gate ran. Native comprehension/speech, narrow/zoom wrapping,
actual Workspace decisions, typing/source/docs acceptance and fixed combined
emitted fit remain unverified. Commit locally with hooks bypassed under the
owner's deferral; qualified main b2ddd3c1 stays unchanged and UX43–81 remain
local/unqualified until the authorized shared frozen-tree gate passes.

Staged product/changelog binary-diff SHA-256:
`764f0c8f638d20618dbdc1a9d69c197da089c0ee7a3df24e3617f0e1762c2759`

The fingerprint covers AgentRepairOfferCard.tsx, agentRepairMeasurementCopy.ts
and CHANGELOG only; the fixture and records are excluded. It identifies this
reviewed local slice, not qualification evidence.

## Follow-up disposition

UX82 selects the retained per-metric precision finding after fresh GPT-6.1
Sol caller/domain, product and reader review. Its implementation and deferred
acceptance live in [ux82-shortfall-precision.md](ux82-shortfall-precision.md).
