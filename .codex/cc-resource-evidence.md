# CC8 — Native resource and fault evidence

Status: targeted browser evidence complete for this packet; final integrated gates belong to CC9. No product code is changed by this lane.

## Source and method

The source baseline is root `08a4bd49a694405fe804730772236f5e5bb122e7`. Work ran in `/private/tmp/cc-resource-evidence`, branch `codex/cc-resource-evidence`, with its own cloned dependencies. Test commits are `e185411d`, `e746daf9`, and `a5452a85`. The last two strengthen native allocation/disposal observations and use the mounted canvas context without accessing a private Compositor field.

`tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts` contains seven scenarios. Every scenario enters through the ordinary editor import, Agent Run goal composer, region gesture/acceptance, correction, and Keep/Cancel controls. Faults wrap existing resource methods only after a normal candidate has been rendered and proved. No production debug API, synthetic session controller, supplied proof, provider call, or fake renderer was introduced.

The local Playwright config is derived from `playwright.agent.config.ts` with only port `4196` and a distinct output directory changed. Its single Chromium worker, zero retries, 120-second case timeout, browser arguments, and feature environment remain canonical. Source was frozen during each run; all worktrees had independent dependencies. These are functional timings under fleet load, **not latency measurements**.

Observed backend: WebGL 2.0 / OpenGL ES 3.0 Chromium; ANGLE Metal Renderer: Apple M5 Pro; vendor Google Inc. (Apple); maximum texture size 16384. The ordinary path exposed `EXT_color_buffer_float` and captured `rgba16f-float32`. The explicit fallback case hid that one capability before `createGL` selected formats and observed actual `rgba8` captures from real WebGL allocations/shaders/readback.

## Results by named scenario

This is evidence across focused runs at the same product baseline, not a claim that one seven-case command or the final integrated gate was run.

| Scenario | Actual evidence | Focused result |
|---|---|---|
| CC-R1 capacity | Imported the canonical asymmetric source pattern at **2000 × 1500**, preserved its source bytes through the real PNG/texture path, showed the initial audition, accepted an actual ring, and proved a regional correction. The original native capture plus all four preservation frames remained **2000 × 1500**, `rgba16f-float32`, **48,000,000 bytes each**. Cancel left document/source/history unchanged. | 1 passed, 10.8s case / 12.8s command |
| CC-R1 refusal | **2001 × 1500** imported normally. The Creative session did not mount, its native-capture recorder saw **zero calls**, and document/source/history stayed unchanged. Ordinary reviewed Agent Run showed an unchecked approval, with no Creative Keep authority. | Passed, 6.6s case |
| CC-R2 lifetime | Six complete initial audition → ring/accept → regional proof → Cancel cycles. Every post-Cancel sample had **4 live textures and 3 live framebuffers**. Texture create/delete totals were 20/16, 29/25, 38/34, 47/43, 56/52, 65/61. Document/source/history were unchanged in every cycle. | Passed, 25.3s case |
| CC-R3 fallback | Capability was hidden before boot; actual native storage was **RGBA8**. Regional Keep created one history command and retained both original source copies. Independent `C + m(R − C)` evaluation observed **79,702 protected**, **12,197 fully selected**, and **261 fractional** pixels; protected byte mismatches were **0**; maximum blend error **0.0019530949634755934**, within **1/255 = 0.00392156862745098**. | Passed, 7.8s case |
| CC-R4 after-copy | The real checked copy returned **true** and its target color texture was present before the injected exception. After rollback, color/mask resource lookup was empty and the observed native color handle was no longer a GL texture. Keep disabled; source/document/history unchanged. | Latest ordinary run passed, 10.8s case |
| CC-R4 after-prepare | Real checked copy, mask upload/readback, witness capture, and first installed-witness validation completed before the second validation injected failure. Both native color and mask handles were observed; both were destroyed after cleanup, even independently of resource-map absence. Keep disabled; source/document/history unchanged. | Latest ordinary run passed, 6.2s case |
| CC-R5 source fence | After a proven regional preview, real Select All created exactly **one manual selection history command**. The session became stale, Keep disabled, the correction keyboard attempt added no command, and an observational wrapper saw **zero `commitDocumentChange` entries**. The external selection and original source pixels survived. | Latest ordinary run passed, 7.4s case |

The refusal/lifetime/fallback command passed 3/3 in 42.7s. The final ordinary after-copy/after-prepare/source-fence command at `a5452a85` passed 3/3 in 26.6s. The earlier 3 MP initial-only scenario was strengthened before its final recorded capacity result; its initial-only pass is not substituted for regional proof.

## Instrumentation and limits

- The full-size recorder stores **metadata only**: dimensions, storage, original source-layer correlation, and carrier byte length. It does not clone or retain the 3 MP proof pixels. The four-frame result establishes that the mounted proof consumed native full-size frames; independent pixel-equation evidence is supplied by the compact float/RGBA8 fixtures, not inferred solely from metadata.
- The 3 MP fixture is the existing CC2 asymmetric pattern replicated by nearest neighbor and imported as PNG. It establishes capacity and mechanics; it is not a portrait, aesthetic evaluation, arbitrary HDR graph, or every mask topology.
- The allocation envelope for this float source is 471,000,000 proof/scratch bytes plus 12,000,000 source bytes and 33,554,432 retained allowance = **516,554,432**, within 536,870,912. This is the declared admission calculation, **not measured process RSS or GPU usage**. No downsampled proof is used.
- GL lifecycle recording passes through original `createTexture`, `deleteTexture`, `createFramebuffer`, and `deleteFramebuffer` calls. It counts live driver objects; it does not claim byte-accurate VRAM or JavaScript heap accounting. Boot wrappers are confined to each fresh Playwright context.
- Fault recording additionally retains the already-created native color/mask handles, records the checked-copy result and immediate residency, and checks `gl.isTexture(handle)` after cleanup. It allocates no replacement texture and does not substitute witness values. Method wrappers restore in `finally`.
- RGBA8 linear source storage quantizes the input PNG during import. That case deliberately compares edits against the **actual imported source**, not an impossible exact sRGB input-byte round trip. The preservation promise applies to its actual native reference frame.
- CC-R5 exercises the mounted stale-source workflow. Since Keep disables before the subsequent correction attempt, it does **not** independently exercise a stale source inside the final publication gate. Native resource faults exercise later publication preparation separately; root's causal kernel callback regressions supply their own, distinct gate evidence.

