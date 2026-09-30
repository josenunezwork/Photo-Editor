# UX79 — Rollback Confirmation Description

Read AGENTS.md, PLAN.md, UX78 and the spec-authoring playbook first.
Start at clean fc4fa4d1 in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists inspect source independently.
The owner says not to test until the end. Defer tests, quick/type/lint/docs/
source checks, builds, browsers, servers, smoke, installs and gates. Keep
qualified main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

RunRollbackControl's owned keyboard reveal focuses safe Cancel. Its existing
confirmation paragraph describes native Undo count, committed changes, the
from/to revisions and retained Redo. Neither Cancel nor Confirm references
that explanation. The named section supplies a topic, but neither focused
button has the consequence paragraph as its accessible description.
DecisionRegion mounts the control when a receipt or rollback context exists.
Existing two-press and Enter/Space fixtures reach this exact confirmation.
This is source-supported association evidence, not native speech observation.

Keep the current consequence explanation available as the accessible
description of both actions while preserving their short names and safe focus.

## Suggested design and ownership

Add one unconditional React useId in run/RunRollbackControl.tsx. Assign it
to the existing confirmation paragraph and reference it with aria-describedby
on both existing confirmation buttons. Keep the paragraph ordinary prose;
add no live region, alert, role, wrapper, text, style or execution callback.

Root owns that renderer, extensions to its existing fixture, CHANGELOG,
this spec/index and appended PLAN. Workspace, DecisionRegion, rollback
contracts, copy, focus and execution ports remain inspected seams only.
The renderer is outside ADR 0068's large closure files. Record justified
design deviations here.

1. Keep exact names, visible text, count/plural/revision explanation, glyphs,
   styles, touch targets and tab order. Each description references its own
   current mounted paragraph; no hardcoded shared DOM ID.
2. Preserve owned reveal-to-Cancel and Cancel-to-reveal focus, withdrawal
   and outcome focus guards. Description association moves no focus.
3. Preserve two explicit presses, no auto-confirm/timer/retry, busy exclusion,
   click-time refusal, conservative unknown outcome and native Undo/Redo.
4. Preserve data, consent/Stop, providers, resources, lazy residency and fixed
   bundle limits. Description supplies no rollback or execution authority.

## Readers and deferred acceptance

Existing component readers use exact names and port counts; membership
owns the unchanged RunRollbackControl mount. Bounded source inventory finds
no name/class/selector/SHA migration needed for this association. Testing
Library's installed ByRoleOptions supports computed description matching.

Extend the existing two-press and Enter/Space fixtures, adding no new case
or file. Resolve each described-by reference to the actual visible consequence
paragraph and query by unchanged name plus computed accessible description.
Keep nonempty/current count/revision/Redo witnesses, safe Cancel focus,
zero calls before confirmation, Cancel return and exactly one explicit
confirmation call. Retain existing singular/plural, withdrawal, busy and
settlement acceptance. These additions remain unrun and do not establish
native announcements or full Workspace execution.

At the authorized end, run:

```sh
npm test -- src/ui/automation/agentRun/run/RunRollbackControl.test.tsx src/ui/automation/agentRun/run/runRollback.test.ts src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts
npm run verify:quick
npm run gate
```

Use the UX42 qualified runtime and shared frozen-tree procedure. Keep the
complete verify/build/unit/default and Agent Run browser/census/budget gate
shared with accumulated changes. Inspect native Enter/Space reveal, Cancel
and Confirm descriptions, speech timing/repetition, plan withdrawal, busy
and verdict presentation, touch/narrow layout and zoom. No typing/source/
docs, runtime, speech or emitted-fit claim follows from source review.
UX42 had only 0.29 kB Agent Run headroom; current combined fit is unknown.

Record actual-diff reviews, prepared unrun additions, exact paths and staged
product/changelog fingerprint. Commit locally with hooks bypassed under the
owner's deferral. UX43–79 remain unqualified until the authorized end gate.

## Separate retained discovery

Checkpoint rows can independently enter confirmation, producing several
buttons named only Cancel beside whole-run rollback. A later bounded slice
can preserve the visible word and supply an index-specific name from its
copy module. It needs exact-name reader migration and a real two-open-row
cancellation witness preserving the other row, focus and zero rewind calls.

Repair Offer displays per-metric percentages before an aggregate sentence
using unexplained bp. The producer sums normalized per-assertion gaps.
A later copy design must name the total across measurements, avoid relative
error or single-band claims, retain positive sub-decimal gaps and exact raw
telemetry. Existing one-decimal percent rounding and fractional countNoun
are unsuitable for a direct conversion. No copy repair is selected here.
PlanStepBoard's optional editing controls remain excluded; the live caller
supplies no edit props. These are retained source findings, not qualified
defects or changes; require fresh design/reader review before implementation.

## Local implementation and source review

The product adds only the unconditional useId call/import, the existing
paragraph's ID and both buttons' aria-describedby references. Text, names,
glyphs, classes, order, handlers, refs, focus effects, phase transitions and
execution port are unchanged. Paragraph and controls share the confirming
branch, so withdrawal/execution/outcome removes the association together.
The description follows current plan text on same-owner rerenders; normal
owner remount receives its own ID. No new role, alert or live region appears.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. No required reader migration or product
correction is found. The existing production mount, membership and exact-name
readers remain unchanged. No large closure file or extra dependency is touched.

Three existing cases are extended and unrun: the two-press fixture and the
Enter/Space sequence's two rows. The helper requires nonempty paragraph ID
and explanation, resolves each reference to that actual DOM node and queries
by computed accessible description plus unchanged name. Existing consequence
counts/revisions/Redo, safe Cancel focus, Cancel return, zero early calls,
exact-plan assertion and one explicit confirmation call remain. No new case
or fixture file is added. These are prepared semantic witnesses, not native
speech or full Workspace execution evidence.

Root owns RunRollbackControl.tsx, its fixture and CHANGELOG; records are
this spec/index and appended PLAN. No design deviation is introduced.
Checkpoint naming and repair-unit findings remain separately retained.
No test, quick/type/lint/docs/source check, build, browser, server, smoke,
install or gate ran. Native speech timing/repetition, focus visibility,
touch/narrow/zoom behavior, actual Workspace, typing/source/docs qualification
and fixed combined emitted fit remain unverified. Commit locally with hooks
bypassed under the owner's deferral; qualified main b2ddd3c1 stays unchanged
and UX43–79 remain local/unqualified.

Staged product/changelog binary-diff SHA-256:
`86abff2fbd25c630f2f33fc1f95d5dc48f13b6f2ee4ff0d52777f578ef79f170`

The fingerprint covers RunRollbackControl.tsx and CHANGELOG only; the
fixture and records are excluded. It identifies this reviewed local slice,
not qualification evidence.

## Follow-up disposition

UX80 selects the retained checkpoint Cancel-name finding after fresh GPT-6.1
Sol design and reader review. Its implementation and deferred acceptance
live in [ux80-checkpoint-cancel-context.md](ux80-checkpoint-cancel-context.md).
UX81 selects the separate repair-unit finding after fresh GPT-6.1 Sol
numerical, copy and reader review. Its implementation and deferred acceptance
live in [ux81-repair-gap-copy.md](ux81-repair-gap-copy.md).
