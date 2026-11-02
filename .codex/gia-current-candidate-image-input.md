# Accepted Current Candidate as One-Off Image-Service Input

## READ FIRST and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md, ADR 0093 and ADR 0096. This contract precedes
implementation. Baseline is main `bb8101d4a981b3e7a99ffc93dc1ac1d16a175f8b`;
documentation lives in isolated `codex/gia-next-contracts-docs-20261102`.

The owner authorizes broad engine improvement for 24 hours and updates cumulative
campaign ceilings to **$150 OpenAI / $120 Gemini**. These replace the previous
ceilings; they do not reset spending, unknown charges or retained holds. This
spec neither authorizes an API call nor changes product task allowances. All new
implementation remains WIP until its qualification is recorded.

## Observed gap and goal

At baseline, `GeneralImageServiceRequest` has one admitted `source` and original
mask; `GeneralImageProposal` proposes an image edit using an asset ID. ADR 0093's
requirement-continuation amendment already retains an accepted current-intent
working candidate, but this does not prove that a subsequent image-service call
can safely use that candidate. `GeneralImageModelReceipt` lacks a candidate digest;
ordinary turn receipt binding alone does not establish exact candidate acceptance.
An old working-input record establishes protected-valid output, not critic acceptance.

Permit a later one-off image edit to start from the host's accepted CURRENT
incumbent without losing prior accepted changes. If exact output/review/currentness
binding cannot be established, refuse working input and report the boundary;
never silently substitute another candidate or relabel original input as current.

## Closed boundary

1. Scope is ordinary one-off image-service execution only. No reusable method,
   cohort, collection, reference-slot, native-composition or generic asset authority
   is added. Original-source requests retain their old interpretation and bytes.
2. The immutable request source, original user protection and task grant remain
   original authority. A separately discriminated working-input variant may use
   only the host-resolved `currentIncumbent`: hard checks passed, actual independent
   CriticV2 acceptance at the current intent/scope, no pending direction. Human-only
   or unreviewed acceptance is not sufficient in this first slice. Register only
   worker-produced Python/image candidates; native compositions and arbitrary
   browser-uploaded candidates remain outside this form.
3. Model grammar selects the closed meaning CURRENT, never a candidate ID, handle,
   URL, file path, arbitrary pixels or an asserted accepted boolean. The trusted
   browser host resolves its exact current selection; worker private records prove
   eligible pixels and review. A serialized token without those records is inert.
4. Use the original task-wide/user mask only. Working input rejects
   `targetRegionId`; regions localized against ORIGINAL cannot be applied to a
   changed CURRENT image. Fresh CURRENT-localized region admission is deferred.
5. ORIGINAL, CURRENT and output retain native dimensions and original alpha.
   Output equals CURRENT exactly outside the effective edit area, and equals
   ORIGINAL exactly outside original task permission. Never composite ORIGINAL
   over the outside of a narrower edit: that would erase earlier accepted changes.
   Browser and worker independently check these distinct invariants before review
   or Keep. No geometry-changing interpretation is implied.

## Required provenance and currentness

Add three closed, task-local Node-issued records, separate from provider text:

- Protected-valid output record: exact task/epoch, original source and protection
  digests, candidate straight-RGBA/canonical identity and dimensions, effective
  support and pinned service context. Issue only after actual validated output;
  do not promote browser-supplied pixels or an old arbitrary candidate identifier.
- Actual CriticV2 accept record: private binding to that exact output, scope and
  requirements digest, current intent, exact canonical source/candidate review
  previews, recipient/policy/model context and successful verdict. Canonical review
  input must be derived from the registered output; a valid token plus unrelated
  preview bytes is inadmissible. The local-only critic binding carries output ID,
  candidate pixels and scope digest under existing wire admission. Node hashes those
  pixels against its live output record, reconstructs canonical base previews and
  requested crops with existing preview helpers, then drops transient full pixels.
  Reuse the collection critic reconstruction pattern; do not retain every candidate
  RGBA or forward provenance fields into provider prompts. Issue an accepted-review
  ID only after actual CriticV2 acceptance and its bound provider receipt. Partial
  acceptance remains legal; bind exact met/unmet IDs and scope. Model-call accounting
  receipts alone are insufficient.
- One-use activation: trusted browser host binds its current selection generation
  to both private records and exact input identity. Recheck selection and intent
  before dispatch and after awaits. Selection change, direction delivery, new intent,
  Stop, epoch change, expiry, source change and context mismatch revoke activation.
  Node proves actual accepted-output/review eligibility, while the trusted host
  alone proves browser currentness and existing best-result policy. Node retains
  `activeHostSelection` from explicit one-use host activation, not a fabricated
  Node incumbent equal to every latest acceptance. Latest actual acceptance is
  audit-only. An older still-eligible accepted output may intentionally activate
  when a newer accepted result ties or fails to strictly extend host coverage.
  The activation request binds task/epoch, output/review IDs, a strictly increasing
  selection revision, scope and service. Node issues a fresh random activation ID;
  the image request supplies that ID plus exact pixels. After every activation
  await the host rechecks generation, incumbent, selection, intent and Stop before
  dispatch. Changed selection revokes the prior active binding. Consume once after
  all local validity checks and before existing image reservation. The worker
  requires private eligibility plus its exact active host selection/activation at
  final admission; model-provided candidate IDs or revision numbers cannot mint it.

