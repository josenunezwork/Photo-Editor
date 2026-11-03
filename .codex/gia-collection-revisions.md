# Exact Collection Revisions and Complete Immutable Editions

## Source implementation and qualification boundary

The complete source chain is integrated and source-cleared at
`9cecb416c73f7825ee353ca730c888880a09c267`, based on published `e5d5d3aa3`.
Independent whole-chain review and data/API source review found no remaining source
blocker. This supersedes the earlier implementation-pending status at source level.
Compiler, runtime, browser, actual export, a full 500-image execution and visual
quality remain unqualified. The following accepted scope remains the contract.

## Accepted scope and completion boundary

The owner requests general batch repair and complete multi-edition delivery. Root
authorizes this amendment under assigned ADR 0094; no new ADR number or general
worker authority is minted. Implement Repair This Version through ordinary fresh
Start, and reviewed subset selection through existing normal collection admission
with one aggregate allowance. Merge explicitly reviewed replacement selections into
a new complete immutable edition and export it with separate explicit authority.
The first source-opening slice is useful but is not completion of this scope.

Exact selected artifact bytes are the fresh task's admitted source/ORIGINAL, not
inherited CURRENT execution authority or the ancestral census original. The ancestry
is historical. The ancestral original is excluded from task pixels unless separately
admitted through an applicable existing reference inventory and its explicit sharing
controls; it cannot masquerade as this new task's ORIGINAL reference. Lineage does
not automatically attach it. New collections still require an existing
admitted immutable method and applicable preparation/checks. Arbitrary instructions
cannot become an unreviewed collection program; use ordinary individual work or the
existing method-development flow when no suitable saved method exists.

No old attempt replay, retrospective ready state, replaced old receipt, reset
budget, hidden paid retries, full-size synthesis from previews, or automatic file
overwrite/deletion is admitted. Old collection grants do not transfer. Previously
unknown dispatch remains unknown even when the user explicitly starts distinct
new work with a disclosed new allowance. Reload restores inert metadata only.

## Frozen package interface contract, revision 1

The contracts owner A may refine naming before declaring its exported TypeScript
surface frozen, but must preserve these fields and semantics and notify B–E of
changes. All identifiers/digests are opaque, bounded and exactly parsed. New optional
modules are loaded through the existing on-demand collection surface.

`CollectionArtifactIdentity` contains artifactId, pngDigest, pngBytes,
pixelDigest, width and height. Its digest binds every field. File identity and
canonical pixel identity remain distinct. Re-encoded equivalent pixels do not
silently satisfy a delivered-PNG binding.

`CollectionArtifactOrigin` is a discriminated union: collection-result binds the
complete result identity digest and exact collection/member/attempt; individual-
revision binds its parent artifact digest and exact new ordinary task/result/
publication witness; repair-collection-result binds parent artifact digest and new
collection/member/result identity. Ancestral source/manifest/member digests are
separate from current source identity. Origin metadata cannot create a capability.

`CollectionArtifactReview` binds target artifact digest, immutable reviewId and
review-content digest, criteria revision, scope (whole-image or exact region/mask
digest), verdict (not-reviewed/partial/needs-repair/accepted), coverage, evidence
references and open/resolved findings. Unknown independence/blinding remains
unknown. Neither local acceptance nor hash equality implies whole-image quality.
Changing pixels invalidates applicability unless an independently checked scope
preservation witness supports the exact retained region; never carry acceptance
forward merely because an artifact is a descendant.

`CollectionEdition` binds editionId, project lifecycle, parentEditionDigest or null,
revision, draft/frozen state and complete ordered slots. Each slot binds stable
logical group/member identity, selected artifact identity/origin, review references
and selection reason. The frozen edition digest includes membership/order/selection.
No hardcoded folder/style/image counts. Up to existing 500-member bounds; names are
validated labels, never host paths. Parent editions remain immutable.

`CollectionRevisionSelection` binds the source frozen edition digest, exact subset
of unique slot IDs and their selected artifact digests, new explicit correction
criteria and selection revision. An exact draft handoff opens one artifact or
prepares a new ordinary collection intake. New collection membership records a
mapping from each new member to its source edition slot/artifact. Missing bytes
block admission for the reviewed subset; they cannot silently shrink it. The normal
intake supplies source identities, method, recipients, budget and final grant.
Admission acknowledgement attaches its actual new task/collection identity once;
uncertainty opens recovery for that admission, never reissues it from a callback.

