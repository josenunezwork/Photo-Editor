# Same-Task SAM Support Reuse

## Accepted implementation scope

The owner requests faster parallel implementation of the autonomous image harness.
This slice permits a bounded worker-private memo for unchanged SAM support while
an ordinary task varies appearance-only method parameters. It does not accelerate
first-pass collection processing: each different task/source computes its own mask.
Work remains isolated and unqualified. All execution, tests, typecheck, browser and
paid calls remain deferred until approximately 2026-11-02 00:57 UTC.

## Identity and resource bounds

Memoize at most four entries and 16 KiB canonical metadata, 4 KiB per entry, inside
GeneralImageMethodRegionPreparations. Store region references and source/model/
recipe lineage only, no extra pixels, alpha arrays, embeddings or receipts. The
existing task region registry owns every mask and its original resource accounting.
Evict metadata by LRU without changing mask lifetime or operation tombstones.

Key exact task and registry identity, intent epoch, source identity/dimensions/raw
RGBA digest, original protection digest, method content digest, model/checkpoint/
execution revision, exact rendered query, match policy and inside/outside target.
No query normalization, cross-method/source/task reuse, reference slots or exemplar
fallback. A changed appearance invocation may reuse identical support; the same
exact invocation remains refused by existing pre-await attempt tombstones.

Cache complete successful support only. Never cache empty, ambiguous, truncated,
failed, inconsistent or cancelled results. Recheck ready capability, unchanged
registry reference and effective support on each hit. Reconstruct transport masks
from the registry. Invalidate on new intent, Stop, expiry, changed registry/model
identity, worker close or uncertainty. Bound concurrent direct callers rather than
sharing a preparation result between invocations.

## Fresh execution and truthful receipts

A hit creates a new preparation ID, resolved invocation digest and private one-use
issued entry. It never reuses execution authority or qualification. The service
reserves the original 1–3 logical region operations through a checked callback
before issuing a hit. Missing callback disables reuse. Browser reservations remain
conservative; no counter or deadline resets. Ordinary collection/set tasks remain
isolated and obtain fresh source-specific computation.

Live proof distinguishes computed support from same-task reuse, newly completed
operations (zero on reuse), logical operations charged, origin computation identity
and support-key lineage. Never label a reused mask as newly computed work. The
browser independently checks receipt/source/protection/invocation/model identities
and operation bounds before candidate execution. Keep existing saved V1/V2 methods,
immutable method digests and historical proof bytes readable; historical summaries
never create live authority. Publish explicit capability/revision discrimination
so older peers cannot misinterpret new receipts.

## Ownership and qualification

Contracts own preparation types/parsers and related source regressions. Worker
preparation owns methodRegionPreparation.ts and its source tests. Runtime owns
only generalImageMethodPreparation.ts and its source tests. The existing sole
service writer adds the checked reservation callback and lifecycle integration.
Root owns ADR0096 amendment, this spec, indices and integration. Every writer uses
its own worktree; no competing shared-file edits.

Deferred checks cover one native computation across changed appearance invocations,
fresh single-use authority, exact-invocation suppression, query/model/source/mask/
epoch misses, metadata bounds, logical quota exhaustion, Stop at every await,
cross-task independence and actual native parity. No performance claim follows
from source implementation. Rollback disables lookup while preserving historical
readability and refusing unsupported live proof revisions.
