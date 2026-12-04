# Pre-mortem (before implementation or benchmark)

Task: retain the Review body opening improvement while eliminating excess scrolling reads. Baseline: origin/main 3ab5865a9; parked implementation e10374a6d, receipts through 997775784. The worktree was clean at entry. Main, including the Undo All fixture repair, is merged before changes.

1. Existing photos change: cannot happen through the planned UI lifetime/cache change because pixel operations, candidate bytes, publication and export algorithms remain untouched. Caught by exact real 43-photo Keep/Undo/export parity and zero-write scrolling assertions.
2. Offline proof misses the changed step: caught by tests calling ResultCardShell visibility/resize transitions and the actual Review candidate loader, followed by the existing persisted production 300/1,000-row replay. No planner step is changed; engine replay cases do not exercise this UI.
3. A guard disables ordinary work: caught by visible comparison completion, focus and offscreen Keep tests; no engine guard is added. The 52 engine cases are not a meaningful denominator for UI visibility.
4. Neighbour pixels change: cannot happen because this change introduces no pixel-writing operation. Existing publication tests and full real-photo Undo hashes catch accidental authority changes; no native image algorithm is edited.
5. Bundled ideas hide regressions: isolate the layout/lifetime cause first, test one bounded mechanism, and retain separate checkpoints for any further mechanism. Do not claim an unmeasured component gain.
6. Predicted number becomes a gate: caught by identical-input paired production runs against main and parked Review. Gates are reads <= paired main, every scroll p95 <=25 ms, opening median <= parked implementation. No predicted speedup is a pass bar.
7. Model judge fails: cannot happen because no model judge or provider call is required for a UI lifetime change. Pixel/hash and browser measurements are deterministic checks of the affected path.
8. Noise is called a win: caught by alternating paired runs at both desktop sizes, raw per-run frame intervals and read keys, and reporting every miss. A boundary miss is not rounded into a pass.
9. Added latency/size: no provider seconds or worker packing added. Caught by opening measurements and production build/chunk evaluation before READY; headroom is reported from actual output, not guessed.
10. Lost report: caught by verdict-first final handoff plus committed numeric/text receipts and explicit SHAs.
11. Held-out leakage: cannot happen through the harness if it uses only the named prior saved browser profile/job. No photo-root listing/glob/walk is allowed; new scripts reject holdout/heldout paths. No discovery in engine-baselines or fixture directories.
12. Vacuous guard: caught by explicit counters for visibility transitions, candidate reads, preparation calls, and body mounts in the changed path. A zero invocation is not accepted as coverage.
13. Oversized lane: deliver the single Review scrolling lifetime fix, its scoped checks and production evidence within the timebox; report any failed gate rather than widening the feature.

Additional failures: (a) caching stale comparisons after retry/job change, caught by identity invalidation and job lifetime tests; (b) unbounded decoded memory, caught by bounded retention tests; (c) collapsing/re-expanding a card churns intersections, caught by stable placeholder height/width tests and raw production read ordinals; (d) hysteresis destroys focus or delays Keep, caught by focus/operation-pinning tests; (e) async read completes after unmount, caught by the existing stale-read test; (f) a warm-cache-only benchmark hides first opening, caught by cold and warm opening records; (g) browser scheduling noise, caught by paired arms and reporting raw p95 without rounding.

No paid run is planned. Typecheck, typecheck:scripts, Review tests, catalogue digest, runtime/worker policy suites, production build/chunk check and browser replay are the required checks. Test/build/browser commands use the shared slot limiter. Main and sibling worktrees are read-only. Photo-derived artifacts stay in ignored .tmp, never committed.