`CollectionEditionWrite` binds frozen edition digest, slot, artifact digest,
destination/entry and intentId. States are pending/write-intent/written/uncertain/
skipped/cancelled. Written requires observed exact bytes/digest. Requested,
eligible, written, uncertain, skipped and unvisited retain the complete denominator.
Quality totals are independent. Download handoff never equals confirmed disk write.

### A → B: checked artifact acquisition

A exposes immutable edition/slot reads and currentness verification against project
incarnation, Delete/Forget/Erase, edition revision and selected artifact. B exposes
`issueCollectionRevisionSourceRequest(selection, control)` and a private one-use
`consumeCollectionRevisionSourceRequest` yielding the generic checked opener lease:
pngBlob, name, width, height, sourcePixelDigest, inert context, isCurrent,
validateCurrent, release. B may use checked retained bytes, the exact recorded
browser-owned delivered entry, or one explicit file reattachment. It verifies PNG
and canonical pixels and rechecks after every await. No task or file-write authority.
Uncertain/mismatched external files are not auto-promoted to written by reading them.

### A/B → C: fresh ordinary admission

C owns the native opener and existing ordinary-task/collection-intake adapters. The
single-image opener reuses the generic checked publication-owner capture. A subset
adapter stages selected exact artifacts sequentially through normal source intake
and requires the existing final reviewed submission. It does not create N individually
funded tasks or bypass canary/Continue. One owner binds returned issued task/collection
identities and checked replacement outputs; UI does not independently dispatch.
An opened-without-capture result remains truthful and starts no task automatically.

### A/C → D: frozen edition export

A exposes freezeEdition(expectedRevision), readFrozenEdition(digest), exact artifact
resolution/currentness and transactional beginWrite/observeWritten/markUncertain/
readIntent methods. Tokens issued for edition delivery are private and distinct from
old collection-result permits. D owns export-grant revocation, fresh folder/entries,
sequential full-artifact verification, pre-write intent, post-close readback and
reconciliation. Export freezes the entire membership before writes. Selection
changes require a different frozen edition and grant. Retained partial/unknown
artifacts can be explicitly included as such in an edition; this does not change
old ready-result gates or qualify them. No new unreviewed generated output can be
smuggled in as a checked result.

### A–D → E: inert UI intents

E owns selecting exact versions/subsets, drafting criteria, showing prior and new
review scope, explicit replacement choice and export controls. Commands call the
sole C/D owners. Side effects never follow from render, history open or selection
alone. Complete membership remains visible, with unavailable rows and unresolved
quality distinguished from export status. Prior edition and old collection history
stay inspectable. Images remain unwatermarked; statuses live in UI/ledger.

## Ownership and implementation order

- A: new collectionEditionTypes/Protocol/Persistence modules; sole shared schema,
  quotas and lifecycle integration owner. Freeze types first. No unbounded cache or
  ad hoc localStorage. Any migration requires compatible reader/rollback review.
- B: new collectionRevisionSource/Types modules. No original-only handoff edits.
- C: new native revision opener and runtime revision intake/result adapter; sole
  owner of any shared canvas/runtime intake seam, coordinated before edits.
- D: new collectionEditionDelivery/Actions modules and D-specific adapters through
  A's persistence interface. Existing collection delivery/execution guards stay.
- E: new edition panel, revision hook and copy; sole integration owner of
  CollectionTask/CollectionStoredPage if assigned. All optional UI stays lazy.
- F: independent read-only source review of exact frozen commits across packages.

A/B/C opening can land first, followed by subset intake, checked replacement
binding, durable edition selection and D/E complete export. Complete feature status
requires the full chain; stubs/disabled controls do not establish implementation.
Root assigns exact files and resolves shared seams before parallel editing.

## Persistence and evidence

