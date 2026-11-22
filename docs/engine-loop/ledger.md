# Image engine improvement ledger

Iterate on dev receipts and native crops. Freeze the candidate before the benchmark operator runs the complete score and shares held-out family totals. Keep the benchmark fixture bytes, routes, settings and judge fixed while comparing a candidate with main.

## Accept rule

The primary score is the candidate-minus-main difference in the fraction of visual rubric checks passed, paired by task, source and repeat. A recorded trial with no delivery or a terminal model or transport refusal earns zero. E15 scores each photo individually. Average matched repeats within each task-photo, then give each manifest task equal weight by dividing its weight across its photos. For the 90% percentile interval, draw 10,000 samples of whole source photos with replacement, carrying along every task that uses each photo. Repeats stay within their source. A cohort with fewer than two distinct paired photos has no interval.

Use complete, protocol-matched main and candidate scores for qualification. A gain on the fresh cohort requires the primary interval to lie above zero. An interval below zero indicates a regression, and an interval containing zero is inconclusive. Show the full held-out comparison and family regression alarms, and review measured preservation, delivery coverage, draft latency, spend and visual evidence alongside the score. Family and pass-count differences serve as diagnostics. A gain confined to dev or previously used photos remains unproven.

Report each arm's all-request and delivered-only photo-trial means and counts side by side. The secondary paired delivered-only result uses the trials both arms delivered. Report the approximate detectable difference before the verdict, using the observed paired photo-cluster standard error at 80% power and two-sided 10% significance. This estimate depends on the cohort's observed variance and sample size. The existing refusal limit still invalidates a run above 5%.

Judge crop coordinates stay with the judge. The benchmark controller and its outer timer use the requested task limit up to the app's 1,200 seconds. These changes require a fresh baseline for qualification.

## Split

| Set | Original dev tasks in scoring | Previous held-out tasks now in dev | Fresh held-out tasks |
| --- | ---: | ---: | ---: |
| Hard | 12 | 0 | 0 |
| Everyday | 10 | 15 | 24 |
| Difficulty ladder | 6 | 3 | 0 |
| Follow-up | 2 | 1 | 0 |
| Total | 30 | 19 | 24 |

T9 is the only quarantined fixture because its benchmark source and native comparison photo have different framing. Even a faithful enlargement can fail its fidelity check. Unsolved tasks stay in the frontier and earn the rubric credit they achieve. The ladder and follow-up reuse some hard-set photos.

Three scored repeats give 174 dev photo trials, including 57 in the `dev-retired-holdout` breakdown. The development catalogue adds nine photo trials per repeat. The fresh held-out set has 30 distinct source photos across 24 tasks, including two four-photo catalogue tasks. It contributes 90 photo trials over three repeats to both the `heldout` and `heldout-fresh` rows. The historical runs below used the earlier split and fixture set.

## Main baseline and repeatability

### Main at `ecc445d01` on 2026-11-21

Both commands used the merged scoring revision `26382ecbc` with Node 24.20.0, Codex CLI 0.169.0, and `gpt-6.2-sol` at ultrafast for planner, critic and judge. They ran both splits three times with eight workers and used OpenAI `gpt-image-2.6-sunburst` for image edits. Main B started with Main A’s `score.json` as its baseline.

| Run | Dev receipts | Held-out receipts | Terminal model or transport refusals | Wall time | Settled image spend | Outcome |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Main A | 120/120 | 57/57 | 0 | 1h 17m 44s | $2.924909 | Valid score, exit 0 |
| Main B | 47/120 | 19/57 | 0 | 27m 54s | $1.086921 | Budget stop, exit 2 |
| Combined | | | | | $4.011830 | Zero open reservations |

Both commands used the same $4.50 admission ledger with $0.50 reserved per paid edit. The 71 paid edits settled between $0.033339 and $0.086797. Main B stopped when the $0.488170 still available could no longer cover a new reservation. All dispatched edits settled and the ledger retained zero uncertain charges.

#### Main A per-family baseline

The pass denominator is task repeats. Brackets give the number judged, the observed and planned measurements, or the number of drafts that contributed a timing.

