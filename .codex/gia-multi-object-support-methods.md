# Immutable V5 Multi-Object Source Support Sets

## READ FIRST and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md, ADR 0096, gia-sam-support-reuse.md and
gia-prepared-reference-methods.md. Baseline is main
`bb8101d4a981b3e7a99ffc93dc1ac1d16a175f8b`. This WIP contract must commit before
implementation. Existing V3/V4 definitions, proof branches, digests and stored
bytes retain their exact interpretation; no in-place upgrade or requalification.

The owner authorizes 24 hours of engine improvement and cumulative campaign
ceilings **$150 OpenAI / $120 Gemini**, including all prior spending and retained
holds. They are updated ceilings, not a fresh ledger. This document executes no
inference or paid work and grants no automatic qualification.

## Observed gap and goal

`GeneralImageMethodRegionPreparation` currently contains one text query with an
exactly-one/all-complete policy. `methodRegionPreparation.ts` segments once, may
union returned instances, and may invert. Multi-object protection needs a reusable
closed support-set recipe instead of an arbitrary series of planner region calls.

Add an immutable method V5 with fresh source-only SAM preparation and complete
named object groups, or leave the form disabled if bounded accounting cannot be
proved. No source/reference masks or task handles are stored in a reusable method.
V5 first enables ordinary source-only Python or region-required image-service
methods, matching V3 artifact choices. References, native compositions, cohorts
and collections are excluded until separately scoped consumers and proofs exist.

## Frozen grammar

- One to three ordered groups with unique bounded names (1–40 ASCII identifier
  characters). The whole set binds one exact ready SAM model/checkpoint/execution
  identity and one inside/outside target. Each group uses literal/declared scalar
  query parts with the existing 32-part/120-character rendered-query rules. Resolve all queries before reserving or dispatching work.
- Every required group uses `exactly-one` or `all-complete`. The existing detector
  ceiling remains four instances per query; total admitted native instances across
  all groups is at most six. This permits 4+1+1 and 2+2+2; it does not impose a new
  two-instance per-query limit. Count duplicate/overlapping detections toward the
  cap rather than silently deduplicating or inferring interchangeable objects.
  Check remaining cumulative instance allowance before registering any later native
  response. For example, 2+4 already uses six instances and two group unions; a
  third four-mask response must refuse before `admitNative`, not register twelve
  resources and reject afterward. Its dispatched operation still counts; bounded
  transient detector output never becomes a live handle on refusal.
- Each query requires instances, a nonempty complete census, matched count equal
  to returned count, actual region length equal to both, `hasMore:false`, exact
  source/task/epoch/model provenance and nonzero support. An exactly-one group
  requires exactly one. No match, ambiguity, truncation, incompatible identity or
  cumulative count above six refuses the entire preparation. Never truncate a
  group or qualify a partial support set.
- Union each multi-instance group; union the resulting groups when more than one;
  optional one final inversion expresses outside-support editing. Intersect the
  final source-bound support with the ORIGINAL allowed area. Group holes remain
  meaningful negative space. No blanket hole filling, convex hull, inferred
  rectangle, automatic dilation, arbitrary boolean program or geometric fallback.

## Worst-case accounting, confirmed before freeze

The architect checked actual dispatch/registry seams: `service.ts` charges every
region operation; `taskRegionRegistry` registers every native mask and one record
per derivation. Effective-mask conversion, receipts and overlays add no region.
For G groups, N returned native masks, U groups having multiple instances,
F=1 when G>1 and otherwise 0, and I=1 for outside target and otherwise 0:

| Resource | Formula | Worst legal recipe |
| --- | --- | --- |
| Operations | G + U + F + I | 3 + 3 + 1 + 1 = 8 |
| Registered alpha masks | N + U + F + I | 6 + 3 + 1 + 1 = 11 |
| Alpha storage at 4,194,304 source pixels | 11 × 4,194,304 bytes | 46,137,344 bytes |

The 2+2+2 outside recipe reaches both maxima. The 4+1+1 outside recipe uses six
operations and nine regions. Existing task caps remain eight operations, twelve
regions and 50 MiB alpha storage. Eleven maximum-size masks fit a fresh registry;
this does not establish capacity after previous work or include other pixel/wire
budgets. Preflight and reserve remaining capacity in BOTH the service-owned
`grant.regionCalls` and registry records/alpha storage before inference. Use the
worst reachable cost for the admitted recipe, not only the eventual successful
counts. Account in-flight work and invalid-census intermediate masks as well.
The registry exposes a read-only capacity view and checked reservation; the service
remains sole operation-counter owner. Reservations must not double-charge an
operation, reset counters or evict live resources. Release only proven unused
capacity; dispatched operations still count on refusal. If capacity cannot be
reserved atomically, refuse before inference. Prior task work consumes the same
budget and deadline, never a new eight-operation allowance.

## Proof, lifetime and qualification

