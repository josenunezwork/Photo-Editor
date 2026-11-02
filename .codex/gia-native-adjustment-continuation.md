# Bounded Native Adjustment Steps over Original or Accepted Current Pixels

## READ FIRST and status

Read AGENTS.md, PLAN.md, docs/agents/automation-contracts.md,
docs/agents/spec-authoring.md, ADR 0096 and gia-current-candidate-image-input.md.
This owner-approved ADR-first WIP contract lives in isolated
`codex/gia-next-contracts-docs-20261102`, based on main
`bb8101d4a981b3e7a99ffc93dc1ac1d16a175f8b`. Commit it before implementation.
The current 24-hour engine campaign has cumulative ceilings $150 OpenAI / $120
Gemini including all previous spending and holds; this spec runs no paid work.

The owner wants broad composable tools with optional recipe guidance. This slice
adds one small composable primitive, not a universal command bridge, implemented
workflow architecture or evidence of broad editing quality.

## Observed limitation and goal

`GeneralImageCompositionPlan` exposes individual masked adjustments;
`generalImageCanvasHost.stageComposition` requires original source pixels matching
the checked document capture and a real source-bound region. A flattened accepted
Python/image result cannot honestly pass that original-source/region admission.

Permit one proposal containing ORIGINAL or accepted CURRENT base plus one to four
ordered existing masked adjustments, yielding one staged candidate, one ordinary
independent final review and one Keep. Preserve original/current authority and the
actual editable result; if exact provenance, support or resource admission fails,
refuse instead of fabricating a region or substituting a flattened preview.

## Closed discriminated grammar

- ORIGINAL base: each operation reuses the existing masked-adjustment plan with
  a real current original-source `regionId`, existing adjustment/values/name
  grammar and original permission intersection. Each may use its own valid region.
- CURRENT base: each operation has only existing adjustment/values/name fields;
  `regionId` is forbidden. All operations use the SAME actual parent effective
  edit footprint intersected with original permission. This footprint is edit
  authority, not a claim that SAM localized an object on CURRENT pixels.
- Length is one to four, order is binding, with existing closed brightness-contrast,
  gaussian-blur, hue-saturation and color-balance variants only. Preserve exact
  finite bounds, array validation, luminosity preservation and detached cloning
  from existing parsers. Unknown/extra fields and generic effect names refuse.
- No source cutout, transform, text/vector/command/PSD operation, arbitrary graph,
  method, cohort, collection, file or export authority enters this primitive.
  Recipes may suggest these operations but are optional guidance, not new grants.

## CURRENT eligibility and exact footprint

Reuse the accepted-output eligibility boundary, not the image-service activation.
The worker issues a distinct purpose-bound local native-base attestation only after
validating actual registered output, canonical accepted review, exact candidate
pixels/digest/dimensions, original task source/protection, current scope/epoch and
monotonic host selection. Node proves private eligibility; the host alone verifies
actual current incumbent and browser source/capture currentness. Stale host
selection, delayed attestation, changed intent or missing accepted proof refuses.

Bind the footprint digest from ACTUAL Node output registration. A null effective
mask explicitly recorded at output registration means original task permission,
not an inferred whole-image capability. Missing/legacy footprint metadata is not
that explicit null and cannot be upgraded by inference.
The host must retain the exact immutable mask/resource by reference under existing
12-region/50-MiB accounting and verify its digest and canonical intersection with
original permission. No full mask copy per candidate, persisted mask history,
changed-pixel inference, bounding rectangle, stale SAM mask or fabricated region
handle can supply missing support. Missing resources refuse; no silent regeneration.

The attestation binds purpose `native-adjustment`, exact base/footprint identity,
accepted review/scope, host selection and actual service context, which may be null.
It is independent of image-service activation and image consent: an actually
accepted Python output can continue locally when image services are disabled.
Existing preview sharing and actual independent accepted review remain required;
no human-only/unreviewed candidate is promoted to this authority. Records are
private, finite, one-use and current-task-only. Stop, epoch/source/permission/scope/
selection changes, expiry and retirement revoke them. History is capability-inert.

Advertise a distinct native-continuation feature capability on existing V13.
Version alone never enables it; exact readers precede advertisement and rollback
disables advertisement/live admission. Unsupported peers receive update/unavailable
handling. No provider credential, recipient, image call or image allowance is added.

## Native staging, preservation and publication

Add a separate injected canvas port `stageNativeAdjustmentStep` with a privately
admitted base witness and direct checked footprint coverage. Never pass CURRENT
through `stageComposition` by forging a `GeneralImageRegionResource`.

