# IMP24 Lane B — on-demand segment, precache exclusion, budget split

**Read `.codex/imp24-common.md` first**, then ADR 0024 §Decision 2–4. You own contracts **C2**,
**C3**, **C4**. Lane A concurrently splits the flags (C1); code against C1 as given — in your
worktree `__AGENT_RUNS__` may not exist yet, so if you need the workspace present in a build to
measure, force the define locally **and revert before committing** (state that you did).

## Goal

A visitor who never opens Agent Run downloads zero extra bytes. A visitor who opens it once keeps
it offline afterwards. Both facts are gated, not hoped for.

## Scope

1. **Stable segment** (`vite.config.ts`): emit Agent Run's lazy chunks under `agent-lazy/` via
   `manualChunks` + `chunkFileNames`. Hashes still vary; the segment must not. Verify the segment
   actually captures the workspace subtree and not half of it — measure, do not assume, and report
   which chunks landed there with sizes.
2. **Precache exclusion** (`scripts/sw-build.ts`): `isOnDemandAgentRunAssetPath`, exported,
   matching `isOnDemandRawDecoderAssetPath` in form and comment rationale;
   `buildPrecacheManifest` skips it. Keep the function pure (no fs/git) like its neighbours.
3. **Budget split** (`scripts/check-bundle-budget.ts`): per C4 — `PRECACHED_JS_GZIP_BUDGET_BYTES`
   (1050 kB, the old total's value and meaning) and `ON_DEMAND_JS_GZIP_BUDGET_BYTES` (300 kB).
   Report both. Update the header comment block that explains what each budget answers — it is
   load-bearing documentation, not decoration.
4. **The install-precache guard gains a case**: an `agent-lazy/` asset appearing in
   `dist/precache-manifest.json` fails with a named remedy, exactly as the raw-wasm/litert cases do.
   Seed a violation and prove the guard fires.
5. **Service worker**: confirm — by reading `public/sw.js`, not by assuming — that the existing
   same-origin GET path runtime-caches an `agent-lazy/` chunk after first use, the same way it
   already does for the two excluded WASM segments. If it does **not**, that is a real finding:
   report it and add the minimal rule. Do not add a rule that is already there.
6. **Tests**: `sw-build` unit tests for the new exclusion (including near-miss paths that must NOT
   be excluded); budget-gate tests for both constants and the new guard case; a test that the
   manifest omits `agent-lazy/` and still lists the shell entries.

## Out of scope

The flags themselves (lane A). Making the workspace smaller (lane C — you create the segment, they
shrink inside it). Any UI.

## Verification

Six gates, your scoped tests, plus `npm run build` and the bundle gate. The precached total must be
**at or below its pre-round value** (1032.76 kB) — if shipping Agent Run moved a single byte into
the precached set, the exclusion is not working. Report precached and on-demand totals separately.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
