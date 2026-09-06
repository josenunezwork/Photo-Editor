# Isolated serial Vitest workers

Qualified serial CLI runs use a new worker thread for each normal source test file. Script, browser, lint, provider/security, local-segmentation and the two real build-tool tests remain fresh forked processes. Project groups run sequentially. File isolation is always enabled; no worker reuse or shared mutable test state is admitted.

`npm test` retains its original parallel fork behavior. The optimization requires explicit `--no-file-parallelism`, as used by `npm run test:coverage`. Watch, programmatic callers, alternate configurations, unsupported overrides/runtimes/platforms and changed dependency locks fall back visibly to the original configuration. Filters and reporters remain usable. Darwin Node24/26 are the reviewed runtime families; Linux and other platforms retain forks until qualified. The full ordinary speed comparison was measured on Node26, not Linux CI or default parallel tests.

Use `.process.test.ts` or `.process.test.tsx` for a new source test that requires OS-process semantics: native addons, exit/signals, working-directory changes, process-wide resources, parent-visible environment changes, or build/browser tooling. JavaScript globals, mocks, storage and ordinary environment stubs are isolated in fresh workers. Credential subprocess tests remain in the existing process groups. Do not remove an exception merely because its assertions pass in a thread.

Thread workers preload a native-addon guard before environment setup and run with `--no-addons`. The guard rejects extension loading and direct `process.dlopen`, records caught attempts, and schedules an uncaught error using the original `nextTick`, including late cleanup/teardown. It is a test-contract safeguard, not a sandbox against deliberately hostile code. Optional native `canvas` installation selects forks because jsdom can silently change behavior when it cannot load that addon.

Run the maintained qualification with each supported Node executable:

```sh
node tests/runner/qualify.mjs
```

It runs restricted temporary Node/DOM fixtures in both pools, checks actual process/thread identities and native JavaScript module caches, and requires negative caught-addon, mocked-nextTick cleanup and environment setup/teardown cases to fail the whole command. Fixtures never enter canonical test discovery and are removed afterward; receipts and complete logs remain in the printed temporary artifact directory. This command does not automatically update the dependency qualification or claim full-suite coverage.

After a dependency/runtime change, review native and optional dependency changes, run qualification on each admitted runtime/platform, prove unchanged full discovery, and run complete ordinary and V8 coverage gates with zero errors and existing coverage floors. Only then update the reviewed lock/runtime qualification. Source edits need no content-hash manifest; new process-sensitive tests must follow the process suffix contract.

The accepted experiment threshold is at least 60 seconds of full serial command wall savings with reduced CPU and all cases present. Report peak RSS as well: `/usr/bin/time -l` maximum RSS is not summed whole-process-tree memory or an energy measurement. Increased RAM matters when deciding whether to qualify additional concurrency.
