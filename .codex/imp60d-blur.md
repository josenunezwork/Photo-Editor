# IMP60D — Regional Blur admits the photograph people actually have

**Written 2026-08-21 by the planning session (Claude), for implementation by Codex.**
Scoped from a verified multi-agent audit of the agentic subsystem; every `file:line` below was read
by a scoping agent, not inferred.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the sections of `PLAN.md`
   this spec cites. `AGENTS.md` is the contract; where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying
   (`docs/agents/spec-authoring.md` §3: lanes editing `PLAN.md` is the one reliable source of merge
   conflicts). Instead, put the exact paragraph you would have written into your final report and
   the orchestrator will apply it. This overrides any "update PLAN.md" instruction in the scoping
   text reproduced below.
3. **Do not touch any file outside the File ownership list.** Lanes run concurrently in separate
   worktrees; an edit outside your list is what makes the merge fail.
4. **Spec-then-falsify.** Every factual claim below is a hypothesis, not a fact. The scoping agent
   read the code carefully but did not write it. If a claim dies on contact, record the deviation
   **in this spec file** as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-21): …**` — saying what was assumed, what is actually
   true with `file:line`, and what you built instead. Do not silently build the specced design
   anyway, and do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** Tests asserting `provider-unavailable`,
   consent, budget, witness, or quarantine behavior are the safety contract. If one blocks you, the
   fix is in your change — or you stop and flag it.
6. **Never delete an `eslint-disable` comment** to make a run clean; several carry hand-written
   justifications.
7. **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`. This lane should
   need neither; if you think it does, stop and flag it.
8. If you finish and a gate is red for a reason you did not cause, say so with the output rather
   than fixing it silently — a pre-existing red is information the orchestrator needs.

## Why this lane exists

The flagship approved-mask spatial treatment refuses any source layer over 8,388,608 pixels, so a
standard 12 MP phone photo (4032x3024) cannot use it. Worse, the refusal arrives **after** the
person materialized the source, marked their regions, possibly pulled the ~26 MB segmentation model,
and pressed Preview — and it arrives as *"This device cannot prepare the reviewed Regional Blur at
this full resolution."*, which blames the device for a fixed, device-independent constant.

The scoping agent tested whether the bound is load-bearing and found it is not:

* **Perf** is strictly linear with no cliff at 2^23; the bound buys ~20 ms.
* **GPU** has no constraint there — the per-side texture limit is enforced separately and earlier,
  and `Compositor.regionalGaussianBlurReviewedMask` itself already accepts double (16,777,216).
* **2^23 is not a texture number** (2896² = 8,386,816); its only roundness is 8 MiB of alpha8,
  exactly half `SPATIAL_MASK_MAX_PIXELS`, and nothing derives from that.

The decisive evidence is inconsistency: **the two sibling treatments in the same lane have no source
bound at all.** `spatialOpaqueCover.ts` has no MAX constant, and `spatialContentAwareFill.ts:9`
bounds only the mask. A 12 MP photo can already get Opaque Cover and Content-Aware Fill today. Only
Regional Blur refuses.

## Goal

Raise the bound to **12,582,912** — enough for every standard 4:3 12 MP phone source
(4032x3024, 4000x3000, 4096x3072 exactly) — extract it to a zero-import leaf module so the workspace
can read it without dragging a canvas module into the lazy chunk, and **tell the person before they
invest the work** rather than after.

**Escape hatch (binding):** this goal is stated as an intent, not a contract. If the graph honestly
does not allow it, get as close as it does allow and **report the number you actually reach** and
why. A goal stated as unconditional invites silent budget-tuning, which is worse than a shortfall.

## Constraints

1. **Do NOT touch `src/ui/canvas/CanvasView.tsx`.** Seven source-scanning guard tests read it as
   text and it is the repo's most contended file. Both
   `noOpReason = 'The active layer is too large for fixed Regional Blur.'` strings stay exactly as
   written.
2. **Do not re-type the number anywhere.** A second hand-maintained copy of a pinned constant is the
   exact bug IMP59 R6 was run to fix. One leaf module, one export, every consumer imports it.
3. **Do not static-import `spatialRegionalGaussianBlur.ts` into the workspace.** That module reaches
   the boot chunk only through `CanvasView`; pulling it into the lazily-loaded automation chunk
   either duplicates it or forces a shared chunk. The leaf module exists precisely to avoid this.
4. **Amend ADR 0003 in place**, dated. The number is normative ADR text
   (`docs/adr/0003-ai-treatment-model-orchestration.md:677-679`), so it cannot be edited in code
   alone — but a superseding record for one bound inside a large, otherwise-current decision would
   orphan the rest of it. Update all four doc echoes too.
5. **Do not touch the 50% coverage cap.** It is stated verbatim in ADR 0003:673 and ADR 0008:71 and
   enforced independently in the capability-minting module. The scoping agent found a real defect
   there — the cap measures the *stored subject* mask, so a close-up portrait whose subject fills
   >50% cannot have its *background* blurred even though the treated region is under 50% — but
   fixing it changes a capability-mint invariant, which is new-authority territory needing its own
   ADR and its own lane. **Report it; do not fix it.**
6. **The background-mask path is the trap.** Adding the new error to the message allowlist is not
   enough on its own: when an accepted Background mask is in play, an earlier `else if` fires first,
   clears the mask, and shows the wrong message. Portrait users — exactly the people who hit this
   bound — would still get a wrong message *and* lose their accepted mask.
7. **Boot budget headroom is ~0.9 kB.** If the gate trips, the fix is not to raise a budget.
## Ground truth (verified by the scoping agent — treat as hypothesis, per rule 4)

