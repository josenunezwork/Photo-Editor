# Isolated Vitest workers

Qualified serial CLI runs use a new worker thread for each normal source test file. Script, browser, lint, provider/security, local-segmentation and the two real build-tool tests remain fresh forked processes. Project groups run sequentially. File isolation is always enabled; no worker reuse or shared mutable test state is admitted.

`npm test` retains its original parallel fork behavior. The optimization requires explicit `--no-file-parallelism`, as used by `npm run test:coverage`. Watch, programmatic callers, alternate configurations, unsupported overrides/runtimes/platforms and changed dependency locks fall back visibly to the original configuration. Filters and reporters remain usable. Darwin Node24/26 are the reviewed runtime families; Linux and other platforms retain forks until qualified. The full ordinary speed comparison was measured on Node26, not Linux CI or default parallel tests.

Use `.process.test.ts` or `.process.test.tsx` for a new source test that requires OS-process semantics: native addons, exit/signals, working-directory changes, process-wide resources, parent-visible environment changes, or build/browser tooling. JavaScript globals, mocks, storage and ordinary environment stubs are isolated in fresh workers. Credential subprocess tests remain in the existing process groups. Do not remove an exception merely because its assertions pass in a thread.

Thread workers preload a native-addon guard before environment setup and run with `--no-addons`. The guard rejects extension loading and direct `process.dlopen`, records caught attempts, and schedules an uncaught error using the original `nextTick`, including late cleanup/teardown. It is a test-contract safeguard, not a sandbox against deliberately hostile code. Optional native `canvas` installation selects forks because jsdom can silently change behavior when it cannot load that addon.

Module-browser tests acquire their server and browser together with `startModuleBrowser` from `src/test/moduleBrowser.ts` and call the returned `close()` in `finally` (or `afterAll` for a suite-owned browser). A rejected launch closes the server, and teardown closes it even if browser closure rejects; `src/test/moduleBrowser.contract.test.ts` rejects direct Chromium launches and imports in browser test files. The helper launches native headless Chromium (`channel: 'chromium'`), preserving each caller's WebGL and memory-inspection arguments. A file whose unchanged oracle fails there must explicitly pass `backend: 'shell'` and record its counterexample in the governing spec; there is no automatic retry or renderer fallback. TSP5 retains `cp11ExistingGraph.parity.browser.test.ts` and `creativePartnerCandidateAdapter.parity.browser.test.ts` on the shell after their float/Gaussian preparation proofs refused on Metal. All assertions and tolerances remain unchanged. This choice affects those module-browser launches in every Vitest command; scheduling stays controlled by the selected runner configuration.

The Playwright-config renderer split is a known, deliberate state: the two CI configs (`playwright.config.ts` and `playwright.agent.config.ts`) use native headless Chromium (`channel: 'chromium'`), while `playwright.agentic.config.ts`, `playwright.shipped-agent-run.config.ts`, `playwright.docs.config.ts`, `playwright.agent-colocation.config.ts`, and `playwright.agent-live.config.ts` retain Playwright's default headless shell. TSP5c documents this split without changing any config's backend.

Run the maintained qualification with each supported Node executable:

```sh
node tests/runner/qualify.mjs
```

It runs restricted temporary Node/DOM fixtures in both pools, checks actual process/thread identities and native JavaScript module caches, and requires negative caught-addon, mocked-nextTick cleanup and environment setup/teardown cases to fail the whole command. Fixtures never enter canonical test discovery and are removed afterward; receipts and complete logs remain in the printed temporary artifact directory. This command does not automatically update the dependency qualification or claim full-suite coverage.

After a dependency/runtime change, review native and optional dependency changes, run qualification on each admitted runtime/platform, prove unchanged full discovery, and run complete ordinary and V8 coverage gates with zero errors and existing coverage floors. Only then update the reviewed lock/runtime qualification. Source edits need no content-hash manifest; new process-sensitive tests must follow the process suffix contract.

