# Localized Quality Evidence

Read `AGENTS.md`, `PLAN.md`, and `.codex/gia-source-comparison-review.md` first.
Baseline: `3eff59c3a`. Shared contracts own new quality-evidence modules and narrow
shared types, protocol, client and readiness seams. Separate owners implement the
provider contract, host capture/retention, and service admission. Commit this
contract before its readers. Root owns the documentation index and changelog.

## Motivation and boundary

The read-only `/private/tmp/salsbury-redo-20261102/QA-AUDIT-BRIEF.json` calls for
individual source/result inspection, localized observations, source attribution,
nonissues, and minimal appropriate intervention. Current source-comparison-v2
requires useful observations but discards them when projecting canonical critique;
its reviewScope is a model assertion. This extension binds the actual submitted
views and retains bounded findings. It adds no critic, model call, inspection,
image generation, tool, mask, edit permission, token allowance or budget.
Location and intervention are diagnostic evidence, never executable geometry.

## Negotiation and historical evidence

Keep V13 and historical source-comparison-v2 receipts unchanged and weaker. Add
optional `WorkerStatus.qualityEvidence: {version:'general-image-localized-quality-v1',ready:boolean}`.
New clients explicitly request the known feature list through the existing status
query in canonical order: general-image-repair-input-v1,general-image-localized-quality-v1.
If a valid combined response lacks both capabilities, make at most one repair-only
status query and use that truthful response without merging inferred capabilities.
Never fall back when either capability is present, including ready:false. Plain status strips the new field, including one supplied by a backend.
Unknown, duplicate or malformed feature lists do not enable it. A missing
capability is update-required for this feature, never inferred from V13.

Only a critic request with sharing and the explicit host `qualityEvidence`
context negotiates the new response. Ordinary planner and unnegotiated critic
responses retain their existing shapes. Existing sourceComparison-v2 remains the
single comparison mechanism. Its negotiated additional `localizedEvidence`
contains the canonical finding result defined below; projection retains it as
`critique.qualityEvidence`. Provider metadata receives view descriptors and their
coverage limits, never local execution provenance or new authority.

## Host-bound view context

`GeneralImageQualityReviewContext` has exact required fields: version, taskId,
intentEpoch, reviewUnitId, sourceSha256, candidateSha256, sourceWidth,
sourceHeight, detailAvailability, views, viewSetDigest. Hashes are lowercase SHA256;
IDs use the existing 80-character grammar; dimensions obey existing source limits.
The host chooses one actual source/candidate review unit. It snapshots identities
from retained assets and creates the context from the exact submitted previews.
It checks currentness after every await. Changed source, candidate, intent or
preview set invalidates the context; no reuse or substitute result is admitted.

Each of at most 17 ordered views has exact fields viewId, previewIndex, assetId,
role (source/candidate), kind (individual-full/native-detail/sheet-triage), width,
height, sourceRect, scale (native/downsampled), previewSha256. previewIndex selects
one actual submitted preview and must be unique. viewId is host assigned and
unique; assetId and role match the actual preview. previewSha256 hashes the exact
UTF8 PNG data URL with the fixed preview domain. Dimensions match that preview.
sourceRect is a source-coordinate integer rectangle for individual views; a full
view covers the whole source, and a native detail exactly matches the attached
crop, source dimensions, and native displayed dimensions. A sheet has explicit
null sourceRect and downsampled scale; it has no individual pixel coverage.
Native means actual unscaled dimensions, never inferred from a model claim.
No upsampling is admitted as native detail. detailAvailability is available only
when a matched source/candidate pair of native views exists, otherwise unavailable.
The canonical domain-bound viewSetDigest binds the entire context except itself,
including task/intent/source/candidate and view order. No pixels are persisted by
this context. Source/candidate native identities remain host/resource facts, not
proof supplied by model text; service checks its independently known bindings.

Coverage is derived only from these admitted descriptors: matched individual full
views, native detail availability, sheet triage, and unavailable detail. A sheet or
downsampled view cannot become native/individual coverage through reviewScope.
Some native detail does not establish whole-image native coverage: expose the
matched native source rectangles and a separate wholeNativeView fact. Findings
referencing crops require matched source/candidate extents. Provided/offered
views never prove the model inspected every pixel. The host and service recheck view digests against actual attached previews.

