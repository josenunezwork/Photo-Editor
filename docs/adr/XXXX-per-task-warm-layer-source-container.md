# Draft — Per-task container reuse for host-authored layer sources

## Decision

Decided by the planning session under the owner's delegation. This revises the
one-container-per-request boundary in `29d5b4079` for host-authored layer-source
frames. A request can lease a verified attached container parked by the same
task with the same effective memory limit. Concurrent requests keep separate
attachments while they run and leave at most one parked container per key.
Planner Python, saved capability programs, and the legacy transport use
one-shot containers with the existing CPU and thread limits.

The framed entrypoint clears the private scratch directory before reporting
each result. A scratch cleanup failure ends the framed process. The runner
recycles after 32 frames, after 20 seconds idle, at the idle cap, or when the
attachment fails. The idle cap is the smaller of the layer-source concurrency
and the runner's active-job limit. Parked containers use no active-job permit.
Task retirement, Stop, and shutdown wait for Docker to prove absence. Cleanup
uncertainty quarantines the runner. HTTP receipts count the Docker processes
started by the request, including zero for a warm lease without teardown.

The reuse helps requests that try several local sources or run subsequent
repair passes against one photo. Its benefit comes from avoiding repeated
sandbox setup and applies independently of the photo content or edit wording.
