# UX76 — Plan Preview Consent Readability

Read AGENTS.md, PLAN.md, UX72 and UX75, then the spec-authoring playbook.
Reuse the attached agent-engine-ux worktree. Discovery starts at clean
9f7c7e3c; documentation-only archive 8a267d91 precedes this product slice.
Root is the sole writer; GPT-6.1 Sol specialists review source only. The
owner says not to test until the end. Defer tests, quick/type/lint/docs/source
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

PlanReviewCard's preview-consent label has hover:bg-hover. Its nested 11px
detail uses text-muted while describing current/pre-edit images, a change
heatmap and a close-up crop, with distinct local/provider handling. The real
DecisionRegion mounts this card and supplies its checkbox callback. Reading
the disclosure on the hovered row is an existing production interaction.

The current proseAdmission table records dark hover ratios of 3.91:1 for
muted and 5.11:1 for secondary, and admits secondary in both themes. The
existing IntakeDisclosure supporting text follows that admission on hover.
These are recorded source measurements and class bindings, not fresh native
contrast results. UX72 repaired different step attribution and unserved
remainder text; this consent detail remains unchanged by that slice.

Keep the consent explanation legible while preserving its supporting-text
hierarchy and every consent, approval and execution boundary.

## Suggested design and ownership

Change only the detail span's text-muted token to text-secondary in
plan/PlanReviewCard.tsx. Preserve all text, markup, names, wrapping, spacing,
checkbox state/callbacks, focus, action order and local/provider routing.
Add no state, hook, wrapper, timer, authority seam or style primitive.

Root owns that product file, CHANGELOG, this spec/index and appended PLAN.
Independent specialists are read-only. Shared tokens, proseAdmission, copy,
DecisionRegion and all consent/approval handlers remain source evidence only.
The product file is outside ADR 0068's seven large files. Record justified
deviations here; no broad token sweep is selected.

Preserve explicit unchecked consent, separate Approve/Decline actions,
preview scope/accounting, Stop revocation, data/Undo, providers, fixed
bundle limits, touch sizing and keyboard accessibility.

## Readers and deferred acceptance

Existing PlanReviewCard fixtures cover explicit unchecked-to-checked
sharing, local wording, control inventory and independent callbacks.
The shipped/agentic and legible-runs browser readers use the unchanged
preview-consent checkbox/name and approval path. No copy/name/selector or
class/SHA reader migration is indicated by bounded source discovery. The
generic prose scanner excludes hover; it supplies no automatic hover proof.
Add no class-mirroring fixture or new test for this reversible token change.

At the authorized end, inspect local/provider plan detail in both themes
at rest and hover, narrow widths and zoom. Verify complete explanation,
Tab/Space operation, spoken label and separate approval behavior. Run
affected PlanReviewCard/decision/consent acceptance, verify:quick and one
shared frozen-tree gate under the qualified runtime and unchanged limits.
Current native contrast/layout/speech, typing, source/docs guards and
combined emitted fit remain unverified. UX42 had only 0.29 kB Agent Run
headroom; source review supplies no current bundle result.

Record actual-diff reviews, exact changed paths, deferred acceptance and
staged product/changelog fingerprint. Commit locally with hooks bypassed
under the owner's testing deferral. UX43–76 remain unqualified until the
authorized end gate passes. The heartbeat remains active.

## Separate retained source findings

Architecture discovery identifies an unselected capability-browser close
that schedules a named opener handoff in WorkspaceOverlays alongside the
shared Dialog's guarded restoration. The named handoff protects typing/open
layers but can overwrite a newer ordinary button/radio focus choice. A
later bounded candidate may remove only that unselected-return branch,
preserving all goal/candidate/procedure/external selection handoffs. It needs
actual Overlays/registry/Dialog held-frame evidence with a nontext claimant,
normal return, positively focused reopening and existing route controls.

Adversarial discovery identifies strength-rail Escape cancellation removing
its focused slider without an explicit review-focus destination. A later
candidate needs exact focused-cancellation ownership and current-focus
protection while preserving session cancellation/revocation/release behavior.
Existing rail Escape coverage observes removal, not post-cancel focus.
Both are source-supported findings, not native reproduction or qualified
repairs; neither is selected or implemented in UX76.

## Local candidate and source review

The sole product diff changes the existing consent-detail text-muted token
to text-secondary. No import, hook, ref, graph, markup, copy, handler or
authority changes. The recorded token admission supports the chosen detail
on its existing hover surface in both themes; it is not native measurement.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. Existing checkbox, local wording,
control-inventory, callback, browser and touch-consent readers remain
compatible; no reader migration or new fixture/test is needed. The scanner's
hover exclusion remains an explicit coverage limit.

Root owns PlanReviewCard.tsx and CHANGELOG, with this spec/index and PLAN
as records. No design deviation is introduced. All tests, quick/type/lint/
docs/source checks, builds, browsers, servers, smoke, installs and gates
remain unrun. Native rest/hover contrast, narrow/zoomed wrapping, key/focus/
speech behavior and fixed combined emitted fit remain unverified. Commit
locally with hooks bypassed; qualified main b2ddd3c1 stays unchanged and
UX43–76 remain unqualified. The separate focus findings remain unimplemented.

Staged product/changelog binary-diff SHA-256:
`6781c0f07b26809dcf85b587465b242b5a3884203c6f96d02f1769432667f92a`

The fingerprint covers PlanReviewCard.tsx and CHANGELOG only; records are
excluded. It identifies the reviewed local slice, not qualification evidence.

## Follow-up selected

UX77 selects the capability-browser unselected-dismissal focus finding as
a separate bounded local slice. UX78 selects the strength-rail Escape
finding for owned keyboard return to the original usable review. Hidden
phone-peek review remains outside that focus-only repair. Both slices'
prepared acceptance remains unrun and they remain local/unqualified.