| Cohort | Family | Pass / planned (judged) | Mean rubric | Measured means (observed / planned) | Median first draft s (count) | USD / task |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| dev | background | 0/3 [0] | 0.000 | size 0.000 [0/3], white 0.000 [0/3] | — [0] | 0.000000 |
| dev | catalogue | 0/3 [2] | 0.625 | margin 0.629 [29/30], size 0.967 [29/30], white 0.920 [29/30] | 16.45 [30] | 0.000000 |
| dev | color-variant | 3/12 [12] | 0.736 | color 0.955 [6/6], edge 0.500 [6/6], outside 0.979 [6/6], size 1.000 [12/12] | 11.41 [12] | 0.013611 |
| dev | composite | 0/9 [9] | 0.389 | edge 1.000 [6/6], outside 0.971 [9/9], size 1.000 [9/9] | 59.83 [9] | 0.049010 |
| dev | exposure | 0/3 [3] | 0.667 | edge 0.884 [3/3], size 1.000 [3/3], tone 0.973 [3/3] | 14.21 [3] | 0.000000 |
| dev | framing | 0/6 [6] | 0.500 | margin 0.683 [6/6], size 0.000 [6/6], white 0.784 [6/6] | 8.68 [6] | 0.000000 |
| dev | glass | 0/12 [12] | 0.583 | edge 1.000 [6/6], outside 0.914 [12/12], size 1.000 [12/12] | 47.75 [12] | 0.004552 |
| dev | old-badge | 13/18 [18] | 0.907 | edge 1.000 [6/6], outside 1.000 [18/18], size 1.000 [18/18], white 0.923 [9/9] | 11.87 [18] | 0.000000 |
| dev | overlay-text | 6/18 [18] | 0.500 | edge 0.959 [9/9], outside 1.000 [18/18], overlay 0.891 [6/6], size 1.000 [18/18], white 1.000 [6/6] | 29.41 [18] | 0.030629 |
| dev | straighten | 0/3 [0] | 0.000 | size 0.000 [0/3] | 32.31 [3] | 0.000000 |
| dev | upscale | 0/6 [6] | 0.542 | size 1.000 [6/6] | 1.97 [6] | 0.000000 |
| heldout | background | 0/6 [2] | 0.111 | size 0.333 [2/6], white 0.333 [2/6] | 59.78 [4] | 0.062579 |
| heldout | color-variant | 1/6 [6] | 0.667 | color 0.962 [6/6], edge 0.993 [6/6], size 1.000 [6/6] | 24.66 [6] | 0.027205 |
| heldout | composite | 1/6 [6] | 0.667 | edge 1.000 [6/6], outside 0.999 [6/6], size 1.000 [6/6] | 55.92 [6] | 0.054658 |
| heldout | exposure | 0/3 [3] | 0.667 | edge 1.000 [3/3], size 1.000 [3/3], tone 1.000 [3/3] | 11.35 [3] | 0.046913 |
| heldout | framing | 0/3 [3] | 0.667 | margin 0.000 [3/3], size 1.000 [3/3], white 1.000 [3/3] | 15.77 [3] | 0.000000 |
| heldout | glass | 2/9 [9] | 0.667 | edge 1.000 [6/6], outside 0.996 [9/9], size 1.000 [9/9] | 39.96 [9] | 0.054431 |
| heldout | old-badge | 5/6 [6] | 0.944 | edge 1.000 [6/6], outside 1.000 [6/6], size 1.000 [6/6], white 0.992 [6/6] | 12.46 [6] | 0.000000 |
| heldout | overlay-text | 5/15 [9] | 0.400 | edge 0.600 [9/15], outside 0.600 [9/15], overlay 0.824 [6/6], size 0.600 [9/15], white 0.329 [3/9] | 14.07 [9] | 0.014484 |
| heldout | upscale | 0/3 [0] | 0.000 | size 0.000 [0/3] | — [0] | 0.000000 |
| heldout-fresh | background | 0/3 [0] | 0.000 | size 0.000 [0/3], white 0.000 [0/3] | 80.51 [1] | 0.062901 |
| heldout-fresh | color-variant | 0/3 [3] | 0.556 | color 0.924 [3/3], edge 0.986 [3/3], size 1.000 [3/3] | 18.14 [3] | 0.054410 |
| heldout-fresh | composite | 0/3 [3] | 0.556 | edge 1.000 [3/3], outside 0.999 [3/3], size 1.000 [3/3] | 27.87 [3] | 0.054461 |
| heldout-fresh | framing | 0/3 [3] | 0.667 | margin 0.000 [3/3], size 1.000 [3/3], white 1.000 [3/3] | 15.77 [3] | 0.000000 |
| heldout-fresh | glass | 2/6 [6] | 0.778 | edge 1.000 [3/3], outside 1.000 [6/6], size 1.000 [6/6] | 39.70 [6] | 0.054384 |
| heldout-fresh | old-badge | 3/3 [3] | 1.000 | edge 1.000 [3/3], outside 1.000 [3/3], size 1.000 [3/3], white 1.000 [3/3] | 10.37 [3] | 0.000000 |
| heldout-fresh | overlay-text | 2/6 [3] | 0.444 | edge 0.500 [3/6], outside 0.500 [3/6], overlay 1.000 [3/3], size 0.500 [3/6], white 0.000 [0/3] | 12.06 [3] | 0.018086 |
| heldout-fresh | upscale | 0/3 [0] | 0.000 | size 0.000 [0/3] | — [0] | 0.000000 |

