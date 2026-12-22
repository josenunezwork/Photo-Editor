# ADR draft — Content-Aware Fill runs its long loops natively and searches thin selections sparsely

## Status

Proposed. Decided by the fill-speed lane on the owner's instruction to make large, thin and striped fills much faster
without a worse result. Builds on [ADR 0282](0282-content-aware-fill-and-smooth-fill-finish-at-full-size.md); its method is unchanged.

## Context

Half of a 48 MP photo took 26 s. A selection that is thin everywhere was far worse: ten cables took 141 s and wide
stripes over a 12 MP photo took 36 minutes. A thin hole is small enough for a patch to see across at any size, so
the fill never shrinks the photo first, and its opening search tried 4,000 places for every one of tens of thousands
of pixels.

## Decision

**The same answer, computed with less work.** Most of the gain changes no byte: a patch comparison stops once it
cannot win, joins that did not change are not looked at again, copies inside one piece skip the join tests, and the
long loops run as WebAssembly with SIMD (`native/fill-wasm`). The TypeScript stays as the reference and the fallback.
Tests require both to give the same bytes, so a fill never depends on which one ran. Single-precision SIMD may only
rule a candidate out, with a margin; whatever is kept or compared is computed exactly and in the reference's order.

**A thin selection is searched sparsely.** Above 40 million opening comparisons, each pixel tries a sample of the
photo (never fewer than 24 places) plus what its neighbours found and what lies close to the hole, and then gets three
extra rounds of search at shrinking distances. This does change the result. On product photos and drawn scenes the
error against the hidden original, colour, and detail stayed level, and each version had the same faults in the same
places at 100 %. Where a hard edge crosses a stripe, the new smear can be slightly wider.

**Lighting is read from a half-size copy when the coarsest level is above 400,000 pixels.** It is a smooth surface.

**One native instance for each run, inside the fill's own worker.** Cancel still ends the worker, whatever it is
doing. The long sparse search reports progress after each round.

## Result

Median of three runs on an idle M5 Ultra; peak memory of the process.

| Selection | Before | After | Without WebAssembly | Memory before → after |
|---|---|---|---|---|
| Small box | 0.20 s | 0.11 s | 0.19 s | 136 → 160 MB |
| 5 MP region | 1.08 s | 0.63 s | 1.03 s | 352 → 412 MB |
| Over half of 12 MP | 5.22 s | 2.33 s | 4.87 s | 641 → 653 MB |
| Half of 48 MP | 26.2 s | 10.5 s | 24.5 s | 1,932 → 2,175 MB |
| Wide bands, 12 MP | 14.6 s | 4.24 s | 10.9 s | 689 → 669 MB |
| Thin cables, 12 MP | 141 s | 4.08 s | 7.0 s | 731 → 1,061 MB |
| Stripes, 12 MP | 2,150 s | 11.0 s | 21.0 s | 660 → 1,101 MB |

The first five are byte for byte what they were. `scripts/bench/textureFill.ts` repeats the measurement.

## Consequences

- 23 kB (compressed) more in the install list, loaded only by the first fill.
- A change to the fill's maths must be made in both languages. The byte tests fail otherwise.
- Large solid holes gained 2.2 to 2.5 times, short of the 3 aimed for. What is left is spread evenly over the search,
  the full-size copy and the seams. More would need several threads or a different method.
- Native code cannot return memory while it runs, so thin and striped fills peak about 400 MB higher.