ORIGINAL appends one to four real adjustment layers to the original native
document. CURRENT stages the exact accepted raster as a new base, hides and
retains existing document roots, and adds ordered real editable adjustment layers
sharing the attested footprint. No stage mutates the editor or its history.
Render the ACTUAL staged document, not a separately repaired preview. Validate:

- ORIGINAL output equals ORIGINAL outside the UNION of the admitted operation
  footprints, each already intersected with original permission. Distinct regions
  do not turn a broad original task mask into unlimited native edit support.
- CURRENT output equals its exact accepted parent outside the footprint.
- Output equals ORIGINAL outside original task permission.
- Original alpha remains exact throughout.

A mismatch refuses; do not patch preview bytes independently of the editable
layers. The aggregate source/base, preview, each mask, layer and history allocation
must fit unchanged two-stage/192-MiB staging limits AND document/history admission.
Shared footprint references do not excuse actual GPU/mask allocation accounting.
Reserve before allocation and clean all partial resources on cancellation/refusal.

Preflight `operations.length` slots in the existing local-work allowance; at actual
dispatch charge that many slots conservatively. A four-adjustment proposal costs
four local operations, not one hidden step. State the count/unit to the model and
UI; there is no implicit sixteen-steps-times-four expansion. One proposal/final
critic is used; no extra image-service or SAM calls arise from this native step.
Stop after dispatch does not refund its conservative local charge.

For CURRENT, measure change/no-op against CURRENT rather than ORIGINAL: unchanged
adjustments cannot count the parent's earlier generated edits as new progress.
Keep original-permission preservation separate from the current-footprint proof.
The existing candidate admission compares against ORIGINAL; passing the parent
footprint there as though ORIGINAL were the before-image is invalid. Preserve
strict coverage/incumbent policy: ties are not progress, and the final critic
independently evaluates all current requirements/prior obligations from actual
pixels, never inherited met statuses.

One final candidate receives ordinary independent review, including requirements
already met by the accepted parent; no intermediate per-adjustment acceptance or
model vote is implied. Existing source, intent, recipient, Stop and publication
witness checks hold through Keep. Publish the exact staged layers once via the
existing reversible resource command: one Keep, one Undo/Redo step. CURRENT's
original roots remain retained and recover their previous visibility on Undo.

The native final is deliberately INELIGIBLE for subsequent CURRENT image-service
input in this first slice: it is not a worker-issued Python/image output. No
implicit native-to-image bridge, flatten-and-register shortcut, method qualification
or new task occurs. A separately scoped future boundary is needed for that chain.

## Suggested seams, ownership and merge order

Contract owner: new proposal/attestation discriminants, exact parsers/digests and
new injected port types; old composition plans/bytes remain unchanged. Node
provenance/service owner: actual footprint registration and purpose-bound local
attestation independent of image activation; no forged mask/region admission.
Canvas owner: direct-footprint private staging, layers, allocation, resource and
Undo witnesses. Runtime helper owner: finite proposal execution, exact retained
resources and final review. The sole existing controller owner integrates that
helper; other writers do not edit controller/service overlapping files. UI/copy
owner exposes clear editable outcome and truthful refusal/capability status.
Root partitions exact files and integrates. ADR/contract first, then contract and
Node/canvas seams, runtime, sole controller integration and UI. No editor command
is added or re-keyed; existing native Keep parity applies. Record falsified source
assumptions as deviations in this spec before changing authority.

## Acceptance and report

Cover ORIGINAL one/four operations and order; CURRENT Python/image parents;
Python with image services disabled/null context; unknown adjustment/extra field;
CURRENT region ID refusal; stale selection/intent/attestation; changed/lost
footprint; changed candidate/source/permission; exact registered digest binding;
no diff/rectangle fallback; no copied-mask-history authority; footprint accounting;
192-MiB/two-stage/document exhaustion; partial allocation cleanup; Stop at awaits;
actual editable stage versus preview; one Keep/Undo/Redo restoring roots; and
refusal of native-final CURRENT image input. Verify prior met requirements remain
in the independent final review and no intermediate paid/SAM calls are added.

At qualification run focused source/runtime/canvas/browser regressions, both
typechecks, build, automation/docs checks and the unchanged frozen `npm run gate`,
plus relevant privacy/worker gates. Inspect actual editable results and Undo/Redo;
source contract completion alone proves neither editability nor visual quality.
Report exact revision/files, actual commands/evidence, resource/count decisions,
all deviations, no-op/refusal behavior and remaining composition-chain limits.
