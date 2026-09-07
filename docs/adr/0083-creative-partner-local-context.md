# 0083 — Explicit Local Creative Context and Revocation

## Status

Accepted for implementation, 2026-09-06, under the owner's instruction to implement the accepted CP program through completion. Assigned CP-D by the committed [CP0 schedule](../../.codex/cp0-contracts-and-decisions.md) at 4fa231a2; root is author/integrator. This is architectural acceptance, not a product-user sharing or publication gesture. No sibling may reuse this number.

## Decision and invariants

Extend ADR 0078 with named direction metadata, explicitly chosen supported preferences/vetoes, at most three unresolved notes and necessary inert accounting. Keep, rejection, ordinary edits and explanations never teach persistent preferences. Human-authored project brief remains canonical; CP does not create another brief/task database. Saved, included and actually consumed are distinct.

Library schema 5 and the separate creativeContinuity store are assigned to CP12 by CP0. Preserve old rows byte-for-byte; unknown new kinds must not enter the legacy exact-kind store. Ship compatible opening, combined old/new quota accounting, cleanup, disabled readers and revocation before positive writes. The verified schema-5 compatibility commit is the rollback target; no destructive downgrade or claim that a feature flag makes a v4 binary compatible.

Combined creative metadata remains bounded by 64 KiB per project and 1 MiB globally, including negative fences; existing preview/example count/byte limits remain. Explicit writes use current membership/revision, transactional accounting and durable lifecycle/tombstone fences. No hidden eviction. A failed durable save/delete/withdrawal remains a failure in UI.

Context manifests are inert selected dependency records with revisions/digests and provenance. Cross-tab broadcasts are hints. Authoritative revisions are re-read before provider dispatch, candidate installation/continuation and final publication. Final synchronous native publication is ordered with overlapping project/example/continuity writes inside an active currentness transaction; an awaited read followed by a free-standing commit is insufficient. If native publication succeeds and the transaction later errors, retain proven native settlement.

Deletion withdraws future influence, not kept pixels. Missing references remain explicit; independent written instructions may survive as unresolved. Undo-linked witnessed preference provenance remains distinct from written intent. Project deletion covers sidecars. Erase Local Workspace preserves saved Library projects and their human brief, clears companion influence and fences prior assignments; fresh inclusion is explicit.

No raw conversations, keys, provider responses or full-resolution source copies are saved by this contract. Context remains device-local and excluded from existing Cloud projections. Save/inclusion never authorizes provider sharing. Qualification includes two-tab revocation during planning/rendering/Keep, quota races, rollback and failed erase.

## Evidence and rollout

The [CP execution ledger](../../.codex/cp-execution-ledger.md) records exact implementation, native, mounted, artifact and quality evidence separately. [CP4](../../.codex/cp4-execution-and-verification.md) defines packet ownership and blocking joins. Preserve legacy behavior until each new path qualifies; the existence of this record does not make an unmounted feature complete.
