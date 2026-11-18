# ADR 0155 — Catalogue tone matches backdrops across a set and products only within their own group

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17.

## Decision

Catalogue tone planning (the `scripts/catalogue/` pipeline and whole-set Ask) has two layers. Across the whole set it
matches only a measured, unclipped backdrop's luminance and white point to the set's backdrop median; a clipped pure
white backdrop carries no cast information and is left alone, with the reason reported. Subject luminance and white
balance are matched only within a product group (an explicit SKU file-name stem, else the same folder); a photo with
no comparable photo keeps its tone and the report says "tone kept: no comparable photos". White balance is never
inferred from a product's own colour across groups. `tone-plan.json` carries the backdrop target, per-group targets and
per-photo decisions. `--tone-scope=whole-set` (and the Ask phrasing "make them all match each other") keeps the
previous whole-set behaviour.

## Reason

Matching every product to one median brightened black shoes and darkened pale bottles by up to ±0.45 EV and pulled
white balance toward the average product colour, which the METH1 specification forbids. On ten real photos the
backdrop-only layer cut backdrop colour spread from ΔE₀₀ 4.81 to 0.68 with no change to subject luminance.

## Consequences

This changes the default output of the owner's catalogue command line; existing runs that want the old behaviour pass
`--tone-scope=whole-set`. Same-product matching was verified on procedural fixtures because the real set had no
confirmed same-product pair.