Scope is canonical task/epoch, original authority, goal/current direct user
directions and requirement IDs/text/proof definitions. Exclude derived satisfaction
status, selected candidate IDs and remaining budgets, which can change immediately
after review. Node recomputes scope from admitted request context rather than
trusting a supplied digest; met/unmet IDs are stored separately as review evidence.
Collection critic reconstruction is a preview-construction pattern only, never a
transfer of child admission or collection authority.

Exact-record readers make new status fields incompatible with an old browser even
when new types call them optional. Land new capability readers/parsers before
advertising support. Rollback disables advertisement and live working-input
admission; serialized lineage remains inert. Unsupported original requests keep
their existing bytes and behavior; unknown peers require an update.

The new source-provenance boundary extends disclosed image computation from the
original pixels to already-reviewed task-produced pixels. ADR 0093 records this
extension explicitly. It creates no new provider recipient or ability to upload
unrelated assets. Sharing disclosure must cover the actual working image.

Pre-feature accepted results and serialized history have no live proof. They need
a new ordinarily budgeted reviewed result or a fresh current-capture task; no
inferred migration or automatic review call is admitted.

Accepted output/review proof metadata is memory-only and bounded by the existing
24 model calls per task, independently of the transient six-candidate output
history. Retain complete accepted eligibility metadata for that finite lifetime;
evicting an older/nonlatest transient candidate record must not erase the retained
host incumbent's eligibility. Retain no candidate RGBA. Exact active activation
and consumed-input lineage pin the required records while active/in flight.
Consumption returns pixels plus a private `WorkingInputExecutionToken`; output
registration for non-original input requires that exact token. It binds the
actually consumed parent, scope, generation and service, is one-use, and is
removed on failure/finally. Never reconstruct output parentage from whatever host
selection is current when a provider response settles. This is an internal typed
seam with no new wire authority.
Retirement clears all records; journals and Library history never resurrect them.
Unknown dispatch retains its original reservation and fences retry. Worker-issued
IDs are opaque lookup keys, not transferable authority. Record refusal reasons and
compact input/output lineage without credentials, paths or raw pixels in history.

## Corrected incumbent-policy assumption

> **DEVIATION (contract review, 2026-11-02):** The initial contract required Node's
> latest accepted output to equal the host incumbent. Actual `settleCritique` in
> `generalImageTaskController.ts` promotes only a strict coverage superset, and
> `candidateRequirements` includes host-derived `methods.proves` evidence. A later
> same-coverage or nonsuperset acceptance may leave the older incumbent correct.
> Node therefore verifies accepted eligibility and explicit active host selection;
> it does not recompute or replace browser best-result policy. Ties never count as
> progress. This correction changes no coverage, preservation or publication gate.

## Suggested implementation and ownership

Implementers must falsify baseline assumptions against current source and record
necessary deviations here before widening scope. Suggested seams are ordinary
controller incumbent admission and image-edit dispatch; shared service request/
parser/digest; Node output registration and canonical critic projection; service
admission; image adapter preservation; and checked browser candidate admission.

Partition one writer each for contracts, Node provenance/service, ordinary runtime,
and UI/copy. Root owns integration. Merge contract and ADR amendment before code;
Node records precede runtime enablement. No editor command is added or re-keyed;
existing Keep command parity and browser publication/Undo remain unchanged.

## Acceptance and report

Author focused cases for arbitrary candidate IDs, valid output with unrelated
review previews, stale verdict/intent/selection, recipient changes, duplicate
activation consumption, Stop at every await, source/mask/alpha substitution,
original+working wire overflow, uncertain dispatch and inert reload/history.
Include a two-step fixture where an earlier accepted edit outside the second edit
survives exactly; assert both CURRENT and ORIGINAL preservation separately.

Run focused tests, `npm run typecheck`, `npm run typecheck:scripts`, `npm run build`,
`npm run automation:check`, `npm run automation:artifacts:check` and
`npm run docs:check` during the authorized qualification phase. On the combined
frozen tree run `npm run gate` (complete Vitest and both browser suites), then
applicable shipped/agentic privacy and worker qualification gates. Inspect an
actual two-step edit and Keep/Undo/Redo separately from mock proof. No live call
is implied by writing or committing this contract.

Report exact revision/files, deviations, refusal behavior, tests actually run,
retained cumulative accounting and inspected result limits. Cover an older accepted
incumbent surviving a newer same-coverage/nonsuperset acceptance, strict revision
replay refusal, delayed activation after host change, and eligibility retention
through more than six transient outputs up to the 24-call bound. Source completion,
accepted schema and paid execution are distinct evidence; do not claim visual
quality or broad batch support from this one-off boundary.
