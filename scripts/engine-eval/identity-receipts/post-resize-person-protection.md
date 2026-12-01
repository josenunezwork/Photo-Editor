# Post-resize person protection

The fast landing guard compared main `4d9147559de342ac49abd3570beef69dd562c293` with implementation `30ce8ea863941068e70ff3e0be62e40f81015f21`. It reported 94 identical working removal outputs and one identical 16 MP native Keep, with zero allowed or unexpected differences in 283.53 seconds. The three banks contained 52 rehearsal cases, 14 retained inputs and 28 physics-v2 cases. The local worker image was `sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3`.

The full local comparison is `.tmp/rfix2b/landing.json` with SHA-256 `1caaf4746c506589bfe6b235391a9e4215e10aabc8c0d5ad419bf6faf391a7d5`. The removal banks run on an unframed grid. The dedicated tests cover the post-resize path.

On main, the post-resize patch wrote 46 pixels on a protected boundary and measured zero violations. The fix measured all 46 and withheld the draft. In the competition test, both candidates failed the protection check with 46 violations each. Reverting only the competition projection yielded zero for both. The adjacent-background and intentional-person-edit controls passed.

| Verification | Result |
| --- | --- |
| Typecheck and conflict-marker scan | Pass |
| Targeted Vitest files | 208 passed across 3 files |
| Runtime folder | 653 passed across 44 files |
| Worker folder | 1,942 passed across 151 files on the four-worker rerun |
| Packing guard | 11 passed and 14 filtered out, with at least 1,500 characters of headroom |
| Chromium harness at 1440 × 900 | Protected patch withheld. Adjacent patch had zero protected writes in preview and in Keep from a 4,000 × 4,000 development photo with a planted mask. |

The first worker run had one reservation-ledger lock assertion failure. The ledger file passed all 16 tests in isolation on both the branch and main. The browser harness used a local planner reply and the production flow and Keep renderer. The checks made zero paid calls.