**The bound and its fence**
- `src/ui/canvas/spatialRegionalGaussianBlur.ts:12` — `export const SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS = 8_388_608;` with the comment `/** Fixed contract limit, checked before the GPU path allocates a reviewed mask. */`
- `:15-19` — `regionalGaussianBlurSourceFitsBound(width, height)`: safe-integer, positive, `width * height <= SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS`.
- Three consumers only: `src/ui/canvas/CanvasView.tsx:5361` (pre-readback fence, `noOpReason = 'The active layer is too large for fixed Regional Blur.'`), `:5373` (post-readback defensive re-check, same string), and `src/ui/canvas/spatialRegionalGaussianBlur.ts:159` inside `regionalGaussianBlurMaskOverlapsSource`. `CanvasView.tsx:234` imports it.

**(d) Was it chosen deliberately? No spec, but it is published policy.**
- `git log -S` returns exactly one commit: `e1c8d29 feat(automation): local regional treatment lanes and spatial receipts` (2026-07-31) — a 45-file feature drop. There is no `.codex/` spec for the spatial lane (`ls .codex/` has none), and PLAN.md has zero occurrences of "Regional Blur".
- But the number is stated normatively in **`docs/adr/0003-ai-treatment-model-orchestration.md:678`**: *"on a source of at most 8,388,608 pixels it applies fixed sigma 8, normalized 53-tap separable Gaussian…"* — inside the Decision prose, not a note.
- It is echoed in four user-facing docs: `docs/CAPABILITY_MATRIX.md:84`, `docs/USER_GUIDE.md:864`, `docs/AUTOMATION.md:223`, `docs/manual/ai-and-automation.md:443`. No generated artifact under `docs/generated/` or `automation-agent-kit/` contains it. `scripts/check-docs.ts` is link-checking only (`docsMarkdownFiles()` walk, `markdownReferences()`), so nothing mechanically pins the number — the discipline is manual.

**(a) PERF — it is NOT a perf fence in disguise.** Measured (faithful re-implementation of the exact loops, V8/Node, warm, desktop M-series):
| loop | 8.39 MP | 12.19 MP | 16.78 MP |
|---|---|---|---|
| `validateRegionalGaussianBlurMask` coverage count | 8 ms | 8 ms | 8 ms |
| `regionalGaussianBlurMaskOverlapsSource`, worst case (no overlap ⇒ full W·H scan) | 8 ms | 12 ms | 16 ms |
| `regionalGaussianBlurOutsideMaskBytesMatch` (full W·H, 4 object allocs/px) | **158 ms** | **178 ms** | **246 ms** |
| `regionalBlurUnselectedRgba8Matches` (full-res PNG proof) | 21 ms | 34 ms | 263 ms |

Strictly linear; there is no cliff at 2²³. `outsideMaskBytesMatch` is the dominant cost because `regionalGaussianBlurCoverageAtSourcePixel` (`:113-126`) calls `sourceToDocumentPoint` per pixel, which allocates ~4 object literals per pixel through `sourceToLayerPoint` → `layerToDocumentPoint` → `rotatePointAround` (`src/lib/layerTransform.ts:112-139`, `:71-84`, `:55-68`). `quadTransform` is memoized (`src/lib/layerQuad.ts:63-89`) and returns null fast for non-quad layers, so it is not the problem. 8.4 MP already pays ~160 ms; 12 MP pays ~178 ms. The bound buys ~20 ms.

**(b) GPU — no real constraint at 2²³, and 2²³ is not a texture number.**
- 2²³ is not a square side (2896² = 8,386,816). Its only roundness is *8 MiB of alpha8*, i.e. exactly half `SPATIAL_MASK_MAX_PIXELS`. Nothing in the code derives from that.
- The per-side GPU limit is already enforced independently and fails closed earlier: `assertDocumentFitsTextureLimit(document, compositor.caps.maxTextureSize)` (`src/lib/gpuTextureLimits.ts:54-60`, called at `CanvasView.tsx:3588` and 12 sites in `useDocumentIO.ts`), surfaced in the lane as `RESOLUTION_ERROR` (`LocalRegionCleanupWorkspace.tsx:113-114`, thrown at `:872` when `document.width !== sourceWidth`).
- The readback allocator caps at `MAX_RGBA8_BUFFER_BYTES = 512 * 1024 * 1024` (`src/lib/dimensions.ts:3`) = 128 MP — `checkedRgba8BufferByteLength` at `src/engine/CompositorReadback.ts:109`. Not binding.
- **The GPU primitive itself already accepts double**: `Compositor.regionalGaussianBlurReviewedMask` refuses only `documentWidth * documentHeight > 16_777_216` (`src/engine/Compositor.ts:2035`).
- Real GPU cost is memory, not a limit: `applyFixedRegionalGaussianBlur` (`src/engine/ops/executor.ts:247-277`) holds source + 2 separable-pass FBOs + mix target, plus `copyLayer` backup and final. At float16 that is ≈ 6 × W·H·8 bytes: ~400 MB at 8.4 MP, ~585 MB at 12 MP, ~805 MB at 16.8 MP.

**(c) MEMORY — simultaneous full-resolution buffers, with N = W·H.** Workspace (`LocalRegionCleanupWorkspace.tsx:873-1045`) and CanvasView (`:5346-5420`) overlap:
1. `prepared.raster.alpha8` — N (`:873-917`)
2. staged mask copy in the store — N (`:919-923`)
3. `preTreatmentPixels` ImageData — **4N, held across the whole canvas action** (allocated `:964`, nulled `:1044`)
4. `snapshot.alpha8` copy — N
5. `sourcePixels = compositor.readLayerPixelsSrgb` — 4N (`CanvasView.tsx:5369`)
6. `expected` — 4N (`:5377`)
7. `transaction.readback()` compared against `expected` — 4N (`spatialRegionalGaussianBlur.ts:251`)
8. `afterPixels` ImageData — 4N (`:1026`)

Peak concurrent CPU ≈ 19N bytes: **~160 MB at 8.4 MP · ~232 MB at 12.2 MP · ~319 MB at 16.8 MP**. On top, `fullLayerHistoryBytes(w,h) = width * height * 8 * 2` (`src/ui/canvas/pixelOps/regionTileHistory.ts:50-52`) charges 134 / 195 / 268 MB against `DEFAULT_MAX_HISTORY_MEMORY = 512 * 1024 * 1024` (`src/state/history.ts:198`).

