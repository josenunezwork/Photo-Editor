# Project Capability Sandbox (`project-capability-v1`)

This directory implements the closed contract, static compiler, frozen numeric standard library, and
dual browser/CLI sandboxes for model-authored image capabilities (masks, measurements, verdicts,
and set summaries).

## What the sandbox guarantees

- **No ambient authority.** Capability code receives only the input photo/set raster bytes, a fresh
  frozen `std` table, and an optional set summary. It has no access to the DOM, IndexedDB,
  CacheStorage, `localStorage`, OPFS, cookies, credentials, network, filesystem, environment
  variables, or sibling processes.
- **Deterministic, pure execution.** Wall-clock timers, `Math.random`, `performance`, `crypto`,
  and `Math.hypot` are excluded. Identical inputs produce byte-identical outputs across Chromium and
  Node.
- **Bounded work and validated output.** Every loop body and function entry consumes fuel, typed
  array allocations and `fill`/`set`/`subarray` copies are charged against an input-proportional
  memory cap (ceiling 64 MiB), external wall-clock deadlines terminate runaway runs, and every reply
  envelope and output buffer is validated against the capability's declared shape, region bound,
  measurement range, or verdict table before reaching the caller.
- **No cross-run state.** Browser runs default to one fresh `Blob` Worker per photo inside an
  opaque-origin iframe. Node runs execute every photo inside a brand-new zero-outer-object `node:vm`
  context with an isolated microtask queue (`microtaskMode: 'afterEvaluate'`), and kill and respawn
  the child process on any stray output, timeout, error, or capability change.

## Defence layers

1. **Contract validation (`capabilityProtocol.ts`)** — Parses untrusted capability definitions
   fail-closed against hard ceilings on code size, memory, fuel, deadline, output bounds, and
   self-tests.
2. **Hygienic AST compiler (`capabilityCompiler.ts`)** — Lexes printable ASCII only, parses into a
   closed subset (`capability-js-v1`) with strict lexical scope and receiver-kind property
   allow-lists, enforces `MAX_CAPABILITY_AST_DEPTH = 64` across blocks, expressions, operator
   chains, postfix chains, and emission (wrapping any unexpected throw or `RangeError` as
   `CapabilityCompileError`), alpha-renames all user bindings to `u_<n>`, injects `_cap_step()`
   fuel checks and `_cap_idx(...)` unsigned index guards, and re-emits parenthesised canonical JS.
3. **Realm lockdown (`capabilityWorkerSource.ts`, `capabilityStd.ts`)** — Isolates compiled code
   in a sibling closure (`_capFactory`) with zero runtime bindings in lexical scope, strips
   `%TypedArray%.prototype` to `length`, `byteLength`, and fuel-charged `fill`/`set`/`subarray`,
   poisons ambient globals and `Function`/iterator/error constructors, freezes reachable
   intrinsics, and constructs fresh frozen `std` closures per run.
4. **Browser host isolation (`capabilityBrowserSandbox.ts`)** — Runs dedicated `Blob` Workers
   inside a hidden `<iframe sandbox="allow-scripts" srcdoc="...">` (without `allow-same-origin`),
   giving an opaque `null` origin isolated from app storage and governed by an inner `<meta>` CSP
   (`default-src 'none'; connect-src 'none'; worker-src blob:; script-src 'sha256-...'`). The
   pinned bridge script exits immediately unless `self.origin === 'null'` and it is a non-top
   frame, accepts only a single `init` message where `ev.source === window.parent` with a private
   `MessagePort`, uses random per-run message ids, and removes the iframe on any timeout or error.
5. **CLI child-process isolation (`scripts/catalogue/capabilityNodeSandbox.ts`)** — Spawns a Node
   child with `--permission` (zero granted permissions), `--disallow-code-generation-from-strings`,
   `--max-old-space-size`, an empty environment (`env: {}` plus `process.env` scrubbing), and a
   fresh empty temporary working directory removed on exit. Before any capability code is loaded,
   the child outer realm poisons `process.kill`, `process.chdir`, `process.binding`,
   `process.dlopen`, `process.getBuiltinModule`, `process._linkedBinding`, `process.report`,
   `globalThis.require`, `node:module` loaders, `WebAssembly`, `node:sqlite`, and outer network
   modules/globals. Frames cross raw stdio pipes with random 48-bit ids, a capped parent stdout
   read buffer, and immediate child termination (`SIGKILL`) on any stray stdout/stderr byte,
   trailing frame bytes, timeout, or error. Reusing one child per capability session is the default
   on CLI (spawning a fresh child per photo measured +74–76 ms/photo on Node 26 and +38–41 ms/photo
   on Node 24.20 across 121 shop photos, exceeding the ~40 ms/photo ceiling); `freshWorkerPerRun: true`
   remains available for one-shot runs.

## Accepted residual risks (as measured)

- **Node 24.20 `--permission` does not restrict networking.** Checked via
  `node --help | grep -i permission` on Node 24.20.0: the available flags are `--permission`,
  `--permission-audit`, `--allow-addons`, `--allow-child-process`, `--allow-fs-read`,
  `--allow-fs-write`, `--allow-inspector`, `--allow-wasi`, and `--allow-worker` — there is no
  network permission flag on Node 24.20. TCP, DNS, and UDP are therefore reachable from the child's
  outer realm if an attacker first escaped the `vm` context and bypassed the poisoned outer globals
  and modules. Defence on Node 24.20 relies on the compiler, the zero-outer-object `node:vm`
  context, and the outer-realm poisoning applied before loading capability code. Node 26 adds
  `--allow-net` and blocks network access natively under `--permission`.
- **CPU burn up to the wall-clock deadline.** A capability can consume one CPU core up to its
  configured deadline (hard ceilings: 1 s per photo run, 4 s for the `reduceSet` step) before the
  parent removes the browser iframe or sends `SIGKILL` to the Node child.
- **No hard JS heap cap in the browser Worker beyond accounted allocation.** Typed-array
  allocations through `std` are accounted against the input-proportional cap (64 MiB ceiling), and
  the compiler forbids object/array/string literals and `new`, but the browser provides no
  per-Worker V8 heap limit equivalent to Node's `--max-old-space-size` if untrusted code bypassed
  the compiler.
- **Run duration is visible to the parent.** The host measures elapsed wall-clock time (`elapsedMs`)
  around each call; timing of the capability's own execution is not hidden from the parent
  coordinator.
