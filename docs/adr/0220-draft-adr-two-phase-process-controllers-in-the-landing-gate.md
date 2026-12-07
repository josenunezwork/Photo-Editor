# ADR 0220 — Draft ADR: two-phase process controllers in the landing gate

Status: draft (2026-12-07)

## Context

Under the lander, `loadAwareProcessShards` lowers the process-boundary controllers from the configured eight to
three on a busy host, because eight controllers at load 40-100 timed out tests that pass alone. With three
controllers the process files take 1050-1180 s, while the source pools and the real-catalogue shard end at
380-500 s. The landing's unit tail is the three process controllers.

## Decision

`planProcessShards` (in `scripts/gate-unit-shards.mjs`) plans the configured count, not the load-aware count. The
load-aware count of controllers start at once. Each remaining controller waits for one source shard to end (round
robin over the source shards, earliest estimated end first), so it takes the cores that shard frees. A finished source pool
used about 2.4 cores and the catalogue shard about 1.7. The one or two controllers that replace each of them use
about 1.2 cores each, so the host load stays about the same. Files are packed longest first onto the controller
expected to be free soonest, using the recorded per-file durations and an estimate of each source shard's end
(the pool-parallel sum of its file durations, never shorter than its longest file). The dependency is the
shard's `after` list. `gate.mjs` maps it to step names with `shardStepAfter`, and the existing `runSteps`
dependency wait honours it.

Without a load-aware reduction (the configured count is already in use), or with no source shard selected, the
plan is the earlier single-phase plan, byte for byte.

## Consequences

- On a model of the 2026-12-06 landings the process tail falls from about 1190 s to about 715 s.
- A wrong duration estimate only changes how evenly the controllers end. It cannot change which files run.
  The exact-union check still guards selection.
- A late controller still runs when its source shard fails, because `runSteps` waits for settlement, not success.
  Under stop-on-red the controller is cancelled with the rest.
