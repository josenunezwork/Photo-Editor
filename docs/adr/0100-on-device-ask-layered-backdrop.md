# 0100 — On-Device Ask Above an Existing Layer Stack

## Status

Accepted 2026-11-13 by the owner, who assigned ADR 0100 to this implementation.
This amends the source-topology bound in [CP2 § 10](../../.codex/cp2-runtime-and-capabilities.md)
and [ADR 0082](0082-creative-partner-operations-and-regions.md) for person-typed,
on-device whole-photo requests only. Historical CP specifications remain unchanged.

## Decision

The new source tier **S4** uses `top-level-backdrop-adjustment`: one owned,
non-destructive adjustment layer above every existing layer. Existing layers are
immutable baseline inputs, including groups, masks, hidden layers, non-normal
blends, styles and editable text. They are never flattened, rasterised, reordered
or rewritten. Every replacement draft derives from that same baseline.

Admission requires an opaque native composite, live resource witnesses, canonical
document metadata and the existing source, memory, renderer and History limits.
Opacity is checked over every composite sample, not inferred from any layer's
opacity. Missing resources, translucent pixels or an unprovable graph refuse.
The model has no document lock flag; an entirely locked layer stack refuses.
Individual locked layers in an otherwise editable stack remain unchanged.

S0–S3 retain their existing qualification. S4 does not admit model-origin work,
regions or protected-reference graphs. An ordinary selection remains context:
the existing selection-neutral compiler carries the identical selection through
the draft and Keep, and the native compositor applies its existing selection
semantics. No selection is cleared or accepted as a reviewed region implicitly.

## Publication and proof

The existing exhaustive native proof must bind the exact displayed frame before
Keep is available. Preview creates no History. The person's explicit Keep
publishes one checked document replacement and one History command; Undo restores
the previous document and composite. Baseline metadata and native texture/mask
identities must remain unchanged throughout preparation and publication.

No operation grammar, command ID, record version, provider consent, spending
default, engine worker protocol or automatic publication authority changes.

## Evidence

Co-located admission, compiler and native browser tests cover positive and refused
directions, resource drift, origin and region boundaries, exact frame proof,
baseline preservation and one-command Keep/Undo. Native qualification and measured
desktop timings are recorded here after execution; structural admission alone is
not a qualification receipt.
