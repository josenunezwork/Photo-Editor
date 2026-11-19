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
  array allocations, reusable internal scratch pools (`scratchU8`/`scratchI32`, charged at high-water
  alongside live bytes), and `fill`/`set`/`subarray` copies are charged against an input-proportional
  memory cap (ceiling 64 MiB up to 4 MP, 96 MiB above 4 MP), external wall-clock deadlines terminate
  runaway runs, and every reply envelope and output buffer is validated against the capability's
  declared shape, region bound (`<= 0.25` for `exclusion-mask`, `<= 0.80` for `subject-mask`),
  measurement range, or verdict table before reaching the caller. `capability-std-v2` adds optional
  caller-reusable `out` buffers (refusing protected inputs and unsafe aliasing), `boxFilter`,
  `rgbToLuma`, `thresholdAbove`/`thresholdBelow`, `notMask`/`andMask`/`orMask`, `iouMasks`, and
  `alignPatchSad`, while keeping `capability-std-v1` definitions and digests supported.
- **No cross-run state.** Browser runs default to one fresh `Blob` Worker per photo inside an
  opaque-origin iframe. Node runs execute every photo inside a brand-new zero-outer-object `node:vm`
  context with an isolated microtask queue (`microtaskMode: 'afterEvaluate'`), and kill and respawn
  the child process on any stray output, timeout, error, or capability change.

## Defence layers

1. **Contract validation (`capabilityProtocol.ts`)** — Parses untrusted capability definitions
   fail-closed against hard ceilings on code size, memory, fuel, deadline, output bounds, and
   self-tests; maps every runtime/sandbox failure to a closed set of fixed codes and plain-English
   sentences (`CapabilitySandboxError`) while confining stderr, V8 messages, and exit details to
   `localDebugDetail`; and validates single-`ArrayBuffer` binary reply frames before decoding.
2. **Hygienic AST compiler (`capabilityCompiler.ts`)** — Lexes printable ASCII only, parses into a
   closed subset (`capability-js-v1`) with strict lexical scope and receiver-kind property
   allow-lists, enforces `MAX_CAPABILITY_AST_DEPTH = 64` across blocks, expressions, operator
   chains, postfix chains, and emission (while parsing and emitting `else if` chains iteratively as
   one nesting level up to `MAX_CAPABILITY_ELSE_IF_CHAIN = 256` branches, wrapping any unexpected
   throw or `RangeError` as `CapabilityCompileError`), builds the static top-level call graph
   iteratively and rejects any direct or mutual recursion cycle, alpha-renames all user bindings to
   `u_<n>`, injects `_cap_step()` fuel checks and `_cap_idx(...)` unsigned index guards, and
   re-emits parenthesised canonical JS.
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
   `MessagePort`, packs every reply into a single length-prefixed transferred `ArrayBuffer` whose
   type and byte length are checked by the host page BEFORE UTF-8 decoding or JSON parsing, uses
   random per-run message ids, and removes the iframe on any timeout or error.
5. **CLI child-process isolation (`scripts/catalogue/capabilityNodeSandbox.ts`)** — Detects whether
   the target Node binary enforces network permissions natively (`--allow-net` / `--no-allow-net`,
   present on Node 26 and absent on Node 24.20) and spawns a Node child with `--permission` (zero
   granted permissions, plus `--no-allow-net` when supported),
   `--disallow-code-generation-from-strings`, `--max-old-space-size`, an empty environment (`env: {}`
   plus `process.env` scrubbing), and a fresh empty temporary working directory removed on exit.
   Before any capability code is loaded, the child outer realm poisons raw `Pipe`/`TTY`/`UDP` wrap
   prototypes (`bind`, `listen`, `connect`, `open`, `fchmod`, `send`, `constructor`), replaces
   `process.stdin`/`stdout`/`stderr` with null-prototype handle-free stubs (keeping only a narrow
   closure-private framing pipe and stderr writer), clears `console` stream refs, poisons all
   `globalThis` Node builtin lazy getters, `process.kill`/`_kill`/`chdir`/`binding`/`dlopen`/
   `getBuiltinModule`/`_linkedBinding`/`report`/`_getActiveHandles`/`execve`/`loadEnvFile`/
   `openStdin`/`_rawDebug`, `node:module` loaders, `WebAssembly`, `node:sqlite`, and outer network
   modules/globals. When running on a Node version without native network permission enforcement,
   the session receipt and host warning log state plainly that native network restriction is absent
   and rely on the bootstrap handle/module lockdown. Frames cross raw stdio pipes with random 48-bit
   ids, a capped parent stdout read buffer, and immediate child termination (`SIGKILL`) on any stray
   stdout/stderr byte, trailing frame bytes, timeout, or error. Reusing one child per capability
   session is the default on CLI (spawning a fresh child per photo measured +74–76 ms/photo on Node
   26 and +38–41 ms/photo on Node 24.20 across 121 shop photos, exceeding the ~40 ms/photo ceiling);
   `freshWorkerPerRun: true` remains available for one-shot runs.

