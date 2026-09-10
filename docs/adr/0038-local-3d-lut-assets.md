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


## Precision clarification — 2026-09-06

The original trilinear lookup decision is retained, with interpolation performed
in highp shader arithmetic over eight exact `texelFetch` lattice values. LUT
textures use `NEAREST`; hardware `LINEAR` filtering and its capability switch are
removed. `OES_texture_float_linear` establishes filtering availability, not the
precision required by the independent CPU pixel oracle.

A Chromium 149 / ANGLE Metal / Apple M5 Pro counterexample returned red
0.23604603111743927 for a nonlinear, off-grid sample whose CPU result is
0.23582774786055088. The error exceeds the existing 0.00005 bound. The prior
manual shader path returned 0.2358277440071106. This is a product color-precision
fix; it does not relax numerical tolerances or move hardware parity to software.
Linear-light domain normalization, alpha preservation, asset ownership, caching,
and archive semantics remain as decided above. The cost is eight exact texture
fetches per LUT sample on every backend rather than a hardware-filtered lookup.

## Precision precedent follow-up — 2026-09-10

CP-METAL applies the same numerical-contract principle to Gaussian normalization:
opaque alpha became `0.99951171875` in RGBA16F on ANGLE Metal at sigma 1.25, but 1
on SwiftShader. The Gaussian shader now preserves the exact constant-channel
identity in premultiplied RGBA before unpremultiplication; varying channels keep
their normalized convolution. Proof guards remain exact, with no renderer override
or tolerance relaxation. See `GIMP_ALGORITHMS.md` §4.1 and the captured values in
`.codex/cp-metal-float-gaussian-refusal.md`. This follow-up changes no LUT decision.
