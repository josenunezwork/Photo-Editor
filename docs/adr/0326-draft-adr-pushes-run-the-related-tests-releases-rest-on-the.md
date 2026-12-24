# ADR 0326 — Draft ADR: pushes run the related tests, releases rest on the full run

Decided by: the CI repair lane (process decisions are delegated), 2026-12-22.

## Context

CI ran the whole unit corpus on every push to main: about 13,600 runner-seconds of unit tests in 8 shards, 49 minutes
at the median. Main moves about 130 times a day, so 60 of the last 100 runs were dropped or cancelled, and none was
green for five days. Both deploy workflows need a green CI run. Nightly failed in all 95 recorded runs: its first
check after the standalone build was red, and every later check, the agentic build among them, was skipped behind it.

## Decision

- **`CI` is always the full proof.** It runs at 08:23 and 20:23 UTC, on pull requests, on demand, and inside a static
  release. It no longer runs on push and has no lighter mode; its verdict accepts only `success` from every job.
- **`Push checks` runs on each push**: the static checks, the unit tests the change can reach, and the hosted database
  when its files changed. It compares with the nearest green run, its own or CI's scheduled one, so a dropped or red
  push stays in the range. It has its own name and verdict, and no deploy workflow reads it.
- **Releases fail closed.** A static release accepts a green full run of the exact commit. A red or unfinished newest
  run blocks it; with no run it runs the full CI first. The proof is read again right before the upload, because
  re-running a failed release keeps the earlier answer. A full run of an *ancestor* is not accepted, however recent:
  the commits in between carry only related-test proof, and one full run costs less than a wrong release. The hosted
  deploy follows the scheduled run instead of the push run, and stays paused by its repository variable.
- **Nightly runs every check of a build that succeeded**, and the agentic build has its own job.
- **One Node version.** Workflows read `scripts/featureProjects/workingSet/entry-runtime.json`, which the local gates
  already read. There is no `.nvmrc`: a second copy could drift.

## Consequences

- A failure that the related tests miss shows up at most about 13 hours later, with up to 60 landings in its range.
- `node_modules` is not cached: with the npm download cache `npm ci` takes 3 to 7 seconds.
- A scheduled run that GitHub drops leaves no proof for that commit, and a release then runs the full CI itself.