## Accepted residual risks (as measured)

- **Node 24.20 `--permission` does not restrict networking natively.** Checked via
  `node --help | grep -i permission` and `process.allowedNodeEnvironmentFlags.has('--allow-net')` on
  Node 24.20.0: there is no `--allow-net` / `--no-allow-net` flag on Node 24.20 (unlike Node 26.12.1,
  where `--permission --no-allow-net` denies TCP, UDP, DNS, and Unix-socket `Pipe` binds natively
  with `ERR_ACCESS_DENIED`). On Node 24.20, before any capability code loads, the child bootstrap
  poisons `Pipe`/`TTY`/`UDP` wrap prototypes, replaces `process.stdin`/`stdout`/`stderr` with
  null-prototype stubs without `_handle` or `Socket` constructors, strips `console._stdout`/`_stderr`,
  poisons all `globalThis` builtin getters and `node:net`/`dgram`/`tls`/`http`/`https`/`http2`/`dns`
  exports and prototypes, and locks down `node:module` and `process._getActiveHandles`; raw-code
  tests verify `Pipe` `bind`/`listen`/`connect`, TCP `Socket.connect`, and UDP `send` all fail with
  no Unix socket file created and zero connections received on both Node 24.20 and Node 26.12. The
  residual risk on Node 24.20 is therefore defence-in-depth only: if an attacker achieved BOTH a
  `node:vm` context escape AND a V8/JS-level bypass of the frozen outer-realm lockdown on Node 24.20,
  Node's C++ layer would not block a raw socket syscall natively. Node 26+ enforces the network denial
  in Node's permission layer as well.
- **CPU burn up to the wall-clock deadline.** A capability can consume one CPU core up to its
  configured deadline (hard ceilings: 1 s per photo run, 4 s for the `reduceSet` step) before the
  parent removes the browser iframe or sends `SIGKILL` to the Node child.
- **No hard JS heap cap in the browser Worker beyond accounted allocation.** Typed-array
  allocations and internal scratch pools through `std` are accounted against the input-proportional
  cap (64 MiB ceiling up to 4 MP, 96 MiB above 4 MP), and the compiler forbids object/array/string
  literals and `new`, but the browser provides no per-Worker V8 heap limit equivalent to Node's
  `--max-old-space-size` if untrusted code bypassed the compiler.
- **Run duration is visible to the parent.** The host measures elapsed wall-clock time (`elapsedMs`)
  around each call; timing of the capability's own execution is not hidden from the parent
  coordinator.
- **Pre-author held-out hashing and near-duplicate screening timing.** `authorCapability` hashes
  held-out photos and runs the 96 × 96 grayscale near-duplicate screen before issuing the first
  author request so disjointness and distinct-held-out gates refuse bad splits before any model
  call. An observer who knows the exact start time of the authoring call can infer coarse held-out
  pixel volume from the delay before the first callback even though author request payloads contain
  zero held-out identifiers, digests, pixels, or scores. This timing side-channel is accepted as
  out of scope.
- **Grayscale near-duplicate screen does not match mirrors or RGB colour inversions.** The
  near-duplicate screen and similarity-family clustering use 96 × 96 Rec.601 grayscale Pearson
  correlation (`>= 0.90`). This flags resizes, JPEG re-encodes, and mild tone shifts, while
  horizontal/vertical mirrors and RGB colour inversions produce low or negative pixel correlations
  and are counted as distinct. Exact byte-for-byte duplicates within samples, within held-out, or
  across splits are always refused by SHA-256 content digest before any author call.

## CLI file boundary (`scripts/capability-author.ts`)

- **Command-line inputs (`--candidates`, `--task`)** are chosen explicitly by the caller and may
  live anywhere on disk.
- **Referenced files** named from inside `--task` (such as `referenceMaskPng`) and all input photos
  must resolve, after following links, strictly inside `--photos`.
- **Output proof (`--out`)**: the script creates no directories at all. The parent directory of
  `--out` must already exist as a real directory (not a symbolic link) outside `--photos`, and the
  proof file itself is created exclusively (`O_CREAT | O_EXCL | O_NOFOLLOW`).
