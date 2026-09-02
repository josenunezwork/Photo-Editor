# IMP13 Lane C — Alpha-aware Retinex Gaussian surround

READ FIRST: `AGENTS.md`, then `GIMP_ALGORITHMS.md` (the MSRCR/Retinex section), then the PT-phase
deferral note in `PLAN.md` around line 3954.

This lane is fully independent of Lanes A, B, and D — it touches only `src/lib/retinex.ts` and its
test. It can run concurrently with any of them from its own worktree.

## Standing judgement this lane deliberately overturns

`PLAN.md` records this as **deliberately deferred**:

> the Retinex Gaussian *surround* still includes transparent RGB (minor illumination skew only near
> alpha=0 edges; the output stretch is already alpha-correct) — not worth a premultiplied-blur
> rewrite for a LOW cosmetic effect on a non-primary use case.

That reasoning was sound and the effect is genuinely small. The owner has since asked for it to be
closed, so this lane implements it. **If, while implementing, you find the change costs materially
more than the localised edit described below — e.g. it forces a rewrite of the box-blur kernels or
a measurable slowdown on opaque images — stop and report rather than pushing it through.** A LOW
cosmetic fix does not justify regressing the common path.

## The defect

`multiScaleRetinex` (`src/lib/retinex.ts:211`) splits RGB into float planes ignoring alpha:

```ts
chan[0][p] = data[i];  // raw RGB, including pixels whose alpha is 0
```

then blurs those planes directly for each surround scale (`:239`):

```ts
const blur = approxGaussianBlur(chan[c], width, height, sigma);
```

`approxGaussianBlur` is an unweighted 3×-box-blur approximation, so the arbitrary RGB stored under
`alpha === 0` pixels bleeds into the surround estimate of nearby *opaque* pixels. With the coarse
default scale (σ = 250) that contamination reaches far inside the visible region. The rest of the
pipeline is already alpha-correct: `simplestColorBalance` excludes transparent pixels from its
histogram and range (`:139`, `:160`) and passes their original RGB straight through (`:194`).

## Required fix

Normalised convolution — blur premultiplied colour and blur alpha, then divide:

- build a `Float32Array` alpha-weight plane `w[p] = data[p*4+3] / 255`
- blur `chan[c][p] * w[p]` and blur `w` with the **same** `approxGaussianBlur` at each sigma
- surround `= blurredPremultiplied[p] / max(blurredWeight[p], eps)`

Pick `eps` so a fully-transparent neighbourhood cannot produce a division blow-up, and make the
fallback for that case explicit and commented (surround is undefined there; the pixel's output is
discarded downstream anyway).

Keep the raw `logI` term as-is — it is the pixel's own value, not a neighbourhood estimate, and
transparent pixels' results are already discarded.

**Fast path:** when the layer is fully opaque, the weight plane is all 1 and the division is
identity. Detect that once (single pass over alpha) and skip both the extra blur and the divide,
so the overwhelmingly common case pays nothing. This is the difference between an acceptable fix
and a regression — do not skip it.

## Acceptance

- A regression test in `src/lib/retinex.test.ts` proving the surround no longer sees hidden RGB:
  construct an image with a bright opaque region adjacent to a region of `alpha = 0` carrying
  extreme RGB (e.g. pure white or pure black), and assert the opaque output is **identical** to the
  same image with the hidden RGB changed to a different extreme value. That equality is the whole
  point — a test that merely asserts "output changed" proves nothing.
- A test proving the fully-opaque fast path is byte-identical to today's output. Pin it against the
  current implementation's result so any future refactor of the blur cannot silently drift MSRCR.
- Existing `src/lib/retinex.test.ts` cases stay green.
- `npm run typecheck`, `npm run build`, and full `npx vitest run` clean.
- Benchmark the opaque path before/after on a realistic image (e.g. 4000×3000) and report both
  numbers. A slowdown over a few percent on opaque input means the fast path is wrong.
- Update the `PLAN.md` deferral note (line ~3954) from "Deferred (documented)" to closed, naming
  this lane, and check whether `GIMP_ALGORITHMS.md` states the surround formula — if it does, make
  it say the surround is alpha-weighted.

## Report

The eps you chose and why, the opaque-path benchmark numbers, and confirmation that the
hidden-RGB-invariance test fails against the pre-fix implementation (run it both ways — a
regression test that passes before the fix is not a regression test).
