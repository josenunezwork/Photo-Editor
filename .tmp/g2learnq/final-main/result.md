# Strict subject admission holds the three mismatched masks

The development replay found three correct new holds and zero false holds in 50 photos. The trigger for an admission-rule adjustment was more than two false holds.

## Pre-mortem

[The 13 checks recorded before the run](../pre-mortem.md) cover silent output changes, guard reach, false holds, neighbouring pixels, separate arms, thresholds, judge noise, latency and packing, receipt retention, data isolation and scope. Silent output changes and false holds did not reproduce. The actual issues were three masks that included graphics beyond the product, plus unrelated checks that failed on the pinned main revision as well.

## Photo review

The cyan panels show the mask used by the control at an alpha threshold of 128, alongside the source. I reviewed all three panels and verified they were byte-identical across both merged main revisions.

| Row | File prefix | Verdict | Mask mismatch |
|---:|---|---|---|
| 1 | `01ce020c10` | Correct hold | The mask includes the diagonal “CUSTOM” overprint and grey reference copy outside the cabinet, plus white gaps between those elements and the cabinet. |
| 9 | `267f018514` | Correct hold | The mask includes multi-line promotional lettering extending beyond the cabinet, parts of the grey reference copy and the separate “Private access” logo. |
| 50 | `d6e6336b96` | Correct hold | The mask follows both protruding ends of the diagonal “CUSTOM” overprint into the white background. |

The three photos show single cabinets. Disconnected foreground graphics triggered the classical `more-than-one-product` reason. The strict arm moved each from `auto-pass` to `escalate` with `required-role-missing` and `subject-unreliable` and zero renders. Three previously held photos acquired the subject diagnostic while remaining held.

## Replay summaries

Both final arms used merged source `bda65d312` on main `47801a7bd`. Main lacks the saved-role repeat entry point, so the control reverses only the strict patch from `663828de9` in the merged sources. The initial replay on main `1482625ec` returned the same dispositions and matched all 34 retained native outputs. The final run followed a second merge that included renderer updates.

```text
Control  50 checked, 37 automatic repeats, 13 held, 42 renders, 211.794 s
Strict   50 checked, 34 automatic repeats, 16 held, 39 renders, 161.659 s
Delta     3 new holds, 3 correct, 0 false, 0 recovered
Parity  50/50 input file hashes match, 34/34 shared native outputs byte-identical
Spending  0 provider calls, $0.00
```

The control reproduced the archived confidence dispositions and native output digests on all 50. The strict atlas ran for 45 photos, and the people check stopped five before atlas construction. The registered files supply no explicit subject masks. The two planted half-product masks for subject edits and backdrop protection each reached atlas construction four times with zero renders or changed preview or native bytes. One planted Tier-0 recovery case reached the atlas with zero renders. All three tests failed with the strict patch reversed and passed with it applied.

The 50 sources reach at most 1 MP. The lane evidence covers offline use at the sources’ native grids. Real 12 MP performance, fresh reserved-photo generalization and a new browser pass remain outside this replay.

## Checks

| Check | Result |
|---|---|
| Final control replay | `Test Files  1 passed (1)` · `Tests  1 passed (1)` |
| Final strict replay | `Test Files  1 passed (1)` · `Tests  1 passed (1)` |
| Direct focused role-path tests | `Test Files  3 passed (3)` · `Tests  21 passed (21)` |
| Three matte regressions with patch reversed | `Test Files  1 failed (1)` · `Tests  3 failed | 10 skipped (13)` |
| `npm run typecheck`, candidate and clean main | Exit 2 with the same `TS2540` in `methodRecipe.test.ts:150` |
| Contracts and packing, candidate and clean main | `Test Files  3 failed | 1 passed (4)` · `Tests  3 failed | 12 passed | 10 skipped (25)` |

The contract failures were the types-only export assertion in `layerProgramTypes.test.ts` and the stale helper fingerprint in `methodLocalCatalog.test.ts`. Packing measured 1,479 characters of headroom for `remove-mark` against the 1,500-character floor on both revisions. Typecheck passed on the first merge. On the second it failed because the malformed-recipe test assigns to the readonly `margin` property. The clean archive of `47801a7bd` produced the same diagnostic.

See [replay steps](../replay-procedure.md), [paired comparison](strict-comparison.json), [control rows](baseline.json) and [strict rows](strict.json).
