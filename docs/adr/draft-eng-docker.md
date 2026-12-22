# Draft ADR: the sandbox recovers in place, and one large program at a time may use 1 GiB

Status — Draft. Amends ADR 0184 ("cleanup uncertainty quarantines the runner") and the one-shot 512 MiB limit.

## Recovery in place

Decided by the lane under the owner's delegation. A Docker command that times out, or a container that cannot be proved
gone, still refuses all sandbox work at once. It no longer lasts until a restart, and it no longer closes the engine.

After 60 s (doubling to 5 min on each repeat) the runner does what a restart does: it waits for its live jobs to end,
retires parked and standby containers, removes every container with its label and proves each one absent. It then waits
10 s, the window in which an interrupted `create` may still land, and lists again. Only an empty second listing lifts the
refusal. A failed command, a container that stays, or new containers in three sweeps keeps it, and the check repeats.

A `create` landing after that window leaves a container that was never started. Its id was never read, so the runner
cannot start it; the next reconciliation removes it.

The service stays open while a runner that recovers by itself holds the failure: other requests, status and Stop on
other tasks work. Stop on the task with the unproved container still answers with an error, and shutdown still reports it.
Status says `sandbox-recovering` until a check has failed, then `sandbox-down`, whose words ask for Docker.
A SAM child that cannot be proved gone still closes the engine.

## Memory for a program on a large frame

A planner program always ran at 512 MiB. Measured on synthetic frames with the current toolkit image: harmonise plus
contact shadow peaks at 481 MiB at 2.1 MP and is killed at 2.7 MP; at 4.2 MP a float64 blur and the edge clean-up are
killed too. A program with an asset of 2 MP or more now gets 1 GiB when the Docker machine has room: always where the
older rule already allowed 1 GiB, otherwise one such program at a time, while every container's limit plus 1 GiB leaves
512 MiB of the machine free. When there is no room it runs at 512 MiB as before; it never waits. All other confinement
stays the same and is still verified. Layer-source containers keep their existing rule.