**The decisive inconsistency.** The two sibling treatments in the same lane have **no source-pixel bound at all**. `src/ui/canvas/spatialOpaqueCover.ts` contains no MAX constant; `src/ui/canvas/spatialContentAwareFill.ts:9` bounds only the *mask* (`SPATIAL_CONTENT_AWARE_FILL_MAX_MASK_PIXELS = 16_777_216`). Opaque Cover calls the same unbounded `compositor.readLayerPixelsSrgb(currentLayer)` at `CanvasView.tsx:5225` and commits through the same transaction shape at any size the texture limit allows. So a 12 MP phone photo can already get Opaque Cover and Content-Aware Fill today; only Regional Blur refuses.

> **DEVIATION (implementation, 2026-08-21):** The spec assumed Content-Aware Fill and Opaque Cover had no source-pixel bound at all. Their treatment modules have no Regional-Blur-specific source fence, but the shared manual-region rasterizer rejects `width * height > 16 * 1024 * 1024` at `src/ui/automation/localRegionCleanupModel.ts:321-326`, and `SpatialMaskStore` enforces the same `SPATIAL_MASK_MAX_PIXELS` ceiling at `src/lib/automation/spatial/spatialMaskStore.ts:210-217`. I therefore kept the 12,582,912-pixel Regional Blur bound and early fence, but built user copy and ADR rationale that describe Content-Aware Fill and Opaque Cover as using a **larger shared mask limit** and invite the person to try them; they do not promise those alternatives are unlimited.

> **DEVIATION (implementation, 2026-08-21):** The spec described the fence as preceding “any GPU allocation” and said no invariant was removed. In fact the transient document/compositor and raster layer already exist before the canvas fence (`src/ui/canvas/CanvasView.tsx:5320-5328`); what the fence proves is that refusal precedes Regional Blur's GPU→CPU source readback and blur-specific allocation (`CanvasView.tsx:5359-5377`). The old 8,388,608-pixel resource-safety invariant is intentionally widened and replaced, while the authority, consent, mask-coverage, revision-witness, and outside-mask integrity invariants remain. I qualified the leaf/manual wording and made that distinction in the dated ADR amendment.

> **DEVIATION (implementation, 2026-08-21):** The prescribed ADR sentence called the CPU/GPU envelope “measured,” but the spec measured the CPU loops only (`.codex/imp60d-blur.md:104-111`); its GPU figures are byte-accounting estimates from the source/FBO lifetime (`.codex/imp60d-blur.md:115-120`), not a live 12 MP GPU benchmark. The ADR amendment therefore says “measured CPU-loop timings and source-audited CPU/GPU resource accounting” rather than overstating runtime evidence.

**How the refusal reaches the user, and why it is wrong.** `CanvasView` returns a no-op; `LocalRegionCleanupWorkspace.tsx:993-1003` collapses any non-`applied` outcome to `throw new Error(REGIONAL_BLUR_CAPACITY_ERROR)`, which is `'This device cannot prepare the reviewed Regional Blur at this full resolution.'` (`:117-118`). That sentence blames the device for a fixed, device-independent contract constant — and it lands only after the person materialized the source, marked regions, possibly pulled the ~26 MB segmentation model, and pressed Preview.

**The 50% cap.** `validateRegionalGaussianBlurMask` (`spatialRegionalGaussianBlur.ts:89-103`) rejects `coverage > 0.5`; it runs at `CanvasView.tsx:5317`, **before** polarity is derived at `:5331-5342`. `src/lib/automation/spatial/approvedMaskAuthority.ts:37` `inspectMask` independently enforces `selected * 2 <= bytes.length`. Both inspect the **stored subject** mask — `LocalRegionCleanupWorkspace.tsx:890-891` says so explicitly: *"The only persisted/requested bytes are subject alpha8. Background polarity is later derived exclusively by V2."* Both caps are stated verbatim in ADRs: 0003:673 (*"at most 50% union coverage"*) and 0008:71 (*"nonempty, not full frame, and at most 50% selected"*). `SPATIAL_MASK_MAX_COVERAGE = 0.5` at `src/lib/automation/spatial/spatialMaskStore.ts:20`.

## Suggested design

*Labeled **suggested**. Deviate with justification, recorded in this file per rule 4.*

**Recommendation: raise to `12_582_912`, extract the bound to a zero-import leaf, and make the refusal honest before Preview. Do NOT add downscale/tiling. Do NOT touch the 50% cap in this lane.**

Why 12_582_912 and not 16_777_216: it admits the entire standard 4:3 12 MP phone family and nothing more — 4032×3024 = 12,192,768 ✅, 4000×3000 = 12,000,000 ✅, 4096×3072 = 12,582,912 ✅ (exact), 3840×2160 ✅; and refuses 4608×3456 = 15,925,248 ❌, 5712×4284 (24 MP) ❌, 8064×6048 (48 MP) ❌. It is 12 MiB of alpha8 = 3 × 2²², matching the repo's MiB-round habit, keeps peak CPU at ~232 MB and the history charge at 195 MB (under 40% of the 512 MB budget), and is a 50% step rather than a doubling that lands on the mask-store ceiling with zero headroom. `16_777_216` would fix the stated complaint too, but at ~319 MB CPU + ~805 MB GPU on exactly the mobile devices that produce these files, with no measured headroom left.

**Step 1 — new leaf module `src/lib/automation/spatial/regionalBlurSourceBound.ts` (NEW).** Zero imports, following the precedent written down in `src/lib/automation/studio/preparationLimits.ts:1-16` (*"It lives in its own leaf module because two modules must agree on it and neither may import the other… Widening any of these is a safety decision, not a refactor."*). This exists so `LocalRegionCleanupWorkspace.tsx` can consult the bound at render time **without statically importing `src/ui/canvas/spatialRegionalGaussianBlur.ts`** — that module currently reaches the boot chunk only through `CanvasView`, it is unpinned in `MANUAL_CHUNK_SOURCE_PINS` (`vite.config.ts:204-293`), and the boot budget has ~0.91 kB of headroom.

