# 0086 — Namespaced Process Coordination

## Status

Accepted for implementation, 2026-09-09. Assigned to NS1 by the owner and the committed
[NS1 specification](../../.codex/ns1-namespaced-process-globals.md) at `ab460edf`.
The local and concurrent PAR1 ADR directories and index were checked before claiming 0086;
neither contained an 0086 record. No sibling may reuse this number.

## Context

Web Locks and BroadcastChannels coordinate by native resource name across browser tabs;
Node also exposes named services shared across otherwise isolated test workers. A new
fake IndexedDB factory isolates database contents without isolating those services.
TSP5 therefore added sixteen routing exceptions for the nineteen unique resource users
(two panel mounts and one provider file already had process routing).

Three resources are optional coordination optimizations with independent correctness paths:
the tile-integrity lock, creative-context channel and jobs channel. Two further ambient
locks gate automation execution and durable taste-ledger writes and must keep their
existing fail-closed behavior. All five default names are product-owned.

## Decision and invariants

`src/lib/platform/resourceScope.ts` registers the five base names and exports
`scopedResourceName(base)` and `setResourceScope(scope)`. The default scope is empty,
emitting the existing names byte-for-byte:

- `gimpshop-library-tile-integrity-v1`
- `gimpshop-creative-context-v1`
- `gimpshop-automation-jobs-v1`
- `gimpshop-automation-execution`
- `gimpshop-agent-taste-ledger`

A nonempty scope emits `base:scope`. Registered bases have no colon, so names for
different bases and different scopes cannot alias each other or an unscoped base.
New product-owned cross-tab coordination primitives must register through this seam.
Dependency-owned auth coordination and persistent database names are outside it.

Scope denotes a caller-selected coordination/storage domain. All peers sharing the same
storage must choose the same scope. Production does not select one automatically or
randomly: the shipped empty scope must continue communicating with a previous-release
tab. `libraryDb.databaseName` describes one existing envelope; it is not an instance
selector for every resource. An eventual separate store can explicitly choose its domain.

Set scope during bootstrap, before resource acquisition. Resolve locks at request time
and channels at open time, including owners imported before configuration. Existing open
channels, in-flight locks, listeners and FIFO queues retain their lifecycles; the setter
does not rebind a running app or implement multiple simultaneous stores in one realm.
The setter returns the previous value for isolated callers to restore. A symbol-keyed
realm-local global property preserves configuration across module-cache resets without
sharing the value across workers.

Execution-gate explicit lock names and injected lock managers retain their existing naming
contracts. Only their ambient product defaults are scoped; injection already delegates
the resource boundary to the caller. The same applies to an injected taste-ledger manager.
No security guard, lock critical section, timeout, fallback, message, poll or channel
open/close behavior changes.

`src/test/setup.ts` configures `vitest:<pid>:<VITEST_WORKER_ID>` before tests. Vitest 3.2.7
sets that worker ID in its common fork/thread bootstrap before setup; PID separates
processes and worker ID separates threads. The configuration survives `vi.resetModules()`.
Non-test product imports do not configure a namespace.

## Evidence and rollout

The new test observes actual lock-request and channel-constructor arguments from all three
original product owners, pins the shipped names, and exercises late configuration,
module resets, name separation and retained channel lifetime. The NS1 spec records the
literal mutation audit, exact restores, targeted runs and complete inventory.

Only the sixteen routing exceptions introduced by TSP5's `2ac596ec` are removed after
isolation proof. The two panel mounts and provider-prefix boundary remain. The retained
qualifier compares discovery/routing in all modes; NS1 runs its specified filtered cohort
three times. Full-corpus and landing qualification remain the orchestrator's responsibility.