The accepted experiment threshold is at least 60 seconds of full serial command wall savings with reduced CPU and all cases present. Report peak RSS as well: `/usr/bin/time -l` maximum RSS is not summed whole-process-tree memory or an energy measurement. Increased RAM matters when deciding whether to qualify additional concurrency.

## Explicit qualified source-worker mode

`npm run test:parallel` reads `qualifiedSourceWorkers` and `qualifiedBrowserForks` from
`dependency-qualification.json`: it runs that many fresh source workers, then the
`independent-browsers` project at its declared fork count, then one fresh process-boundary worker
at a time. Each module-browser server owns a unique optimizer cache under `os.tmpdir()`
(`gimpshop-module-browser-<pid>-*`), removed after Vite closes and swept on startup for dead PIDs. `npm run test:parallel -- --coverage`
can collect the same reports, source coverage, and floors as the canonical coverage command. The
command is additive; existing commands keep their behavior. This mode trades additional memory and
some CPU for elapsed time.

Vitest 3 uses root fork capacity and propagates the required CLI `--file-parallelism` into every project. A project-level `fileParallelism: false` therefore cannot protect an exclusive group. Each non-browser process-boundary file gets its own exact-path project and distinct later `groupOrder`, discovered from the same process patterns and exclusions on the admitted Node runtime. Only the browser group has several eligible forks; scripts, process/native boundaries and the two retained `AutomationPanel` mounts stay exclusive. No `singleFork` or `singleThread` reuse is enabled.

The TSP5 qualification record selected six source workers and three browser forks for its measured
Darwin runtime. Its matched source-worker trials at 4/6/8 took 208.26/190.70/176.06 seconds; six
was the smallest count whose next measured step saved under 15 seconds (14.64 seconds). Those
historical trials retained 1,337 files, 16,824 passed cases, and 33 unchanged skips. The browser
fork count passed three independent complete-cohort repeats. Detailed CPU, memory, matched
controls, and final acceptance receipts are in `.codex/tsp5-source-worker-scaling-and-browser-hardware.md`.
These measurements do not qualify a new runtime, lockfile, or current corpus automatically.

The alternate configuration requires its explicit `--file-parallelism` option and refuses unsupported runtimes, dependency locks, launch options and worker overrides. It also refuses the three source-pin regeneration modes. Use the canonical serial command on an unqualified platform. Filters, output reporters and coverage options remain available; arbitrary concurrency overrides do not.

For positional filters, put an explicit reporter option before the path:

```sh
npm run test:parallel -- --reporter=default src/lib
```

This is a caveat of the inherited CAC parser: a bare positional filter immediately after the alias's kebab-case `--file-parallelism` is consumed as that option's value, and strict admission then refuses it. The explicit reporter option delimits the boolean without changing the parser or admission rules.

NS1 removes the sixteen explicit named-resource exceptions added by TSP5's `2ac596ec`: the two context observers and fourteen further tile-integrity callers return to concurrent source workers. The census had nineteen unique users, but the two pre-existing `AutomationPanel` mounts and the provider-prefix `creativePartnerBrowserTurn.test.ts` retain their existing process boundaries. The qualifier independently checks these retained exceptions and source routing for the released files; canonical serial routing stays unchanged.

`src/test/setup.ts` configures `vitest:<pid>:<VITEST_WORKER_ID>` through `src/lib/platform/resourceScope.ts`. Vitest's common fork/thread bootstrap populates that ID before setup; PID separates processes and worker ID separates fresh threads. The realm-local scope survives `vi.resetModules()`, and all five product-owned ambient lock/channel defaults resolve it at acquisition time. Injected managers and explicit lock names retain their existing contracts. Empty production scope preserves the shipped names byte-for-byte; scope is bootstrap configuration, not live channel rebinding ([ADR 0086](../../docs/adr/0086-namespaced-process-coordination.md)). Review production resource owners and exercised callers when adding tests: a constructor search limited to tests misses these paths, and fake IndexedDB does not replace native locks. Fresh worker isolation, the native-addon guard and group barriers remain; idle replacement threads may still be alive during the process group. This is a scheduling contract, not a claim that worker threads are OS processes.