#### Main A versus Main B repeatability

| Family coverage | Absolute pass difference | Absolute mean rubric difference | Absolute measured-check differences | Absolute first-draft median difference | Absolute USD/task difference |
| --- | --- | --- | --- | --- | --- |
| All 28 dev, held-out and fresh held-out family rows | Unavailable | Unavailable | Unavailable | Unavailable | Unavailable |

Main A establishes the historical baseline. The original Main B stopped with 66 of 177 receipts and produced no score. The score, partial receipts and shared ledger are saved in the private experiment archive under `loopnoise2.report/`.

#### Offline validation of the paired scorer

Replayed the dev receipts from `loopnoise2.report/main-a` and the completed `loopnoise6.report/main-b`. Both saved scores identify revision `26382ecbc` with the same protocol and fixture digest. After removing the three T9 receipts on each side, the comparison pairs 117 trials over 30 manifest tasks and 29 distinct sources.

| Replay | Primary rubric difference | 90% interval | Approximate detectable difference | Verdict |
| --- | ---: | ---: | ---: | --- |
| Main B vs. Main A | −0.0016 | [−0.0248, +0.0159] | 0.0295 | Inconclusive |
| Main A vs. itself | 0.0000 | [0.0000, 0.0000] | 0.0000 | Inconclusive |
| Main B with a planted gain vs. Main A | +0.0329 | [+0.0021, +0.0544] | 0.0391 | Improvement detected |

For the planted gain, select alternate task IDs in sorted order, covering 15 of 30 tasks. Add 0.10 to their delivered trial rubrics up to a maximum of 1.0. This changed 31 Main B trials and preserved the original receipts. The unmodified Main B delivered 103 of 117 trials with a delivered-only mean of 0.6335. Main A delivered 110 of 117 with a mean of 0.6333. The catalogue family alarm still flagged a drop, with an interval of [−0.2417, −0.0833]. These saved runs used the earlier harness and cost $0 to rescore. New qualification still needs fresh protocol-matched runs.

### Earlier attempts

Both attempts on 2026-11-21 used engine revision `06114bb6772c85c94471fb29f0bebb1fe2f2edb9` and evaluator revision `87b01c494`. They planned 177 photo trials each with three repeats of both splits, eight workers, Codex Sol `gpt-6.2-sol` at ultrafast for planner, critic and judge, and OpenAI `gpt-image-2.6-sunburst` for image edits.

| Run | Dev receipts | Held-out receipts | Command wall time | Status | Settled image spend |
| --- | ---: | ---: | ---: | --- | ---: |
| Main A | 60 / 120 | 22 / 57 | 32m 19s | Invalid, Codex planner refusal, exit 2 | $1.222791 |
| Main B | 13 / 120 | 0 / 57 | 2m 52s | Invalid, Codex planner refusal, exit 2 | $0.000000 |
| Combined | | | | Zero open reservations | $1.222791 |