```ts
/**
 * The one place the reviewed Regional Blur source budget is written down.
 *
 * It lives in its own zero-import leaf because two modules must agree on it and
 * neither may import the other: the canvas fence in
 * `src/ui/canvas/spatialRegionalGaussianBlur.ts` enforces it before any readback
 * or GPU allocation, and `src/ui/automation/LocalRegionCleanupWorkspace.tsx`
 * states it to the person before they spend a preview on a Source that cannot
 * run.
 *
 * 12,582,912 = 12 MiB of alpha8 = 4096 x 3072 exactly. Raised from 8,388,608
 * (ADR 0003, amended 2026-08-21) so the standard 4:3 12 MP phone family is
 * admitted: 4032x3024, 4000x3000, 4096x3072. It stays deliberately below
 * SPATIAL_MASK_MAX_PIXELS (16,777,216): at 12 MP one reviewed blur already holds
 * roughly 232 MB of simultaneous full-resolution CPU buffers (pre-treatment
 * ImageData, source readback, expected, verification readback, post ImageData)
 * and charges fullLayerHistoryBytes = w*h*8*2 ~= 195 MB against the 512 MB undo
 * budget. Widening this is a safety decision, not a refactor.
 *
 * These are numbers, not authority. Importing them grants nothing.
 */
export const SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS = 12_582_912;

/** Metadata-only fence: invoke this before any source readback or GPU allocation. */
export function regionalGaussianBlurSourceFitsBound(width: unknown, height: unknown): boolean {
  return typeof width === 'number' && typeof height === 'number'
    && Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0
    && width * height <= SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS;
}
```

