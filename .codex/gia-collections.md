# Streaming Image Collections

## Authorized scope and baseline

The owner requests a general autonomous image harness, efficient large jobs and
more parallel Sol implementation. ADR0094 is assigned by GIA-E and accepted before
this implementation. Work remains isolated from qualified main; tests, typecheck,
lint, browser and paid execution wait until approximately 2026-11-02 00:57 UTC.
Original cumulative API caps remain $100 OpenAI/$50 Gemini, with retained campaign
holds $97.06/$16.50. No push or deployment is authorized.

Build a distinct collection job beside the existing cohort pilot. Do not raise
cohort constants or mint fresh cohort grants per chunk. Keep one immutable saved
source-only Python/image-service method, optional V3 preparation, common visible
criteria, typed invocations, fixed sharing/recipients and one parent allowance.
No references, native compositions, program rewriting or cross-job caching in
this slice. The later gia-collection-parameter-repair.md amendment permits only
one explicitly opted-in numeric variant inside the same live member attempt.

## Bounds and lifecycle

- Census up to 500 explicitly selected raster files; preserve existing signature,
  32 MiB encoded-file and 2 MP/item limits. Record duplicate and failed/unsupported
  intake entries rather than silently dropping them.
- Sequential intake retains descriptors, not every canonical PNG. Private File
  references or local read handles stay outside React and worker payloads.
- Stage at most twelve items/12 MP and run at most two active children globally
  across collection and cohort execution. Share 128 MiB pixel storage and two
  persistent job slots/project. Metadata is bounded to 4 MiB/job and 16 MiB
  device-wide, counting actual retained history plus unused reservations. Reserve
  4 MiB before execution; release unused capacity only at terminal pause/Stop.
  Preview cache is bounded and counted within the pixel allowance.
- Freeze a complete manifest before execution. Recheck each source when staging;
  reselected files must match original SHA, decoded dimensions and pixel digest.
- Use one actual expert canary and require explicit Continue. First-eligible is
  the default; gia-collection-sample-trial.md adds one optional bounded sample
  choice under the same parent allowance. Existing cohort authority stays separate.
- Execution and delivery are separate state machines. A verified candidate may
  await delivery; a written file does not establish visual acceptance.

Reload opens read-only history. Explicit Resume reattaches checked sources and
obtains a new execution epoch for proven unattempted members only, under the same
ledger and remaining allowance. Resume supplies an exact ledger identity and
prior execution epoch plus a positive last-observed revision floor no greater than
the current revision. Serialize the latest-state/eligibility checks and epoch
advance; reject stale epochs and future revisions. Persist the issued receipt
with actual new revision, retained allowance and authorized unattempted members
before child admission. Never resend a dispatched/unknown member or
extend an attempted child's original deadline. Source changes and missing files
remain visible exceptions. Duplicate identities stay in the census; this first
slice does not infer cross-item interchangeable execution from pixel equality.

## Contracts and durable accounting

New browser-safe modules live in lib/automation/generalImage/collection. Bind
collection/member/attempt identities, original and canonical source hashes plus
dimensions/decode revision, exact method/invocation, criteria, recipient/context,
preparation and candidate/review identity. Preserve old cohort/method digest
domains and bytes. Root coordinates peer/status additions on the unreleased V13
branch; no production peer can infer compatibility.

The worker admits a parent allowance once and journals every item admission,
reservation, dispatch and terminal event before returning corresponding success.
Replay reconstructs retained model/image/combined spending without restoring
authority. New epochs do not initialize spending to zero. Retain full failed and
unknown ceilings; record observed overage in full and stop. Release only proven
never-dispatched or unused future capacity under existing conclusive rules.
Reserve the maximum bounded journal event/byte capacity before accepting a job;
never rotate away charges. The collection journal is separately bounded to
128 MiB: two jobs reserve up to 64 events/member plus 16 job events at 2,048
bytes/event, or 131,137,536 bytes total for two 500-member jobs. The existing
8 MiB cohort journal is unchanged. Its operator-owned path is fixed beneath
Library/Application Support/GIMPshop Web/collection-journal; requests and models
cannot provide paths. Missing durable journal disables collection readiness.
Keep worker metadata free of pixels, prompts, code,
credentials and filesystem paths.

