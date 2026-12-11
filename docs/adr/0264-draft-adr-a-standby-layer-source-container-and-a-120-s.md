# ADR 0264 — Draft ADR: a standby layer-source container and a 120 s parked window

Status — Draft. Amends ADR 0184 (per-task warm layer-source container).

## Decision

Decided by the lane under the owner's delegation. The engine worker keeps one standby layer-source container: created,
confinement-verified, started and greeted exactly like a cold container, but not yet given any frame. A task whose first
frame finds no parked container of its own leases the standby instead of creating one. From then on it is that task's
container under ADR 0184's rules; it is never returned to the standby slot. When a session that leased the standby, or
cold-started a standard-limit container, ends, the runner starts a replacement in the background.

Amended 2026-12-11: the first standby starts in the background as soon as initialisation succeeds, so a process's
first task can lease it (before, it appeared only after the first cold session, and one-task processes such as
live-task never leased it). A standard-limit first frame that arrives while that standby is still starting waits for
the start (already bounded by the command deadlines and the greeting race) and leases it; if the start fails the frame
cold-starts as before. A heavy-limit frame never waits, and is counted as `heavySkipped` in the standby stats.

The standby is created with the same arguments as a cold layer-source container (no network, read-only root, all
capabilities dropped, 512 MiB memory and swap, the warm pool's CPU share and thread variables, 32 pids, the 64 MiB
noexec `/tmp`, the runner's label) and passes the same `verifyContainer` check. The one difference is that it carries no
`GIMPSHOP_REQUEST_ID`, because no request exists when it is created; that variable is a forensic label and nothing in
the image reads it. It is keyed by image id, CPU share, entrypoint and namespace, and its memory limit; a frame that
needs the heavy limit cold-starts and leaves the standby for the next ordinary task.

The standby is removed after 5 minutes unleased, when its process exits or hits the output limit, on `drain()`
(engine exit), and, after a crash, by the next start's orphan reconcile, because it carries the runner's label. A
standby start that completes after `drain()` began removes itself.

The parked window for a task's own containers becomes 120 s in the engine worker (20 s stays the runner default),
because critic and repair turns take longer than 20 s. Task retirement still removes parked containers at once.

Other runners (qualification, the live-task tool, benches, tests) keep the old behaviour unless they opt in.

## Evidence

Scripted 3-frame task, synthetic 256 px pixels, 5 interleaved runs per arm, 1 CPU share, real Docker: first frame
median 584 ms without the standby, 223 ms with it; 3-frame total 633 ms vs 268 ms; output bytes identical in every arm.
