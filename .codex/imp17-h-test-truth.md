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
(record here)
