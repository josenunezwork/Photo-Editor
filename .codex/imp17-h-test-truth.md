# IMP17 Lane H — test truth (sweep B6; floors deferred to owner's measured run)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B6.

## Owned surface
`vitest.config.ts` (coverage block only), a new `src/engine/blendReference.ts` (+ test),
`src/engine/shaders/blendModes` parity-canary test file(s). Nothing else.

## Work items (re-verify anchors first)
1. **Coverage visibility**: add `src/engine/**`, `src/tools/**`, `src/app/**` to
   `coverage.include` using the split-gate pattern the config already uses. ~16.2k LOC
   including Compositor (2,337 LOC vs 234 test lines) is invisible to the ratchet today —
   honest framing: unmeasured, not unguarded (17 engine unit files + real-WebGL canaries
   exist). **Numeric floors are NOT set this round** (verification waived — no coverage run):
   add the include patterns and leave threshold entries commented with a
   `TODO(owner): set measured floors after the next coverage run` marker. Do not invent
   numbers; do not lower any existing threshold.
2. **Blend parity groundwork**: promote the CPU blend-mode reference implementations out of
   `blendModes.test.ts` (which currently asserts arithmetic it computes itself) into an
   exported `blendReference.ts`; write a GPU↔CPU parity canary for the four unambiguous modes
   (multiply/screen/darken/lighten) with an explicit epsilon design (document the epsilon
   rationale in the test header — the epsilon design IS the work). Tests ship written, unrun.
   Do not attempt all ~40 modes.

## DEVIATIONS

Anchor re-verification against the current tree (post-IMP16), 2026-08-05.

**Brief §B6 findings that still hold**
- `vitest.config.ts` `coverage.include` listed only `src/lib/**`, `src/lib/hosted/**`,
  `src/state/**`, `src/engine/ops/registry.ts`, `src/engine/ops/presets.ts`, `src/model/**`,
  `src/ui/**`. `src/engine/**`, `src/tools/**` and `src/app/**` were entirely uninstrumented.
- The split-gate pattern is real and reusable: two glob threshold entries
  (`{src/lib/**,src/state/**,src/model/**,src/engine/ops/{registry,presets}.ts}` and `src/ui/**`),
  no global threshold, so an unmatched include is reported but ungated.
- `blendModes.test.ts` did assert arithmetic it computed itself, in three places:
  a local `colorEraseReference` + `clamp01`, inline Merge/Split/Anti-erase alpha algebra, and a
  locally redefined `lumY` for the Luma modes. None of them touched shipped code.
- 40 Default-family blend modes ship (`BLEND_MODES` pins 61 total = 40 default + 21 legacy) and
  exactly one has a real pixel proof: `tests/e2e/color-erase.editor-canary.spec.ts`. The other
  e2e specs that mention "blend" (`editor-canary`, `responsive-canary`, `agent-run.browser`)
  drive the dropdown, not pixels.

**Drift recorded**
1. **LOC figures are stale.** The brief's "~16.2k LOC" for engine+tools+app is now **18,239**
   non-test lines (engine 11,464 · tools 2,763 · app 4,012) — IMP16 landed brush, quad-transform
   and path code after the sweep.
2. **Compositor test-line figure is stale.** The brief cites "2,337 LOC vs 234 test lines".
   `Compositor.ts` is now **2,379** lines and its dedicated tests total **458** lines across three
   files (`agentTextResource` 43, `gpuState` 191, `layerQuad` 224); IMP16's `Compositor.layerQuad.test.ts`
   landed after the sweep. The ratio is better than the brief implies, but still ~5:1.
3. **Engine unit-file count is stale.** "17 engine unit files" → **19** today.
4. **"Real-WebGL canaries" needs qualifying.** Inside `src/`, every GL-facing unit test drives a
   *mock* `WebGL2RenderingContext` (`Compositor.gpuState`, `gl/framebuffer`, `gl/fboPool`,
   `ResourceManager`, …). The only real-WebGL execution is Playwright. `npm install` ships no
   headless-GL package and `vitest` runs `environment: 'node'`, so a GPU assertion cannot execute
   in the unit suite at all today — see deviation 6.
5. **Owned-surface path does not exist.** The lane spec names
   `src/engine/shaders/blendModes` for the canary; the shipped shader module is
   `src/engine/shaders/blend.ts` (`blendModeGLSL`). The canary landed as
   `src/engine/shaders/blend.parity.test.ts`.
6. **The parity canary is split in two halves, by necessity.** With no WebGL in the Node/jsdom
   test environments, a pure GPU test would be permanently dormant. The file therefore ships
   (a) source-pin + epsilon-model assertions that run in the ordinary unit suite — they pin the
   four `apply_f` branch bodies, the blend-space wiring and the CLIP_TO_BACKDROP composite
   against the CPU reference's documented formulas, and squeeze `PARITY_EPSILON` from both sides
   — and (b) the real pixel comparison behind `describe.skipIf(no WebGL2 + EXT_color_buffer_float)`,
   with `BLEND_PARITY_CASES` / `PARITY_EPSILON` / `runBlendParity` exported so a browser-side
   runner can drive the identical table without duplicating it.
7. **One edit outside the listed owned surface.** Work item 2 says "promote … out of
   `blendModes.test.ts`", which cannot be done without editing that file. The change is minimal
   and subtractive: the promoted reference code and the five self-computing assertions are
   removed and replaced by pointers to `blendReference.test.ts`; every registry / pinned-list
   assertion (including `toHaveLength(61)` / `40` / `21`) is untouched.
8. **README coverage figures will go stale.** `README.md` carries a
   `coverage-89.72%_statements` badge and "Current coverage is 89.72% statements / 85.48%
   branches / 93.29% functions on that core". Widening `coverage.include` changes the reported
   totals. README is outside this lane's owned surface, so it was left alone — the orchestrator
   should refresh it after the owner's measured coverage run.
9. **Floors deliberately unset.** Per the round directive, the three new globs ship as
   commented-out threshold blocks carrying `TODO(owner): set measured floors after the next
   coverage run`. No existing threshold was changed or lowered, and no number was invented.
