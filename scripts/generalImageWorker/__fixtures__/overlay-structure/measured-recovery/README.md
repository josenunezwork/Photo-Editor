# Measured overlay recovery

These are offline replays of development photos. The three mailbox source PNGs in the parent directory match the saved working pixels exactly. R12 uses the saved planted caption and an ink-only crop of its clean reference. The crop starts at x = 411, y = 541.

The live reports retain source and result PNGs for these tasks. The exact worker mattes were absent, so the replays use these reproducible permissions.

| Fixture | Replay permission |
| --- | --- |
| T5 r4 grounded | The combined revision’s classical `find` result for the saved normalized bounds [1300, 1700, 8850, 8000] and the noun “red promotional overlay text.” |
| T5 r4 live change | Pixels changed in the combined draft. |
| T3 r1 | Pixels changed in the combined draft, split at source rows 345 and 490 into the three words. |
| T4 r1 and R12 r1 | Pixels changed in the archived main draft. |

The strong-red ceilings are from worker revision `b5704fb47` on the same source and permission. Where the main measured route refused, the baseline is the archived main fallback clipped to the replay permission. Strong red means R − max(G, B) ≥ 40. The nameplate contrast uses the 95th minus the 5th luminance percentile. R12 checks RGB mean absolute error against the known ink support.