Terminal task retirement clears pixel payloads only after operations settle and
retains compact replay tombstones. The existing lifetime grants.size<128 check
must not become a 128-item collection limit, nor may deleting a grant permit a
fresh budget for a replayed task ID. No unconstrained map or tombstone eviction.

Extract the source-neutral execution/check/critique portion of the finite item
runner behind a discriminated cohort/collection binding. Keep the cohort wrapper
and its existing authority intact. Never manufacture document witnesses.

## Local persistence and delivery

Use additive Library stores for collection/header, item metadata, source handles
and pixel spool. Share accounting and atomic project lifecycle transactions with
cohorts. No unknown row kinds in imageCohorts and no independent database that
escapes Delete/Forget/Erase. A database version upgrade requires a reader/cleanup
compatibility precursor and an explicit safe rollback target before feature
enablement. A compatibility-only mode may disable collection execution while
retaining inspectable outcomes. The isolated compatibility precursor is
440ad10fd (source f36bf80b8), before feature writes; it is the prospective rollback
target after qualification. No migration has run during implementation. Do not
auto-clear unknown/new records.

Destination grant is a separate user gesture. Browser-only code creates a fresh
job directory, freezes new output names, records write intent before writing,
checks permission/currentness/Stop immediately before publication, closes and
rereads exact PNG bytes, then records written and releases verified local bytes.
An existing filename is never silently overwritten. On recovery, exact digest
equality may reconcile an already completed write; missing/partial/mismatched
files remain uncertain. Completed files are not automatically deleted on Stop,
project cleanup or a later error. Local handles never leave the Library scope.

The fallback is explicit bounded download handoff with truthful status and no
automatic proof or eviction. After canary approval, an explicit Continue With
Retained Downloads gesture permits computation without directory support within
the fixed spool quota; never initiate downloads automatically. Pause before
exceeding pixel quota.

After compute Stop, a fresh destination grant plus explicit Deliver Retained PNGs
may write already verified retained results without source reattachment or worker
Resume. Computation remains stopped. Bind the delivery-only grant to its own
revocation epoch and current project/job/result identity. Opening history or
choosing a folder alone never writes; a new Stop revokes remaining writes.
Deletion of an inactive collection removes local history and retained results
under the checked Library lease, after explicit confirmation. Completed external
files remain. Always show persisted parent ceilings, retained reservations and
remaining allowance beside Resume. Do not make the worker an output filesystem service.

## Exclusive lanes

1. Contracts: new collection types/parsers/digests/client and shared port/status
   seam; freeze before consumers. No store/worker/UI writes.
2. Intake: new sequential source registry, decode/hash and reattachment helpers;
   narrow extraction from cohort intake if needed, preserving old behavior.
3. Data: Library migration, collection stores, shared cohort/job quotas and
   Delete/Forget/Erase transactions. Sole writer for database/schema/store seams.
4. Worker: new durable parent broker/journal and sole service.ts integration.
   Also integrates separately owned scheduler/readiness interfaces; no provider
   adapter changes or direct filesystem delivery.
5. Runtime: collection controller and source-neutral finite executor, preserving
   current cohort wrapper, two-item/window bounds and original deadlines.
6. Delivery: browser destination grant, filesystem adapter, intent/recovery and
   checked result permits; no ordinary save or worker changes.
7. UI: new lazy collection surface, source/goal/sharing intake, factual progress,
   exceptions, Stop, reattach/Resume and delivery review. Root owns entry conflicts,
   ADR/spec/index/changelog and qualification.

Write meaningful regression source during implementation. At the deferred
checkpoint verify legacy compatibility, 129th/500th lifetimes, quota before paid
work, replay/restart charges, exact source/receipt substitution, Stop races,
delivery crash windows, project lifecycle, alpha fidelity and real inspected
outputs, then the unchanged combined landing/privacy/browser gates. A source
review or accepted schema alone does not qualify this collection engine.