Qualify concurrent isolation on every admitted Node runtime with:

```sh
node tests/runner/qualify.mjs --two-source-workers
```

The legacy flag and `withTwoSourceWorkerProjects` export retain their names. The count comes only from `dependency-qualification.json`, with no numeric CLI or environment override. Separate Node and jsdom cohorts require the complete declared set of simultaneous fresh peers: every exact peer identity must be observed and every peer must acknowledge full membership before any fixture can finish. Traces prove distinct thread identities and independent native module caches, environments, storage, mocks and timers. Negative probes reduce capacity by one and withhold one peer acknowledgement; both must fail the full handshake. All seven original isolation/native-load scenarios remain. The qualifier also compares default, serial and alternate discovery and routing, and maintains eighteen production-config refusal probes, including the ten historical checks plus maxConcurrency, poolOptions, sequence, NODE_PATH and the four VITEST worker-capacity environment variables. Full discovery, complete ordinary outcomes and complete coverage must also pass before accepting a runtime or dependency change.

The matched original-corpus experiment on Node 26.3.0 saved 100.44 seconds: 265.30 → 164.86 s across all 1079 files / 14290 cases. CPU rose 1.44% and the command's reported maximum RSS rose 22.73%. Production Node 24/26 qualification and full coverage now pass. The final parallel coverage gate took 331.95 s and 603.03 CPU seconds, versus 326.18 s and 402.28 CPU seconds in the earlier serial run. These were not a fresh matched pair; no cause is established and no new coverage speedup is claimed. Keep `npm run test:coverage` as the canonical coverage command. The accepted speed claim is the matched ordinary-suite result above.


## Exact JPEG lock execution exception

The general zero-error/floor qualification rule above remains the default. The
prospective [exact-lock specification](../../.codex/gia-jpeg-runner-qualification.md)
authorizes a named exception only for lock SHA
`079733b20261b4ae4915ef13b60af9a2c7a9f5ecc09ae70dc788430c7196727a`, whose sole
addition is pinned pure-JavaScript `jpeg-js@0.4.4`. Matching clean-main Node24
runs reproduce the existing non-automation UI branch-floor breach in both
runner layouts. The proposal includes raw-report/source hashes.

Execution/isolation qualification may be promoted only after the specification's
complete Darwin Node24/26 fixture, discovery, ordinary and coverage-execution
matrix and matching baseline comparisons. An unaccepted candidate fingerprint
may be used only in an isolated qualification checkout. Coverage acceptance stays
**RED** under its existing thresholds and refusal classifier; the reviewed
record must say so. No test, floor, runtime/platform guard, worker count, process
exception or landing-gate step is waived. This is not a reusable baseline-failure
switch or permission to qualify another dependency tree.

## Landing-gate controllers

`npm run gate` can run several exact-file invocations of the existing qualified configuration.
Each source controller still uses the declared fresh thread pool; each CPU-only process controller
still uses ordered singleton fork projects. The host's cores and memory bound the number of
controllers. Browser-owning files and worker socket-reservation tests retain one ordered
controller. Small hosts and unknown project metadata use one complete invocation.

Controllers disable Vitest's persistent result cache, retain separate JSON reports, and must
prove the exact selected file union with terminal outcomes. Only all successful shard results
establish the aggregate unit scope. Static checks, default browser and artifact readers can
share the CPU phase; browser-unit work follows the default browser and chunk check and can
share the Ask/census phase. A failed overlapped step reruns alone after every peer settles.
See [ADR 0130](../../docs/adr/0130-concurrent-landing-gate.md) and
[the verification playbook](../../docs/agents/verify-baseline.md) for measured qualification.
