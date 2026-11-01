# Contact-Sheet Representative Selection

## Authority and sequence

The owner requests faster, more autonomous, cost-conscious image work and an
implementation-first phase with qualification deferred until approximately
2026-11-02 00:57 UTC. This package follows reusable SAM preparation in
[the active scope](gia-implementation-8h.md). It adds one closed parent-level model
operation to the existing bounded image-set grant. It does not implement the
larger collection authority reserved for ADR 0094.

Current sets execute one immutable method with no per-item planning calls. A
contact-sheet selection therefore adds a model call; it must not be advertised
as a measured cost saving. Its purpose is to choose an informative trial photo
and expose likely outliers before image-generation spend. Every item still needs
fresh execution, checks and independent critique.

## Reachable workflow

After selecting files, one saved method, common outcome, parameter invocations,
preview sharing and aggregate allowances, the user may choose representative
selection. The explicit Test a Representative Photo action freezes all members,
method, parameters, criteria, provider policy, sharing and budgets. It discloses
that one bounded model call chooses the trial photo from a contact sheet. No
network activity occurs just from selecting files, enabling sharing or opening
the surface. The existing first-photo policy remains available and unchanged.

The worker selects one member before admitting any child. The UI shows the
chosen photo and a bounded explanation, with optional advisory group/outlier
hints. No member is removed or changed automatically. The selected photo runs
the ordinary expert canary path, including V3 SAM preparation when applicable.
Explicit continuation releases the rest only after that actual result is
accepted. Group hints never authorize execution or skip review.

## Closed input and output

The manifest binds `canarySelectionPolicy` and the exact deterministic sheet
identity for the representative policy. Legacy manifests retain their original
first-photo interpretation and digest bytes; no reader injects default fields.

The host constructs a bounded sheet from the exact selected source pixels using
fixed cell geometry, padding, aspect-fit scaling and numeric cell labels. A
local cell table binds member index, original source digest/dimensions and cell
rectangle. The provider receives indexes/rectangles and the sheet, the current
goal/visible criteria and declarative method applicability/parameter schema.
It receives no source digest table, filenames, code, prior method observations,
trial history, qualification, raw full-resolution sources or hidden masks.
The sheet remains a preview; it cannot establish full-resolution compatibility.

Use a dedicated closed selection request/response and endpoint. Do not route
through ordinary executable planner proposals or create a general TaskGrant.
Output contains a chosen integer index or an explicit unsupported/uncertain
result, a bounded reason, at most three advisory groups, and bounded per-member
suitability hints. Returned indexes must map to the frozen table. If groups are
present they form an exact partition without invented, missing or duplicate
members. Hints cannot modify methods, parameters, budgets or membership.

The paired provider and routing policy remain fixed. Use the existing priced
routine model and concurrency admission, but a dedicated schema and privacy
contract. Unknown model/price or unsupported adapter readiness refuses before
dispatch. There is no fallback provider, escalation, repair or inspection loop.

## Broker authority and accounting

The parent cohort moves through selection pending, selecting and selected before
child admission. Reserve and journal the full conservative model ceiling before
dispatch using the parent's existing model and combined budgets. The browser
mirrors that reservation. Selection never receives a second allowance and does
not reduce only an unrelated image-call counter. Insufficient capacity refuses
before sending previews.

A worker-issued receipt binds admission/manifest, selection policy, chosen member
index/ID, sheet/input digest, routing policy and retained reservation. The broker,
browser runner, expert-canary budget calculation and continuation check all use
that exact chosen member rather than `items[0]`. A receipt object alone cannot
authorize another cohort; it must match the worker's issued selection state.

One selection dispatch is permitted. A conclusive schema-invalid or explicitly
unsupported result with valid settled accounting may record a first-item
fallback, labelled as fallback rather than successful model choice. Transport
uncertainty, timeout after possible dispatch, malformed usage/receipt, Stop or
changed policy blocks children and retains full charged reservation. No retry or
fresh grant erases it. Check cancellation before recording selection and again
before admitting the canary.

Persist only bounded selection provenance/status under existing journal/store
quotas. Reload never resends, restores authority or infers acceptance. Historical
records remain inspectable. Provider-blocked status, original deadlines, parent
Stop, aggregate reservations, two active children and all existing lifecycle
fences remain mandatory.

## Ownership and deferred qualification

Start only after V3 shared writers return their files. Contracts owns manifest,
selection types/parsers/digests, client and peer boundary. Worker owns the sole
service/broker/journal writers and closed selection backend. Provider adapters
get exclusive separate ownership. Runtime owns selection-to-canary sequencing
and browser reservations. UI owns deterministic previews and recommendation
presentation. Data owns bounded persisted provenance and compatibility. Root
owns ADR amendment, integration and docs.

Write regressions now, execute at the deferred checkpoint. Cover exact sheet
mapping, membership substitution, invented/duplicate indexes, legacy byte
preservation, one dispatch, simultaneous parent/child admission refusal, charged
failure and uncertainty, Stop at every await, chosen-member expert reservation,
continuation identity, read-only history and no execution from hints. Later live
inspection must establish whether the selected representative is useful; a valid
schema is not evidence of visual grouping quality or lower cost.
