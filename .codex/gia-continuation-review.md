# Parent-aware continuation review

Status: implemented and locally qualified; general critic accuracy remains unproven.

## Problem and scope

An exact original-product core does not describe useful content introduced in a
later scene. A local repair can preserve that core while damaging desirable
parent context. Conversely, defects in an unsuccessful parent and intentional
goal-directed removals must not become immutable merely because they exist.

The ordinary registered CURRENT/REPAIR image-service child receives one additional
verified parent reference for independent criticism. Original obligations, the
actual task goal, and useful parent context remain separate comparisons. This is
evidence for a judgment, not a semantic guarantee or new editing authority.

## Contract

`general-image-continuation-review-v1` adds an optional status capability
`continuationReview: { version, ready }` and critic request binding
`continuationReview: { version, parentOutputId, parent }`. `parent` uses the existing
bounded pixel encoding. Sharing and the existing workingReview are required.
Source, child, parent, previews and serialized request remain within existing
pixel, wire, inspection and call limits. No quota or receipt changes.

The worker resolves the actual child's consumed-input lineage and checks parent
output identity, pixel digest, dimensions and current task/scope/permission.
Accepted CURRENT versus reviewed REPAIR provenance is private worker evidence,
never a caller assertion. Native staging and Python private references are outside
this first lineage form; their existing review remains available without a new
parent-proof claim.

The worker constructs `working-parent` as a reserved reference preview. It is not
a task asset or a user reference; caller-created reserved assets/previews are
refused. Original and child canonical checks remain. A private verified context
binds parent identity into the review-input digest without changing legacy digests
when absent. Any internal request projection must explicitly retain that verified
context; unverified wire data cannot brand a request.

Parent inspection uses the requested rectangle as an actual child inspection,
from which the worker creates a matched parent crop. No caller-supplied parent
preview, arbitrary reference handle, new crop grammar or additional turn allowance
is introduced. The final implementation must demonstrate this exact seam.

The critic sees original, actual input parent and result. It receives no old
verdict, met-status or reviewer vote as evidence. Existing sourceComparison-v2
requirements and preservation carry goal-relative judgments. Quality-v1 localized
findings remain original-to-result; parent observations must not impersonate the
original source. Neutral candidate differences are observations, not automatically
blocking issues. A declared preservation regression still prevents acceptance.

## Lifetime and compatibility

The browser captures the actual activated parent before paid dispatch and borrows
its retained buffer within the existing six-candidate limit. It preflights review
pixel/candidate capacity before generation. The one active child-parent association
survives child selection through final critique and inspection; changing which
parent is selected cannot change consumed lineage. Next continuation dispatch
after review settlement, retirement, Stop or intent/task change may release it.
Missing historical parent evidence is never reconstructed from a label or verdict.

Status uses the exact ordered repair-input, localized-quality, continuation-review
feature list. A valid response with none of those fields uses the existing shorter
list fallback, at most three serial status requests. Fields are not merged across
responses, and ready:false is an explicit result. Legacy clients retain their
existing shape. Explicit unsupported continuation bindings refuse before paid
criticism; no paid resend or silent authority downgrade follows.

## Verification boundaries

Focused checks cover actual CURRENT/REPAIR lineage, wrong and stale parent bytes,
reserved-preview injection, crop reconstruction, private-context transfer through
provider projections, Stop/steering, bounded retention and old-peer negotiation.
Image experiments separately compare useful context loss, intended removal and
parent-defect correction. Neither code checks nor a few examples prove general
critic accuracy. No browser publication or reusable-method proof is implied.

Existing source segmentation and support sets establish their recorded provenance,
not universal semantic completeness. Explicit protection, identity details, mixed
boundary pixels and desirable current context are distinct. Existing admitted
local tools may refine permitted boundaries; this feature does not add CURRENT
SAM localization, a narrower REPAIR footprint, or permission to release protection.

## Qualification

Production revision `dd97cb2aacb14cff42796083ba937a9ad9173780` passed both
typechecks, changed-file lint and the new focused contract, actual controller-to-
registry, HTTP, model, Stop and projection cases. Independent review reproduced
and closed mutable-context transfer and missing-child-association findings. A
failed required association leaves valid pixels unreviewed for explicit human
review, retaining charges; it never substitutes original-only automatic criticism.

The combined selection's two failures were identical on the earlier main and
traced to old tests omitting the required generative-review capability. Test/docs
closure `19d7a4b11` preserves production code and existing assertions. All 365
selected cases are satisfied across the combined execution and narrow corrected
file rerun; six additional existing generative-review guard cases also passed.
This is not a repeated combined run. Evidence lives at
`/private/tmp/gia-focused-closure-19d7a4b11-20261102/`.

One matched agentic build/privacy check passed on the production revision. All
350 files are inventoried; the Agent artifact is 999,034 gzip bytes under the
unchanged 1,000,000 allowance, with no static precache boundary leak. Evidence is
at `/private/tmp/gia-continuation-artifact-evidence-20261102/`. These checks do not
establish improved live critic accuracy, native replacement Keep, or an autonomous
72-image delivery.
