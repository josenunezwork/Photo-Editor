# Draft ADR: the sandbox recovers in place, and one large program at a time may use 1 GiB

Status — Draft. Amends ADR 0184 ("cleanup uncertainty quarantines the runner") and the one-shot 512 MiB limit.

## Recovery in place

Decided by the lane under the owner's delegation. A Docker command that times out, or a container that cannot be proved
gone, still refuses all sandbox work at once. It no longer lasts until a restart, and it no longer closes the engine.

After 60 s (doubling to 5 min while checks fail, back to 60 s once one succeeds) the runner proves the sandbox clean in
place. It waits for its live jobs to end, retires parked and standby containers, removes every container it created and
proves each one absent. It then waits 10 s, the window in which an interrupted `create` may still land, and lists again.
After an empty second listing it reads the machine again: the daemon's limits, the pinned image and the memory. Only then
does work open. A failed command, a missing image, a container that stays, or new containers in three sweeps keeps the
refusal, and the check repeats.

After a failed check the person is told to start Docker and send again, so that send looks at once instead of waiting for
the clock: at most one check per 10 s, and the answer waits at most 3 s for it. When Docker, the image and removal work
again, the same answer already says `sandbox-recovering`, and work opens about 10 s later.

Two rules decide which containers a runner may remove. At start, before the engine serves anything or creates a container,
one sweep removes everything in its own namespace: that is how a crashed engine's leftovers go (ADR 0264), and it is
unchanged. In recovery and shutdown a runner removes only containers it created, matched by an id label of its own,
because another engine may own the namespace by then. Recovery likewise returns only this worker's own uncertain slots.

A runner that has begun to drain never recovers again: a check in progress stops at its next await, and none is scheduled.
The engine keeps its listening port until the drain has settled, and a replacement sweeps only once it holds that port.
A drain that begins during start-up waits for the start-up command already sent (10 s at most) and lets no other follow,
so an engine stopped while Docker is slow cannot sweep its replacement's containers. A runner used again after a drain, as
the qualification script does, reads the machine if it must but never sweeps.

A `create` landing after the window leaves a container that was never started. Its id was never read, so the runner
cannot start it; the next recovery or start removes it.

The service stays open while a runner that recovers by itself holds the failure: other requests, status and Stop on
other tasks work. A new task is refused before any model call or reservation, and the page releases what it
had booked for that turn; any other refusal keeps its booking. A task already running goes on. Stop on the
task with the unproved container still answers with an error, and shutdown still reports it. Status says
`sandbox-recovering` until a check has failed, then `sandbox-down`, whose words ask for Docker.
A SAM child that cannot be proved gone still closes the engine.

## Memory for a program on a large frame

A planner program always ran at 512 MiB. Measured on synthetic frames with the current toolkit image: harmonise plus
contact shadow peaks at 481 MiB at 2.1 MP and is killed at 2.7 MP; at 4.2 MP a float64 blur and the edge clean-up are
killed too. A program with an asset of 2 MP or more now gets 1 GiB when the Docker machine has room: always where the
older rule already allowed 1 GiB, otherwise one such program at a time, when at the moment it starts every container's
limit plus 1 GiB leaves 512 MiB of the machine free. That is checked only then: standard containers started later are not
held back, and other engines on the machine are not counted, so the machine can still be over-committed, as before.
When there is no room it runs at 512 MiB as before; it never waits. All other confinement
stays the same and is still verified. Layer-source containers keep their existing rule.

This helps saved methods and collections. Ordinary Ask edits do not run model-written programs in this container any
more (`/v1/experiment` answers 410 for them), so they gain nothing from it.