A distinct capability/proof/digest domain binds schema V5, immutable recipe and
ordered rendered groups, original/resolved invocation, source/protection digests,
model/checkpoint, complete per-group census and lineage, final support and effective
mask, exact operation/region accounting, task/epoch/registry and one-use issuance.
Persisted summaries are verifiable metadata, not execution authority. Compatibility
readers must land before enabling new saves so rollback can read and clean V5 rows
without restoring live admission. New capability readers/parsers must precede
advertisement: old exact-record readers may reject new worker status fields.
Rollback disables V5 advertisement/live execution while preserving inert readers
and cleanup. Optional fields in new types do not prove old-peer wire compatibility.
Old V3/V4 records and digest domains stay unchanged.

Only the exact issued preparation may authorize the declared Python or image-service
execution, with the final
union/inversion support intersected with original permission. Browser and worker
independently enforce original alpha and exact outside-support pixels. Independently
review source, actual candidate and final support under existing sharing. Record
actual per-group support evidence; one visually pleasing result cannot establish
that every named group was located. Save requires actual execution using issued
support plus existing qualifying expert or explicit human review. Every new task
or source prepares fresh support; an exact same-task memo hit follows the distinct
V5 accounting below. Stop, expiry, intent/source changes and restart revoke it.
No prepared mask or review history survives as a reusable capability.

## Exact same-task memo and distinct V5 accounting

The root explicitly authorizes a V5-only accounting distinction; V3/V4 remain
byte- and behavior-compatible. Look up the existing bounded worker-private memo
BEFORE fresh-computation capacity preflight. An exact hit after all eight native
operations were consumed is eligible without pretending fresh capacity exists.
Bind the key to task/epoch, immutable original source/protection, registry and
capability identity, exact method content, ordered group names/rendered queries/
matches, model/checkpoint/execution and whole-set target. Appearance-only parameter
changes may reuse only when every support-defining value is identical. Recheck
raw masks, effective mask and registry lineage before issuing proof; changed or
missing state cannot infer support from a prior candidate or serialized record.

A hit reuses existing handles and support with a fresh bounded one-use preparation
receipt and attempt. Its new V5 summary retains origin `logicalOperations`, records
`completedOperations:0` and `chargedRegionOperations:0`, and reports same-task reuse
with exact origin lineage. The service's already-consumed `regionCalls` remains
unchanged; this is neither a refund nor reset. Fresh computation records actual
completed and charged operations; every dispatched refusal still charges. Existing
V3 `reserveReusedOperations` logical charging is NOT reinterpreted for V5. A new
proof revision and receipt field expose the distinction explicitly. Normal finite
preparation attempts, experiment/model/image allowances, time and Stop remain
binding, so reuse does not permit an unlimited loop or publication.

Browser accounting follows Node's authoritative memo-first admission for V5. Do
not precharge the recipe's worst-case logical tree in the browser before knowing
whether Node admitted fresh computation or an exact hit. After validating the
issued V5 receipt and currentness, book only its verified actual new
`chargedRegionOperations`; an exact hit books zero while retaining logical origin
provenance. Node still reserves remaining fresh capacity before inference and owns
the authoritative counters. Refusal/uncertain settlement retains truthful charged
work and cannot refund or reset counters. V3/V4 browser precharge behavior remains
unchanged; this is a V5-only scheduling/accounting distinction.

Source/intent/protection/model/recipe changes, Stop/expiry/restart and localization
refusal invalidate applicable memo state. No cross-task, cross-source or persisted
mask reuse is admitted. Exact hit behavior does not prove semantic correctness;
each edited candidate receives independent review and Keep checks.

## Suggested implementation, ownership and merge order

Contract/model owner adds V5 discriminants/parsers/digests without widening V3/V4.
Registry/service owner adds bounded capacity reservation and sole-counter wiring.
Worker owner adds the finite group runner/proof; ordinary runtime owner verifies
fresh proof and final support; Library owner adds inert readers before live save;
UI owner presents group census and current support without exposing generic region
code. Root assigns disjoint files and integrates. Contract/ADR first, then storage
compatibility, worker/service, runtime and UI. No editor command is added/re-keyed;
Keep retains existing parity, checked publication and Undo semantics. Record any
falsified assumption/deviation here before changing frozen bounds.

## Acceptance and report

Cover 2+2+2/outside worst case; legal 4+1+1; zero/truncated/ambiguous group; total
above six; duplicate names; unresolved/oversized query; substituted source/model/
method/group/proof; holes and thin structures; original permission intersection;
existing task operations/regions/alpha/in-flight capacity; refusal accounting;
Stop and one-use races; original alpha; old-byte fixtures and inert V5 rollback.
Assert reservation bounds for unsuccessful intermediate censuses too, not just
successful recipes. Cover memo hit with fresh one-use proof after eight consumed
operations and unchanged `regionCalls`; zero new handles/native charges; reordered
groups, changed queries/source/protection, stale raw/effective masks and Stop;
finite attempt exhaustion; and unchanged V3/V4 reuse-charge fixtures. No larger constants, skips or relaxed completeness gates.

At qualification run focused regressions, both typechecks, build, automation and
documentation checks; freeze the combined tree for `npm run gate` (complete unit
corpus and both browser suites), applicable privacy and worker qualification.
Inspect actual multi-object masks/results and editable Keep/Undo/Redo separately.
Report revision, changed files, exact capacity evidence, deviations, tests run and
remaining semantic/quality limits. This contract alone proves no runtime speed,
complete scene understanding or unattended 500-photo quality.
