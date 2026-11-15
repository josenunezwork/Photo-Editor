# 0122 — Engine Result Controls Leave the Photo Clear

## Status

Accepted, decided by the planning session under the owner's delegation.
Amends the softened partial-preview presentation in [0118](0118-engine-wait-and-reveal-on-photo.md).

## Decision

The result actions and small candidate thumbnails share one row in the canvas margin above the photo when it fits,
then below it when that margin has room. When zoom or pan fills the canvas, the compact row uses the bottom edge,
above the view controls. Review advice, area-preservation notes and image costs belong beside the photo in the panel.
There is one refinement input while a result chain is available. The candidate keyboard hint appears for the first
result group on a device; subsequent groups omit it.

Partial frames stay sharp and shimmer only on pixels that differ from the captured source, intersected with the
request's editable mask. No blur spreads across the original or outside the marked area. This treatment is temporary
presentation only: it changes no candidate, permission, provider request, cost, document pixels or History.

All displayed engine money uses one cent formatter. Remaining money rounds down; request costs round up. The precise
microdollar amounts used for admission and accounting remain unchanged. Jobs uses neutral floating chrome; existing
attention badges still identify jobs that need attention.
