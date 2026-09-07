# 0084 — Detached Series Drafts and Exact Set Keep

## Status

Accepted for implementation, 2026-09-06, under the owner's instruction to implement the accepted CP program through completion. Assigned CP-E by the committed [CP0 schedule](../../.codex/cp0-contracts-and-decisions.md) at 4fa231a2; root is author/integrator. This is architectural acceptance, not a product-user sharing or publication gesture. No sibling may reuse this number.

## Decision and invariants

A new series route prepares detached drafts from an already-saved current example and publishes no example/target versions during Prepare. Existing ADR 0079 reviewed Apply and later verdict/Put Back retain their distinct meaning.

The exact scope contains at most 24 considered photos including the example and up to three confirmed lighting groups/anchors. Every considered target has a disposition; exclusions never backfill another target. Source/version/group/patch/treatment/context changes invalidate affected drafts and the final ordered manifest. All differing plans are inspectable. Native neutral-patch and adaptation constraints remain independently qualified.

Only an admitted whole-photo kept CP template transfers. CP06 defines its immutable inherited operation order, then the admitted deterministic exposure/temperature adaptation nodes; no arbitrary regional graph or operation array transfers by implication. Initial per-target adaptation makes no provider calls. Optional anchor model assistance shares ADR 0081's set-wide allowance.

Initial local bounds are one active full-resolution target, one initial preparation plus at most one exact rebuild of a successfully prepared draft, 60 seconds cumulative active preparation/proof per target and 1200 seconds per exact set; stricter existing limits win. Failed work/rebuilds count. No automatic retry. Rebuild cannot revise a treatment; mismatched evidence returns to review. These ceilings require measured qualification before enabling the route.

The final real Keep binds the complete ordered selected subset/count, manifest, target heads, graph/output/proof identities and current context. Revalidate all selected targets before starting and each target at its transaction. Journal publication intent and use exact archive-head CAS without pre-Prepare version reservation. A target commit is atomic; a set is not. Uncertain publication stops remaining work and cannot overwrite later manual edits. Stop leaves earlier confirmed versions recorded.

Jobs schema 5/seriesDrafts is reserved to CP14 in the existing separate Jobs database. Compatibility/GC/quotas precede writes. Persist only bounded inert manifests, dispositions, counters and journal correlation; no grants or full-resolution caches. Runtime owns live work across navigation; reload restores facts, never authority.

Fresh remaining review can include eligible not-started targets and explicitly selected retryable preparation failures with proven no publication. Uncertain outcomes settle first; saved/put-back targets remain excluded. Create a fresh exact preparation and local allowance while preserving the old job/counters. Never loosen V1 execution-failure continuation or renew model allowance implicitly.

Qualification includes 0/1/23/overflow accounting, 9-ready/1-failed/13-not-started Stop trace, genuine no-write preparation, exact subset publication, context/head races, rebuild limits, navigation lifetime and crash journal recovery.

## Evidence and rollout

The [CP execution ledger](../../.codex/cp-execution-ledger.md) records exact implementation, native, mounted, artifact and quality evidence separately. [CP4](../../.codex/cp4-execution-and-verification.md) defines packet ownership and blocking joins. Preserve legacy behavior until each new path qualifies; the existence of this record does not make an unmounted feature complete.
