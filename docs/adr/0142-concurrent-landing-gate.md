# ADR 0142 — Concurrent landing proof with exact unit shards

Status: Accepted — decided by the planning session under the owner's delegation.

## Browser retirement (2026-11-21)

The owner retired browser suites and the UI census from automatic landing, release, and CI gates.
The owner reported 1½–3-hour landings, mostly spent waiting for browser slots. The
Vitest corpus, hosted database checks, build, bundle and chunk checks continue to run.

Use `npm run gate -- --browser` to include browser suites and the census, or
`npm run gate:full -- --browser` to select every browser group and viewport.
The standalone `test:e2e*` and `ui:census` scripts remain available. Run the cold startup
benchmark manually with `npx vite-node scripts/check-startup-timing.ts`.

## Original scheduling decision

The landing gate schedules independent proof concurrently. The production build follows the
first typecheck, avoiding concurrent writes to its incremental cache. Other static checks retain their order;
CPU-only unit files run in separately sized controllers alongside them and the default browser.
Bundle and chunk checks read the single completed production build. Browser-owning unit files
and socket-reservation tests retain one ordered controller, after the default browser and chunk
check; that controller can overlap Ask and census. A supplied browser worker limit is honored.

Each unit controller uses the existing qualified configuration, fresh workers, native-addon
guards and exact file exclusions. Its persistent Vitest timing cache is disabled because
controllers otherwise overwrite one result file. Prior durations affect placement only.
Unknown pool metadata or a small host retains one complete unit command. Pin-writing and shared
Vite debug-dump environments are refused.

Every selected unit file belongs to exactly one shard. A successful exit also requires a fresh
JSON report with exactly that shard's files and terminal assertion states. The final unit scope
is proven only when every shard passes. No test, assertion, intentional skip, renderer, timeout,
provider boundary or publication rule is removed.

Every failed overlapped step runs again after all peers finish, entirely alone, before it counts.
A recovered build releases previously skipped artifact checks in isolation. `--fail-fast` keeps
serial execution and stops at the first failed step.

## Reason

One ordered controller for all process-boundary files leaves cores unused by the gate. Fresh
OS processes provide the required isolation for CPU-only tests; their temporary roots and mocks
do not require a global scheduling barrier. Browser-owning scripts and worker service tests have
different resource needs and retain a separate ordered controller. This changes scheduling,
not the meaning of a passing landing gate.

The build was already shared by the artifact checks. Development-server browser modes remain
separate because replacing them with a production preview would change their proof.

## Evidence

Partition, report, dependency, isolation-retry, build-recovery and failure-propagation tests live
beside `scripts/gate.mjs` and `scripts/gate-unit-shards.mjs`. Measurements and qualification limits
are recorded in [the verification playbook](../agents/verify-baseline.md). Runtime qualification
of each child remains owned by [the isolated runner](../../tests/runner/README.md).
