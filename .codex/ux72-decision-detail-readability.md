# UX72 — Decision Detail Readability

Read AGENTS.md, PLAN.md, UX71 and the spec-authoring playbook first. Reuse
the attached agent-engine-ux worktree at clean d79f62c6. Root is the sole
writer; independent GPT-6.1 Sol specialists are read-only. The owner says
not to test until the end. Defer tests, quick/type/lint/docs checks, builds,
browsers, servers, smoke, installs and gates. Keep qualified main b2ddd3c1
unchanged; this resumed round remains local and unqualified.

## Evidence and goal

StepExplanationCard's native summary uses hover:bg-hover. Its small visible
attribution uses text-muted. The current proseAdmission source records dark
hover contrast at 3.91:1 for muted and 5.11:1 for secondary, admitting
secondary for prose. Light hover also admits secondary. The matching
intakeDisclosure supporting text already uses secondary on that surface.
The proposal DecisionRegion is the production caller. These are existing
source measurements and inspected class bindings, not fresh native results.

PlanReviewCard renders exact quoted unserved clauses in a list item with
typography only. Fresh architecture source review confirms that a checked
goal with a supported warm step plus a long alphabetic token, within the
2,000-character goal limit, retains that exact unmatched token in its partition
plan. Workspace captures planned.unservedClauses and DecisionRegion passes
it unchanged to PlanReviewCard. A long token can exceed the narrow decision
column and its hidden horizontal overflow. UX51 adds anywhere wrapping to
the separate receipt notice; this plan-review list needs the same treatment.

Make the explanation attribution legible on its existing hover surface and
let exact unserved plan text wrap within the decision column.

## Suggested design and constraints

1. Change only the attribution's text-muted token to text-secondary.
2. Add only the existing [overflow-wrap:anywhere] utility to the plan clause
   list item. Preserve complete original characters and quotation marks,
   reasons, order, headings and count. Do not truncate or rewrite the goal.
3. Preserve summary dimensions, visible copy, native disclosure/focus,
   preferences, callbacks, plan editing and approvals. Leave document data,
   history/Undo, consent, Stop, providers, authority and resources intact.
4. Preserve imports, lazy residency, theme values and fixed bundle limits.
   These components are outside ADR 0068's seven large files. No new style
   primitive, hook, container, handler or execution call is needed.
5. Root owns workspace/StepExplanationCard.tsx, plan/PlanReviewCard.tsx,
   CHANGELOG.md, this spec/index, UX71's follow-up status and appended PLAN.
   Source specialists own no edits. Record justified deviations here.

## Deferred acceptance and report

Inspect existing component/caller and source readers for exact class or SHA
pins; migrate a genuine affected reader only if needed. Do not add a fixture
that mirrors either class or a new test for these reversible style changes.
Existing StepExplanationCard collapse, attribution, complete content, summary
focus and preference acceptance stays unchanged. Existing PlanReviewCard
review/edit acceptance stays unchanged. It has no direct unserved-clause
component fixture; complete long remainder rendering remains deferred
native acceptance.

At the authorized end, inspect dark/light rest/hover and keyboard focus in
both disclosure states. Inspect valid long unbroken clauses, including
input near the goal limit, in narrow plan review and at zoom. Exact text and reasons
must remain visible without horizontal clipping; short text and native
navigation remain usable. Run affected acceptance and verify:quick, then
one shared gate on the combined frozen tree under the qualified runtime.
Keep current native/contrast/layout/typing/source and emitted qualification
explicitly unrun. Last qualified Agent Run headroom was 0.29 kB gzip;
current combined fit remains unknown.

Record actual-diff source reviews, reader findings, changed files, deferred
acceptance and staged product/changelog fingerprint. Commit locally with
hooks bypassed under the owner's testing deferral. Source clearance supplies
no qualification for landing to main.

## Local candidate and source review

The product diff contains exactly two class substitutions/additions.
Architecture source design is GO; independent GPT-6.1 Sol product and
adversarial reviews of the combined diff are CLEAR. No class/SHA/selector
reader needs migration. Existing disclosure/content/focus/preferences and
plan review/edit readers remain unchanged. No fixture or test was added.
The generic prose scanner excludes hover; the source-recorded admission
table supports the contrast choice without supplying automatic coverage.
PlanReviewCard has no direct remainder fixture, as recorded above.

No tests, quick/type/lint/docs checks, builds, browsers, servers, smoke,
installs or gates ran. Native contrast, rest/hover/focus, disclosure states,
long-clause containment at narrow widths/zoom, keyboard usability, typing,
guards and fixed combined emitted fit remain unverified. UX43–72 stay local
and unqualified. Main remains b2ddd3c1; local commit hooks are bypassed under
the owner's explicit testing deferral.

Product and changelog staged diff SHA-256:
5141c9bf40f57e9444172e160b2cb17018b2607d097999bbf725df98ada6c21d.
