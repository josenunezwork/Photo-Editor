/**
 * CI reporter selection for the unit runner.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * On the CI runner (2 cores, Node 24, vitest 3.2.7) the coverage job
 * `vitest run --coverage --no-file-parallelism` finished with every test green
 * — 1504 files, 19028 tests, 3934 s — and still exited 1, on a single
 * "Unhandled Error":
 *
 *     [vitest-worker]: Timeout calling "onTaskUpdate"
 *
 * That message is thrown by the worker side of vitest's birpc channel, in
 * `node_modules/vitest/dist/chunks/rpc.-pEldfrD.js:46-53` (`onTimeoutError`),
 * armed by the vendored birpc in
 * `node_modules/vitest/dist/chunks/index.B521nVV-.js:3`:
 *
 *     const DEFAULT_TIMEOUT = 6e4;
 *
 * and used at `index.B521nVV-.js:55-67` (`setTimeout(... , timeout)` per call).
 * Neither `createForksRpcOptions` nor `createThreadsRpcOptions`
 * (`node_modules/vitest/dist/chunks/utils.CAioKnHs.js:9` and `:25`) passes a
 * `timeout`, and `createRuntimeRpc` (`rpc.-pEldfrD.js:37`) only spreads those
 * options, so the 60 s ceiling is a hard-coded constant: vitest 3.2.7 exposes
 * NO config or env knob that raises it. The only lever available to a config
 * file is to make the main thread less busy while a worker call is in flight.
 *
 * Every worker-side `onTaskUpdate` lands on the main thread at
 * `cli-api.DVe0nWUx.js:5214` -> `TestRun.updated` (`:8876-8884`), which awaits
 * `state.updateTasks`, a `reportEvent` per event, and then
 * `report("onTaskUpdate", ...)` across every configured reporter — all on the
 * single main thread, for all 19028 tests. The default reporter additionally
 * formats and prints a module line per file through `BaseReporter`. The dot
 * reporter overrides `printTestModule()` to a no-op
 * (`index.VByaPkjc.js:1200-1201`) and, on a non-TTY, writes one character per
 * finished test (`:1228-1231`), which is the cheapest per-update main-thread
 * path vitest ships.
 *
 * ── WHAT THE PIN ACHIEVED, AND WHAT STILL GUARDS THE JOB ────────────────────
 *
 * Measured on CI (runs 35158990221 and 35164234638): with this reporter pin, one coverage run passed
 * and one failed; without it, two of two failed. The stall is on the main
 * thread DURING the run — the coverage report itself took 2 s after the summary
 * — so a cheaper per-update path reduces the odds of losing an acknowledgement
 * but cannot remove them while the ceiling is a constant. The mitigation that
 * makes the job honest is `scripts/ci-unit-gate.ts`, which CI runs as
 * `test:coverage:ci`: it accepts a non-zero exit ONLY when vitest's JSON report
 * shows every collected file passed, no coverage threshold was breached, and
 * the single unhandled error is exactly the lost `onTaskUpdate` acknowledgement
 * — and it says so with a `::warning::`. Anything else keeps the failure.
 *
 * ── WHY 'github-actions' IS ADDED EXPLICITLY ────────────────────────────────
 *
 * vitest appends the GitHub annotations reporter only when the user set none:
 * `coverage.DfSpMS-b.js:3852-3855` guards it with `if
 * (!resolved.reporters.length)`. Declaring `reporters` here would therefore
 * silently DROP today's failure annotations, so this adds it back whenever the
 * job really is GitHub Actions. Both names are real entries of vitest's
 * `ReportersMap` (`index.VByaPkjc.js:2169-2181`), which the covering test
 * asserts against the installed package rather than against this comment.
 *
 * Outside CI this returns `undefined` and the config omits `reporters`
 * entirely, so local runs keep vitest's default reporter untouched.
 */
export function resolveCiReporters(
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] | undefined {
  if (!env.CI) return undefined;
  return env.GITHUB_ACTIONS === 'true' ? ['dot', 'github-actions'] : ['dot'];
}
