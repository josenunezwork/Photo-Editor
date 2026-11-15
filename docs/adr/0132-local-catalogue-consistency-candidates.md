# 0132 — Source-set catalogue measurements and local correction candidates

## Status

Accepted, decided by the planning session under the owner's delegation.

## Decision

Extend the existing catalogue CLI with `catalogue:consistency` and `catalogue:fix`. Explicit
local input folders authorize reading grouped PNG/JPEG originals. Fix reads a hash-bound report
and writes new flattened PNG candidates into a fresh separate destination. It cannot overwrite
originals, follow input symlinks, publish to an editor document, call a provider or spend money.
The browser automation command surface gains no filesystem or execution authority.

Reuse marketplace source decoding, plain-background separation, layout and linear-light
resampling. Record source statistics and per-product medians; infer colour balance only from a
pale near-neutral reference, bound exposure to ±0.5 EV, and withhold uncertain cutouts. A numerical
outlier or successful correction does not establish semantic accuracy or release approval.

Per-image fresh processes retain peak RSS and wall-time evidence without accumulating earlier
images' high-water marks. Destinations are immutable: repeat into a fresh directory and compare
image/manifest bytes separately from performance records. See
[the command contract](../manual/catalogue-consistency.md).