Codex subscription probes succeeded before each attempt and after Main A’s stop. Both runs stopped on `provider-refused` in different trials. The refusal receipts carried no HTTP status or quota classification. The evaluator produced no `score.json` for either run, so the baseline and run-to-run differences remain pending.

| Family coverage | Pass count difference | Mean rubric difference | Measured-check differences | First-draft median difference | USD/task difference |
| --- | --- | --- | --- | --- | --- |
| All dev, held-out and fresh held-out families | Unavailable | Unavailable | Unavailable | Unavailable | Unavailable |

The benchmark operator authorized a shared $6.00 admission cap with $0.50 reserved per edit. The evaluator counts settled charges and open reservations before each paid dispatch and stops when a reported edit charge exceeds its reservation. Main A settled 21 edits at $0.054188–$0.086352 each, with no fail-closed charges. The partial family summaries, stop receipts and shared budget ledger are in the private experiment archive under `loopnoise1.report/`. Use those summaries for diagnosis. Qualification requires two complete scores for the noise measurement.

Historical evidence for context. The hard set fell from 9/39 Sol visual passes in round 16 to 7/39 in round 18b. All seven passes in round 18b were badge removals. The earlier everyday, ladder and follow-up run judged 63 delivered images with 15 passes from 72 trials. It logged eight Codex planner or critic rate refusals and is ineligible as a baseline. Neither historical run used the full split and three-repeat scoring protocol. Sources are `engbench18b-report.md` and `benchset2-report.md` in the experiment report archive.

## Rejected or unproven

- **Glass, `engglass4`** — Both live T1 repeats scored 2/4. The subsequent lighting change was tested offline.
- **Glass, `glassreal2`** — T1 and T13 each scored 2/4 on both repeats. Four pane-scoped paid drafts passed structure, and all four selected drafts still failed interior realism and plausible glass.
- **Glass, `glassground1`** — Round 18b offline crops showed stronger shelf contact and fewer bright rims. No new Sol verdict.
- **Mailbox, `engmailbox45`** — All six T4/T5 first drafts from the previous benchmark failed structural replay even with the stroke-only mask. All six historical trials scored 0/4. No fresh judge run.
- **Mailbox, `engt3shadow`** — T3 replay flagged 16 edges versus 86 before the change, with pixel identity outside the mask. T4 and T5 were unchanged. No fresh judge run.
- **Mailbox, `engmailbox6`** — T3/T4/T5 passed the offline structure gate, with zero changes outside the mask and every alpha byte preserved. Some T4 rail traces remained. No fresh judge run.
- **Mailbox, `mailboxhw1`** — T3 replay reduced damaged edges from 19 to 3, or from 22 to 4 in refinement. Native crops still showed some specks around hardware. No fresh judge run.
- **Upscale, `engupscale1`** — T9/T10 delivered 1000 × 1000 local drafts with sharper handles than bicubic and visible softness in small lettering. No new Sol verdict.
- **Upscale, `engupscale2`** — All six repeats failed Sol’s sharpness check. Mean rubric fell from 2.67 to 2.33 on T9 and from 2.00 to 1.33 on T10.
- **Upscale, `engupscale3`** — All four paid OpenAI drafts failed structure. The four delivered local fallbacks were byte-identical to their bases and failed Sol’s sharpness check.
- **Composite, `compseam1`** — All three revised local replays cleared the base-seam check. R2 and R3 still had separate panel findings. No new Sol verdict.
- **Composite, `engcomp3`** — Offline replay reduced the sampled under-relit metal from 1,044 to 2 pixels versus the starting replay and bright floor columns from 46 to zero. The edit preserved protected pixels. No new Sol verdict.
- **Recolor, `recolorrims1`** — Offline 200% crops improved T11/T12 handle rims. All three historical T12 drafts had already reached ready with visible rim damage. The technique still missed eyelets in a native shoe-photo crop. No new Sol verdict.