Reserve bounded metadata/pixels under existing Library limits before work. An
edition retains provenance/selection and original external files; it does not
promise all full-size pixels remain cached. Availability is explicit; acquisition
revalidates exact files. Stop, project deletion and expired grants invalidate
in-memory capabilities without resurrecting rows. Source review must cover stale
selection, reattachment substitution, admission uncertainty, duplicate submission,
retained partials, old-version selection, missing unchanged slots, Stop around
stream close, and per-file readback after interrupted export.

No tests, builds, lint, typecheck, browser or provider execution are authorized by
this implementation scope under the current cadence. Source clearance is separate
from deferred runtime verification and inspected image quality. Research V3
manifests and repair queues motivate the general contract; they are not product
receipts and are not imported as native acceptance evidence.


## Source implementation receipt

The frozen implementation connects `CollectionEditionPanel` and
`useCollectionRevision` to exact artifact acquisition, the checked native opener,
ordinary task Start/Keep, normal collection intake, checked replacement merge and
explicit edition delivery. Edition records and links are inert Library metadata;
opening history or restoring records starts no task and restores no execution or
filesystem authority. `GeneralImageTaskHost` loads the collection controller only
inside the explicit handoff, with currentness checks before and after the import.
No emitted bundle placement or size measurement follows from that source routing.

- Individual repair may start from a draft or frozen edition. Checked retained
  bytes, an exact recorded delivered file or explicit exact PNG reattachment must
  match both PNG and canonical pixel identity. Selected pixels become the fresh
  ordinary task's ORIGINAL; ancestral pixels are not attached by provenance. Fresh
  Start, sharing, allowance and explicit Keep remain required. Checked publication
  binds the actual task/candidate/history/layer witness before a replacement is
  retained. A Keep receipt establishes neither regional nor whole-image quality.
- Repair batches require a frozen source edition. The complete selected subset is
  acquired sequentially into ordinary collection intake; its existing method,
  sharing, canary/Continue and aggregate allowance remain mandatory. Admission is
  recorded once using actual issued identities. Uncertainty requires inspecting
  that admission and never automatically repeats Start.
- Explicitly selected ready child replacements merge once, atomically, into a
  complete new draft. Every selected result must resolve exact full-size retained
  or recorded written bytes; one acquisition failure aborts the merge instead of
  silently dropping a selection. Untouched slots retain their selected artifacts;
  changed slots clear prior review applicability. Historical child admission stays
  immutable, while a separate fresh `currentChildFence` permits checked access
  after Stop/resume with stable lifecycle identity and nondecreasing generation.
  Same-transaction checks bind current result metadata and any written intent.
- Full-size replacement retention reserves shared quota before storage. Explicit
  per-version folder delivery works before edition freeze, verifies written PNG
  bytes and canonical pixels, then releases that artifact's retained pixel space.
  Later acquisition rechecks the exact recorded file; metadata cannot substitute
  for unavailable pixels. Unused reservations have explicit recovery controls.
- Complete export requires a frozen edition and a separate current folder grant.
  One artifact is acquired and checked at a time; durable write intents precede
  writes, with fresh readback of image files and both edition records. Previously
  written entries are rechecked for this request. Uncertain writes require
  reconciliation without automatic overwrite. Complete membership, unavailable
  rows, quality status and delivery counts stay separate. Frozen editions and old
  outcomes/charges remain unchanged; bounded draft compaction is allowed.

The source bounds remain 500 slots, 32 editions, 502 receipts per delivery ledger (separate
artifact-delivery and frozen-edition-export ledgers), 4 MiB metadata
per collection and 16 MiB device metadata, with shared 128 MiB pixels/reservations
and a 12-item/12-megapixel staging window. These are admission/storage bounds, not
a demonstrated 500-image completion, throughput or memory result. Sequential
verified delivery is the implemented path for releasing retained replacement
space; it does not promise that every source or full-size version stays cached.

The exact source review used read-only source inspection. No tests, build, lint,
typecheck/compiler, browser, product/runtime imports, provider/native calls, actual
file export or full 500-image workflow ran for this receipt. Research image
experiments, the separate 72-file edition and routing comparisons are not native
feature receipts, and neither source clearance nor file equality grants visual
acceptance. Main publication and deferred executable qualification remain distinct.