## Canonical localized findings

`GeneralImageQualityEvidence` has exact version, viewSetDigest, findings. At most
12 findings are retained, including nonissues; an empty list does not prove quality.
Each finding has exact requirementId, viewIds (2–4 unique admitted source/candidate
views), bbox (normalized source x/y/width/height), category, sourceObservation,
candidateObservation, origin, disposition, severity, confidence,
suggestedIntervention. Boxes have positive area, finite coordinates in [0,1],
and remain wholly inside the source. Containment in every referenced individual
crop compares normalized left, top, right and bottom endpoints rounded to a fixed
1e-9 grid. This is a decimal comparison policy for diagnostic evidence, not an
IEEE-roundoff claim, a pixel allowance or edit authority. Reported boxes remain
unchanged; finite coordinates, positive area and source bounds remain strict.
Every cited crop must cover the whole finding: citations have intersection,
not union, semantics. A broad finding must cite a covering matched pair or split
into separately supported findings; uncited full views cannot supply coverage.
Referenced views must include actual source and candidate views. Sheet references
are triage only: their findings must be uncertain and request more evidence.

Categories are matte-edge/contact/geometry/lighting/texture/duplication/assembly/
text-logo/composition/other. Observations are nonempty exact strings at most 400
characters. Origin is introduced/inherited/context-conflict/intentional-or-valid/
uncertain. Disposition is defect/nonissue/uncertain. Severity is none/minor/major/
critical and confidence low/medium/high. Intervention is none/local-compositing/
bounded-image-repair/regenerate/request-evidence. Nonissues have severity none and
intervention none. Intentional-or-valid must be a nonissue. Inherited is not
synonymous with nonissue: a source defect explicitly targeted by the actual goal
can remain a defect. Actual goal and current visual requirement determine the
judgment. Missing visible support means uncertain; do not fabricate engineering
requirements or infer unseen product details. Normal shadows, legitimate hardware,
intentional crop and reflections are not automatic failures.

Request-bound validation checks every finding requirement against current visual
requirements, every view against the context and every box against available
coverage. The view-set digest must equal the exact negotiated context. Retain
validated findings on canonical critique and downstream candidate review data;
do not discard them during provider projection. A verdict and prose remain model
judgments. Coverage facts prevent promotion of weak evidence; neither finding nor
nonissue grants acceptance, mask completeness, source truth, Keep or edit authority.

## Goal-linked outcome semantics

Localized findings remain diagnostics and never unconditionally override the
per-requirement sourceComparison results or preservation judgment. A cosmetic
nonblocking defect or incidental uncertainty may coexist with acceptance when the
actual goal and required conditions are met. A demonstrated unmet goal, or
uncertainty needed to judge a required condition, belongs in its requirement result
and the global verdict. Tiny explicitly requested defects can remain unmet
regardless of severity; there is no severity threshold or automatic regeneration.
Existing requirement completeness, preservation, global insufficient evidence,
individual/sheet coverage, view binding and Stop gates remain unchanged. This
amendment adds no field, version, call, allowance or edit authority.

## Verification

### Prospective decimal containment amendment — 2026-11-02

Two actual refused critic responses exposed different causes. One normalized
width placed an endpoint 0.00000013 source pixels beyond its cited 90-pixel crop;
the other cited a narrow pair that did not contain a broad finding. The fixed
normalized grid addresses the former while preserving refusal of the latter.
Under the existing maximum source dimension its comparison slack is below
0.0042 pixels. It does not repair missing evidence or establish a correct verdict.
Historical raw responses and refusal receipts remain unchanged.

The shared Node/browser validator and model citation guidance ship together.
There is no shape or schema change. Older peers may fail closed on numerical
edge cases admitted by the updated validator; mixed-version behavior is not
claimed identical. Focused qualification must cover all four crop edges, the
actual decimal case without mutating its box, beyond-grid and one-pixel misses,
the actual narrow-citation failure, broad unions, missing pairs and unknown IDs.
Root owns this spec and integration; the implementation owns only the shared
validator, worker guidance and their focused tests. A matched build is required
before publication because the Agent artifact has less than 1 KiB headroom.