## Mutation sensitivity

Mutations ran only in `/private/tmp/cc-source-mutant`, with cloned dependencies. Each changed exactly one production line, ran the named case, and restored the file before the next mutation. Neither mutant is present in either branch's committed product code.

### Source-revision comparison: survived under independent fences

At test baseline `e185411d`, removed only `|| live.document.revision !== source.revision` from `createCreativeSessionCanvasHostV1`'s `sourceCurrent` in `src/ui/canvas/agent/creativeSessionCanvasHost.ts`.

CC-R5 still passed: baseline 10.7s case / 12.2s command, mutant 11.1s / 14.7s. Both recorded zero publication entries, preserved source pixels and external selection, one manual history command, and stale phase. Document identity, history identity, model evidence, resource witnesses, and event invalidation remained in place. This is a **surviving redundant mutation for this mounted workflow**, not a claimed red publication test. No additional fence was disabled to manufacture a failure.

- Original/restored SHA-256: `0bb95c221b0f39a943ea4a5ac7d1029ae7edf5fdcc5527e3af9fad7c54deab9b`
- Mutant SHA-256: `b2b04bc86dcfad58d8644d750a19c759fe05a235f60393607b1ec8618f6dab8d`

### Native mask destruction: killed by the driver assertion

At test baseline `e746daf9`, removed only `resource.mask?.destroy()` from `ResourceManager.dispose`, leaving its resource-map deletion intact. CC-R4 after-prepare failed at the native driver assertion: **expected 0 live observed handles, received 1**. Its JSON simultaneously showed successful checked allocation, two observed native handles, absent resource-map entries, unchanged source/history, and disabled Keep. The surviving handle was the omitted mask destruction; a map-only cleanup assertion would have missed it.

The mutant case took 10.1s. The restored ordinary final case passed in 6.2s. No performance inference is made from those development-run timings.

- Original/restored SHA-256: `ad424724b770d7f3dcb3af34e3b2f6044e9094900830392527500d142b4646dd`
- Mutant SHA-256: `02d03abf286feebfed17df491e3f411652eb083c0403523261cf26592a6e0f4e`

## Commands and artifacts

Executed targeted commands include:

```sh
npx eslint tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --list
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --grep 'CC-R1 capacity'
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --grep 'CC-R1 refusal|CC-R2|CC-R3'
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --grep 'CC-R4|CC-R5'
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --grep 'CC-R5'
npx playwright test --config playwright.cc-resource.local.config.ts tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts --grep 'CC-R4 atomic failure: after-prepare'
npx tsc --project tsconfig.scripts.json --noEmit
```

Scoped lint passes and discovery collects all seven cases. The last scripts typecheck contains **no diagnostics in this packet**; the product baseline still reports the separately owned `creativeSessionCoordinator.ts:75` missing `proofKind` field. Its integration fix and global typing are root responsibilities; this packet does not claim a whole-project typecheck pass.

Artifacts under `/private/tmp/cc-execution/`:

- `cc-resource-cap-proof-08a4bd49/` and `cc-resource-cap-proof.log`: 3 MP native metadata and result.
- `cc-resource-second-08a4bd49/` and `cc-resource-second-run.log`: above-cap refusal, six-cycle GL counts, actual RGBA8 oracle/backend.
- `cc-resource-restored-final-a5452a85/` and `cc-resource-restored-final.log`: final ordinary resource-fault/source-fence JSON and result.
- `cc-resource-source-baseline-08a4bd49/`, `cc-resource-source-mutant-e185411d/`, their logs, and `cc-source-mutant-hashes.json`: surviving one-line revision comparison mutation.
- `cc-resource-mask-mutant-e746daf9/`, `cc-resource-mask-mutant.log`, and `cc-mask-disposal-mutant-hashes.json`: native mask-leak red assertion, trace, actual handle count, restoration hashes.
- `cc-resource-first-run.log`, `cc-resource-08a4bd49/`, and `cc-resource-fence-baseline-08a4bd49/`: preserved earlier development failures. These exposed test mistakes in calling a consent-copy function, assuming RGBA8 source-byte round-trip, and counting the manual Select All history command as zero; they were corrected without changing production behavior.
- `cc-resource-typecheck.log`: last scoped scripts typing diagnostics.

An independent leaf review identified three meaningful evidence gaps: nonexistent phase waiting, an unchecked failed-copy result, and resource-map-only cleanup. All were fixed, reviewed again, and exercised by the final ordinary cases and mask-leak mutant.

No full test suite, build, bundle audit, shipped artifact test, live provider call, user pilot, or quiet performance benchmark was run by this lane. Those independent release obligations remain with CC9.