**Step 2 — `src/ui/canvas/spatialRegionalGaussianBlur.ts`.** Delete lines 12-20 and replace with a re-export, so every existing import path (`CanvasView.tsx:234`, the test file, line 159's own use) keeps working byte-identically:

```ts
export {
  SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS,
  regionalGaussianBlurSourceFitsBound,
} from '@/lib/automation/spatial/regionalBlurSourceBound';
```
and add `import { regionalGaussianBlurSourceFitsBound } from '@/lib/automation/spatial/regionalBlurSourceBound';` for the local call at line 159. **`src/ui/canvas/CanvasView.tsx` is not edited at all.**

**Step 3 — `src/ui/automation/LocalRegionCleanupWorkspace.tsx`.**

3a. Add the static leaf import (zero-import module, safe for the chunk):
`import { SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS, regionalGaussianBlurSourceFitsBound } from '@/lib/automation/spatial/regionalBlurSourceBound';`

3b. Add, next to the other message constants at `:112-120`:
```ts
const REGIONAL_BLUR_SOURCE_LIMIT_ERROR =
  'Regional Blur is limited to Sources of '
  + SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS.toLocaleString('en-US')
  + ' pixels. Content-Aware Fill and Opaque Cover have no such limit; choose one of those, or use a smaller copy of this photo.';
```
Note the sentence names the *contract*, not the device, and names the two treatments that do work — which is what makes the refusal actionable.

3c. Add an exported pure predicate beside the other exported helpers already unit-tested in `LocalRegionCleanupWorkspace.test.ts` (`localCleanupContainedImageFrame`, `localRegionCleanupCoveragePercent`, `localRegionExecutionGateMode`, `reviewedLocalGoalSuggestionHandoff`):
```ts
/**
 * Pure, render-safe restatement of the fixed Regional Blur source bound. Null
 * while the Source preview has not reported its natural size, and null when the
 * Source fits — so a pending preview never shows a refusal it cannot justify.
 */
export function regionalBlurSourceLimitNotice(
  sourceWidth: number,
  sourceHeight: number,
): string | null {
  if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)
    || sourceWidth <= 0 || sourceHeight <= 0) return null;
  return regionalGaussianBlurSourceFitsBound(sourceWidth, sourceHeight)
    ? null
    : REGIONAL_BLUR_SOURCE_LIMIT_ERROR;
}
```

3d. **Pre-check in `preview()`.** Insert immediately after the existing `RESOLUTION_ERROR` throw at `:868-872` and **before** `const prepared = …` at `:873`. That position is load-bearing: it is after `sourceWidth`/`sourceHeight` are known (`:864-867`) and before `storeRef.current.stage(…)` at `:919`, so no mask is staged and then deleted in the catch.
```ts
if (selectedTreatment === 'regional-gaussian-blur'
  && !regionalGaussianBlurSourceFitsBound(sourceWidth, sourceHeight)) {
  throw new Error(REGIONAL_BLUR_SOURCE_LIMIT_ERROR);
}
```

3e. **Error routing — this is the trap.** `:1203-1213` currently swallows *every* error into the background-mask message whenever `selectedSegmentationMask?.descriptor.invertStoredSubject` is set, and only three constants are allowed through verbatim. Restructure so the new constant survives both paths:
```ts
if (error instanceof Error && error.message === REGIONAL_BLUR_SOURCE_LIMIT_ERROR) {
  setMessage(error.message);
} else if (selectedSegmentationMask?.descriptor.invertStoredSubject) {
  setSegmentationMask(null);
  setMessage('The accepted Background mask could not complete its reviewed preview. Generate and accept a fresh local mask before retrying.');
} else setMessage(
  error instanceof Error
  && (error.message === RESOLUTION_ERROR
    || error.message === SOURCE_PREVIEW_PENDING_ERROR
    || error.message === REGIONAL_BLUR_CAPACITY_ERROR)
    ? error.message
    : FIXED_ERROR,
);
```
Without 3e a portrait-mode user gets the wrong message and loses their accepted mask.

3f. **Inline notice in the chooser.** Render the notice beneath the Regional Blur radio at `:1965-1982`, reusing the existing danger-card pattern at `:1922-1929` verbatim (`className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary"`), with `id="regional-blur-source-limit"` appended to the radio's existing `aria-describedby="regional-blur-warning"` (space-separated) only when the notice is non-null. Source dimensions come from `maskImageRef.current?.naturalWidth ?? 0` / `naturalHeight ?? 0`, exactly as `:864-865` and `:2385-2386` already do. **Leave the radio `disabled={busy}` unchanged** — do not disable the option. ADR 0003:667-669 makes the treatment a human choice with nothing preselected; showing the constraint preserves that, removing the option does not.

**Step 4 — ADR amendment.** `docs/adr/0003-ai-treatment-model-orchestration.md:677-679`: change *"on a source of at most 8,388,608 pixels"* to *"on a source of at most 12,582,912 pixels"* and append one sentence recording the amendment, its date, and the reason (12 MP 4:3 phone family; the two sibling treatments in the same lane carry no source bound at all; measured CPU/GPU envelope). Amend in place — this is a bound within an already-decided envelope, not a new authority (see ADR obligations).

**Step 5 — the four doc echoes**, each a number swap plus, where the surrounding sentence explains the refusal, a correction from device-blaming to contract language: `docs/CAPABILITY_MATRIX.md:84`, `docs/USER_GUIDE.md:864`, `docs/AUTOMATION.md:223`, `docs/manual/ai-and-automation.md:443-446` (this one also quotes the refusal string — update it to the new sentence).

**Step 6 — `PLAN.md`.** Append a new `## ` section at the end (after line 9809), house style `## <name> (2026-08-21) ✅` with a **Measured.** paragraph.

## Tests

**Existing tests that MUST be updated (one of them fails loudly if missed):**

1. **`src/ui/canvas/spatialRegionalGaussianBlur.test.ts:55-68`** — `it('rejects oversized or malformed source metadata before a caller can read back pixels')`. Lines 62-63 hard-code the old boundary: `expect(run(8_388_609, 1)).toBeNull(); expect(run(1, 8_388_609)).toBeNull();` followed by `expect(readbacks).toBe(0)`. After the raise these calls fit, `readbacks` becomes 2, and the test goes red. Change to `12_582_913`, and extend the same test with the real-world boundary pins:
   ```ts
   expect(run(4032, 3024)).not.toBeNull();   // 12,192,768 — standard 12 MP phone
   expect(run(4096, 3072)).not.toBeNull();   // 12,582,912 — exactly at the bound
   expect(run(4608, 3456)).toBeNull();       // 15,925,248 — 16 MP still refused
   ```
   Keep `run(Number.MAX_SAFE_INTEGER, 2)` and the readback-counting shape exactly as written; that is what pins "metadata-only fence, no allocation".

2. **`src/ui/automation/LocalRegionCleanupWorkspace.test.ts`** (33 lines, plain `describe`/`it` over exported pure helpers — the idiom to follow). Add:
   ```ts
   it('names the fixed Regional Blur source limit instead of blaming the device', () => {
     expect(regionalBlurSourceLimitNotice(4032, 3024)).toBeNull();
     expect(regionalBlurSourceLimitNotice(4096, 3072)).toBeNull();
     expect(regionalBlurSourceLimitNotice(0, 0)).toBeNull();          // preview not loaded yet
     const refused = regionalBlurSourceLimitNotice(4608, 3456);
     expect(refused).toContain('12,582,912');
     expect(refused).toContain('Content-Aware Fill');
     expect(refused).not.toContain('This device');
   });
   ```
   The `not.toContain('This device')` assertion is the point of the lane; write it explicitly.

3. **`src/lib/automation/spatial/regionalBlurSourceBound.test.ts` (NEW)** — pin the leaf directly: the exact constant value, the safe-integer/positivity rejections (`NaN`, `-1`, `1.5`, `Number.MAX_SAFE_INTEGER`, non-numbers), the exact-boundary accept at 12,582,912 and reject at 12,582,913, and — the anti-drift assertion — that the value is strictly less than `SPATIAL_MASK_MAX_PIXELS` imported from `@/lib/automation/spatial/spatialMaskStore`, so a future raise cannot silently exceed what the mask store will persist.

**Source-scanning guard tests — the trap, and why this lane is safe from it.** These read files as TEXT and would be tripped by editing `CanvasView.tsx`, which is why Step 2 routes around it:
- `src/ui/canvas/documentByteAdmissionWiring.test.ts:17`, `pixelProvenanceBoundary.test.ts:5`, `inlineTextEditorBoundary.test.ts:5`, `notificationCenterMount.test.ts:7`, `optionalSurfaceLoader.test.ts:7` — each `readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8')`.
- `src/ui/canvas/spatialContentAwareFill.test.ts:242` — slices `CanvasView.tsx` between `'const readCreativeStudioEnvironment'` and `'const createCreativeStudioReview'` and asserts the slice contains `'sourceDocumentEditIsActive()'`.
- `src/ui/canvas/segmentation-lazy/segmentationLazyBoundary.test.ts:10,28` — reads `src/ui/canvas/CanvasView.tsx` twice.
None assert on the blur bound, and none run if `CanvasView.tsx` is untouched. **If the implementer edits `CanvasView.tsx` anyway, all seven must be re-run and re-read first.**

**Scanners that DO cover the files this lane edits:**
- `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts:46-79` — recursive walk over **every** production `.tsx` under `src/`, five `not.toMatch` offender regexes. `LocalRegionCleanupWorkspace.tsx` is in scope. The offenders are company-name consent sentences (`/sending this exact preview,[^;]*?to Google Gemini/`, `/not sent to Google\./`, …). The new copy contains no company name — satisfied, but the implementer must know it is being scanned.
- `scripts/check-ui-contract.ts` via `npm run ui:contract:check` — bans `rounded-md` (use bare `rounded`), three-ASCII-dot ellipsis in `label:`/`title:` strings (use `…`), any spelling other than `GIMPshop Web`, `text-danger` on `role="alert"` body copy, and **opacity modifiers on semantic tokens** (`border-danger/40`, `bg-danger/10` emit no CSS at all). Step 3f's copy-paste of the existing `:1922-1929` class string satisfies all five by construction — do not hand-write a new class string.
- `src/ui/automation/LocalRegionCleanupWorkspace.background.test.tsx` (268 lines, jsdom, mounts the real workspace against a 3×1 mocked source) — 3 pixels fits every bound, so the notice must render as `null` there. Re-run it: a notice rendered unconditionally would add DOM text and can collide with its `screen.getByText` queries. This file also exercises the `invertStoredSubject` catch branch that Step 3e restructures — it is the direct regression cover for 3e.

> **DEVIATION (implementation, 2026-08-21):** The 3×1 Background test was described as direct regression coverage for source-limit-first routing, but `src/ui/automation/LocalRegionCleanupWorkspace.background.test.tsx:216-267` injects a generic stage failure and correctly expects the accepted mask to be cleared; it never produces the new source-limit error. The prescribed pure notice test also could not prove JSX wiring. I extracted the pure `localRegionCleanupPreviewFailure` router (`LocalRegionCleanupWorkspace.tsx:156`) and pinned that a source-limit error preserves an accepted Background mask while an ordinary error clears it (`LocalRegionCleanupWorkspace.test.ts:118-137`). I also extracted and mounted `RegionalBlurTreatmentOption` in the owned test file (`LocalRegionCleanupWorkspace.test.ts:140-173`) to prove the notice stays in the third grid cell, carries `id="regional-blur-source-limit"`, conditionally joins the radio's accessible description, and remains absent for a fitting 4032×3024 Source.

> **DEVIATION (implementation, 2026-08-21):** The spec assumed source-limit-first catch routing was sufficient to preserve an accepted Background mask. In the real state order, `previewResult` called `invalidate()` before entering its `try`, and `invalidate()` calls `discardReviewed()`, which clears the accepted segmentation mask (`LocalRegionCleanupWorkspace.tsx:707-711,785-789`). I built a synchronous natural-dimension preflight before `invalidate()` (`:946-969`), retained the post-transient source fence as a race defense, and restore the captured accepted mask if that later defense fires (`:1343-1350`). One mounted workspace test accepts a Background candidate on a 4608×3456 Source, presses Preview, and proves the mask remains accepted while `withTransientImageDocument` is never called (`LocalRegionCleanupWorkspace.test.ts:175-253`). A second starts at 3×1, crosses the bound inside the transient-document seam, and proves the late defense restores the accepted mask without snapshot or blur work (`:255-367`).

**Commands:** `npm run lint` (0 errors) · `npm run typecheck` · `npm run build` · `npx vite-node scripts/check-bundle-budget.ts` (the budget gate is this separate command — `npm run build` does NOT run it (corrected 2026-08-26); **check it: `boot` was 521.09/522, ~0.91 kB of headroom, and this lane adds a new module to the graph**) · `npm run ui:contract:check` · `npm run docs:check` · `npx vitest run src/ui/canvas src/ui/automation src/lib/automation/spatial --no-file-parallelism`. Baseline confirmed green before the change: `spatialRegionalGaussianBlur.test.ts` 13 tests, `LocalRegionCleanupWorkspace.test.ts` 4 tests, all passing.

## ADR and doc obligations

**A new ADR is NOT required; an amendment to ADR 0003 IS.**

`AGENTS.md:346-348` reads: *"**New agent authority requires an ADR first** (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow the ADR 0004–0008 pattern: closed grammar, invariant proof, receipt."* `docs/agents/automation-contracts.md:59-66` restates it: *"Any **new** agent authority … lands its ADR **before** the implementation"*, and the §7 checklist item is *"No new authority (or consent-model change) without its ADR landing first."*

This change adds no authority. The closed grammar is unchanged (same three treatments, same eight-rectangle envelope, same fixed sigma-8 operation, same V1/V2 capability shapes, same receipts). No invariant is removed — every fence, the byte-exact outside-mask proof, the +1 revision witness, and the 50% cap all still run. No consent surface changes. The word "spatial" in that list qualifies *new authority*, not every constant inside an already-decided spatial envelope.

**But the number is normative ADR text**, so it cannot be edited in code alone:
- `docs/adr/0003-ai-treatment-model-orchestration.md:677-679` states it inside the Decision prose. **Amend in place**, dated, with the reason recorded — the same file's Decision paragraph is what every doc echo derives from. Do not supersede ADR 0003; a whole superseding record for one bound would be disproportionate and would orphan the rest of a large, current decision.
- ADR 0008 needs **no** change: its stated invariants (mask-scoped one-use capability, correlation set, *"nonempty, not full frame, and at most 50% selected"*, `stdDev` range) are all untouched by this lane.

**Docs that must be updated** (none are generated; `docs/generated/` and `automation-agent-kit/` contain no occurrence, so no `automation:manifest` / `automation:agent-kit` regeneration is needed):
- `docs/CAPABILITY_MATRIX.md:84` — *"accepts sources of at most 8,388,608 pixels"*
- `docs/USER_GUIDE.md:864` — *"Regional Blur accepts sources of at most 8,388,608 pixels"*
- `docs/AUTOMATION.md:223` — *"Regional Blur accepts a source of at most 8,388,608 pixels"*
- `docs/manual/ai-and-automation.md:443-446` — states the number **and** quotes the refusal string *"This device cannot prepare the reviewed Regional Blur at this full resolution."*; both must change, since Step 3d means an over-limit Source now gets the new contract sentence instead.

**PLAN.md**: there is no existing Regional Blur or Mark-Regions-Locally section (zero grep hits). Append a new top-level `## ` section at the end of the file (after line 9809, following the IMP59 block), in house style — a `## <title> (2026-08-21) ✅` heading, what changed and why the bound was not load-bearing, and a **Measured.** line covering typecheck/build/lint/test counts and the bundle budget numbers.

`npm run docs:check` link-checks every `docs/**.md` plus `README.md`; these are prose-only edits with no link changes, but run it.

## File ownership

This lane owns exactly these paths and nothing else. `PLAN.md` is **excluded** by rule 2 even where
the scoping text below names it.

- src/lib/automation/spatial/regionalBlurSourceBound.ts (NEW)
- src/lib/automation/spatial/regionalBlurSourceBound.test.ts (NEW)
- src/ui/canvas/spatialRegionalGaussianBlur.ts
- src/ui/canvas/spatialRegionalGaussianBlur.test.ts
- src/ui/automation/LocalRegionCleanupWorkspace.tsx
- src/ui/automation/LocalRegionCleanupWorkspace.test.ts
- docs/adr/0003-ai-treatment-model-orchestration.md
- docs/CAPABILITY_MATRIX.md
- docs/USER_GUIDE.md
- docs/AUTOMATION.md
- docs/manual/ai-and-automation.md
- PLAN.md

### Added by the orchestrator after the first handoff attempt (2026-08-21)

Two lanes correctly refused to start because this list was incomplete. It now also includes:

- **this spec file itself** — rule 4 requires deviations to be recorded here, which is impossible if
  the file is unowned. Edit it *only* to add dated `> **DEVIATION (implementation, 2026-08-21): …**`
  blockquotes; do not restructure or rewrite the spec.
- **`CHANGELOG.md`** — `AGENTS.md:282` requires an `[Unreleased]` entry for any user-visible or
  behavior-altering change, and this lane's change is one. Append your bullet at the **very end of
  the `[Unreleased]` section**, in the existing house voice (plain prose describing what a user will
  now experience, not a commit subject). Other lanes are appending there too; the orchestrator
  resolves the merge, so do not try to place your bullet anywhere clever.

## Risks — what could silently break

**What could silently break**

1. **The `invertStoredSubject` catch swallow (`LocalRegionCleanupWorkspace.tsx:1203-1205`).** The single most likely silent failure. Adding `REGIONAL_BLUR_SOURCE_LIMIT_ERROR` to the `:1206-1213` allowlist alone is *not enough*: whenever an accepted Background mask is in play, the `else if` at `:1203` fires first, clears the mask, and shows the background message. Portrait-mode users — the exact people who hit the bound — would still get a wrong message *and* lose their accepted mask. Step 3e must land, and `LocalRegionCleanupWorkspace.background.test.tsx` is the file that covers it.

2. **The bundle budget.** `boot` sits at 521.09 / 522 kB — ~0.91 kB of headroom, per the IMP59 entry in PLAN.md. Adding `regionalBlurSourceBound.ts` to the graph and a re-export hop in `spatialRegionalGaussianBlur.ts` shifts bytes. `npx vite-node scripts/check-bundle-budget.ts` runs the gate — `npm run build` does not (corrected 2026-08-26); if it trips, the fix is *not* to raise a budget — nothing in this lane justifies that.

3. **Static-importing `src/ui/canvas/spatialRegionalGaussianBlur.ts` into the workspace.** The obvious shortcut, and it is wrong: that 278-line module currently reaches the boot chunk only through `CanvasView`, it is unpinned in `MANUAL_CHUNK_SOURCE_PINS` (`vite.config.ts:204-293`), and pulling it into the lazily-loaded automation chunk either duplicates it or forces a shared chunk. The leaf module in Step 1 exists precisely to avoid this. Equally wrong: re-typing `12_582_912` in the workspace — a second hand-maintained copy of a pinned number is the exact bug IMP59 R6 was run to fix.

4. **`regionalGaussianBlurMaskOverlapsSource` worst case grows.** Line 159 consults the same fence, so the no-overlap full scan now covers up to 12.6 M pixels — measured 12 ms desktop, perhaps ~60 ms on a slow phone. Acceptable. But `spatialRegionalGaussianBlur.test.ts:247-251` asserts `performance.now() - start` is `toBeLessThan(1_500)` on a 2048×2048 no-overlap scan; that test is unaffected, and the implementer must **not** "optimize" that loop here — its allocation-free numeric stepping (`:174-190`) is deliberate and separately pinned.

**What the implementer must NOT do**

- **Must not touch `src/ui/canvas/CanvasView.tsx`.** Seven source-scanning guard tests read it as text, and it is the repo's most contended file. The two `noOpReason = 'The active layer is too large for fixed Regional Blur.'` strings at `:5362` and `:5374` stay exactly as written; the comments at `:5359-5360` (*"This metadata-only fence intentionally precedes readLayerPixelsSrgb"*) and `:5371-5372` explain an ordering that must not be disturbed. The new value flows through the re-export.
- **Must not add a downscale or tiling path.** It would falsify a shipped safety claim — `docs/USER_GUIDE.md:864` and `docs/AUTOMATION.md:223` both publish *"fails closed rather than accepting a GPU-downscaled substitute"* — and it is structurally impossible without gutting the proof: `regionalGaussianBlurOutsideMaskBytesMatch` (`:205-207`) requires `original.width === actual.width` and `original.data.length === original.width * original.height * 4`, and `verifyRegionalBlurFullResolutionPngIntegrity` (`src/lib/automation/spatial/regionalBlurFullResolutionIntegrity.ts:72-88`) requires both decoded PNGs to be exactly `documentWidth × documentHeight`.
- **Must not weaken the 50% cap** at `spatialRegionalGaussianBlur.ts:101` or `approvedMaskAuthority.ts:37` (`selected * 2 <= bytes.length`). ADR 0008:71 states it verbatim; it is a fail-closed authority assertion, and `AGENTS.md:343-345` forbids weakening one to make a change pass.
- **Must not raise `SPATIAL_MASK_MAX_PIXELS`** (`spatialMaskStore.ts:17`) or `SPATIAL_MASK_MAX_DIMENSION`. 12,582,912 sits strictly below both by design.
- **Must not delete either `regionalGaussianBlurSourceFitsBound` call site.** The post-readback one at `CanvasView.tsx:5373` looks redundant and is not — the comment at `:5371-5372` calls it a defensive fence against a stale or malformed compositor resource dimension.
- **Must not disable the Regional Blur radio.** ADR 0003:667-669 makes treatment selection an unpreselected human choice; state the constraint, do not remove the option.
- **Must not hand-write new Tailwind classes.** Copy `:1922-1929`'s exact class string; `check-ui-contract.ts` fails on `rounded-md`, on `text-danger` in `role="alert"` body copy, and on any opacity modifier applied to a semantic token (which emits no CSS at all and silently falls back to Preflight grey).

## Open decisions (resolved by the orchestrator unless noted)

- **12_582_912 vs 16_777_216 — the owner's call.** I recommend 12,582,912: it admits every standard 4:3 12 MP phone source (4032x3024, 4000x3000, 4096x3072 exactly) at ~232 MB peak CPU and ~585 MB GPU, and keeps the history charge at 195 MB of the 512 MB budget. 16,777,216 would additionally admit 16 MP (4608x3456) and collapse the blur bound, the mask-store bound, the Content-Aware Fill mask bound and Compositor.ts:2035 into one number — a real virtue in this codebase — but at ~319 MB CPU and ~805 MB GPU on the mobile devices that produce these files, with zero measured headroom. Neither admits 24 MP or 48 MP. If the owner prefers one-number consistency over the memory envelope, the only edits that change are the constant, its comment, the five doc numbers and the test boundaries.
- **Whether ADR 0003 is amended in place or superseded.** I recommend amending line 677-679 in place with a dated note. A superseding record for one bound inside a large, otherwise-current decision would orphan the rest of it. If house practice is that a Decision paragraph is immutable once accepted, this becomes a short ADR 0047 that supersedes only that paragraph — say so before the lane starts, because it changes the file list.
- **Whether the pre-check should also block Preview for the non-blur treatments.** It does not, and should not: Content-Aware Fill and Opaque Cover genuinely have no source bound (spatialOpaqueCover.ts has no MAX at all; spatialContentAwareFill.ts:9 bounds only the mask). The notice is scoped to `selectedTreatment === 'regional-gaussian-blur'` deliberately.
- **The 50% coverage cap on the background-complement path is a separate, real defect — do NOT fold it into this lane.** The cap is defensible for the direct path: it is the line between a regional treatment and a whole-image edit, and a >50% blur is a whole-layer Gaussian the app already ships with its own budget and history. But for the V2 background path it measures the wrong side of the complement. validateRegionalGaussianBlurMask runs at CanvasView.tsx:5317, before polarity is derived at :5331-5342, and approvedMaskAuthority.ts:37 independently enforces `selected * 2 <= bytes.length` — both on the STORED SUBJECT bytes (LocalRegionCleanupWorkspace.tsx:890-891 states this explicitly). So a close-up portrait whose subject fills >50% of the frame cannot have its background blurred, even though the region actually treated is under 50%. Fixing that means changing a capability-mint invariant that ADR 0008:71 states verbatim, inside the module that mints approved-mask capabilities: that IS new-authority territory, needs its own ADR, its own invariant proof, and its own lane. Note also that raising the pixel bound is necessary but not sufficient for the close-up portrait case — both bounds bite, and only one of them is in scope here.


## Acceptance

Run the full gate sweep from the lane worktree root:

```
npm run lint          # eslint . — zero errors (warnings are the exhaustive-deps backlog)
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build ONLY — it does NOT run the bundle gate (corrected 2026-08-26)
npm run test          # vitest run
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run agent:parity:check
npm run ui:contract:check
npx vite-node scripts/check-bundle-budget.ts
```

> **DEVIATION (implementation, 2026-08-21):** This list calls itself the full sweep but omits both Playwright suites required by `docs/agents/spec-authoring.md:23-26`, and `npm run test` is parallel even though the session contract requires a full serial Vitest run. It also says `npm run build` runs the bundle gate, while `package.json:11` defines only `tsc -b && vite build` and CI runs the budget separately at `.github/workflows/ci.yml:123-130`. I therefore ran every listed command, both `npm run test:e2e` and `npm run test:e2e:agent-run`, and `npx vitest run --no-file-parallelism`; the explicit standalone bundle command, not build alone, is the budget evidence. The mounted option test above supplies deterministic notice/ARIA coverage that the spec's acceptance list did not include.

Every one must be green.

> **ORCHESTRATOR CORRECTION (2026-08-21):** this paragraph originally claimed `npm run build` also
> runs the bundle-budget gate. **It does not**, and three lanes independently found this. `package.json`
> defines `build` as exactly `tsc -b && vite build`, and `vite.config.ts`'s `closeBundle` hook only
> rewrites the CSP header and stamps the service worker. The authoritative budget evidence is the
> explicit `npx vite-node scripts/check-bundle-budget.ts` command listed above — run it separately and
> report its figures.

If a budget trips, the fix is **not** to raise a budget constant.

## Report

Your closing summary must contain, concretely:

1. **What you built**, file by file, with the actual symbol names and constant values you used.
2. **Every deviation** from this spec, each also recorded as a dated blockquote in this file.
3. **Gate evidence**: the actual numbers — vitest file/test counts, typecheck/lint/build status,
   and the four bundle-budget figures (entry / boot / install-precached / on-demand agent-run) with
   their headroom. "All tests pass" is a claim; the counts are evidence.
4. **The `PLAN.md` paragraph** you would have written (rule 2 — you do not apply it yourself).
5. **Anything you deliberately did not do**, and why. A spec's "treat X as follow-up only if needed
   — and say so rather than half-landing it" clause is binding.
