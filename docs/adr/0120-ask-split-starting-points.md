# ADR 0120 — Ask Starting Points Compare the Change

Status: Accepted

Decided by the planning session under the owner's delegation.

## Decision

A local starting point compares original-left and edited-right within the same
crop, with a neutral hairline. The crop maximizes mean visible RGB difference
in a bounded window of the shared GPU thumbnail readback; ties prefer the centre.
Fully transparent RGB does not count. A window averaging fewer than two display
levels of change is not offered, nor is a correction the planner calls balanced.
The split copies already rendered display bytes; it performs no colour operation.
Engine requests remain labelled text choices: before explicit sharing there is
no generated result to compare, so showing the unchanged photo would mislead.

Hover and keyboard focus immediately audition through the canvas render-only
lease at viewport resolution. Before a draft exists this compiles the same local
graph without waiting for native source admission or its digest; it cannot mint
a frame or Keep token. A bound draft retains the adapter restoration path. This supersedes the earlier hover dwell and focus-without-preview behavior.
Moving between tiles replaces the audition; leaving restores the photo on the
next animation frame. Click still requests the same planner draft, and only Keep
publishes it. Suggestion rows reserve their height while thumbnails arrive and
ineffective options are removed. Pending choices stay invisible until their split
is ready, so removing an earlier no-op cannot move a visible later tile. Batches yield between looks and cancel when a
request begins, so a first draft does not wait for the tiles.

## Consequences

Suggestions can be fewer than four in a row. This is a small-image visibility
heuristic, not a semantic understanding of the scene. Subject requests still wait
for explicit activation before finding a subject. Everything remains on-device;
History, provider authority, command ids and saved formats are unchanged.