Executable revision `b896e900d` passed 67 focused cases across the changed
protocol/model files and shared browser-client/host response paths, application
and scripts typechecks, scoped lint and docs checks. Independent source review
and an actual-function probe confirmed the decimal case passes, the narrow-crop
and union cases fail, strict source bounds hold, and the reported box is unchanged.
One agentic build passed privacy, shape and bundle checks on its retained 350-file
artifact: Agent gzip 998,976 bytes under the unchanged 1,000,000 cap. Evidence lives
at `/private/tmp/gia-quality-grid-qualification-20261102/`. These checks establish
prospective validation behavior, not improved live critic accuracy; no historical
response was reclassified and no provider or browser test ran for this amendment.

Focused tests cover digest substitution/order, crop/scaling bounds, missing versus
null sheet extents, duplicate IDs, wrong task/intent/candidate, unsupported preview
claims, localized boxes outside admitted crops, sheet promotion, inherited defect
classification, retained nonissues and legacy absence/negotiation. Application and
scripts typechecks plus changed-file lint are allowed; no full suite, browser,
provider API, image generation or native execution is required by this slice.

## Integrated evidence — 2026-11-02

The integrated executable source at `e3fc8bd7bcd839d97f284cc0084f03fa91fd2ea2`
passed application and scripts typechecks on Node 24.20.0, ESLint for all 203
changed TypeScript/JavaScript files against the published main baseline,
documentation checks, and 530 focused cases across 52 files. These cover actual
HTTP and controller-to-registry seams, finite persistence/callers, planner feedback,
repair lineage, native History and text boundaries. This is focused integration
qualification under the owner's request to avoid repeated broad suites; no new
full gate, live visual-critic accuracy or browser publication proof is claimed.
The source and data reviewers found no remaining material issues in their assigned
scopes after the retained-source preview substitution correction.

The agentic production build and privacy check passed on the same revision.
Matched attribution found all new quality modules in the existing first-use Agent
chunk, with no static precache-to-Agent leak. The documented finite Agent allowance
is 1,000,000 gzip bytes; the retained artifact uses 997,108. All other budgets and
guards remain unchanged. The final policy checker passes on the identical 350-file
artifact, and its 80 exact-boundary tests pass. The merge of published main at
`377335524` has the identical tree to the executable qualification revision.

Evidence is retained at `/private/tmp/gia-focused-e3fc8bd7b-20261102/` and
`/private/tmp/gia-final-artifact-evidence-20261102/`. The earlier five actual WebGL
cases at `5eeacab656` separately establish the tested native resource behavior;
they do not qualify initial existing-raster replacement Keep. Source-relative
image judgments in the Salsbury campaign remain separate from these code checks.

## Finite READY history retention

Collection/cohort stores retain the optional qualityEvidence/qualityReviewContext
pair only on READY outcomes. No storage version changes, migration, reinterpretation
of old rows, new receipt, or acceptance authority is introduced. Absent historical
fields remain absent and weaker. Cohort reservations optionally record the actual
host child taskId; metadata requires that durable task binding. Collection uses its
existing durable taskId. Both compare native source/candidate hashes and dimensions
against the existing checked ready-result identity, manifest visual requirements,
intentEpoch zero, reviewUnitId candidate, exact view-set digest and finding coverage.
No raw preview data or pixels are stored in these fields.

The encoded diagnostic pair is capped at 48 KiB, leaving 16 KiB of the existing
64 KiB item metadata hold for terminal bookkeeping. Serialization accounts for
UTF8 and JSON escaping. Oversized otherwise-valid diagnostics produce the explicit
qualityEvidenceOmission metadata-limit field while preserving accepted output
settlement; malformed or mismatched diagnostics are refused before mutation.
Existing 4 MiB collection metadata capacity and retained spool accounting remain
binding and can pause future admissions when full. No capacity is widened.

Generic settled-negative persistence is deliberately deferred: existing finite
terminal records do not consistently retain an independently bound candidate hash.
The host may return that diagnostic pair transiently, but storage does not invent
candidate provenance or a second receipt to persist it. Stored diagnostics remain
inert history; reconstructing live review or execution authority from them is forbidden.
