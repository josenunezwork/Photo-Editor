# ADR 0010: Session Operation Allowlists

## Status

Accepted. This ADR is an explicit **amendment to ADR 0008 (Graduated Agent
Authority)**. It changes review *timing* for a closed set of non-destructive
operation classes inside one session and one document. It changes nothing
else: profile budgets, per-mutation checkpoints, witnesses, consent, and every
ADR 0008 boundary remain literal and unchanged.

## Context

ADR 0008 made Agent Run safe by reviewing **after every mutation**, and made
`review-at-milestones` reachable only through an exact, locally compiled
Procedure M schedule. In practice the trust dial therefore has one reachable
position for interactive runs. Operators repeatedly approving the fifth
one-slider tweak of the same exposure effect get review fatigue without safety
benefit, while genuinely consequential operations (crop, selection, export)
arrive with the same visual weight. The dial needs a real, bounded middle
position that does not mint new authority.

## Decision

### The allowlist is review timing, not authority

A **session operation allowlist** is a set of grants, each naming one
**operation class** from a closed vocabulary. When a class is allowlisted and
the trust dial is at `review-at-milestones`, proposals in that class relax
from **review-every-change** to **review-at-milestones**: their exact review
is deferred to the next milestone — **segment end or budget exhaustion**,
whichever comes first. Nothing is skipped; every deferred mutation is still
presented for exact human review at the milestone, and can be reverted there.

Mandatory per-mutation machinery is untouched: **every mutation, allowlisted
or not, still takes its internal checkpoint and its witness exactly as under
ADR 0008.** The allowlist moves only the moment the human looks, never the
evidence trail.

### Closed non-destructive class vocabulary

The operation-class vocabulary is closed and derived from the capability
catalog's authority metadata (`agentCapabilityCatalog.ts`). Only classes that
are simultaneously:

- available as `agent-run`,
- reviewed (`agent-with-review` authority), and
- non-destructive parameter mutations (declared milestone-capable via the
  `procedure-m` profile in the catalog)

are **allowlistable**. Today that is exactly:

- `non-destructive-effects` — effect/adjustment **parameter** mutations on the
  GEGL-style node stack (add/tune/disable/remove scalar-safe effects; nothing
  bakes pixels), and
- `layer-properties` — layer **opacity, blend mode, visibility** and
  compatible adjustment-layer settings.

The implementation intersects the ADR's named list with the live catalog
metadata and fails closed in both directions: a class the catalog no longer
describes as non-destructive milestone-capable silently stops being
allowlistable, and a catalog change alone cannot add a class this ADR does not
name. Expanding the vocabulary requires a new ADR.

**Every destructive, selection, spatial, export, and cross-document operation
remains review-every-change regardless of dial position or allowlist state.**
That includes (non-exhaustively) crop and pixel transforms, raster flips,
canvas resize, masks/merge/flatten, selection algebra, layer transform and
stack restructuring, text creation, photo actions, portable looks, bounded
export, embedded cross-document copy, and anything reviewed-local or
manual-only. An unknown or unparseable class is treated as review-now.

### Grants: explicit, scoped, revocable, ephemeral

- **Explicit human gesture.** A grant is created only by a direct human toggle
  on the allowlist surface. No provider output, procedure, recipe, imported
  plan, or prior grant can create or widen a grant.
- **Session-only and document-scoped.** A grant binds the exact document and
  the exact run. It evaluates as absent for any other document or run.
- **One-click revocable.** Each grant has a single revoke affordance; revoking
  takes effect for the very next proposal evaluation.
- **Auto-expiry.** All grants expire on document switch, document close, and
  run end, and additionally age out after a bounded in-session lifetime
  (30 minutes) so an abandoned tab does not hold a live relaxation.
- **Never persisted.** Grants exist only in memory. They are never written to
  IndexedDB, localStorage, project files, exports, or the control plane, and
  never survive a reload. There is intentionally no "remember this" option.
- **Never an authority claim in receipts.** Receipts must not record a grant
  as consent or authority. A receipt may record the factual, bounded note that
  a milestone review policy was active for an evaluation (and how many classes
  were active), nothing more — no grant identities, timestamps, or gestures as
  proof of permission.

### The trust dial under this amendment

- `review-every-change` — unchanged default; always available.
- `review-at-milestones` — reachable through **either** an exact locally
  compiled Procedure M schedule (ADR 0008, unchanged) **or** at least one
  active session allowlist grant. In the allowlist case the run remains
  Interactive S with its full budget and per-mutation checkpoints; only the
  review timing of allowlisted classes changes. When the last grant expires or
  is revoked, evaluation falls back to review-now for everything.
- `review-destructive-only` — **remains structurally unavailable.** A
  destructive-only tier would invert this ADR: the destructive, selection,
  spatial, export, and cross-document classes are exactly the ones that must
  stay review-every-change, so a tier that reviews *only* those while waving
  through everything else unreviewed has no admissible meaning under the
  allowlist model. The existing unavailability copy stays.

## Consequences

The trust-policy evaluation is one pure function
`(proposalClass, allowlist, dialPosition, scope) → 'review-now' |
'defer-to-milestone'` with an injectable clock, so every fail-closed branch
(expiry, scope mismatch, unknown class, destructive class, dial not at
milestones) is unit-testable without timers or UI. Changing the dial continues
to invalidate previews, consent, and unconsumed grants, and continues to mint
no authority (`authorityGranted: false` stays literal).

## Compatibility

Procedure M, V1/V2/V3 procedure execution, the Adaptive Batch Treatment
writer, mask authority, and every ADR 0008 profile budget are unchanged. The
Procedure M route to `review-at-milestones` keeps its exact semantics; the
allowlist route is additive and strictly narrower (Interactive S budget,
non-destructive classes only).

## Rollback

Discard in-memory allowlist state and stop offering the grant surface; the
evaluation function then returns review-now for every proposal and the dial
degenerates to ADR 0008 behavior. Nothing durable was written, so rollback has
no migration.

## Evidence

Unit coverage exercises: the closed class vocabulary staying byte-equal to the
capability catalog ids; the allowlistable set being exactly the two named
non-destructive classes; grant/revoke/expiry transitions under an injected
clock (age-out boundary, backwards clock, document switch, run end); scope
mismatch; unknown and destructive classes always evaluating review-now; and
the destructive-only tier remaining unavailable. Typecheck and the full vitest
suite are required for changes to this lane.

### Evidence Limitations

This ADR makes no claim about provider quality or about hostile-input coverage
beyond the tests that have actually passed. No contract in this document is
runtime execution evidence.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0010 — session operation allowlists.** Narrow its per-operation pause only for an admitted Instant child to the same five closed classes later established by ADR 0021. Count the exception to four unresolved mutations and one exact plan/child/document fence. Revoke it through decision 6. Do not modify or extend the ordinary 30-minute allowlist record.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> Autopilot's initial-submit grant is separate from this session-operation
> allowlist. It does not mint an allowlist record, alter its closed classes, or
> treat a model plan as an approved schedule. The grant may replace only the
> exact call's goal/value proof under ADR 0087; ordinary allowlist and review
> behavior is unchanged.
