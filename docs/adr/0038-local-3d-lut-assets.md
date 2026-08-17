# ADR 0038: Local 3D LUT assets

## Status

Accepted.

## Decision

GIMPshop Web supports a bounded, user-selected Iridas `.cube` **3D** LUT as a
non-destructive Color adjustment.  A LUT is an immutable, document-owned,
content-addressed asset. Its binary `Float32Array` payload is deliberately not
an `AdjustmentParamValue`: an adjustment stores only `assetId`, `digest`, and
the declared input domain. This keeps recipe/agent payloads, history metadata,
and normal parameter editors from becoming a covert binary transport.

Import is local-only and may be initiated only through the browser file picker.
The file is parsed with the closed `.cube` grammar and a 32-cube dimensional
ceiling. LUT bytes are never included in provider requests, exposed through
agent tools, recovered from a path, or read through general filesystem
authority. A normal local archive carries a manifest row plus a binary asset
entry. The existing explicit per-project **Cloud backup** exception in ADR 0002
uploads that complete opted-in snapshot archive, and therefore includes its LUT
bytes; standalone and non-opted-in projects never upload them. Missing or
corrupt assets leave the node visibly disabled at render time rather than
guessing a replacement LUT.

The compositor samples the LUT in its linear-light working space. Domain
normalization precedes a `sampler3D` trilinear lookup; alpha is passed through
unchanged. GPU textures are cached by digest and released with the executor.

## Consequences

- LUT use is reversible, cloneable, undoable, and archive/recovery portable.
- A new document can remove an unreferenced asset without changing another
  document, because ownership is document-local.
- No provider, recipe, procedure, or automation capability gains file or LUT
  authority. The color adjustment is manual-only until a separately reviewed
  ADR defines a closed, consented asset-selection capability.
- A malformed/missing asset is an honest no-op, with a deterministic status
  instead of a destructive bake or a silent fallback.
