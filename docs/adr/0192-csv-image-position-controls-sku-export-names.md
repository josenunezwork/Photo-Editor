# ADR 0192 — CSV Image Position Controls SKU Export Names

Status — Accepted. Decided by the planning session under the owner's delegation.

## Decision

For new exports named by SKU, CSV Image Position 1 receives the plain SKU stem and later
positions append their number. A SKU with positions 2 and 4 exports `SKU_2.jpg` and
`SKU_4.jpg`. The export review lists gaps from position 1 through the highest matched
position for each included product, using the full project naming snapshot even for a
subset. Product matching retains positions on matched photos, so trailing missing positions
and products with no position data cannot be inferred.

Reserve real SKU stems first to keep filenames unique. If a sparse SKU has an unpositioned
photo or a filename collision, start fallback numbering after its highest matched position
so the gaps stay open. Groups with complete positions keep their existing collision names.
Groups without position data keep ordinary sequential naming. A compatible resume keeps the
saved filename plan so a partially written export can finish alongside its existing files.
