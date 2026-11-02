# Private native stage resource transactions

This canvas-only implementation refactors the native adjustment stage described
by ADR 0096. It adds no proposal grammar, command dispatch, controller authority,
provider lineage, file access, or text operation.

The private delta plan admits existing added layers and same-grid raster leaf
replacement. Replacement preserves all model metadata. A future operation that
changes text or other sidecars requires its own checked planner. Preview uses a
fresh shadow resource ID; preparation never writes a committed layer resource.
Raw BEFORE and AFTER snapshots preserve the actual cached texture precision,
including transparent RGB, rather than rerendering a model sidecar.

Public native adjustment publication uses the existing completed document
resource command and its single Keep history entry. Its added-layer path remains
the only public consumer. Existing-raster replacement remains internal: its
initial Keep before command registration and predecessor-to-successor source
publication witness are not qualified by the History recovery work.

Opted-in History uses the existing resourceReplayRecovery hooks, admitted only
for the exact active History command/witness/direction. No caller isolation token
is minted. Synchronous recovery captures actual current bytes, checked-restores
the whole directional predecessor, then verifies all replacements, masks and
added-resource presence/absence. It never assumes a failed replay left a whole
BEFORE or AFTER image. Failed compensation or postpublication verification enters
the store-owned quarantine, blocking unrelated edits and retaining snapshots.
Uncertainty is latched for both replay directions until full recovery succeeds;
cleanup and retirement cannot erase uncertain resources or recovery snapshots.

The canvas host retains source, intent, Stop and resource currentness fences.
Fresh resource IDs require dimension-independent map absence; a missing
dimensioned residency witness does not prove an unused ID. Collisions never
become cleanup ownership. History recovery and verification require the same
current canvas resource bridge.
The unchanged two-stage/192-MiB limit includes shadow GPU resources and unique
retained raw snapshots. Failed cleanup retains its reservation until retry.
History retains inert snapshots only, never task or worker authority. Retirement
releases private CPU snapshots once, after preview resources are released.

Qualification separates focused unit/resource checks from actual WebGL proof.
The replacement fixture must cover shadow identity, untouched live pixels before
Keep, exact half-float BEFORE/AFTER Undo/Redo, mixed added/replaced layers,
compensation of a second-write failure, stale-owner refusal, and failed cleanup.
Actual canvas execution requires the integration owner's lease.
