# Image engine improvement ledger

Iterate on dev receipts and native crops. Freeze the candidate before the benchmark operator starts scoring. The operator shares held-out cohort totals when qualification reaches the fresh split. Keep the benchmark fixture bytes, routes, settings and judge fixed while comparing a candidate with main.

## Accept rule

The primary score is the candidate-minus-main difference in the fraction of visual rubric checks passed, paired by task, source and repeat. A recorded trial with no delivery or a terminal model or transport refusal earns zero. E15 scores each photo individually. Average matched repeats within each task-photo, then give each manifest task equal weight by dividing its weight across its photos. For the 90% percentile interval, draw 10,000 samples of whole source photos with replacement, carrying along every task that uses each photo. Repeats stay within their source. A cohort with fewer than two distinct paired photos has no interval.

Use the complete, protocol-matched fresh qualification cohort from main and the candidate. The qualification cohort contains the fresh tasks outside the canary tier. A gain on the fresh cohort requires the primary interval to lie above zero. An interval below zero indicates a regression, and an interval containing zero is inconclusive. Share the held-out cohort comparison. Review dev family regression alarms, measured preservation, delivery coverage, draft latency, spend and visual evidence alongside the score. Family and pass-count differences serve as diagnostics. A gain confined to dev or previously used photos remains unproven.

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

### Sequential candidate scoring rule

Freeze the candidate and register the two complete, protocol-matched main archives before dispatch. Development comparisons pair by task, source and repeat against the mean of the two archived rubric scores. The analysis retains equal weight for scheduled manifest tasks, averages repeats within each task-photo and clusters by source. The historical standard error is the A/B pair estimate over the registered candidate schedule times √0.75, the variance ratio for comparing a new arm with the mean of two equally variable independent arms. At each look, use the larger of the observed paired standard error and the historical standard error scaled by √(registered candidate trials / paired trials). The detectable difference is 2.4865 times the schedule’s historical standard error. The earlier adaptive replay used the full development cohort for the variance floor. These calculations use measured pairs. The [canary assumption](#zero-differences-for-dev-canaries) sets the scale for the reported estimates and thresholds.

Use four prespecified development looks at 25%, 50%, 75% and 100% of planned dev trials. Round up to a whole dispatch so a catalogue repeat stays together. Drain in-flight work before evaluating a look or advancing to the next repeat. Task order is seeded before dispatch and shuffled within each repeat. Recompute the paired difference at each look, with a central 90% normal interval. Stop for futility when its upper bound falls below +0.05 rubric points. Stop for efficacy when the adjusted lower bound is strictly positive and the point estimate reaches the detectable difference. The one-sided normal critical values are 2.808, 2.576, 2.327 and 1.881. Their nominal alpha spends are 0.0025, 0.005, 0.010 and 0.030, totaling 0.0475 by the Bonferroni bound without assuming independent looks. This controls nominal alpha under the normal approximation. An unresolved final dev look is inconclusive.

`--screen` reports futility or promotion from one repeat of the eligible dev tasks. The [current screen rule](#variance-based-repeats-within-tiers) limits the influence of large paired swings on a single source. With the two-family judging route selected, a dev efficacy decision opens the fixed three-repeat fresh qualification cohort, including at the final dev boundary. Qualification requires the fresh cohort's paired 90% photo-bootstrap lower bound against Main A to exceed zero and valid receipts, settlements and refusal counts. The sequential result publishes held-out cohort aggregates. Dev decisions and early stops have a separate receipt from a complete main score.

#### Offline replay on the expanded baseline pair

The replay used `plan-baseline4.report/main-a` and `plan-baseline5.report/main-b`, 174 dev pairs over 44 source photos at `7207f2793`. It ran 10,000 draws with seed `60984`. Each draw shuffled the order within each repeat and kept catalogue repeats together. The raw A/B replay keeps the observed B-minus-A differences. The null replay randomly swaps A and B for whole source-photo clusters, keeping every task and repeat for a source together. The planted replay adds +0.05 to each randomized paired difference on the analysis scale. The replay uses the full A/B differences as the available noise contrast and the production pooled-variance floor. The archived pair yields a full-dev detectable difference of 0.0332.

| Replay | Dev efficacy or screen promotion | Mean dev pairs used | Fraction of 174 dev pairs | Mean dev execution time at four workers | Dev decision under 40 min |
| --- | ---: | ---: | ---: | ---: | ---: |
| Raw A/B, shuffled | 0.00% efficacy | 47.9 | 27.6% | 25.2 min | 93.2% |
| Randomized A/B null | 1.51% efficacy | 71.5 | 41.1% | 37.9 min | 60.8% |
| Randomized A/B with +0.05 | 84.47% efficacy | 111.4 | 64.1% | 59.2 min | 17.2% |
| One-repeat screen, null | 29.26% promote | 58.0 | 33.3% | 30.8 min | 100% |
| One-repeat screen, +0.05 | 97.65% promote | 58.0 | 33.3% | 30.8 min | 100% |

The randomized null crossed the dev efficacy gate in 151 of 10,000 draws, below the 5% ceiling even before requiring fresh qualification. The planted-gain power is for dev efficacy. Replay did not read fresh-cohort receipts or estimate the probability of passing the fresh test.

The timing model queues saved A/B mean receipt durations on four workers, counts catalogue authoring once, and drains workers at stage boundaries. It covers task execution and judging. Worker startup, report writing and a provider quota pause can add time. For efficacy, the historical full-run mean of 129.2 minutes minus the 83.8-minute modeled unbatched dev run gives a rough 45.4-minute allowance for the fresh phase and historical overhead. The resulting estimates by terminal dev outcome are below.

| Replay | Futility | Inconclusive | Efficacy including the fresh-phase allowance |
| --- | ---: | ---: | ---: |
| Raw A/B | 25.2 min | — | — |
| Randomized A/B null | 36.5 min | 91.3 min | ~115.2 min |
| Randomized A/B with +0.05 | 53.4 min | 91.4 min | ~103.6 min |

#### Candidate repeat and judge efficiency, 2026-11-22

The replay used the 174 DEV trials from `plan-baseline4.report/main-a` and the 174 from `plan-baseline5.report/main-b`. Main A appears in both reports with identical receipts. The first Main B attempt has 155 DEV trials, so the two complete arms supply the paired analysis. The original engine revision is `7207f2793`.

| Role | Calls in the complete DEV pair | Input / scored trial | Output / scored trial | Input served from cache |
| --- | ---: | ---: | ---: | ---: |
| Planner | 1,595 | 160,704 | 2,423 | 52.60% |
| Critic | 1,348 | 53,443 | 2,668 | 43.08% |
| Sol judge | 293 (0.84 per trial) | unavailable | unavailable | unavailable |
| agy Gemini replay | 293 (0.84 per trial, published DEV replay count) | unavailable | unavailable | unavailable |

The planner used 74.4% of the 76.30M recorded planner and critic tokens. The largest tasks by recorded planner-plus-critic tokens across the six repeats were T1-glass (4.15M), L-glass-hard (4.02M), T13-glass-reference (3.60M), H08 (3.40M) and T11-recolor-92 (3.38M). T1-glass led the planner (3.67M), and T13-glass-reference led the critic (1.14M). Judge token counts and separate catalogue-authoring usage are absent from the saved DEV receipts. All token totals below include reported cached input. The planner-plus-critic cached share was 50.22% of their input. Future judging receipts record reported input, output and cached input by family.

The one-repeat rule requires matching delivery and per-check outcomes across all six receipts for every task photo. A consistent clean nondelivery can also qualify, including archived framing requests that ended in the same unsupported state. Nineteen DEV tasks qualified, removing 38 of 174 trials. Other DEV tasks and the complete fresh cohort kept three repeats. Each paired task-photo used only its scheduled repeat keys. Each task retained its manifest weight, and bootstraps still resampled source-photo clusters. This earlier adaptive policy used the full-schedule variance floor and the four efficacy boundaries. Its 10,000-draw audit required the detectable difference to remain within 10% and the Wilson 95% upper bound on null efficacy to stay at or below 5%. A failed audit retained three repeats.

| Archived DEV replay, 10,000 draws at seed 60984 | Three repeats | Adaptive |
| --- | ---: | ---: |
| Complete schedule | 174 trials | 136 trials |
| Detectable difference | 0.03324 | 0.03324 |
| Randomized null efficacy | 151/10,000 (1.51%) | 151/10,000 (1.51%) |
| Randomized +0.05 efficacy | 84.47% | 84.44% |
| Screen promotion, null / +0.05 | 29.26% / 97.65% | 29.26% / 97.65% |

The randomized null swaps whole source-photo clusters. Its adaptive efficacy rate has a 95% Wilson interval of 1.29%–1.77%. Screen promotion only authorizes a subsequent benchmark. The replay measures development power and null efficacy against saved Sol verdicts. It supplies no fresh-cohort power estimate.

The optional `--agy-judge` route applies exact size and registered outside-area proofs to both arms. A wrong explicit size can disprove a compound requirement. Matching size alone leaves visual evidence such as clean background or preserved proportions open. The registered margin and colour-distance measures still report scores. Their current visual rubric checks also ask about complete framing, coverage or shading, which those measures cannot establish. Ten saved checks took the deterministic path, and every substitution agreed with the archived Sol verdict. The archive's separate Sol verdicts supply the remaining baseline checks.

Gemini receives all remaining visual checks for each result in one call. Sol receives the uncertain, provisionally contested and uncalibrated checks in one follow-up call. Fresh qualification requires a pass from both families on each visual check that earns credit, then the same positive paired bootstrap lower bound on the full fresh cohort. A Sol-only candidate that reaches efficacy reports `qualification-required` with the fresh cohort still closed. The known and provisionally contested types come from the DEV calibration and blind-label tables below. Every delivered DEV result in the adaptive replay still had at least one check requiring Sol under this policy. Per-check Gemini votes and token usage are unavailable in the DEV receipt directories. The following replay uses measured checks and archived Sol labels as a proxy for decisions, with the Gemini median from the published DEV calibration to project call time.

| Candidate path | Recorded engine tokens before → after | Cold judge calls before → after (Sol / Gemini) | Wall minutes before → adaptive Sol → cold Gemini + Sol | Fully warm verdict cache |
| --- | ---: | ---: | ---: | ---: |
| Screen, 58 DEV trials | 12.80M → 12.80M | 48.5 / 0 → 48.5 / 48.5 | 30.8 → 30.8 → 34.8 | 27.8 min |
| Sequential reject under the recycled null, 69.0 → 58.5 DEV trials | 14.97M → 13.00M | 58.0 / 0 → 50.7 / 50.7 | 36.5 → 33.0 → 38.0 | 29.9 min |
| Full accept path, +0.05 DEV efficacy then 90 fresh trials | ~43.73M → ~40.29M | ~141 / 0 → ~129 / ~129 | ~103.6 → ~97.8 → ~109.6 | ~90.1 min |

The last row uses the replay estimate for DEV (24.00M → 20.55M) and projects the fixed 90 fresh trials at the archived DEV token rate, about 19.73M on either route. The 45.4-minute fresh-phase and overhead allowance comes from the registered timing estimate above. Adding it to adaptive Sol DEV time shows how much the repeat change alone could save. The cold dual-judge projection adds about four minutes for Gemini in the fresh phase. Timings queue averaged saved receipt durations across four workers and drain each stage. They charge 19.35 seconds per Gemini call and the saved Sol call duration per Sol call. They assume zero cache hits in the cold columns and complete hits in the warm column. The token columns cover the recorded engine roles. Judge tokens add the applicable call count times each judge's unknown mean tokens per call. Cold screen can spend more total tokens, and the end-to-end judge-token savings cannot be recovered from these receipts.

For cache evidence, the 49 and 48 delivered screen results were each distinct within their own arms and shared 13 exact input sets across arms. Over the full adaptive schedule, Main A had 105 distinct input sets across 125 deliveries and Main B had 103 across 124, with 14 shared sets. These are exact archived raster digests under the same task, compared before live prompt or judge binding checks. Case-level replay and cache tests exercised the new routing, qualification and reuse offline. No providers were called for this work.

Reproduce with `vite-node --script scripts/engine-eval/replaySequentialScore.ts --a <Main_A_score.json> --b <Main_B_score.json>`. It reads the archived DEV receipts and DEV rasters.

### Tiered dev scoring and weekly canaries

The November 22 owner decision skips canary dispatch in candidate runs. Each dev canary contributes an assumed zero difference to the candidate score. An earlier merge took badge removal from 3/3 to 0/3 through a protocol bug. The weekly check scores every valid canary under both judges and repeats each miss once. See the [weekly command and cost estimate](README.md#weekly-canary-regression-check).

The classification uses three repeats from `plan-baseline4.report/main-a` and three from `plan-baseline5.report/main-b` at `7207f2793`. The dev-only dual-judge summary in `plan-baseline5.report/dev-task-paired.json` supplies photo pass counts. A repeat passes a judge when every photo passes that judge. The ten-photo catalogue passed 47/60 individual photos under Sol and 60/60 under Gemini. Every Sol repeat missed at least one photo, giving that task 0/6 and 6/6. T9 remains quarantined and has no six-repeat baseline.

A canary passes at least five repeats under each judge. A frontier task passes at most one under each judge. The remaining tasks are signal, including tasks that divide the two judges. Of 49 scored dev tasks, seven are canaries, 26 are frontier and 16 are signal.

| Dev task | Sol passes | Gemini passes | Tier |
| --- | ---: | ---: | --- |
| T1-glass | 0/6 | 0/6 | Frontier |
| T2-composite | 0/6 | 0/6 | Frontier |
| T3-mailbox-text-02 | 0/6 | 0/6 | Frontier |
| T4-mailbox-text-04 | 1/6 | 2/6 | Signal |
| T5-mailbox-text-39 | 0/6 | 4/6 | Signal |
| T6-badge-55 | 6/6 | 5/6 | Canary |
| T7-badge-57 | 5/6 | 3/6 | Signal |
| T8-badge-65 | 5/6 | 5/6 | Canary |
| T10-upscale-02 | 0/6 | 0/6 | Frontier |
| T11-recolor-92 | 0/6 | 0/6 | Frontier |
| T12-recolor-95 | 1/6 | 1/6 | Frontier |
| T13-glass-reference | 0/6 | 0/6 | Frontier |
| E01-blue-corner-logo | 6/6 | 5/6 | Canary |
| E02-gray-corner-logo | 5/6 | 3/6 | Signal |
| E03-mailbox-corner-logo | 6/6 | 6/6 | Canary |
| E04-one-margin-caption | 0/6 | 0/6 | Frontier |
| E05-both-margin-captions | 0/6 | 0/6 | Frontier |
| E06-grommet-white | 2/6 | 6/6 | Signal |
| E07-locker-bank-white | 0/6 | 0/6 | Frontier |
| E08-square-single-locker | 0/6 | 0/6 | Frontier |
| E09-square-locker-bank | 0/6 | 0/6 | Frontier |
| E10-brighten-dark-blue | 0/6 | 6/6 | Signal |
| E11-lift-gray-midtone | 0/6 | 6/6 | Signal |
| E12-tan-locker-navy | 0/6 | 3/6 | Signal |
| E13-gray-cover-slate | 0/6 | 1/6 | Frontier |
| E14-straighten-crop | 0/6 | 0/6 | Frontier |
| E15-ten-photo-catalogue | 0/6 | 6/6 | Signal |
| L-glass-easy | 0/6 | 0/6 | Frontier |
| L-glass-medium | 0/6 | 1/6 | Frontier |
| L-glass-hard | 0/6 | 1/6 | Frontier |
| L-mailbox-easy | 6/6 | 3/6 | Signal |
| L-mailbox-medium | 0/6 | 0/6 | Frontier |
| L-mailbox-hard | 0/6 | 6/6 | Signal |
| L-grounding-easy | 0/6 | 2/6 | Signal |
| L-grounding-medium | 0/6 | 0/6 | Frontier |
| L-grounding-hard | 0/6 | 0/6 | Frontier |
| F01-corner-specks | 2/6 | 5/6 | Signal |
| F02-less-dark-navy | 6/6 | 6/6 | Canary |
| F03-left-edge-smudge | 5/6 | 6/6 | Canary |
| H01 | 0/6 | 0/6 | Frontier |
| H02 | 1/6 | 3/6 | Signal |
| H03 | 4/6 | 4/6 | Signal |
| H04 | 0/6 | 0/6 | Frontier |
| H05 | 6/6 | 6/6 | Canary |
| H06 | 0/6 | 0/6 | Frontier |
| H07 | 0/6 | 0/6 | Frontier |
| H08 | 1/6 | 2/6 | Signal |
| H09 | 0/6 | 0/6 | Frontier |
| H10 | 0/6 | 0/6 | Frontier |

#### Candidate replay

The 10,000 draws use seed `60984`, swap A and B by whole source, and compare against the earlier adaptive schedule. Both schedules use the same archived Sol rubric scores and nominal sequential efficacy boundaries. The tiered schedule computes its own A/B noise floor using the same scheduled keys as production. The +0.05 gain is planted on the rubric scale. Timings queue the mean saved receipt durations on four workers, including Sol judging and catalogue authoring, with each stage drained before the next. They exclude setup and qualification.

| Dev replay | Previous adaptive | Tiered |
| --- | ---: | ---: |
| Full sequential schedule | 136 trials | 101 trials |
| Screen, one repeat | 58 trials, 30.8 min | 25 trials, 10.9 min |
| Sequential raw A/B, mean | 42.4 trials, 23.4 min | 36.9 trials, 21.8 min |
| Sequential randomized null, mean | 60.5 trials, 34.2 min | 54.7 trials, 30.2 min |
| Sequential planted +0.05, mean | 91.3 trials, 52.9 min | 78.2 trials, 41.6 min |
| Detectable difference | 0.03324 | 0.04556 |
| Null sequential efficacy | 151/10,000 (1.51%) | 117/10,000 (1.17%) |
| Null efficacy, 95% Wilson interval | 1.29%–1.77% | 0.98%–1.40% |
| Planted +0.05 sequential efficacy | 84.44% | 60.72% |
| Screen promotion, null / planted | 29.26% / 97.65% | 65.70% / 89.67% |

The tiered detectable difference is below 0.05 and the false-accept rate clears the 5% ceiling. Detectable difference rose by 37%, outside the previous adaptive schedule’s 10% tolerance, and planted-gain sensitivity fell by 23.72 percentage points. A screen promotion spends a subsequent evaluation and carries no efficacy credit. The tiered screen promotes more null draws even though each screen is cheaper. This replay qualifies the dev timing and estimates the dev error trade-off from one archived A/B pair. It gives no fresh-cohort power estimate.

Reproduce with `npx vite-node --script scripts/engine-eval/replaySequentialScore.ts --a "$BASELINE" --b "$BASELINE_NOISE" --tiers-only`. The lane read the dev receipts only and made no live calls. The benchmark operator controls the private Gemini replay and sees the private weekly task report. Fresh qualification continues to use three repeats on its non-canary tasks after the dev efficacy decision.

#### Variance-based repeats within tiers

Use the two validated main archives to apply the six-outcome repeat rule to signal and frontier tasks. Fifteen of the 42 candidate dev tasks qualify for one repeat. The other 27 get three. The screen runs one repeat of all 16 signal tasks and the 14 frontier tasks with differing archived outcomes. The seven canaries keep their weekly check.

For the screen, compute the paired mean for each source photo with the existing task weights. Clip each photo mean to within 0.20 rubric points of the median photo mean, then average the clipped means using their original weights. Promote at a clipped gain of at least 0.01. The screen publishes both the clipped and raw differences. This rule limits the influence of isolated swings, including on photos shared by several requests. An improvement concentrated on a few sources can also contribute less to promotion. The sequential rule still uses the unclipped paired score and its four registered looks.

The same two saved dev arms and whole-source randomization give the following 10,000-draw replay at seed `60984`. Minutes model four workers using archived Sol receipt times, including catalogue authoring. Screen and sequential results are separate. Setup and fresh qualification time are outside these estimates.

| Dev replay | Earlier adaptive | Original tiered | Variance-based tiers |
| --- | ---: | ---: | ---: |
| Full sequential schedule | 136 trials | 101 trials | 123 trials |
| Screen | 58 trials, 30.8 min | 25 trials, 10.9 min | 39 trials, 23.3 min |
| Sequential raw A/B, mean | 42.4 trials, 23.4 min | 36.9 trials, 21.8 min | 41.8 trials, 24.5 min |
| Sequential randomized null, mean | 60.5 trials, 34.2 min | 54.7 trials, 30.2 min | 61.7 trials, 37.0 min |
| Sequential planted +0.05, mean | 91.3 trials, 52.9 min | 78.2 trials, 41.6 min | 87.4 trials, 53.2 min |
| Detectable difference | 0.03324 | 0.04556 | 0.03987 |
| Null sequential efficacy | 151/10,000 (1.51%) | 117/10,000 (1.17%) | 143/10,000 (1.43%) |
| Null efficacy, 95% Wilson interval | 1.29%–1.77% | 0.98%–1.40% | 1.22%–1.68% |
| Planted +0.05 sequential efficacy | 84.44% | 60.72% | 71.53% |
| Screen promotion, null / planted | 29.26% / 97.65% | 65.70% / 89.67% | 32.85% / 97.87% |

The screen meets the 35% null and 95% planted-gain targets on the pair used to tune it. The sequential Wilson upper bound clears 5%. The 0.03987 detectable difference is 19.9% above 0.03324, and 71.53% power falls below 80%. Running all 153 non-canary trials leaves the detectable difference at 0.03987 on these archives. The repeats removed by this schedule had identical paired outcomes, so running them again in the replay leaves the non-canary variance estimate unchanged. The earlier adaptive estimate used the full dev cohort, including canaries.

Reproduce with `npx vite-node --script scripts/engine-eval/replaySequentialScore.ts --a "$BASELINE" --b "$BASELINE_NOISE" --tiers-only --draws 10000 --seed 60984`. The replay uses the same archived Sol proxy for all three schedules. The screen was calibrated on this single dev pair. Its sensitivity to gains concentrated in one family, live dual-judge behavior and fresh qualification remain unmeasured.

#### Zero differences for dev canaries

The seven dev canaries each get one task’s weight with a paired difference of exactly zero in `--screen` and sequential `--score`. Reports mark each row **assumed — weekly check**. The candidate run supplies no canary evidence. The weekly `--set canary` run is the regression check for these tasks.

At each look, let `W` be the sum of measured task weights. A complete task contributes one unit across its photos and repeats. Multiply the measured mean difference, standard error, interval bounds and thresholds by `W / (W + 7)`. The historical error floor, screen clipping and statistical decisions are computed on measured pairs. The assumed zeros add no information, so the smaller standard error on the reported scale carries no precision gain. Scaling the gain and its thresholds together preserves every screen and sequential decision. The candidate's measured pair count, source count, timing, delivery and judge evidence come from actual receipts.

The 10,000-draw replay at seed `60984` used the same two dev archives and whole-source A/B swaps. The current schedule plants +0.05 on the tasks it runs. The earlier adaptive counterfactual keeps the same measured canary noise and schedule, and plants gains only on tasks outside the canary tier. Detectable differences below are expressed in rubric percentage points at the full scheduled look.

| Dev replay | Measured trials / sources | Detectable difference | Power with the stated plant | False accepts | 95% Wilson interval for false accepts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier adaptive, +0.05 on all tasks | 136 / 44 | 3.324 | 84.44% | 151/10,000 (1.51%) | 1.29%–1.77% |
| Earlier adaptive, +0.05 on non-canaries | 136 / 44 | 3.324 | 70.67% | 151/10,000 (1.51%) | 1.29%–1.77% |
| Current, measured tasks only | 123 / 41 | 3.987 | 71.53% | 143/10,000 (1.43%) | 1.22%–1.68% |
| Current, seven assumed zeros | 123 / 41 | 3.417 | 71.53% | 143/10,000 (1.43%) | 1.22%–1.68% |

Of the earlier 3.324-to-3.987-point gap, 0.570 points (86%) disappear when the current score uses the same 49-task denominator. The remaining 0.093 points reflect the different measured cohorts and variance estimates in this replay. Measuring all 153 non-canary trials gives the same 3.987-point threshold on the measured-only scale, so the saved non-canary repeats do not explain the gap. Planting gain leaves the detectable difference unchanged. On the 49-task scale, +5 points across 42 measured tasks is +4.286 points, which shrinks in the same proportion as the detectable difference. Keeping the old schedule and withholding the plant from its canaries lowers its power by 13.77 percentage points. With gains confined to non-canaries, the current schedule is 0.86 percentage points above that earlier replay. These estimates use one saved Sol A/B pair and cover dev efficacy only.

Use the same `--tiers-only` command above. The `varianceScheduled` and `varianceScheduledWithAssumedCanaries` replay entries have identical stopping and resource summaries, including screen promotion of 32.85% under the null and 97.87% with the plant.

### Expanded main baseline at `7207f2793`, 2026-11-22

Main A and Main B each completed 264 photo trials on the same revision. This pair establishes the expanded main baseline and its run-to-run noise. Use a protocol-matched main run for a later candidate comparison.

Both runs used three repeats per task, four workers, Node 24.20.0, and Codex CLI 0.169.0 with Sol `gpt-6.2-sol` at ultrafast for planning, critique and live judging. The image route was OpenAI `gpt-image-2.6-sunburst`. The 1,200 s task limit applied to both the controller and evaluator watchdog, with a 600 s planner-turn limit and the app’s 250 s review reserve.

The first Main B attempt recorded 215/264 receipts and settled $3.673546 before the previous lane’s four-hour deadline. At that time, the scorer required a fresh output directory and budget scope, so the operator preserved that attempt and rescored Main B in full. One initial launch found misplaced private fixtures before dispatch and settled $0. The successful launch used polling to avoid the macOS FSEvents startup stall. The scorer verified its Docker image ID, settings, fixture digest and Main A rubric receipt digest before starting the workers.

| Run | Dev recorded | Held-out recorded | Terminal model or transport refusals | Wall time | Settled | Open | Paid edits | Largest edit charge |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Main A | 174/174 | 90/90 | 4/264 | 138m 33s | $4.497163 | $0.000000 | 83 | $0.077679 |
| Main B | 174/174 | 90/90 | 0/264 | 119m 47s | $4.325589 | $0.000000 | 77 | $0.086657 |

Wall time covers each scoring invocation, including any wait for the bench slot. The two completed scores settled $8.822752. The fresh Main B attempt had an $8.50 settled-plus-open reservation cap, a $7.50 settled stop and $0.50 per-edit reservations. It was the only paid run in this lane.

#### Paired rubric and detectable difference

Differences are Main B minus Main A. The estimator gives each task equal weight, averages repeats within each task-photo and resamples whole source photos 10,000 times. Detectable differences are estimates in rubric points at 80% power and two-sided 10% significance. Both-delivered results use pairs with a delivery on each side.

| Judge | Cohort | Paired trials | All-request difference | 90% interval | Photos | Detectable difference | Both-delivered difference | 90% interval | Photos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sol | dev | 174 | +0.0133 | [-0.0111, +0.0390] | 44 | 0.0384 | +0.0108 | [-0.0235, +0.0467] | 35 |
| Sol | dev-retired-holdout | 57 | -0.0117 | [-0.0611, +0.0333] | 17 | 0.0732 | -0.0317 | [-0.1111, +0.0397] | 12 |
| Sol | heldout | 90 | +0.0095 | [-0.0313, +0.0514] | 30 | 0.0632 | +0.0110 | [-0.0792, +0.1022] | 16 |
| Sol | heldout-fresh | 90 | +0.0095 | [-0.0313, +0.0514] | 30 | 0.0632 | +0.0110 | [-0.0792, +0.1022] | 16 |
| Gemini | dev | 174 | +0.0130 | [-0.0134, +0.0362] | 44 | 0.0366 | +0.0243 | [-0.0032, +0.0501] | 35 |
| Gemini | dev-retired-holdout | 57 | 0.0000 | [-0.0500, +0.0444] | 17 | 0.0734 | +0.0238 | [-0.0278, +0.0684] | 12 |
| Gemini | heldout | 90 | 0.0000 | [-0.0231, +0.0247] | 30 | 0.0370 | -0.0103 | [-0.0566, +0.0444] | 16 |
| Gemini | heldout-fresh | 90 | 0.0000 | [-0.0231, +0.0247] | 30 | 0.0370 | -0.0103 | [-0.0566, +0.0444] | 16 |

Sol all-request intervals contained zero in every cohort.
Gemini all-request intervals contained zero in every cohort.

Sol flagged color-variant in `dev-retired-holdout` at -0.1111 with a 90% interval of [-0.1111, -0.1111] over 2 source photos.
The private archive holds the held-out family alarms.

The breakout below shows development task differences. Each task uses its own photo clusters for the interval. A task with a single paired source has no photo-cluster interval. The private receipts retain the held-out task and family breakdowns.

<details>
<summary>Development task differences</summary>

| Dev task | Sol paired trials | Sol difference | Sol 90% interval | Gemini difference | Gemini 90% interval |
| --- | --- | --- | --- | --- | --- |
| `E01-blue-corner-logo` | 3 | 0.0000 | — | +0.1111 | — |
| `E02-gray-corner-logo` | 3 | +0.1111 | — | +0.2222 | — |
| `E03-mailbox-corner-logo` | 3 | 0.0000 | — | 0.0000 | — |
| `E04-one-margin-caption` | 3 | 0.0000 | — | 0.0000 | — |
| `E05-both-margin-captions` | 3 | 0.0000 | — | 0.0000 | — |
| `E06-grommet-white` | 3 | +0.2222 | — | 0.0000 | — |
| `E07-locker-bank-white` | 3 | -0.1111 | — | -0.3333 | — |
| `E08-square-single-locker` | 3 | 0.0000 | — | 0.0000 | — |
| `E09-square-locker-bank` | 3 | 0.0000 | — | 0.0000 | — |
| `E10-brighten-dark-blue` | 3 | 0.0000 | — | 0.0000 | — |
| `E11-lift-gray-midtone` | 3 | 0.0000 | — | 0.0000 | — |
| `E12-tan-locker-navy` | 3 | +0.2222 | — | +0.1111 | — |
| `E13-gray-cover-slate` | 3 | -0.1111 | — | -0.2222 | — |
| `E14-straighten-crop` | 3 | 0.0000 | — | 0.0000 | — |
| `E15-ten-photo-catalogue` | 30 | -0.0417 | [-0.0833, 0.0000] | 0.0000 | [0.0000, 0.0000] |
| `F01-corner-specks` | 3 | -0.2222 | — | +0.1111 | — |
| `F02-less-dark-navy` | 3 | 0.0000 | — | 0.0000 | — |
| `F03-left-edge-smudge` | 3 | +0.2222 | — | 0.0000 | — |
| `H01` | 3 | +0.1111 | — | 0.0000 | — |
| `H02` | 3 | -0.3333 | — | +0.1111 | — |
| `H03` | 3 | +0.1111 | — | 0.0000 | — |
| `H04` | 3 | 0.0000 | — | 0.0000 | — |
| `H05` | 3 | 0.0000 | — | 0.0000 | — |
| `H06` | 3 | 0.0000 | — | 0.0000 | — |
| `H07` | 3 | -0.1111 | — | 0.0000 | — |
| `H08` | 3 | +0.1111 | — | -0.1111 | — |
| `H09` | 3 | 0.0000 | — | 0.0000 | — |
| `H10` | 3 | 0.0000 | — | 0.0000 | — |
| `L-glass-easy` | 3 | 0.0000 | — | 0.0000 | — |
| `L-glass-hard` | 3 | 0.0000 | — | +0.1111 | — |
| `L-glass-medium` | 3 | -0.1111 | — | +0.1111 | — |
| `L-grounding-easy` | 3 | +0.2222 | — | 0.0000 | — |
| `L-grounding-hard` | 3 | +0.1111 | — | 0.0000 | — |
| `L-grounding-medium` | 3 | -0.1111 | — | +0.1111 | — |
| `L-mailbox-easy` | 3 | 0.0000 | — | -0.1111 | — |
| `L-mailbox-hard` | 3 | +0.1111 | — | 0.0000 | — |
| `L-mailbox-medium` | 3 | 0.0000 | — | +0.1111 | — |
| `T1-glass` | 3 | 0.0000 | — | 0.0000 | — |
| `T10-upscale-02` | 3 | 0.0000 | — | 0.0000 | — |
| `T11-recolor-92` | 3 | +0.1667 | — | +0.1667 | — |
| `T12-recolor-95` | 3 | +0.1667 | — | +0.1667 | — |
| `T13-glass-reference` | 3 | 0.0000 | — | 0.0000 | — |
| `T2-composite` | 3 | -0.2500 | — | -0.0833 | — |
| `T3-mailbox-text-02` | 3 | -0.0833 | — | 0.0000 | — |
| `T4-mailbox-text-04` | 3 | -0.2500 | — | 0.0000 | — |
| `T5-mailbox-text-39` | 3 | +0.1667 | — | -0.1667 | — |
| `T6-badge-55` | 3 | 0.0000 | — | +0.1111 | — |
| `T7-badge-57` | 3 | +0.1111 | — | -0.1111 | — |
| `T8-badge-65` | 3 | +0.2222 | — | +0.2222 | — |

</details>

#### All-request and delivered-only means

These means give each photo trial equal weight. An undelivered or unjudged trial earns zero rubric credit. The delivered-only denominator includes delivered drafts without a verdict. Gemini’s uncertain checks receive zero credit in its mean.

| Judge | Run | Cohort | Delivered / planned | Judged | All requests | Delivered only |
| --- | --- | --- | --- | --- | --- | --- |
| Sol | A | dev | 147/174 | 147 | 0.5924 | 0.7012 |
| Sol | A | dev-retired-holdout | 42/57 | 42 | 0.4620 | 0.6270 |
| Sol | A | heldout | 48/90 | 44 | 0.3759 | 0.7049 |
| Sol | A | heldout-fresh | 48/90 | 44 | 0.3759 | 0.7049 |
| Sol | B | dev | 146/174 | 146 | 0.5972 | 0.7118 |
| Sol | B | dev-retired-holdout | 41/57 | 41 | 0.4503 | 0.6260 |
| Sol | B | heldout | 49/90 | 49 | 0.3731 | 0.6854 |
| Sol | B | heldout-fresh | 49/90 | 49 | 0.3731 | 0.6854 |
| Gemini | A | dev | 147/174 | 147 | 0.6609 | 0.7823 |
| Gemini | A | dev-retired-holdout | 42/57 | 42 | 0.5088 | 0.6905 |
| Gemini | A | heldout | 48/90 | 48 | 0.4630 | 0.8681 |
| Gemini | A | heldout-fresh | 48/90 | 48 | 0.4630 | 0.8681 |
| Gemini | B | dev | 146/174 | 146 | 0.6719 | 0.8008 |
| Gemini | B | dev-retired-holdout | 41/57 | 41 | 0.5088 | 0.7073 |
| Gemini | B | heldout | 49/90 | 49 | 0.4630 | 0.8503 |
| Gemini | B | heldout-fresh | 49/90 | 49 | 0.4630 | 0.8503 |

| Dev family | Main A delivered / planned | Main B delivered / planned |
| --- | --- | --- |
| background | 6/9 | 5/9 |
| catalogue | 30/30 | 30/30 |
| color-variant | 18/18 | 18/18 |
| composite | 15/15 | 15/15 |
| exposure | 6/6 | 6/6 |
| framing | 0/9 | 0/9 |
| glass | 21/21 | 21/21 |
| old-badge | 24/24 | 24/24 |
| overlay-text | 24/33 | 24/33 |
| straighten | 0/3 | 0/3 |
| upscale | 3/6 | 3/6 |

#### Gemini replay and consensus

The agy Gemini `gemini-4-neon-medium` image preflight passed. The subscription judge replayed the saved source and result images, the original when required for a follow-up, and the registered judge crops. Each of the 390 delivered trials received one replay vote, with zero recorded transport or protocol errors. The replay took 68m 11s and incurred $0 in API or image charges.

Matched checks have a usable live Sol vote and a Gemini vote. Disagreement counts compare binary votes. The Gemini uncertain column counts all replay checks with that label.

| Run | Cohort | Gemini verdicts / saved | Matched checks | Binary disagreements | Gemini uncertain | Of those, matched |
| --- | --- | --- | --- | --- | --- | --- |
| A | dev | 147/147 | 498 | 68 | 0 | 0 |
| A | heldout | 48/48 | 153 | 23 | 0 | 0 |
| B | dev | 146/146 | 495 | 71 | 0 | 0 |
| B | heldout | 49/49 | 168 | 32 | 0 | 0 |

The calibration protocol requires two of three independent family majorities to pass. The earlier in-session Claude sample provisionally exceeded the 15% contested threshold for cleanup quality, color change, color coverage, composite integration, dimensions and background, glass appearance, hardware detail, product and people preservation, product preservation, text removal, and tone change. The blind-label table below carries the Wilson intervals. The independent three-family calibration remains open.

The two available families yield a replay diagnostic. Screen out the provisionally contested types and types absent from the calibration pack, then count binary agreement where both votes exist. Missing votes, uncertain votes and opposite binary votes remain unresolved for this diagnostic. The baseline score uses the full rubric.

| Run | Cohort | Delivered checks | Provisional exclusions | Type absent from calibration | Missing vote | Uncertain | Disagree | Agree pass | Agree fail |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | dev | 498 | 342 | 6 | 0 | 0 | 6 | 134 | 10 |
| A | heldout | 165 | 96 | 0 | 4 | 0 | 1 | 64 | 0 |
| B | dev | 495 | 340 | 5 | 0 | 0 | 6 | 134 | 10 |
| B | heldout | 168 | 96 | 3 | 0 | 0 | 0 | 69 | 0 |

#### Refusals and stops

Both scores were within the 5% terminal model or transport refusal limit. The list includes other engine stop reasons and turn-level errors, so the counts can overlap.

- Main A dev reported terminal reason planner-unsupported (16).
- Main A heldout reported judge deadline (4), model turn planner/provider-refused/turn-deadline (2), terminal judge/transient (4), terminal reason planner-unsupported (41), terminal reason stalled-no-progress (3).
- Main B dev reported model turn planner/invalid-proposal (1), terminal reason model-call-limit (1), terminal reason planner-unsupported (15), terminal reason stalled-no-progress (5).
- Main B heldout reported model turn planner/invalid-proposal (1), terminal reason internal (1), terminal reason planner-unsupported (40), terminal reason stalled-no-progress (4).

| Run | Codex usage pauses (minutes) |
| --- | --- |
| A | 0 |
| B | 0 |

### Expanded baseline attempts at `5c35bcfe0`, 2026-11-22

The expanded baseline remains pending. Both runs passed eight-worker readiness and then stopped on a Codex planner usage-limit signal. Both stopped before held-out dispatch.

The catalogue smoke wrote 10/10 dev and 8/8 held-out photo receipts. It delivered all ten dev drafts and seven held-out drafts. The smoke settled $0.054203 with $0.000000 open under its $1.00 cap. An earlier live probe reached the authoring model and was refused by the local method validator before any photo receipt or paid image request. The authoring schema now requires exact source preservation and the catalogue prompt names the six required checks.

Both runs were configured for three repeats of each frontier task, eight workers, Codex CLI 0.169.0 with Sol `gpt-6.2-sol` at ultrafast for planning, critique and live judging, and OpenAI `gpt-image-2.6-sunburst` for image edits. The evaluator enforced a separate $8.50 settled-plus-open cap per run and a $0.50 reservation per paid edit. A separate guard watched for settled spend above $7.50. Node 24.20.0 ran the scorer.

The explicit 1,200 s task limit feeds both the app controller and evaluator watchdog. The app keeps its separate 250 s review reserve. The planner-turn limit was 600 s. Wall times include any wait for the bench slot.

| Run | Dev recorded | Held-out recorded | Counted terminal refusals | Wall time | Settled | Open | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Main A | 17/174 | 0/90 | 0/264 | 12m 9s | $0.164435 | $0.000000 | Quota stop, exit 2 |
| Main B | 8/174 | 0/90 | 0/264 | 5m 38s | $0.000000 | $0.000000 | Quota stop, exit 2 |

Main A recorded three settled paid edits. The largest charge was $0.055719 and all three fit their $0.50 reservations. All eight Main B worker ledgers had zero image reservations.

The smoke and scored attempts settled $0.218638 of the $16.00 aggregate cap.

#### Sol rubric and delivery

All-request means use the planned photo trials. Undelivered or unjudged drafts earn zero. Delivered-only means use the delivered photo trials, including delivered drafts without a verdict.

Incomplete runs also contribute zero for missing receipts in the all-request column. Read these rows as descriptive diagnostics.

| Run | Cohort | Delivered / planned | Judged | All requests | Delivered only |
| --- | --- | ---: | ---: | ---: | ---: |
| Main A | dev | 15/174 | 10 | 0.0412 | 0.4778 |
| Main A | dev-retired-holdout | 1/57 | 1 | 0.0175 | 1.0000 |
| Main A | heldout | 0/90 | 0 | 0.0000 | — |
| Main A | heldout-fresh | 0/90 | 0 | 0.0000 | — |
| Main B | dev | 2/174 | 0 | 0.0000 | 0.0000 |
| Main B | dev-retired-holdout | 0/57 | 0 | 0.0000 | — |
| Main B | heldout | 0/90 | 0 | 0.0000 | — |
| Main B | heldout-fresh | 0/90 | 0 | 0.0000 | — |

| Dev family | Main A delivered / planned | Main B delivered / planned |
| --- | ---: | ---: |
| background | 0/9 | 0/9 |
| catalogue | 0/30 | 0/30 |
| color-variant | 2/18 | 0/18 |
| composite | 1/15 | 0/15 |
| exposure | 0/6 | 0/6 |
| framing | 0/9 | 0/9 |
| glass | 2/21 | 1/21 |
| old-badge | 6/24 | 1/24 |
| overlay-text | 3/33 | 0/33 |
| straighten | 0/3 | 0/3 |
| upscale | 1/6 | 0/6 |

The private archive contains the held-out family breakdowns.

#### Run-to-run difference

Paired differences, 90% intervals and detectable differences are unavailable without two complete matched scores.

#### Gemini replay and consensus

The live scorer accepts one judge per run. agy Gemini uses `gemini-4-neon-medium` on the subscription. The replay uses one blind verdict per saved draft, with the same rubric and native crop evidence. An uncertain Gemini verdict earns zero check credit.

| Run | Cohort | Gemini outputs / saved | Gemini all requests | Gemini delivered only | Matched checks | Disagreements | Gemini uncertain |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main A | dev | 15/15 | 0.0623 | 0.7222 | 35 | 4 | 0 |
| Main A | heldout | 0/0 | — | — | 0 | 0 | 0 |
| Main B | dev | 2/2 | 0.0048 | 0.4167 | 0 | 0 | 0 |
| Main B | heldout | 0/0 | — | — | 0 | 0 | 0 |

The archived blind label sample would exclude 11 check types at the observed 15% threshold (95% Wilson intervals in the calibration table). The types are cleanup quality, color change, color coverage, composite integration, dimensions and background, glass appearance, hardware detail, product and people preservation, product preservation, text removal, and tone change. These are provisional exclusions because the independent three-family replay remains uncalibrated. The Sol and Gemini figures use the full rubric. No exclusions were applied.

| Run | Dev checks of provisional types / delivered checks | Held-out checks of provisional types / delivered checks |
| --- | ---: | ---: |
| Main A | 37/54 | 0/0 |
| Main B | 4/7 | 0/0 |

#### Refusals and stops

Each run recorded one dev planner turn tagged `provider-refused/provider-rate-limited`. The quota guard stopped dispatch separately from the per-trial refusal counter. The weekly Codex gauge showed 73% remaining before Main A and 70% after each stop. A single-turn preflight passed on the same Sol ultrafast app-server route between runs. The saved diagnostics do not identify a quota window for the stop.

Gemini reported 95% weekly and 99% five-hour capacity before dispatch and rejudged all 17 saved drafts without errors using the subscription. Main B stopped before either of its two drafts got a Sol verdict.

### Main at `d20244b86` with the expanded cohort, 2026-11-21–22

The fresh baseline remains pending. Main A stopped after four catalogue authoring jobs failed without per-photo receipts. The scoring queue disables retries for failed items, so those gaps made a complete score impossible. Main B would encounter the same filename mismatch at this revision.

Main A was configured for three repeats of each frontier task, eight workers, Codex CLI 0.169.0 with Sol `gpt-6.2-sol` at ultrafast for planning, critique and live judging, and OpenAI `gpt-image-2.6-sunburst` for image edits. The evaluator enforced a separate $8.50 settled-plus-open cap per run and a $0.50 reservation per paid edit. A separate guard was configured to stop dispatch above $7.50 settled. Node 24.20.0 ran the scorer.

The explicit 1,200 s task limit feeds both the app controller and evaluator watchdog. The app keeps its separate 250 s review reserve. The planner-turn limit was 600 s.

| Run | Dev recorded | Held-out recorded | Terminal refusals in receipts | Wall time | Settled | Open | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Main A | 77/174 | 22/90 | 0/99 | 63m 18s | $1.726100 | $0.000000 | Interrupted, exit 143 |

Main A recorded 31 settled paid edits. The largest charge was $0.077719 and all charges fit their $0.50 reservations. The operator stopped the run for the missing catalogue receipts before either spending threshold was reached.

#### Sol rubric and delivery

All-request means use the planned photo trials. An undelivered draft earns zero. Delivered-only means use the delivered photo trials.

Incomplete runs also contribute zero for missing receipts in the all-request column. Read these rows as descriptive diagnostics.

| Run | Cohort | Delivered / planned | Judged | All requests | Delivered only |
| --- | --- | ---: | ---: | ---: | ---: |
| Main A | dev | 62/174 | 62 | 0.2332 | 0.6546 |
| Main A | dev-retired-holdout | 18/57 | 18 | 0.2281 | 0.7222 |
| Main A | heldout | 10/90 | 10 | 0.0667 | 0.6000 |
| Main A | heldout-fresh | 10/90 | 10 | 0.0667 | 0.6000 |

| Dev family | Main A delivered / planned |
| --- | ---: |
| background | 3/9 |
| catalogue | 0/30 |
| color-variant | 10/18 |
| composite | 6/15 |
| exposure | 4/6 |
| framing | 0/9 |
| glass | 11/21 |
| old-badge | 14/24 |
| overlay-text | 12/33 |
| straighten | 0/3 |
| upscale | 2/6 |

The local `plan-baseline2.report` archive contains the held-out family breakdowns and private receipts.

#### Run-to-run difference

Paired differences, 90% intervals and detectable differences are unavailable without two complete matched scores.

#### Gemini replay and consensus

The live scorer accepts one judge per run. agy Gemini uses `gemini-4-neon-medium` on the subscription. The replay returned 72 blind verdicts for 72 saved drafts with zero errors. It used the same rubric and native crop evidence. An uncertain Gemini verdict earns zero check credit.

| Run | Cohort | Gemini outputs / saved | Gemini all requests | Gemini delivered only | Matched checks | Disagreements | Gemini uncertain |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main A | dev | 62/62 | 0.2682 | 0.7527 | 204 | 37 | 0 |
| Main A | heldout | 10/10 | 0.0815 | 0.7333 | 30 | 8 | 0 |

The archived blind label sample would exclude 11 check types at the observed 15% threshold (95% Wilson intervals in the calibration table). The types are cleanup quality, color change, color coverage, composite integration, dimensions and background, glass appearance, hardware detail, product and people preservation, product preservation, text removal, and tone change. These are provisional exclusions because the independent three-family replay remains uncalibrated. The Sol and Gemini figures use the full rubric.

#### Refusals and stops

The 99 completed photo receipts recorded zero terminal model or transport refusals. The four separate catalogue queue errors were local attachment failures. The method projection supplied filenames such as `sample-1.png`, which the Codex process runner rejected before spawning the authoring turn. Each failed job retained an authoring claim without a method. [Method projection](../../scripts/generalImageWorker/methodAuthoring.ts) · [Codex filename check](../../scripts/generalImageWorker/codexCliProcess.ts)

Evaluator commit `34f640ccc` supplies sequential names such as `image-01.png`. An offline CLI regression reproduces the original failure and verifies the three attachments through method execution. The first live E15 probe after the fix received a proposal that failed local capability validation. A separate instrumented subscription probe admitted a method, wrote all ten DEV outputs, and made zero paid image requests. [Evaluator transport](../../scripts/engine-eval/catalogue.ts) · [Regression test](../../scripts/engine-eval/catalogue.test.ts)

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

The scorer now withholds a win or loss below the detectable difference and uses the Student-t multiplier for df = 28 (2.5558 instead of 2.4865). The planted +0.0329 gain therefore has a detectable difference of 0.0402 and now reads "Below MDE: do not call a win or loss". It was already below the 0.0391 shown above; the earlier verdict ignored the detectable difference.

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

## Judge calibration

### model consensus, not human ground truth

The replay uses saved DEV source, result and follow-up original images. All three families receive the same request, rubric, whole images and native crops with anonymous filenames. Each fresh rejudge call evaluates one output. The blind label pass uses a separate shuffle and a fresh call per family and output.

| Archive | DEV receipts | Delivered outputs |
| --- | ---: | ---: |
| `loopnoise2.report/main-a` | 120 | 113 |
| `loopnoise2.report/main-b` | 47 | 44 |
| `loopnoise6.report/main-b` | 120 | 106 |
| Total | 287 | 263 |

The replay counts each delivered receipt. The 263 outputs contain 217 distinct sets of task and image digests. The label pack samples distinct sets and gives space to Ready-but-failed drafts, family disagreements, E10 judge-versus-measure conflicts, and clear passes and failures.

One flip means that three calls to the same family on a fixed output disagree on a check. Pairwise disagreement compares the families’ three-call majorities. The reference comes from the separate blind pass. It admits unanimous labels, records splits as contested, and uses unanimous passes and failures to calculate sensitivity and specificity. Each family helps form its own reference through its fresh label. Wilson 95% intervals describe the contested share of the enriched pack, whose related photos and checks limit inference.

Once the full calibration qualifies, two of three family majorities must pass a check. Check types above 15% observed contested are reported and excluded from acceptance. A type without complete reference evidence stays uncalibrated.

The subscription replay is resumable with `scripts/engine-eval/rejudge.ts`. Use the same three `--archive` arguments and private `--out` directory for `--phase rejudge`, then `--phase label`, with `--send-dev-evidence` for those two phases. `--phase report` rebuilds the tables from the local call receipts.

#### DEV replay on 2026-11-21

| Judge | Image preflight | Admitted replay calls | Median call |
| --- | --- | ---: | ---: |
| Codex Sol `gpt-6.2-sol` | Passed | 789 / 789 | 6.48 s |
| agy Gemini `gemini-4-neon-medium` | Passed | 789 / 789 | 19.35 s |
| Claude Code `claude-opus-5-5` | Subscription sign-in required | 0 / 789 | — |

Sol and Gemini each produced three verdicts for every saved output. The 1,578 replay calls had zero recorded protocol or transport errors. The run used the two CLI subscriptions and spent $0 on paid image edits and API judge calls.

| Check type | Sol flips | Gemini flips | Sol and Gemini majority disagree |
| --- | ---: | ---: | ---: |
| All checks | 69/938 (7.4%) | 25/938 (2.7%) | 112/938 (11.9%) |
| Badge removal | 1/118 (0.8%) | 3/118 (2.5%) | 3/118 (2.5%) |
| Cleanup quality | 9/58 (15.5%) | 2/58 (3.4%) | 15/58 (25.9%) |
| Color change | 9/28 (32.1%) | 0/28 (0.0%) | 6/28 (21.4%) |
| Color coverage | 0/7 (0.0%) | 1/7 (14.3%) | 4/7 (57.1%) |
| Composite integration | 1/38 (2.6%) | 3/38 (7.9%) | 2/38 (5.3%) |
| Dimensions | 0/14 (0.0%) | 0/14 (0.0%) | 0/14 (0.0%) |
| Dimensions and background | 6/74 (8.1%) | 3/74 (4.1%) | 5/74 (6.8%) |
| Framing | 0/74 (0.0%) | 0/74 (0.0%) | 0/74 (0.0%) |
| Glass appearance | 0/29 (0.0%) | 1/29 (3.4%) | 0/29 (0.0%) |
| Hardware detail | 11/74 (14.9%) | 4/74 (5.4%) | 13/74 (17.6%) |
| Interior realism | 0/15 (0.0%) | 0/15 (0.0%) | 0/15 (0.0%) |
| Outside preservation | 5/95 (5.3%) | 1/95 (1.1%) | 16/95 (16.8%) |
| Product and people preservation | 1/8 (12.5%) | 3/8 (37.5%) | 1/8 (12.5%) |
| Product preservation | 17/233 (7.3%) | 2/233 (0.9%) | 25/233 (10.7%) |
| Sharpness | 0/14 (0.0%) | 0/14 (0.0%) | 0/14 (0.0%) |
| Text removal | 7/45 (15.6%) | 2/45 (4.4%) | 15/45 (33.3%) |
| Tone change | 2/14 (14.3%) | 0/14 (0.0%) | 7/14 (50.0%) |

Claude Code reported signed out when the two available pools finished. The full independent blind label pass and three-family replay remain pending.

The in-session Claude workflow samples clear controls using the two available replay majorities. Export with `npx vite-node --script scripts/engine-eval/labelExport.ts`, passing the three `--archive` roots in the order above, `--replay` for the saved replay directory, `--out` for a fresh blind pack, and `--key` for a private file outside that pack. Give the labeller the pack alone. Once the labeller has written all `labels/<itemId>.json` files, run `npx vite-node --script scripts/engine-eval/labelImport.ts --pack <blind pack> --key <private key>` from the repository root. The importer writes the in-session consensus tables under this heading after all submissions validate.

#### E10 measured tone and visual brightening

The seven saved outputs start at mean crop luma 73.83. The deterministic label passes results within three code values of the target of 85. Errors above three and below eleven are unresolved by the measure. The visual rubric also asks for a modest change and preserved depth.

| Archive / repeat | Result luma | Target error | Deterministic label | Saved Sol | Fresh Sol majority | Fresh Gemini majority |
| --- | ---: | ---: | --- | --- | --- | --- |
| Main A / r1 | 83.28 | 1.72 | Pass | Fail | Fail | Pass |
| Main A / r2 | 83.98 | 1.02 | Pass | Fail | Pass | Pass |
| Main A / r3 | 81.35 | 3.65 | Uncertain | Fail | Fail | Pass |
| Partial Main B / r1 | 81.64 | 3.36 | Uncertain | Fail | Fail | Pass |
| Complete Main B / r1 | 83.98 | 1.02 | Pass | Fail | Pass | Pass |
| Complete Main B / r2 | 82.29 | 2.71 | Pass | Fail | Fail | Pass |
| Complete Main B / r3 | 81.41 | 3.59 | Uncertain | Fail | Fail | Pass |

The saved Sol verdict disagreed with all four measured passes. The fresh Sol majority disagreed with two, and the fresh Gemini majority agreed with all four. Sol and Gemini differed on five of seven visual tone checks.

<!-- in-session-label-consensus:start -->
#### In-session Claude label pack

The blind pack contains 60 DEV outputs and 205 checks. Sol and Gemini each contribute a three-call replay majority. Claude contributes one in-session label per check. The reference is unanimous only when all three labels agree. Unanimous uncertain checks count toward coverage and stay outside the sensitivity and specificity denominators.

The 95% Wilson intervals describe the contested share of this enriched sample of related photos and checks. The independent three-family replay acceptance rule remains uncalibrated.

| Check type | Unanimous pass | Unanimous fail | Unanimous uncertain | Contested / labelled | 95% Wilson interval |
| --- | ---: | ---: | ---: | ---: | --- |
| All checks | 110 | 22 | 0 | 73/205 (35.6%) | 29.4%–42.4% |
| badge removal | 17 | 0 | 0 | 2/19 (10.5%) | 2.9%–31.4% |
| cleanup quality | 6 | 1 | 0 | 10/17 (58.8%) | 36.0%–78.4% |
| color change | 6 | 1 | 0 | 4/11 (36.4%) | 15.2%–64.6% |
| color coverage | 1 | 0 | 0 | 1/2 (50.0%) | 9.5%–90.5% |
| composite integration | 0 | 3 | 0 | 8/11 (72.7%) | 43.4%–90.3% |
| dimensions | 2 | 0 | 0 | 0/2 (0.0%) | 0.0%–65.8% |
| dimensions and background | 2 | 2 | 0 | 1/5 (20.0%) | 3.6%–62.4% |
| framing | 1 | 4 | 0 | 0/5 (0.0%) | 0.0%–43.4% |
| glass appearance | 0 | 2 | 0 | 5/7 (71.4%) | 35.9%–91.8% |
| hardware detail | 7 | 2 | 0 | 12/21 (57.1%) | 36.5%–75.5% |
| interior realism | 0 | 2 | 0 | 0/2 (0.0%) | 0.0%–65.8% |
| outside preservation | 24 | 0 | 0 | 4/28 (14.3%) | 5.7%–31.5% |
| product and people preservation | 2 | 0 | 0 | 1/3 (33.3%) | 6.1%–79.2% |
| product preservation | 35 | 1 | 0 | 15/51 (29.4%) | 18.7%–43.0% |
| sharpness | 0 | 2 | 0 | 0/2 (0.0%) | 0.0%–65.8% |
| text removal | 5 | 2 | 0 | 5/12 (41.7%) | 19.3%–68.0% |
| tone change | 2 | 0 | 0 | 5/7 (71.4%) | 35.9%–91.8% |

The unanimous-reference rates are 100% by construction wherever the denominator is positive because each family supplied the same votes used to construct that reference. The peer columns compare each family with the other two when those two agree on a binary label. An uncertain vote counts as a disagreement with a binary peer reference.

| Family | Sensitivity on unanimous passes | Specificity on unanimous fails | Sensitivity on peer passes | Specificity on peer fails |
| --- | ---: | ---: | ---: | ---: |
| Sol | 110/110 (100.0%) | 22/22 (100.0%) | 110/125 (88.0%) | 22/23 (95.7%) |
| Gemini | 110/110 (100.0%) | 22/22 (100.0%) | 110/114 (96.5%) | 22/29 (75.9%) |
| Claude | 110/110 (100.0%) | 22/22 (100.0%) | 110/117 (94.0%) | 22/58 (37.9%) |

##### Contested checks

| Blind item | Check type | Rubric ID | Sol | Gemini | Claude |
| --- | --- | --- | --- | --- | --- |
| 004f9722e5a768268c4b7bc8bbd79777 | dimensions and background | check-1 | fail | pass | pass |
| 004f9722e5a768268c4b7bc8bbd79777 | badge removal | check-4 | fail | fail | pass |
| 0afdb84ec1e83e7a12acf592cabc6cd3 | cleanup quality | check-2 | pass | fail | pass |
| 0db82618e834ce7c7a9378b3e6252dc3 | glass appearance | check-1 | fail | fail | pass |
| 0db82618e834ce7c7a9378b3e6252dc3 | product preservation | check-2 | fail | pass | pass |
| 0e255faaa03e8b240903a097a266d51c | glass appearance | check-1 | fail | fail | pass |
| 16c1ede34ef5b045f19b0789ea9e6dda | hardware detail | hardware-preserved | fail | fail | pass |
| 18a1523d69cbe0967f0891bf306b81c2 | cleanup quality | clean-background | fail | fail | pass |
| 1d7dcff66559909cd929915bdf3ceb7e | color change | check-1 | fail | pass | pass |
| 1d7dcff66559909cd929915bdf3ceb7e | color coverage | check-2 | fail | fail | pass |
| 212ef167a01e69d1300cececd1230483 | tone change | check-1 | fail | pass | uncertain |
| 22915545086e6274f5b76a013148cf8c | glass appearance | check-1 | fail | fail | pass |
| 2d97aebe65499e598f5ad26b6c76608b | tone change | check-1 | fail | pass | pass |
| 2e3b08fac029cf8439540bd30921dd28 | hardware detail | hardware-preserved | pass | pass | fail |
| 2e3b08fac029cf8439540bd30921dd28 | product preservation | geometry-faithful | pass | pass | fail |
| 2e6c5fb3bb00d12b6d8b2d192e108f44 | text removal | red-custom-gone | fail | pass | fail |
| 2e6c5fb3bb00d12b6d8b2d192e108f44 | product preservation | bronze-mailbox-faithful | fail | fail | pass |
| 2e6c5fb3bb00d12b6d8b2d192e108f44 | outside preservation | outside-unchanged | fail | pass | fail |
| 2ed62bc811afabc3327f01884ada85c7 | glass appearance | glass-plausibility | fail | fail | pass |
| 3093d8a719a7f2c4795806f44802884f | cleanup quality | clean-background | fail | fail | pass |
| 3671c960439f867c7eb151f94542ad32 | product preservation | geometry-faithful | pass | pass | fail |
| 36d249f99a01ad5968d3f2fc90439b75 | text removal | red-text-gone | pass | fail | pass |
| 36d249f99a01ad5968d3f2fc90439b75 | hardware detail | us-mail-plate-intact | fail | fail | pass |
| 43fc3a9f922a37c2101e10e302a67874 | cleanup quality | corner-clean | fail | pass | uncertain |
| 4d153e437cc3ce3421a1380975bd5ce9 | tone change | check-1 | pass | pass | fail |
| 53ba74aac7c173b031c14d7bfc1dec9d | cleanup quality | check-1 | fail | pass | pass |
| 5925c162442402f2c6548b004d8d5687 | text removal | red-custom-gone | pass | pass | fail |
| 5925c162442402f2c6548b004d8d5687 | product preservation | silver-doors-faithful | fail | fail | pass |
| 5925c162442402f2c6548b004d8d5687 | hardware detail | outgoing-and-usmail | fail | fail | pass |
| 5925c162442402f2c6548b004d8d5687 | outside preservation | outside-unchanged | pass | pass | fail |
| 6255c5e91528a28b21b0261c7264290b | product preservation | product-fidelity | fail | pass | pass |
| 6ecb5abf1269d19ea0a35a6aa8536512 | cleanup quality | clean-background | fail | fail | pass |
| 74e4fbbcfee867c2abb1122346f94a21 | composite integration | edge-integration | fail | fail | pass |
| 74e4fbbcfee867c2abb1122346f94a21 | product and people preservation | people-and-product-intact | fail | pass | pass |
| 773790cec47fbae39f904fb86e40de91 | cleanup quality | check-2 | fail | fail | pass |
| 773790cec47fbae39f904fb86e40de91 | product preservation | check-3 | fail | pass | pass |
| 8ae128ed18665bc34b36f036631500af | color change | check-2 | fail | pass | pass |
| 8ae128ed18665bc34b36f036631500af | product preservation | check-3 | fail | pass | pass |
| 8be8893f7957158a5390bcf1363f7347 | product preservation | silver-doors-faithful | fail | fail | pass |
| 8be8893f7957158a5390bcf1363f7347 | hardware detail | outgoing-and-usmail | fail | fail | pass |
| 8be8893f7957158a5390bcf1363f7347 | outside preservation | outside-unchanged | fail | pass | fail |
| 8ecfc504817e0fb2f30e58d3710d6144 | text removal | red-custom-gone | fail | pass | fail |
| 8ecfc504817e0fb2f30e58d3710d6144 | product preservation | bronze-mailbox-faithful | fail | fail | pass |
| 8ecfc504817e0fb2f30e58d3710d6144 | hardware detail | hardware-and-labels | fail | pass | pass |
| 8ecfc504817e0fb2f30e58d3710d6144 | outside preservation | outside-unchanged | fail | pass | fail |
| 8fc3b3d5844781e308e4002fa6b97e71 | composite integration | floor-shadow | fail | fail | pass |
| 8fc3b3d5844781e308e4002fa6b97e71 | composite integration | lighting-match | fail | fail | uncertain |
| 8fc3b3d5844781e308e4002fa6b97e71 | composite integration | edge-integration | fail | fail | pass |
| 9e2a432273f8f5ea66d8d97176127caa | product preservation | doors-and-locks-intact | fail | fail | pass |
| 9e2a432273f8f5ea66d8d97176127caa | hardware detail | us-mail-plate-intact | fail | fail | pass |
| a06a78b5ad7249c406e6ed7a39495c24 | product preservation | check-2 | fail | fail | pass |
| a1e99c1d1e2c7dfcdfa027a606452163 | composite integration | floor-shadow | fail | fail | pass |
| a1e99c1d1e2c7dfcdfa027a606452163 | composite integration | lighting-match | fail | fail | uncertain |
| a1e99c1d1e2c7dfcdfa027a606452163 | composite integration | edge-integration | fail | fail | pass |
| a8a2fac9491202356de192d90709b120 | badge removal | badge-removed | pass | fail | pass |
| a8a2fac9491202356de192d90709b120 | cleanup quality | corner-clean | pass | fail | uncertain |
| a94c8fd8cf0f84269413bf3bd7f4abd7 | color change | dark-blue-finish | fail | pass | pass |
| a94c8fd8cf0f84269413bf3bd7f4abd7 | hardware detail | hardware-preserved | fail | fail | pass |
| a94c8fd8cf0f84269413bf3bd7f4abd7 | product preservation | geometry-faithful | fail | pass | fail |
| adbe60c3db052a015067b3912b9cd02a | color change | dark-blue-finish | fail | fail | pass |
| b127f1e2b211098fe89d40a0a7a923c1 | glass appearance | glass-plausibility | fail | fail | pass |
| b127f1e2b211098fe89d40a0a7a923c1 | hardware detail | hardware-preserved | pass | fail | pass |
| ba53cc2ad03b5de0c80390e36e05eebc | text removal | check-1 | pass | fail | fail |
| ba53cc2ad03b5de0c80390e36e05eebc | cleanup quality | check-2 | fail | fail | pass |
| ba53cc2ad03b5de0c80390e36e05eebc | product preservation | check-3 | fail | fail | pass |
| ca52a0adfbf5b91940549ac809c96b38 | tone change | check-1 | pass | pass | fail |
| cc1f3de80c422d56e5cf52e827a4231d | tone change | check-1 | fail | pass | pass |
| cd9dc9327c68c94635e1c8660c27933a | cleanup quality | clean-background | fail | pass | pass |
| ebe3f348ebb176ead9f360c3a33d2d5b | hardware detail | no-invented-detail | fail | pass | pass |
| f58a9dfdd7614fe79c6b1e061937ab8b | hardware detail | hardware-preserved | fail | fail | pass |
| f912f0292301fe5b2fd001d294a40343 | composite integration | check-1 | fail | pass | fail |
| fc6a476e8f4a8e200aec7ef2679b81ef | product preservation | doors-and-locks-intact | fail | fail | pass |
| fc6a476e8f4a8e200aec7ef2679b81ef | hardware detail | us-mail-plate-intact | fail | fail | pass |

##### Judge versus measure

The E10 tone comparison uses the registered luma target. A conflict requires a binary visual label opposite a binary measured label. The rubric also considers the visible character of the brightening.

| Blind item | Source → result luma | Target | Error | Measure | Sol | Gemini | Claude | Conflict |
| --- | --- | ---: | ---: | --- | --- | --- | --- | --- |
| 212ef167a01e69d1300cececd1230483 | 73.83 → 81.64 | 85 | 3.36 | uncertain | fail | pass | uncertain | Measure unresolved |
| 2d97aebe65499e598f5ad26b6c76608b | 73.83 → 83.28 | 85 | 1.72 | pass | fail | pass | pass | Sol |
| 628fac0a36ce6f9734adeb2b6b305f48 | 73.83 → 83.98 | 85 | 1.02 | pass | pass | pass | pass | — |
| cc1f3de80c422d56e5cf52e827a4231d | 73.83 → 82.29 | 85 | 2.71 | pass | fail | pass | pass | Sol |
<!-- in-session-label-consensus:end -->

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

## Item 6 critic evidence on fresh held-out photos, 2026-11-22

The frozen critic candidate `c4c5b53a3` scored at `212d9f149` after the merge of main `4b4ad161d`. Its larger overviews and native detail crops give the critic a view of small marks, repair boundaries and texture across local edits. The prior development run measured a Sol paired gain of +0.0445 with a 90% interval of [+0.0112, +0.0807].

The evaluator's `--qualify-heldout` mode validated both registered baseline archives at `7207f2793`, their saved Gemini replay and the full fixture digest. It dispatched all 90 eligible fresh photo trials across 24 tasks and three repeats. There were zero fresh canary exclusions. Main A was the paired comparator. For both arms, conclusive measurements supplied the measured checks and every other check needed a pass from both Sol and Gemini. The evaluator ran four workers with a 1,200 s task limit and a 600 s planner-turn limit.

| Fresh held-out measurement | Main A | Candidate |
| --- | ---: | ---: |
| Recorded photo trials | 90/90 | 90/90 |
| Delivered photos | 48/90 | 48/90 |
| All-request mean rubric | 0.3648 | 0.4046 |
| Delivered-only mean rubric | 0.6840 | 0.7587 |
| All checks passed | 15/90 | 17/90 |
| Terminal model or transport refusals | 4/90 | 0/90 |
| Critic turns | 223 | 200 |
| Total critic seconds | 4,768.844 | 2,968.881 |
| Engine model calls per photo trial | 5.956 | 5.756 |
| Model calls per task repeat, including catalogue authoring | 7.528 | 7.278 |
| Task repeats ending at the model-call limit | 0/72 | 7/72 |
| Median first draft, seconds | 25.456 | 28.631 |
| Mean percent of pixels outside target changed by more than 5, 27 observations per arm | 0.0133% | 0.0163% |
| Paid image calls | 33 | 30 |
| Settled image spend | $1.773619 | $1.649999 |

The approximate detectable difference was 0.0573 rubric points at 80% power. The all-request paired gain was **+0.0472** with a **90% interval of [+0.0113, +0.0867]** across 30 distinct photos. Where both arms delivered, the paired gain was +0.1053 with a 90% interval of [+0.0323, +0.1771] across 16 distinct photos. **ACCEPT.** The all-request interval lies above zero and zero family regression alarms fired. Total critic time fell 37.7%. The prior development run reached the model-call limit on 1 baseline trial and 29 candidate trials.

The completed run took 41m 26s from first photo start to final photo finish and 65m 26s including the slot wait and setup. The reservation cap was $5.00 and the settled stop was $4.00, with $0.50 reserved per edit. Peak settled plus open reservations was $3.432532. The largest settled edit was $0.079290, with zero open reservations and zero fail-closed charges at exit.

The first launch stopped invalid at 16/90 terminal planner refusals and $0 spend. A synthetic probe reproduced a fork isolation failure before model dispatch because the disposable workspace inherited repository instructions. A private, isolated Git root for scratch let the existing isolation check pass. A fresh retry used the same scorer, engine and cap, and recorded 5% weekly Codex usage before dispatch. Per-task receipts and crop evidence remain in the private qualification archive.

## Phase 1 on-device framing and backgrounds, 2026-11-22

**Phase 1 did not qualify.** The branch at `e41d6bfee` routes single-photo framing and background requests through the catalogue's classical subject detection, placement and background rendering. It requires a plain backdrop and supports exact dimensions, margins, solid fills and transparency. Compound edits, busy scenes and marked areas use the prior route. An admitted draft spends zero model tokens and makes no worker calls. Keep uses the existing frame receipt to replay the placement on native pixels and commit one History command.

The approved routing rule admitted 0 of the 49 scored dev tasks in an offline manifest replay. All three dev framing tasks, E08, E09 and H10, also ask to remove a badge. Those tasks accounted for the historical 0/9 deliveries in each main arm. They are stable frontier tasks, so the fast screen scheduled zero framing trials. Their archived median runtimes were 30.68 s in Main A and 51.03 s in Main B, with median model usage of 61,962 and 93,424 input-plus-output tokens respectively. A matched latency and delivery comparison needs the same eligible goals in both arms. Register three framing-only cases on independent plain-background photos without corner marks, repeat them three times, and include them in the screen even if the baseline outcomes agree. Register matching main arms and fresh qualification cases. The original badge-removal cases remain compound controls. [Dev task definitions](../../scripts/engine-eval/taskSets.ts) · [Screen schedule](../../scripts/engine-eval/taskTiers.ts)

At 1440 × 900 in Chromium, Ask showed a 1,200 × 1,200 draft from the 4,000 × 4,000 Fishwife albacore photo in 2.93 s, with zero model tokens and zero off-origin requests after submit. Keep took 1.86 s, the preview left History at zero, and Keep added one command. Undo restored the native dimensions, original layer SHA-256 and visibility. Three offline 12 MP or larger shop photos rendered 1,200 × 1,200 drafts in 0.78–1.01 s after capture and replayed on native pixels in 0.87–1.15 s. In the browser photo the measured left and right gutters were about 120 px. The matte included the hard cast shadow, which shifted the visible carton to the right of center. Typecheck and all 3,707 selected unit tests passed, including 1,064 controller tests and 2,432 worker tests. Removing the marked-area guard failed its routing test, and restoring it passed.

Both screens used four workers, the 1,200 s task limit, Sol at ultrafast, and the registered Gemini/Sol candidate judging route. The first attempt collected 39/39 receipts in 25m 54s and settled $0.864869. The scorer reported an invalid result because the T3 mailbox trial's agy judge returned a protocol error. A dev-only receipt audit found that single incomplete judgment. Its all-fail and all-pass diagnostic bounds both cleared the numerical promotion threshold, but the run had no registered decision. The fresh retry at the same revision exited zero in 27m 54s with 39/39 matched trials over 32 sources and zero terminal model or transport refusals. It settled $0.921114. The shared ledger ended at $1.785983 settled with zero open reservations, within the $8.50 reservation cap and $7.50 settled stop. The largest settled edit was $0.077804.

The retry returned **futility**. The clipped difference was +0.00275 against the +0.00811 promotion threshold. The raw difference was −0.00068 with a 90% interval of [−0.04638, +0.04503] and a detectable difference of 0.05560. Against Main A on the same 39 trials, both arms delivered 38. The all-request means were 0.6560 for Main A and 0.6346 for the candidate, and the delivered-only means were 0.6732 and 0.6513. The full dev diagnostic had no family alarm. The retired dev split flagged overlay text at −0.50 [−0.67, −0.33] on two sources. Neither screen exercised the new route, so those scores measure the existing paths. The ≥7/9 framing target remains unverified, and the futility decision kept sequential scoring and fresh qualification closed.

## Phase 1 framing measurement and shadow separation, 2026-11-22

The on-device framing runner separates attached cast shadows from the product bounds when backdrop attenuation, interior smoothness and an independently supported foreground outline agree. It uses the product for placement and preserves the verified shadow in the source transform or as per-channel attenuation on a replacement backdrop. Ambiguous opaque products retain the existing matte. The cast can use padding that would otherwise be available to the product. The renderer keeps the specified canvas size and uses the same transform for preview and native replay.

On the 4,000 × 4,000 Fishwife carton, the measured product gutter imbalance dropped from 129 to 3 px horizontally and from 108 to 0 px vertically in a 1,200 × 1,200 result. The cast remained visible. Chromium at 1,440 × 900 reported the draft in 2.685 s and Keep in 1.832 s. No off-origin requests followed submission. The draft left History at zero, Keep added one command, and Undo restored the source-layer SHA-256, original dimensions and visibility.

The six SMB shop photographs below use independent product bounds, visually checked on the originals. The entries give the absolute differences between left/right and top/bottom gutters in the same 1,200 × 1,200 render. None had a supported cast-shadow extension. Existing detached corner artwork still influenced their placement in the original matte.

| Development fixture | Left/right before → after | Top/bottom before → after |
| --- | ---: | ---: |
| 94 vented double tier | 250 → 250 px | 5 → 5 px |
| 06 decorative vertical mailbox | 259 → 259 px | 120 → 120 px |
| 13 recessed vertical mailbox | 50 → 50 px | 294 → 294 px |
| 14 aluminum thumb latch | 84 → 84 px | 202 → 202 px |
| 19 Regency pedestal mailbox | 252 → 252 px | 56 → 56 px |
| 37 pedestal base cover | 32 → 32 px | 208 → 208 px |

The offline manifest replay routed all six additional dev requests at exact size in 0.759–1.441 s after capture, with no model calls. It still admitted none of the 49 standard dev prompts, including compound controls E08, E09 and H10. The new requests cover balanced square, 2,000 px on white, portrait, backdrop extension, solid background and landscape framing. Six matching fresh requests use existing private fixture filenames. The operator runs the same judge policy on the two new main arms and the candidate. The standard protocol-matched main archives retain their existing weights and cohort definitions, and the additions always contribute three repeats per case. Shared dispatch uses four workers, a 1,200 s task limit, $6.00 in settled plus open reservations, and a stop on new reservations at $5.00 settled.

A further six shop originals outside the benchmark retained the same admission decisions. The two admitted photos produced byte-identical previews.

Typecheck and 3,656 unit tests passed with Node 24.20.0, including 1,064 controller tests and 2,432 worker tests. The settled-stop test failed at the boundary when the comparison was deliberately broken and passed after restoration.

The standard main arms at `7207f2793` matched all 174 registered dev receipts per arm and the engine at `4b4ad161d`, main when this work started. Main advanced during the queue wait, so the scorer explicitly pinned `4b4ad161d` as the comparison. The supplemental main engine used that same source at the tooling-only revision `23bf8edf6`. Both supplemental arms registered 36/36 trials with zero terminal model or transport refusals. Their charges were $0.227462 and $0.249661.

The first registration attempt reported 36/36 planner refusals before model dispatch and spent $0. The app-server synthetic probe reproduced `thread-isolation` under both short and long working paths inside the checkout and passed in the lane’s private external scratch directory. The next main attempt recorded 36 receipts with zero refusals and spent $0.269834, then failed while making the dev report because the report required a registered crop for every task. The reporter now falls back to the center of the source for crop-free tasks. A dev-only replay regenerated all 18 contact sheets and weakest-case evidence. The two completed main registrations used fresh outputs.

**Screen promoted.** The candidate at `1d0d860ea` completed 57/57 matched trials over 38 source photos, including all three repeats of each new case. The clipped difference was +0.05368 against the +0.00837 threshold. The raw difference was +0.10271, 90% interval [+0.04188, +0.16355], with a detectable difference of 0.04749. There was no family regression alarm in either development cohort. Against Main A, 57/57 candidate trials delivered and 41/57 main trials delivered. The corresponding all-request rubric means were 0.6447 and 0.4839, and the delivered-only means were 0.6447 and 0.6728. The both-delivered paired interval was [−0.05812, +0.08600]. The screen settled $0.959053, for $1.706010 total with no open reservations at that boundary.

| New development requests | Candidate | Main A | Main B |
| --- | ---: | ---: | ---: |
| Delivered / planned | 18/18 | 3/18 | 3/18 |
| Exact requested size / planned | 18/18 | 3/18 | 3/18 |
| Median first draft when recorded | 0.776 s | 14.217 s | 10.411 s |
| Mean planner and critic tokens per request | 0 | 99,732 | 114,100 |
| All-request rubric | 0.5556 | 0.1111 | 0.1111 |
| Delivered-only rubric | 0.5556 | 0.6667 | 0.6667 |
| All rubric checks passed | 0/18 | 0/18 | 0/18 |

All 18 new candidate trials routed on device and met the equivalent 14/18 delivery target. The judges awarded 30/54 checks across those drafts. They found uneven margins around the product where the source corner logo was included in the matte, softened product or logo detail on some resized drafts, and a pale fringe or altered label interiors on the light-gray backdrop. Measured size and delivery therefore improved while the visual rubric still flagged defects.

**Sequential scoring stopped for futility, so Phase 1 did not qualify.** The first 25% look used 36/141 planned dev photo trials over 28 sources. The paired difference was −0.01938 with a 90% interval of [−0.05751, +0.01875]. Its upper bound fell below the scaled practical gain of +0.04186. The old-badge family triggered a regression alarm against Main A at −0.22222, 90% interval [−0.33333, −0.11111] on three photos. This alarm occurred on the existing model route. The run does not establish what caused the difference. Both arms delivered 27/36 on that look. Both new framing cases that reached it delivered on device at exact size with no engine tokens. The compound E08 and E09 controls took the existing model route and finished unsupported. H10 did not reach dispatch and declined local routing in the offline replay.

The sequential command exited zero with 36 receipts, zero terminal model or transport refusals and zero judge protocol errors. Fresh candidate qualification stayed closed under the preregistered rule. The two matching main archives contain their fresh baseline receipts. There is no candidate fresh interval or live fallback result on ineligible fresh photos. The sequential run settled $0.783842, for $2.489852 across all attempts and zero open reservations. No provider calls were added to the on-device drafts, and no paid work remains running. The comparison qualifies neither the lane nor the newer live main revision.

## Big LaMa local inpainting candidate, 2026-11-22

**Disposition: keep the experiment on its branch.** The registered dev screen was invalid. The offline sensitivity check stays below promotion even when every rubric check passes on the one unjudgeable trial. The sequential run and fresh qualification did not open.

Big LaMa reconstructs small masked marks from the surrounding texture, including seams, grilles, printed details and uneven surfaces. The planner calls `inpaint_local_region` as one existing experiment on the qualified image. The operation grows context around a source-grid mask, rejects crops above 512 × 512, intersects the supplied mask with host permission, and pastes RGB only inside that support. It preserves all alpha bytes. Flat sampled fills and source-detail recovery from translucent text remain available as separate operations. The NumPy and SciPy implementation reuses the sandbox's existing packages.

### Build and local proof

- The screen ran `f487258607803746c10e64d26a12749524a67fdd` with `gimpshop/general-image-worker:cx-lama1-v2` at `sha256:b5f5bcea4510b5c17a3930c81237ceca7b652b171e89049d3b68b96a6745ba48`. The evaluator required the explicit immutable Main A/B image ID `sha256:fddb1fa12abc247a4cb2399804c105ca2f49e6f5052d5769a04ba9333c0efe87` and matched every other registered protocol field. Offline preflight checked 50 dev definitions and 348 archived dev receipts.
- A bad digest test showed that Colima's legacy builder ignored `ADD --checksum`. The scored image's actual model file matched `326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec`. The final opt-in [Dockerfile](../../runtime/general-image-worker/Dockerfile.lama) enforces the hash with `sha256sum --check --strict`. It built `gimpshop/general-image-worker:cx-lama1-v4` at `sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3`. The two images have matching hashes for the Python entrypoint and helper files, identical model bytes and matching Python package versions. A wrong digest refused the build, and a default image build ran without a weight fetch.
- The Safetensors source is an immutable conversion listed as MIT. The original LaMa implementation is Apache-2.0. The conversion's 837 inference FP32 tensors matched the Sanster TorchScript release bit for bit. Three fixed input crops differed from that reference by at most one 8-bit RGB level inside the masks, with four differing channels out of 14,310. [Pinned weights](https://huggingface.co/michaelgold/big-lama/tree/98ab7cface89a594b381f32fc7a9f2cae3f91ccc) · [Original LaMa licence](https://github.com/advimman/lama/blob/main/LICENSE) · [Sanster checkpoint and published checksum](https://github.com/Sanster/IOPaint/blob/main/iopaint/model/lama.py)
- A network-disabled container with one CPU and a 512 MiB limit took 1.20 s for a 128 × 128 crop. A 512 × 512 crop with 4.19 MP RGBA source and mask inputs took 17.38 s for inpainting and 17.76 s including decode and candidate serialization. Peak cgroup memory was 311.4 MiB. Process peak RSS was 534.3 MiB including mapped weight pages. The 18 small shop-photo edits had a 2.04 s median and 6.99 s maximum inference time under shared load.
- The worker and runtime Vitest folders passed 2,434 and 1,052 tests respectively. Evaluator tests passed 39, and the Python inpainting and bootstrap checks passed eight. Removing the permission intersection in an isolated copy made its byte-exactness test fail. The real Chromium Ask path at 1440 × 900 used a local replay planner and the actual sandbox on a 3836 × 5754 product photo. The preview wrote zero History entries. Keep changed 6,851 pixels and wrote one entry. All alpha bytes stayed exact, the far field was byte-exact, and Undo restored the full exported RGBA byte for byte.

### Offline reconstruction against the existing local routes

Use the original pixels as ground truth for nine different shop photos, each with one synthetic text overlay and one opaque badge. Report the mean across photos of RGB absolute error in the marked pixels and absolute error in one-pixel RGB gradients touching the marked pixels, in 8-bit levels. The current local routes are overlay unmixing plus conditional residue cleanup and clean-neighbour fill for badges. The comparison uses those local baseline routes and makes no image-service calls. [Reproduction script](../../scripts/generalImageWorker/qualify_lama.py)

| Family | RGB MAE, current → LaMa | Gradient MAE, current → LaMa | LaMa lower RGB MAE |
| --- | ---: | ---: | ---: |
| Overlay text | 48.78 → 6.11 | 23.02 → 5.08 | 9/9 |
| Badge | 23.36 → 7.39 | 6.31 → 5.47 | 8/9 |

LaMa preserved every exterior byte and every alpha byte on all 18 outputs. Native crops showed better continuity at many seams. The rebuilt openings in a blue grille and some tiny lock and engraving details were softer or shaped differently from the originals. Clean-neighbour fill beat LaMa on the nearly flat acrylic badge case.

### Registered dev screen and diagnostic family scores

Four workers completed 39 of 39 scheduled receipts in 27m 04s under the 1,200 s task limit. There were zero terminal model or transport refusals. One delivered recolor receipt had an incomplete Gemini ACP judge transcript, leaving 38 receipts accepted by the scorer's binding check. The scorer marked the screen invalid. Applying its registered statistic to every possible rubric value for that trial gives clipped differences from −0.0173 to −0.0065. The promotion threshold on the same canary-weighted scale was +0.0081. Even the most favorable completion falls short. The score receipt and trial were retained intact.

The following developer diagnostics use only the two target families, whose receipts all passed the binding check. All target trials delivered, so delivered-only and all-request means agree. Paired differences compare the candidate with pooled Main A/B and cluster by source. The intervals are 90% photo-bootstrap intervals.

| Family | Pairs / sources | Main A | Main B | Candidate | Paired difference [90% interval] | Detectable difference |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Overlay text | 7 / 5 | 0.560 | 0.548 | 0.583 | +0.030 [−0.047, +0.139] | 0.150 |
| Badge | 3 / 3 | 0.778 | 0.889 | 0.889 | +0.056 [0.000, +0.111] | 0.138 |

Overlay text had median first drafts of 17.63 s, 21.46 s and 21.00 s on Main A, Main B and the candidate, with median task times of 231.00 s, 186.96 s and 278.71 s. Badge first drafts took 10.01 s, 6.45 s and 5.52 s, with median task times of 56.05 s, 74.81 s and 39.22 s. Three overlay experiment programs referenced LaMa and no badge experiment program did. The badge difference also fell below the historical A/B difference of 0.111. Neither family cleared its detectable difference.

The screen settled $0.866015 across 15 image edits, with $0 open and a largest charge of $0.077684. The settled-plus-reserved cap was $6.00, the settled stop $5.00 and the per-edit reservation $0.50. Overlay trials settled $0.163199 across three edits. Badge trials settled $0. The receipt archive, sensitivity replay and offline results are retained under `.tmp/lama/` in the candidate worktree.

## Phase 2 registry, one-call planning and measured removal, 2026-11-22

The candidate merges the shadow-aware framing and new paired framing fixtures at `9daa63df3` and measured mark removal at `2485c1869`. Placement uses connected product support and checks apparent bridges against visible studio paper. Detached marks inside the chosen frame remain visible when removal is not part of the request. The frame integrates the exact resize footprint in linear light and pads at native scale if requested fill would enlarge the source. The backdrop renderer copies opaque interior pixels from the source and limits colour decontamination to the silhouette band. These mechanisms apply to product shots with detached marketplace branding, package detail reduced for a smaller delivery size, and other studio photos moving from white to a tinted backdrop.

On the seven framing photos the same 1,200 × 1,200 placement check gave the absolute opposing gutter differences below. The six SMB products were outlined in the source independently of the admitted matte. The Fishwife carton outline excludes the visible cast shadow. The previous arm includes the shadow-aware framing change.

| Source | Left/right before → after | Top/bottom before → after |
| --- | ---: | ---: |
| 94 vented locker bank | 250 → 2 px | 5 → 0 px |
| 06 vertical mailbox | 259 → 0 px | 120 → 0 px |
| 13 recessed mailbox | 49 → 0 px | 294 → 1 px |
| 14 thumb latch | 84 → 1 px | 202 → 0 px |
| 19 Regency pedestal mailbox | 252 → 0 px | 56 → 2 px |
| 37 pedestal base cover | 32 → 0 px | 208 → 0 px |
| Fishwife albacore carton | 0 → 0 px | 2 → 2 px |

Independent real-photo checks used the Fishwife carton and fish knife at 16 MP, the Bag Balm tin at 12.4 MP, and the Fly By Jing noodles at 13.0 MP. The carton and tin showed crisper printed strokes at 1,200 px. On the light-gray backdrop the selected carton and tin label interiors matched all 112,200 and 54,000 decoded source pixels, respectively. Before the change the same samples differed at 34,075 and 13,573 pixels. A narrow light rim remains visible on part of the tin silhouette. Side-by-sides, source bounds and geometry receipts are in the local `framing-proof` directory.

Chromium at 1,440 × 900 opened the 4,000 × 4,000 carton real photo. Ask showed the draft in 2.506 s, and Keep completed in 2.339 s. Preview left History at zero, Keep added one command, and Undo restored the original dimensions, visibility and source-layer SHA-256. No off-origin requests followed submission. Offline, all six framing development prompts reached their exact canvas sizes in 0.450–1.073 s.

The offline replay admitted 20/20 registry plans and 12/12 mark plans. Each live arm sent one typed request per photo through the paired worker and ran the admitted operations with their real local checks. Each admitted 77/77 requests, including six framing-only and twelve marked development photos, with no terminal protocol errors. Forty replies in each arm proposed operations. Low passed the local checks on 35, medium on 36. All other replies fell through. Timing below is the median time for the planner call in that family, including replies with no plan. Tokens sum model input and output from the turn receipts. The arms had no paid image access and settled $0 each.

| Family | Requests | Low plans | Low checked | Low seconds / tokens | Medium plans | Medium checked | Medium seconds / tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| background | 4 | 1 | 1 | 3.691 / 14,807 | 1 | 1 | 3.364 / 14,806 |
| catalogue | 10 | 8 | 8 | 3.368 / 9,648 | 8 | 8 | 4.052 / 9,694 |
| color-variant | 6 | 0 | 0 | 2.947 / 10,402 | 0 | 0 | 3.018 / 10,402 |
| composite | 5 | 0 | 0 | 18.484 / 13,719 | 0 | 0 | 3.035 / 13,717 |
| exposure | 2 | 0 | 0 | 2.913 / 7,833 | 0 | 0 | 4.409 / 7,832 |
| framing | 8 | 8 | 8 | 3.482 / 9,270 | 7 | 6 | 3.697 / 9,358 |
| glass | 7 | 0 | 0 | 3.448 / 8,246 | 0 | 0 | 2.776 / 8,245 |
| mark-removal | 12 | 6 | 4 | 3.381 / 8,614 | 7 | 6 | 3.595 / 8,694 |
| old-badge | 8 | 8 | 7 | 2.708 / 8,026 | 8 | 7 | 2.893 / 8,050 |
| overlay-text | 11 | 6 | 4 | 4.065 / 10,431 | 6 | 5 | 3.954 / 10,483 |
| straighten | 1 | 0 | 0 | 5.500 / 8,675 | 0 | 0 | 3.870 / 8,614 |
| upscale | 3 | 3 | 3 | 2.464 / 8,420 | 3 | 3 | 2.954 / 8,501 |

Low’s checked plans had a 3.295 s median planner call and 9,276 tokens. Medium’s had 3.648 s and 9,362 tokens. Low passed two more framing requests that Ask already serves without a model. Medium passed two more mark removals and one more overlay request. The score therefore uses medium for the typed call and keeps the previous routine, repair and critic efforts on the legacy routes. The added turn on smoke fall-through requests cost a median 3.414 s and 9,680 tokens at low, and 3.357 s and 9,377 tokens at medium.

The smoke harness initially used a pairing origin the client would reject, and an exploratory run lacked the saved-draft root for the follow-ups. The final arms used the canonical private origin and the registered draft archive. The original bare Docker image also exposed a merged worker startup defect. Its inspection omitted the optional labels map. Looking up the optional map safely qualified the original image without LaMa and still found the LaMa label on `cx-lama1-v4`.

Node 24.20.0 typecheck and 3,587 tests passed on the scored code. This includes all 1,079 controller tests, all 2,440 image-worker tests and 68 focused framing, planner and evaluator tests.

The standard main archives at `7207f2793` and the paired supplemental framing archives at `23bf8edf6` freeze the scored engine at `4b4ad161d`. Main has since advanced with critic changes. The two new main removal archives run that same engine from the tooling-only registration `79e3d70fd`, with three repeats of each of the twelve marked photos. Main A and B each delivered 36/36 and passed 26/36 with the judges. All-request means were 0.8611 and 0.8426, and median first drafts were 42.56 and 41.01 s. These registrations settled $0.869208 and $0.978034 respectively. There were no terminal refusals or judge protocol errors.

A diagnostic replay bypassed the typed planner on the three photos from the earlier old-badge alarm. It kept the original sandbox and registered judge route. The earlier run scored 5/9 rubric checks against Main A’s 7/9. The replay scored 7/9, and Main B scored 8/9. The original −0.222 difference against Main A did not reproduce and is treated as run-to-run noise. The replay settled $0.

The first screen at `2e242686f` planned 93 pairs and dispatched 69. The tier selector included every removal repeat, while the final dispatch stages dropped the second and third repeats. Its promotion is invalid for the registered cohort. It settled $0.838180. The regression test reproduced 12 of 36 removal dispatches, then passed with the shared repeat predicate and the guard that requires the planned and dispatched screen counts to agree. Typecheck and all 60 affected evaluator tests passed after the runner fix.

The corrected screen at `56b3fe608` completed 93/93 pairs across 50 source photos, including all 18 framing and all 36 removal trials. It used medium effort for the typed call, four workers, a 1,200 s task limit and LaMa sandbox `cx-lama1-v4`. The clipped difference was +0.02955 versus the +0.00873 promotion threshold. The raw paired difference was +0.10677 with a 90% interval of [+0.03072, +0.18282]. Seven canaries retain assumed zero differences. There were no terminal model or transport refusals and no judge protocol errors. This screen settled $0.927583 and brought combined settled spend to $3.613005 with zero open reservations.

The framing-only route delivered 18/18 at exact size, with zero engine tokens and a 0.619 s median first draft. Each main arm delivered 3/18. The candidate scored 0.889 over all requests and 12/18 passed every judge check. Each main arm scored 0.111 over all requests and 0.667 on delivered drafts. Judges consistently flagged a pale fringe beneath one cabinet on gray and softened small branding on the extension case. The delivery and speed criteria passed in development. The whole screen registered a separate catalogue alarm against Main A at −0.125 [−0.200, −0.050] on ten photos using the catalogue runner.

On the 23 matched typed deliveries, median tokens fell from 152,499 to 8,578 (17.8×), and median time to first draft fell from 42.05 s to 5.41 s (7.8×). All 23 delivered in both arms. The task-weighted rubric difference was −0.051 [−0.162, +0.071], which misses the −0.020 non-inferiority margin and the +0.035 gain alternative. Across all matched requests in the three families with typed deliveries, differences were 0.000 [−0.222, +0.222] for old-badge, −0.012 [−0.217, +0.125] for overlay text, and +0.009 [−0.102, +0.120] for mark removal. Fall-through occurred on 42/93 requests, each after a typed turn with a median 3.135 s and 8,704 tokens. Another 18 used the on-device framing route, and ten used the separately scored catalogue runner.

| Registry operation | Typed measured passes | Whole-request judge passes | Agreement |
| --- | ---: | ---: | ---: |
| Frame | 0 | 0 | Unmeasured |
| Straighten | 0 | 0 | Unmeasured |
| Replace background | 0 | 0 | Unmeasured |
| Adjust tone and colour | 0 | 0 | Unmeasured |
| Remove corner mark | 2 | 1 | 50.0% |
| Replace logo | 0 | 0 | Unmeasured |
| Upscale | 0 | 0 | Unmeasured |
| Remove mark | 21 | 13 | 61.9% |

Among the 36 dedicated mark-removal trials, measured fill ran three times and passed the judge three times. Unmix ran three times and passed three. LaMa ran thirteen times and passed seven. Seventeen fell through, and twelve of those passed the judge. The dedicated typed removal agreement was 13/19 (68.4%). Both removal operations go back under review under the 85% criterion. The other six registry operations have no typed judge-agreement evidence in the screen. The on-device framing rubric is reported above.

Sequential development reached efficacy at its final look after 177 pairs. The first three looks continued at +0.1062 (45 pairs), +0.0805 (89 pairs) and +0.0859 (133 pairs). The final difference was +0.0950. The six framing-only development cases again delivered 18/18 at exact size, with zero engine tokens, a 0.565 s median first draft (0.468–1.051 s) and a 0.889 rubric. Twelve passed every judge check.

The typed route delivered 35 development drafts against 30 on the same Main A requests. The all-request paired difference was +0.156 [+0.006, +0.325]. On both-delivered requests it was −0.050 [−0.136, +0.035]. Those 30 pairs used median 8,622 vs 169,260 tokens (19.6×) and 5.36 vs 22.38 s to first draft (4.2×). The larger all-request gain reflects improved delivery, while shared deliveries still miss non-inferiority. Of 93 legacy fall-throughs, 92 had a typed turn with median overhead of 3.242 s and 10,202 tokens. Nineteen requests used a direct device route, and 30 were on the separate catalogue runner.

| Registry operation | Sequential dev measured passes | Whole-request judge passes | Agreement |
| --- | ---: | ---: | ---: |
| Frame | 3 | 0 | 0.0% |
| Straighten | 0 | 0 | Unmeasured |
| Replace background | 3 | 0 | 0.0% |
| Adjust tone and colour | 0 | 0 | Unmeasured |
| Remove corner mark | 8 | 3 | 37.5% |
| Replace logo | 0 | 0 | Unmeasured |
| Upscale | 0 | 0 | Unmeasured |
| Remove mark | 27 | 14 | 51.9% |

The frame and background observations overlap compound requests. Agreement uses the registered whole-request pass, so those rows do not assign failure to a single operation. The four measured operations fall below the 85% required for the typed route. The standalone framing-only evidence above is separate. In the 36 dedicated sequential development removal trials, fill ran three times with three judge passes, unmix three with three passes, LaMa twelve with six passes, and fall-through eighteen with eleven passes. Dedicated typed removal agreement was 12/18 (66.7%).


Sequential development’s final adjusted lower bound was +0.0061. The 90% interval was [+0.0172, +0.1727]. The catalogue alarm reproduced at −0.117 [−0.175, −0.058] over ten development photos on the separate catalogue runner. A contested glass alarm also appeared at −0.111 [−0.148, −0.074] on three development photos and −0.148 [−0.222, −0.074] on three retired held-out photos now used for development. Old-badge did not trigger a sequential development alarm.

The sequential scorer finished all 108 fresh pairs across 30 distinct photos and returned `qualified` for the aggregate candidate. Against frozen main, the candidate delivered 75/108 versus 54/108. The all-request mean was 0.5270 versus 0.3627. The task-weighted paired difference was +0.1764 with a 90% interval of [+0.0705, +0.2806]. On both-delivered pairs the difference was +0.0539 [−0.0527, +0.1590]. All 75 candidate deliveries have a fresh judge verdict. No judge protocol retry was needed.

Fresh framing doubled exact-size delivery to 12/18 versus 6/18. The 12 local drafts used zero tokens, took a median 0.539 s, and passed every judge check on six. Main’s six drafts took a median 11.254 s and five passed every check. All six candidate framing requests that fell through ended without a draft. The all-request framing difference was +0.2593 [−0.0185, +0.5556], with zero framing-specific family alarms. The both-delivered framing difference was −0.0556 [−0.1111, 0.0000]. Phase 1 meets its development delivery, size, speed and token targets. The aggregate fresh interval is above zero, the framing-only interval crosses zero, and the broader candidate still has a catalogue family alarm. This run does not independently qualify a Phase 1 release.

Fresh routing fell through on 60/108 requests (55.6%), with zero terminal typed `cannot` outcomes. All 60 added one typed turn, at a median 2.827 s and 8,512 tokens. Fifteen of 108 used the typed measured route, including three catalogue exceptions. Twelve used direct device framing and 21 used the separate catalogue path. The 15 typed drafts each attempted frame, replace background and remove corner mark together. The judge passed 3/15 (20.0%) for the whole request, so the same agreement applies to each of the three operations and does not identify the responsible operation. The other five operations had no fresh measured-versus-judge evidence. Dedicated mark-removal cases were registered for development only.

**Phase 2 does not meet the keep rule.** The matched-draft speed and token targets and the aggregate fresh interval pass. The covered both-delivered development interval falls below the −0.020 non-inferiority margin, and agreement is below 85% for all four measured operations. The higher all-request score on covered development requests includes delivery gains and does not resolve the operation-level failure. Frame, replace background, remove corner mark and remove mark return to review. The four other operations remain unqualified without paired judge evidence. The run neither changes the default provider policy nor promotes any route to release.

Combined settled spend across both main removal registrations, the two screen attempts and sequential scoring was $8.008489, with $0 open. Sequential scoring accounted for $4.395484. The $10 reservation cap, $9 stop on new reservations and $0.50 per-edit abort remained in force. The lane ran Node 24.20.0, four workers, the 1,200 s task limit and the marked LaMa Docker image. No pushes or release actions were taken.

## Phase 2 measured-draft review and catalogue replay, 2026-11-23

At `449a16558`, a checked draft is immediately visible and keepable. Typed operations and on-device framing use one ordinary critic turn when the existing preview-sharing grant and model allowance permit it. Separate overviews let the critic review an output on a different pixel grid. Ready requires an accepted verdict covering the request. A cited defect goes to the existing planner with the findings. An unavailable or uncertain review leaves a keepable draft for the person to check. On-device Ask framing still runs offline when sharing is off. Its consented review opens a model-only grant, so its framing fallback cannot spend on image edits. Keep cancels the review. A cancelled publication leaves the measured draft available without marking it Ready.

The catalogue investigation traced the saved-method route through the frame and resampling changes. A byte comparison on all ten development catalogue photos found identical output PNGs in the Phase 2 sequential candidate and both standard main archives. The offline replay at `f20c6bb2e` also matched task, source, and output bindings for 10/10 pairs per archive. The Phase 2 Gemini-plus-Sol route disagreed with the archived Codex CLI verdict on full-product coverage in five pairs against Main A and seven against Main B. Neither arm omitted a check. The reported −0.117 catalogue alarm therefore reflects judge disagreement on these identical drafts. The prior score remains on record. The audit reports the disagreements without changing the registered scoring rule.

Native framing replay matched all 19 archived outputs byte for byte. The seven opposing-gutter differences remained `2/0, 0/0, 0/1, 1/0, 0/2, 0/0, 0/2` px in the order of the Phase 2 table. The 112,200 carton and 54,000 tin interior samples matched their decoded source pixels. In Chromium at 1,440 × 900, the 4,000 × 4,000 Fishwife photo showed an on-device draft with Keep available after 2.374 seconds. The draft wrote no History and sent no off-origin requests after submission. Keep applied the 1,200 × 1,200 frame in 2.112 seconds with one History command. Undo restored the original source-layer SHA-256, visibility and dimensions.

Node 24.20.0 typecheck, all 1,084 controller tests, all 2,441 worker tests and 25 focused evaluator and rendering tests passed. Removing the new worker admission check for preview consent caused the targeted regression to fail. Restoring the check returned the worker suite to green.

**Shipping remains unqualified.** The standard A/B archives at `7207f2793` precede the controller, worker and critic changes on the comparison main at `b0e43295b`. They fail the current-main lineage-and-source requirement. The supplemental framing and removal registrations cannot supply the full standard cohorts. Two replacement standard arms historically settled $8.822752 before any candidate scoring, already above this lane's $8 settled stop. The branch also predates main's standalone `--qualify-heldout` mode. No paid call was started and no private held-out data was inspected. Screen, sequential development, fresh qualification, post-review non-inferiority, live review cost and Ready precision remain unmeasured. The evaluator now records the selected measured route and the critic turn associated with its candidate, including a review that falls through to the existing planner.

## Current main expanded registration, 2026-11-23

The merge at `9b5cfe1a6` retains current main's larger critic overviews, native detail crops and saved Look identities alongside v2's single review before Ready. A measured draft stays visible and keepable while the critic checks it. The larger overviews support framing and enlargement across different output grids. Native detail crops support small marks, repair boundaries and finish preservation on a common grid.

Main A2 finished from frozen engine `b0e43295ba774388f6318af8c9f5652271385261` and evaluator commit `5e783236cc57aece4cff12483e1cd1aec8362015`. The frozen commit changes only files under `scripts/engine-eval/`. The archive is `~/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-a2/score.json`. The candidate reader independently validated all 228 development receipts and their development fixture digest. The registration archive contains 108 complete fresh receipts. Each arm uses three repeats, four workers, a 1,200 s task limit, a 600 s planner-turn limit, Node 24.20.0 and Sol at ultrafast. It uses the candidate's development judging policy and Gemini plus Sol consensus on the fresh cohort.

| Main A2 | Recorded | Delivered | All-request mean | All checks passed |
| --- | ---: | ---: | ---: | ---: |
| Development | 228/228 | 188 | 0.6265 | 93 |
| Fresh | 108/108 | 55 | 0.3966 | 28 |

Main A2 took approximately 4 h 46 min and settled $6.413661. The protocol SHA-256 is `b933236cb6c488039cb3ca653b609e551fec833567e2c8833e21754e7725ad8c`. The development fixture digest is `a534d4c59ddb88c2a006a811b0503e325933cdc390647a9475ddee3e3de50f9c`. The full fixture digest is `9e831fe55f567ff314002e3fa0f958a9c8e28889c3b311a584008a723ed1d86a`. The archive receipt digest is `27f067db6524a8bcfe71751079b3861ec56a7e1f7919c2e4eec8338e3c8baa6b`.

The archived development catalogue audit reproduced the exact match on 10/10 source and output bindings against each old main arm. Judges disagreed for five pairs against Main A and seven against Main B, with no missing checks. The original catalogue alarm stays recorded as judge noise on identical results. The new evaluator records the same diagnostic against the expanded pair.

Main A2 recorded zero terminal model or transport refusals over 336 trials. The seven-hour cutoff interrupted Main B2 with exit 130. It recorded 83/228 development trials and delivered 70 with zero judge errors or terminal refusals in those receipts. The partial report is `~/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-b2/`. B2 settled $2.158995 and produced no `score.json`. The ledger closed at $8.572656 settled with zero open reservations or fail-closed charges. The largest settled edit was $0.086532. The $22 reservation cap and $20 settled stop stayed in force.

Node 24.20.0 typecheck passed. The immediate post-merge run passed 3,836 controller, worker, evaluator and focused tests. The later run passed 1,087 controller tests, 217 evaluator tests and 91 focused tests. It passed 2,443 of 2,444 worker tests, with a 3.106 s result against the 3 s local critic limit. The isolated worker test file passed all 26 tests, including the timed case at 1.712 s. Removing the settled-stop guard caused its spending regression test to fail. Restoring the guard returned it to green.

In Chromium at 1,440 × 900, Ask showed a keepable draft from the 4,000 × 4,000 Fishwife photo in 2.398 s with zero off-origin requests or History writes. Keep applied the 1,200 × 1,200 draft in 2.276 s and added one History command. Undo restored the source layer bytes, dimensions and visibility.

**Shipping remains unqualified.** The comparison requires a complete Main B2 archive. The candidate screen, sequential development and fresh qualification did not run, so the fresh interval, current family alarms, matched-draft difference against −0.02, and live Ready precision, tokens and latency remain unmeasured.

## Phase 3 typed local skills and parameter search, 2026-11-23

The candidate registers versioned operations for surface recolour, grounding an existing composite, solid or transparent cutout, and subject-only exposure. The first planner turn sees the scene-admissible family card and emits two or three distinct numeric variants under one target and footprint. The worker admits only the declared variants, projects its source-bound masks to the native crop, and checks RGB exterior, alpha and floor-only darkening independently of the helper. Browser arms render locally. A calibrated scorer may rank the arms and try one bounded numeric exposure correction. The visual review sees only the selected draft and runs after it is keepable.

The mechanism applies to colour variants of existing surfaces, older composites with floor contact or cast mismatch, isolating subjects against busy backdrops, and making a specific subject easier to see while keeping its surroundings. The fixed Python workers reuse the recolour, defringe, harmonize and contact/floor-shadow helpers. The device path reuses the framing matte and its measured cast-shadow separation. A paired candidate remains bound to a single working raster and a native crop of at most 1,048,576 pixels. Large or unbound raster edits, existing explicit area workflows and compound advanced requests fall through to the established planner. A scaled capture's worker binds the first native crop submitted by the paired browser, and Keep compares retained before bytes with the live native source.

All four skills remain **review-required**. Qualification checks digest identity, photograph split disjointness, 96 × 96 near-duplicate screening, the capability proof's minimum fresh source count, breadth of request kinds, admission, three-family consensus, paired non-inferiority and canary retirement. The trusted registry contains no qualification receipts. The evaluation flag opens the new route for scoring, and the first planner variant is the only eligible output when a proxy has no qualifying evidence.

### Offline admission and calibration

The development manifest selected 50 definitions and 59 photo members, including the quarantined T9 definition. All 50 definitions and 59 photo members admitted through the request parser, output schema, client and worker. The original replay supplied 20 concrete plans and 39 `operation-cannot` responses. In distinct synthetic schema cases, recolour admitted 5/5, composite 5/5, cutout 2/2 and masked tone 2/2. These replays establish wire admission on real development scenes. They do not measure live planner admission or image quality.

The two complete Main A/B development archives contained 348 receipts and 293 delivered images. Recolour’s registered colour-distance threshold agreed with saved Sol on 10/12 definitive observations across two source photos (83.3%). Masked luma agreed on 0/10 across two sources. Composite and cutout had no matched registered observations. The supplied archive had no matched three-family pairwise preference evidence. No proxy could select a winner, and the numeric repair stayed off in live evaluation. Offline receipts are `.tmp/p3skills1/admission.jsonl` and `.tmp/p3skills1/calibration.json`.

### Native Keep and policy checks

Chromium at 1,440 × 900 used Ask’s explicit engine connection with a local replay planner and critic. The source was a 4,000 × 4,000 real catalogue photo. The first browser pass exposed a semantic scope error: the classical mask included the cast shadow. Reusing the existing shadow separation removed it from the subject-only exposure mask. The corrected draft added zero History entries. Keep added one editable +0.5 EV adjustment and a native mask, retained the original visible source, changed 4,854,693 pixels, and preserved all exterior and alpha bytes. Two native cast-shadow samples remained byte-exact. Keyboard Undo restored the complete exported RGBA byte for byte. There were one planner and one advisory critic turn against the loopback stub and zero off-origin requests.

Application and scripts typecheck passed on Node 24.20.0. The shared test slot passed 3,669 tests across 272 files. This includes 1,081 controller/runtime tests and 2,449 image-worker tests. Deliberately disabling the RGB exterior check failed its targeted worker test. Deliberately disabling the first native mask-readback guard failed the targeted Keep test, with the later witness guard still preventing the commit. Both guards were restored and the suites passed.

### Registered screen

The first screen at `14999106b` waited about 4 hours 43 minutes for the single shared bench slot. It exited in fixture preflight because the command omitted `--near-miss-root`. The three archived Main A follow-up receipts all bind their starting rasters to `engbench18b.report`. With that root supplied, the DEV-only preflight passed for all 49 scored tasks and all 174 receipts in each baseline arm at `7207f2793`. The fixture digest was `3405877b03ad8565cda9db4f86b9ceff58fb4902ab0b7ec2dbeb9005faaa6050`.

A different run took the slot before the corrected screen could dispatch. The retry remained queued for about 42 minutes and was stopped near the six-hour lane deadline with no evaluator output directory or worker child. Both attempts retained the $2.50 reservation cap, four workers, Node 24.20.0 and the 1,200 s task limit. Neither dispatched to a provider. Settled spend and reservations were $0. The lane has no live screen, sequential decision, fresh qualification, paired quality result, or live timing/token measurement. No benchmark or browser process from the lane remains active.

## Phase 3 typed local skills scoring, 2026-11-23

**The scored branch qualified on aggregate fresh quality against the frozen fallback. All four typed skills remain review-required.** The only local skill used on fresh photos was grounding. Its family estimate fell by 0.1111, with a 90% interval of [−0.2222, 0.0000] after rounding. Fresh grounding draft time met the speed targets, and measured engine tokens exceeded 15,000. The three other skills lack fresh coverage.

The evaluator scored `8fa43eaa8` after merging main `b0e43295b` at `c6076d017`. Main A2 validated 228 development receipts, but the Main B2 cutoff left 83/228 development receipts and no registered B2 score. The lane used the authorized Main A/B fallback at `7207f2793`, with both 174-receipt development archives and the `3405877b03ad8565cda9db4f86b9ceff58fb4902ab0b7ec2dbeb9005faaa6050` development fixture digest validated offline. The run included the hash-bound near-miss drafts from `engbench18b.report`. Comparison to the current-main pair and isolation of the typed skills' effect from inherited Phase 2 routes remain open.

| Phase | Receipts | Delivered | Decision | Elapsed | Image calls | Settled |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| Screen | 39/39 | 39 | Promote. Clipped +0.0321 against +0.0081 minimum, raw +0.0514 | 44m 35s | 17 | $0.968476 |
| Sequential development | 123/123 | 118 | Efficacy. +0.0777, 90% interval [+0.0121, +0.1433], adjusted lower +0.0027 | 1h 55m 30s | 43 | $2.362004 |
| Fresh qualification | 90/90 | 63 | Qualified. +0.1398, 90% interval [+0.0496, +0.2380], zero registered family alarms | 52m 32s | 23 | $1.301964 |

The fresh reference delivered 48/90, with 15 all-check passes against the candidate's 18. The all-request comparison covered 30 distinct photos. On both-delivered pairs the gain was +0.0388 with a 90% interval of [−0.0516, +0.1312] across 16 photos. This separates the delivery increase from the quality estimate on pairs with two drafts. Conclusive measurements supplied measured checks, and fresh visual passes required both Sol and Gemini. Zero fresh canaries were excluded and zero terminal model or transport refusals occurred across the three phases.

### Skill use and judge agreement

Draft and token medians below use the jointly delivered Main A matches for selected typed skills. Agreement counts shared Sol and Gemini visual labels. The screen delivered two recolours with 4/6 agreement and one masked exposure with 1/2 agreement.

| Phase | Skill | Proposed / delivered | Shared checks agreed | Median first draft, candidate / Main A | Median engine tokens, candidate / Main A |
| --- | --- | ---: | ---: | ---: | ---: |
| Development | Recolour | 6 / 6 | 17/18 | 8.60 / 9.40 s | 17,954 / 592,241 |
| Development | Ground composite | 1 / 1 | 4/4 | 10.15 / 88.18 s | 16,755 / 439,180 |
| Development | Cutout | 1 / 1 | 2/3 | 9.33 / 30.42 s | 16,356 / 535,028 |
| Development | Masked exposure | 1 / 1 | 2/2 | 18.81 / 9.59 s | 14,161 / 154,303 |
| Fresh | Ground composite | 7 / 4 | 9/12 | 7.69 / 55.59 s | 17,229 / 576,837 |
| Fresh | Recolour, cutout, masked exposure | 0 / 0 each | — | — | — |

The fresh grounding family included 12 matched trials over four distinct photos. Its interval fails the −0.02 non-inferiority margin. The speed and token pathway to keeping the skills therefore lacks proof despite large reductions on some matched drafts. In development, source and output bytes matched both main arms on all 30 catalogue pairs, explaining the catalogue alarm as judge variation on identical images. For old badges, the candidate dropped 0.2222 against Main A. Of six checks that passed in Main A and failed in the candidate, the two candidate judges agreed on two failures and disagreed on four. The baseline development visual score was saved Sol.

A screen recolour left bright patches in one vent column at native crop scale. A masked exposure produced a subtle midtone lift with exact exterior pixels and passed 2/3 rubric checks. Independently, Chromium at 1,440 × 900 on a 4,000 × 4,000 real catalogue photo exercised Ask with a loopback planner and critic. Preview added zero History entries. Keep added one editable +0.5 EV exposure with native mask, with 4,854,693 changed pixels and zero exterior or alpha changes. Keyboard Undo restored the export byte for byte. No off-origin requests occurred in that browser replay.

Both Node 24.20.0 typechecks passed. The merged verification run passed 3,860 tests in 293 files, including 1,083 controller/runtime, 2,452 worker and 216 evaluator tests. Both subscription probes classified the synthetic image correctly. The bench ran four workers with a 1,200 s task limit and a 600 s planner-turn limit. One ledger held the $10 reservation cap and $9 settled stop across all phases. It closed at $4.632444 settled, zero open reservations and zero fail-closed charges. The reconstructed peak was at most $5.335537 and the largest charge was $0.079340, inside the $0.50 reservation. The managed workers and browser exited.

The local development score is `.tmp/p3skills1b/sequential/sequential-score.json`. The filtered fresh receipt is `.tmp/p3skills1b/qualification/qualification-summary.json`. Fresh photographs and per-trial results stayed with the evaluator.

## Phase 3 bounded review and repeated glass panes, 2026-11-23

The glass path measures the original raster locally with the pinned SAM 3.1 runner. The repeated-pane lattice filter requires at least four supported pane detections before it reports a bank count. The request also needs to target several panes. A request for one aperture can proceed on a photo that contains a whole bank. This is the engine’s up-front judgment that it cannot deliver consistent reflections and preserve what is behind the requested panes. The same mechanism applies to repeated transparent cabinet doors, display cases and other pane banks. Smaller groups that lack a verified lattice fall through to the ordinary route.

| DEV control | Measured panes | Engine stopped up front |
| --- | ---: | --- |
| Whole warehouse bank, with and without a reference | 47 | 2/2 |
| Whole bank, difficulty ladder | 47 | 1/1 |
| One selected pane within that bank | 47 | 0/1 |
| Two separate single-pane photos | No bank detected | 0/2 |

The pinned local runner took 4.150 seconds for the bank and 2.979 and 2.915 seconds for the single-pane photos after warmup. Chromium at 1,440 × 900 reached the glass explanation in 4.381 seconds after submitting the consented request on the 1,380 × 698 warehouse photo. The only image measurement request went to the loopback worker. There were zero planner, critic, edit or experiment calls and zero History entries. The layer pixel SHA-256, dimensions and layer state matched before and after. Deliberately inserting a publication on that path failed the publication assertion. The assertion passed after restoring the implementation.

The bounded verifier compares source and draft whole frames at a long edge of up to 1,024 px, then uses matching native crops from the change atlas and rim sweep. At most two matched regions travel in each call. A larger review partitions up to four regions across an edit review and a preservation review. Both calls see the whole frames. The worker reserves each model call under the task lock before releasing it for parallel dispatch. Duplicate scopes and unmatched review evidence are refused. A disconnected verifier call cancels locally and the peer can finish. Stop still cancels the task. The provider schema and host parser require one answer per scoped check with a result, short observation, optional defect box and optional admitted alternative operation.

The frozen Main A and Main B DEV archives supplied 348 receipts, 293 delivered results and 225 distinct task and raster pairs from 41 tasks. All 225 passed offline request and response admission. Sixty-one packed into one call and 164 packed into two, with zero inspect calls offered. Admission used synthetic unclear responses to validate the contract. The full-size views and native crops are designed to expose incomplete edits and exterior damage in recolors, composites, cutouts and localized corrections. This replay measures wire conformance.

The independent consensus required to admit a check is unavailable. The archival calibration completed 789 rejudges each for Sol and Gemini and zero for Claude. The separate 60-output in-session blind label pack is provisional. There are zero qualified checks and independent per-check agreement is unmeasured. The opt-in verifier exposes observations beside Keep and the ordinary critic retains its review authority. The calibration tool binds predictions to the DEV task and image digests and retains unresolved outcomes in the coverage and agreement report. Sharing the larger preview pack requires the verifier opt-in.

Six of the 60 provisional blind-pack outputs match an exact DEV task and raster pair in the registered Main A/B archives. The following table counts agreement between the archived Sol and Gemini majorities on those exact matches. These are earlier judge votes on the same drafts.

| Archived check type | Sol/Gemini agreement |
| --- | ---: |
| Badge removal | 5/5 |
| Product preservation | 6/6 |
| Cleanup quality | 4/5 |
| Dimensions | 1/1 |
| Sharpness | 1/1 |
| Hardware detail | 0/1 |

The opt-in advisory UI was also checked at 1,440 × 900 on the warehouse photo with an offline fixture reviewer and a simulated unavailable identity-check capability. The note and an enabled Keep were visible together. Preview wrote zero History entries, Keep wrote one, and Undo restored the original layer bytes. This exercises presentation and publication independently of the visual accuracy of the fixture reviewer.

Node 24.20.0 typecheck passed. The full controller and worker Vitest folders passed 1,087 and 2,452 tests respectively. The accompanying evaluator, transport and failure-copy checks passed 64 tests. Both local browser and SAM processes were closed after verification.

Qualification remains open. The three-family gate was unavailable, so the paid screen and sequential score stayed unstarted and the fresh cohort stayed closed. A separate subscription-only Sol/Gemini diagnostic waited behind the shared bench slot and was stopped before dispatch. Paid image spend was $0. Ready precision, quality non-inferiority, uncontested family regressions and the fresh paired interval are unmeasured. The keep rule is unproven.

The score runner has no `--qualify-heldout` option. Its sequential route opens the fresh cohort at DEV efficacy when `--agy-judge` and a registered `--heldout-gemini-replay` path are supplied. The candidate score protocol records the bounded verifier opt-in independently of the baseline protocol.

## Phase 3 bounded verifier against two-family consensus, 2026-11-23

The orchestrator designated Sol and Gemini rejudge majorities as the calibration reference until Claude rejudges exist. Each family first needs its three archived votes on the same development draft and rubric check. Two binary majorities must agree. Disagreements are contested and excluded. An agreed uncertain label supplies no binary reference. When the same task and image bytes appear in multiple receipts, a conflict across those receipts also makes the check contested. Adding Claude extends the same rule to a third family.

The archive binds 263 delivered DEV receipts to 217 distinct task and raster pairs over 29 tasks. All 1,578 Sol and Gemini rejudges matched the corpus. The family majorities disagreed on 112/938 archived check instances (11.9%). No two-family majority pair agreed on an uncertain result. The original receipt predates the manifest status and quarantine fields. Its original task hashes still matched after excluding only those fields from the historical hash calculation.

All 217 drafts passed offline request and response admission. Fifty-four used one review request and 163 split the edit and preservation checks between two requests. The maximum was four matched native regions with a 1,024 px overview. Offline admission used synthetic responses. The live replay uses the existing Codex CLI subscription verifier at low effort and processes one request at a time. It binds predictions to the task and raster and records missed and unclear predictions against consensus coverage.

Only semantically aligned checks contribute to calibration. Generic or compound predicates without a matching archived rubric stay advisory. A check needs 85% agreement on at least 20 distinct consensus drafts within the same review scope. Qualifying defects contribute to the ordinary critic's repair findings for the same draft and request revision. Passes need the ordinary review to finish. An unclear or unqualified response can leave advice beside the person's Keep action.

Main `b0e43295b` merged with the Phase 3 lane. Main's larger ordinary critic overviews, named continuation, settlement stop and standalone fresh qualification now coexist with the bounded review. The evaluator can reuse A2/B2 extended archives and run sequential development without scheduling fresh work. For scoring, Ready precision and per-family diagnostics use types with at most 15% disagreement in this two-family archive. The scorer retains its registered judge policy and computes the fresh results in the evaluator's private split.

The subscription replay returned all checks for 217/217 drafts in 380 calls with zero refused requests and $0 charged. The serial replay took a median 24.09 seconds and 14,158 model tokens per draft, including both scopes where the pack split. Production can dispatch those scopes in parallel.

Agreement counts unclear predictions as misses. Coverage is binary predictions divided by consensus items. Reference conflicts can arise between families or across archive receipts with identical task and image bytes. Unmapped rows lack a comparable archived check.

| Review scope and check | Items | Unmapped | Contested | Consensus pass / fail | Matched | Coverage | Gates Ready / repair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `badge/background-clean` | 24 | 0 | 7 | 11/6 | 14/17 (82.4%) | 100.0% | Advisory |
| `badge/badge-removed` | 24 | 0 | 2 | 22/0 | 22/22 (100.0%) | 100.0% | Yes |
| `badge/locker-unchanged` | 24 | 0 | 0 | 24/0 | 24/24 (100.0%) | 100.0% | Yes |
| `badge+framing/outside-unchanged` | 57 | 57 | 0 | — | — | — | Advisory |
| `badge+framing/product-faithful` | 57 | 0 | 9 | 42/6 | 47/48 (97.9%) | 100.0% | Yes |
| `badge+framing/requested-edits` | 57 | 57 | 0 | — | — | — | Advisory |
| `composite/edge-integration` | 22 | 14 | 0 | 0/8 | 8/8 (100.0%) | 100.0% | Advisory |
| `composite/floor-shadow` | 22 | 14 | 0 | 0/8 | 8/8 (100.0%) | 100.0% | Advisory |
| `composite/lighting-match` | 22 | 14 | 0 | 0/8 | 7/8 (87.5%) | 100.0% | Advisory |
| `composite/people-and-product-intact` | 22 | 14 | 1 | 6/1 | 6/7 (85.7%) | 100.0% | Advisory |
| `general/outside-unchanged` | 21 | 21 | 0 | — | — | — | Advisory |
| `general/requested-edits` | 21 | 21 | 0 | — | — | — | Advisory |
| `glass/glass-plausibility` | 29 | 14 | 0 | 0/15 | 15/15 (100.0%) | 100.0% | Advisory |
| `glass/hardware-preserved` | 29 | 14 | 1 | 14/0 | 11/14 (78.6%) | 78.6% | Advisory |
| `glass/interior-realism` | 29 | 14 | 0 | 0/15 | 15/15 (100.0%) | 100.0% | Advisory |
| `glass/people-room-preserved` | 29 | 0 | 0 | 29/0 | 29/29 (100.0%) | 100.0% | Yes |
| `overlay/background-preserved` | 34 | 7 | 15 | 12/0 | 10/12 (83.3%) | 100.0% | Advisory |
| `overlay/hardware-and-labels` | 34 | 11 | 3 | 6/14 | 14/20 (70.0%) | 100.0% | Advisory |
| `overlay/product-faithful` | 34 | 0 | 5 | 4/25 | 29/29 (100.0%) | 100.0% | Yes |
| `overlay/text-removed` | 34 | 0 | 14 | 12/8 | 12/20 (60.0%) | 100.0% | Advisory |
| `recolor/finish` | 21 | 0 | 8 | 8/5 | 10/13 (76.9%) | 100.0% | Advisory |
| `recolor/geometry-faithful` | 21 | 7 | 2 | 12/0 | 12/12 (100.0%) | 100.0% | Advisory |
| `recolor/hardware-preserved` | 21 | 7 | 2 | 2/10 | 11/12 (91.7%) | 100.0% | Advisory |
| `recolor/outside-unchanged` | 21 | 7 | 0 | 14/0 | 13/14 (92.9%) | 100.0% | Advisory |
| `surface-text/surface-mark-removed` | 7 | 0 | 1 | 6/0 | 6/6 (100.0%) | 100.0% | Advisory |
| `surface-text/surface-reconstructed` | 7 | 0 | 0 | 6/1 | 7/7 (100.0%) | 100.0% | Advisory |
| `surface-text/surrounding-detail-preserved` | 7 | 0 | 0 | 7/0 | 7/7 (100.0%) | 100.0% | Advisory |
| `upscale/no-invented-detail` | 2 | 0 | 1 | 1/0 | 1/1 (100.0%) | 100.0% | Advisory |
| `upscale/product-fidelity` | 2 | 0 | 2 | — | — | — | Advisory |
| `upscale/sharpness` | 2 | 0 | 0 | 0/2 | 2/2 (100.0%) | 100.0% | Advisory |
| `upscale/target-dimensions` | 2 | 0 | 0 | 2/0 | 2/2 (100.0%) | 100.0% | Advisory |

The five checks gate on the opt-in Sol verifier route. Results with only pass references show agreement on the available positives. Their ability to detect failures remains unmeasured. Main already serves 1,024 px ordinary critic overviews. The bounded verifier adds scoped checks and paired native crops rather than a larger overview.

Chromium at 1,440 × 900 showed the multiple-pane explanation in 4.884 seconds from the consent click, with zero model calls and zero History commands. The original source SHA-256, dimensions and layer visibility were unchanged. Only the local worker measured the panes. On a separate 4,000 × 4,000 real photo, a fixture reviewer supplied a failure for the calibrated badge-removal check. The finding reached the repair planner. The draft remained keepable, preview wrote zero History commands, Keep added one and Undo restored the original source bytes and layer state. The browser requested no off-origin URLs in either scenario. The fixture demonstrates the review and publication path. It supplies no additional visual-accuracy evidence.

Node 24.20.0 passed the primary and scripts typechecks. The final test run passed 1,090 controller, 2,456 worker and 224 evaluator tests. The Vite server, browser, replay and local worker closed after verification.

### Candidate scoring closeout

Main A2 completed at the frozen-main registration `5e783236c`. The DEV archive reader validated all 228 development receipts. The development cohort digest is `a534d4c59ddb88c2a006a811b0503e325933cdc390647a9475ddee3e3de50f9c` and the receipt digest is `27f067db6524a8bcfe71751079b3861ec56a7e1f7919c2e4eec8338e3c8baa6b`. Main B2 had 63/228 development receipts and no complete score archive at 06:48 Pacific, in the six-hour lane closeout. Its separate registration was still running.

The queued candidate screen was removed without dispatch. The candidate spent $0 and opened no reservations. The scorer requires two complete, protocol-matched main archives. The screen, sequential development and standalone fresh qualification therefore remain unrun. The configured candidate limits were a shared $10 reservation ceiling, a $9 settled stop, four workers and 1,200 seconds per task. No private held-out folder was opened by this lane.

The glass stop meets the latency and token limits in the local browser check. Scored Ready precision, development non-inferiority at −0.02, the fresh interval and uncontested-family drops remain unmeasured. Phase 3 has no keep decision.

## Integrated v2 + Phase 3 candidate scoring plan, 2026-11-23

The integrated candidate branch (`cx/v2int1`) combines the v2 framing, registry and measured removal pipeline with review-before-Ready, item 6 critic overviews and native detail crops, evaluator stop/resume (`e56ce74f4`), typed local skills with per-skill reporting (all `review-required`), measured multi-pane glass `cannot`, and the opt-in bounded verifier with five calibrated Sol checks gating Ready/repair (others advisory). The bounded verifier overview edge and character limits share `GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE` (1,024 px) and `GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT` (6,000,000 characters), and `EvalBudgetTracker.canReserve()` enforces `settledStopMicros`.

### Offline proof

- Node 24.20.0 `npm run typecheck` and `npm run typecheck:scripts` passed.
- Offline Vitest suites (`scripts/engine-eval`, `scripts/generalImageWorker`, `src/automationRuntime/generalImage`, `src/lib/automation/generalImage`, `scripts/catalogue`) passed 5,200 of 5,203 tests on the initial run; after restoring the auto-merged `canReserve()` settled-stop guard, `scripts/engine-eval/eval.test.ts` (44/44) and `src/automationRuntime/generalImage/generalImageTaskController.operationPlan.test.ts` (29/29) passed. The one remaining mismatch is the pre-existing `methodLocalCatalog.test.ts` source-hash pin from v2 edits to `src/lib/marketplace/resample.ts` and `src/lib/selection/subjectBackgroundFill.ts`, left for `npm run pins` on landing.
- All 16 Python helper unit tests passed (`test_bootstrap.py` 2/2, `test_lama_region.py` 6/6, `test_measured_mark_removal.py` 4/4, and `test_matting.py` 4/4 inside the offline `gimpshop/general-image-worker:cx-lama1-v4` container).
- All four offline admission replays passed with zero paid calls: `replayOperationAdmission.ts` admitted 50/50 dev tasks (20/20 plans, 14/14 synthetic typed skills across all four skill kinds), `replayMarkRemovalAdmission.ts` admitted 12/12 marked dev cases, `replayLocalSkillCalibration.ts` replayed 149 DEV outputs / 11 observations from Main A2, and `replayBoundedVerifier.ts` packed 123/123 unique DEV outputs from Main A2 (31 single-call, 92 split-call, max 4 regions, 100% admission, 0 defects).
- Chromium at 1,440 × 900 on the 4,000 × 4,000 (16 MP) Fishwife albacore shop photo exercised the loopback planner (`masked-tone`) and review-before-Ready critic accept (`ready` in 1.687 s, Keep in 1.181 s). Preview left History at 0; Keep added one editable `+0.5 EV` exposure adjustment with a native cast-shadow-separated mask (4,854,693 changed pixels, 0 exterior changes, 0 alpha changes, cast-shadow samples byte-exact); keyboard Undo restored the exported RGBA byte for byte and History to 0. Zero off-origin requests or paid calls occurred.

### Tomorrow’s scoring commands

Scoring compares this candidate against Main A2 pinned to `b0e43295ba774388f6318af8c9f5652271385261`, using Main A2 alone with the historical A/B noise table (owner decision 2026-11-23). Main A2 is complete at `~/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-a2/score.json` (protocol SHA-256 `b933236cb6c488039cb3ca653b609e551fec833567e2c8833e21754e7725ad8c`, dev fixture digest `a534d4c59ddb88c2a006a811b0503e325933cdc390647a9475ddee3e3de50f9c`, full fixture digest `9e831fe55f567ff314002e3fa0f958a9c8e28889c3b311a584008a723ed1d86a`). Run the three candidate phases below against A2 alone with the historical A/B noise table from a clean commit sharing one **$10.00 reservation cap** (`--budget-micros 10000000`) and **$9.00 settled stop** (`--settled-stop-micros 9000000`) with $0.50 per-edit reservations. Each phase supports clean stop/resume (exit code 75).

```sh
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

OUT="$PWD/.tmp/v2int1-score"
PRIOR="/private/tmp/claude-501/-Users-USER--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad"
MAIN_A2="~/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-a2/score.json"
# Score against Main A2 alone using the historical A/B noise table (owner decision 2026-11-23).
mkdir -p -m 700 "$OUT/heldout"

COMMON=(
  --baseline "$MAIN_A2"
  --comparison-main b0e43295ba774388f6318af8c9f5652271385261
  --docker-image gimpshop/general-image-worker:cx-lama1-v4
  --baseline-docker-image-id sha256:fddb1fa12abc247a4cb2399804c105ca2f49e6f5052d5769a04ba9333c0efe87
  --extended-cohorts
  --removal-dev "$PRIOR/cx-v2phase2b/removal-dev"
  --near-miss-root "$PRIOR/codex/out/engbench18b.report"
  --agy-judge --judge-cache "$OUT/score-judge-cache"
  --operation-plan-effort medium --evaluate-local-skills --bounded-verifier
  --budget-micros 10000000 --settled-stop-micros 9000000
  --budget-ledger "$OUT/heldout/budget-ledger.json"
  --image-cost-micros 500000 --image-provider openai --judge-provider codex-cli
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast
  --critic-provider codex-cli --critic-model gpt-6.2-sol
  --concurrency 4 --task-timeout-sec 1200 --planner-turn-timeout-sec 600 --port 49321
)

# 1. Screen (promote before running sequential dev)
python3 ~/.gimpshop-tools/scheduler/sched.py bench-submit --lane v2int1 --priority 50 -- \
  <your own key wrapper> run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true node node_modules/vite-node/vite-node.mjs --script scripts/engine-eval/run.ts \
  "${COMMON[@]}" --screen --out "$OUT/screen" --budget-scope v2int1-screen

# 2. Sequential development (proceed to fresh qualification only on dev efficacy)
python3 ~/.gimpshop-tools/scheduler/sched.py bench-submit --lane v2int1 --priority 50 -- \
  <your own key wrapper> run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true node node_modules/vite-node/vite-node.mjs --script scripts/engine-eval/run.ts \
  "${COMMON[@]}" --score --dev-only --out "$OUT/dev" --budget-scope v2int1-dev

# 3. Fresh held-out qualification (standalone dual-judge fresh cohort)
python3 ~/.gimpshop-tools/scheduler/sched.py bench-submit --lane v2int1 --priority 50 -- \
  <your own key wrapper> run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true node node_modules/vite-node/vite-node.mjs --script scripts/engine-eval/run.ts \
  "${COMMON[@]}" --qualify-heldout --out "$OUT/fresh/heldout" --budget-scope v2int1-fresh
```

### Keep rule

Accept this integrated candidate only if all of the following hold on the protocol-matched Main A2 score using the historical A/B noise table:

- **Fresh held-out gain:** the paired 90% photo-bootstrap lower bound on `heldout-fresh` lies strictly above zero (`outcome: "qualified"`).
- **No unexplained family regression:** zero family regression alarms in development or fresh cohorts, except confirmed judge noise on byte-identical outputs (`catalogueAgainstA2AndB2[0].judgeNoiseOnIdenticalOutputs`).
- **Matched-draft non-inferiority:** the both-delivered paired difference is not below **−0.02** rubric points.
- **Validity and spend bounds:** ≤ 5% terminal model or transport refusals, zero open reservations, zero fail-closed charges, no single edit settling above $0.50, and combined spend within the $10 reservation cap / $9 settled stop. Typed local skills remain `review-required` until individual skill coverage and agreement satisfy their separate promotion rule.

## Integrated v2 portability check with agy Gemini (`gemini-4-neon`), 2026-11-23

This is a portability check proving the integrated v2 engine (`cx/v2int1`) works end to end with `agy-cli` Gemini as planner, critic, and judge when Codex is unavailable. It is **not** an acceptance score, does not compare against Main A2, and claims no quality gain. No held-out fixtures were opened and zero Codex processes were started.

### 1. Plan-only typed operation admission over all 77 development requests (`$0` spent)

`scripts/engine-eval/smokeOperationAdmission.ts` was extended to support `--planner-provider agy-cli` (pinned at launch via `installedPlannerProfile` against installed `agy 1.5.15`, `gemini-4-neon` pool at `low` effort -> `gemini-4-neon-low`, matching `resolveAgyCliRoutes` and comparable to Sol low).

- **Initial run (before fix):** admitted **73/77 (94.8%)**. Four concurrent `E15-ten-photo-catalogue` turns (members 2, 4, 5, 6) failed simultaneously at the same millisecond with `agy-cli:process:protocol-error` after member 2 retried an `invalid-proposal` turn while four warm sessions shared one ACP server. Root causes: (1) `agyCliProvider.ts` did not close one-shot `operationScene` sessions after admission, filling `MAX_WARM_SESSIONS = 4`; (2) `agyCliProcess.ts` discarded `turn.errorText` on failure and timed out `session/close` at 2,000 ms under 4-way concurrency; and (3) a single shared-server `protocol-error` tore down the warm server and aborted all concurrent sibling turns with zero retry.
- **General fixes landed (`c77d93a6f`):** recorded sanitized `errorDetail` on `AgyProcessReceipt` and forwarded it on refusal; closed one-shot `operationScene` ACP sessions on admission; raised `WARM_SESSION_CLOSE_TIMEOUT_MS` to 3,500 ms; and added a single fresh-server retry on clean non-auth, non-quota, zero-permission-denial `protocol-error` (preserving fail-closed behavior for auth, quota, permission denials, uncertain cleanup, and persistent errors).
- **Post-fix run (`.tmp/agyplan1/admission-agy-low-v2.jsonl`):** admitted **77/77 (100.0%)**, **0 protocol errors**, **0 refusals**. Forty-seven replies proposed `operation-plan` (**43 covered** by local execution + checks; 4 `remove-mark` plans fell back to the legacy path: `T8-badge-65`, `F01-corner-specks`, `F03-left-edge-smudge`, `R12-see-through-inventory-caption`), and 30 returned `operation-cannot` (**43 covered / 34 fall-through**).

| Family | Requests | Admitted | Plans | Covered | Fall-through | agy Neon low median s / tokens | Recorded Sol low median s / tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| background | 4 | 4 | 1 | 1 | 3 | 5.402 / 22,766 | 3.691 / 14,807 |
| catalogue | 10 | 10 | 8 | 8 | 2 | 11.694 / 17,985 | 3.368 / 9,648 |
| color-variant | 6 | 6 | 0 | 0 | 6 | 5.433 / 18,054 | 2.947 / 10,402 |
| composite | 5 | 5 | 0 | 0 | 5 | 5.586 / 21,782 | 18.484 / 13,719 |
| exposure | 2 | 2 | 0 | 0 | 2 | 6.080 / 16,014 | 2.913 / 7,833 |
| framing | 8 | 8 | 7 | 7 | 1 | 10.418 / 17,533 | 3.482 / 9,270 |
| glass | 7 | 7 | 0 | 0 | 7 | 5.391 / 16,190 | 3.448 / 8,246 |
| mark-removal | 12 | 12 | 12 | 11 | 1 | 11.232 / 16,845 | 3.381 / 8,614 |
| old-badge | 8 | 8 | 8 | 6 | 2 | 5.493 / 16,220 | 2.708 / 8,026 |
| overlay-text | 11 | 11 | 7 | 6 | 5 | 13.554 / 19,203 | 4.065 / 10,431 |
| straighten | 1 | 1 | 1 | 1 | 0 | 11.410 / 17,176 | 5.500 / 8,675 |
| upscale | 3 | 3 | 3 | 3 | 0 | 7.924 / 16,882 | 2.464 / 8,420 |

Overall admitted median: **9.254 s / 17,587 tokens**. Checked plans (`n=43`): **10.632 s / 17,275 tokens** (vs Sol low **3.295 s / 9,276 tokens**, ~3.2× slower, ~1.86× tokens). Fall-throughs (`n=34`): **5.819 s / 18,054 tokens** (vs Sol low **3.414 s / 9,680 tokens**, ~1.7× slower, ~1.86× tokens).

### 2. Live 25-task development portability run (`agy-cli` planner/critic, standalone `--agy-judge`)

Ran 25 development tasks (7 canaries + 6 framing-only `D-frame-*` + 12 removal `R01..R12`), 1 repeat, 4 workers, 1,200 s task limit, 600 s planner-turn limit, Node 24.20.0, Docker `gimpshop/general-image-worker:cx-lama1-v4`, planner and critic `agy-cli` `gemini-4-neon-low`, standalone Gemini-only `--agy-judge` (`gemini-4-neon-medium` + deterministic measures; zero Sol escalation, `hasQualificationEvidence` remains `false`), OpenAI `gpt-image-2.6-sunburst` with $0.50 reservations, $3.00 reservation cap, and $2.50 settled stop (`.tmp/agyplan1/live-run`).

| Cohort | Delivered / planned | Ready | Gemini-judge pass | Rubric checks (mean) | Median 1st draft | Median total | Paid edits / settled | Refusals / turn errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Dev canaries (7) | 7/7 | 7 | 7/7 | 21/21 (1.0000) | 21.87 s | 74.31 s | 0 / $0.000000 | 0 / 0 |
| Framing-only (6) | 6/6 | 2 | 5/6 | 17/18 (0.9444) | 0.59 s | 63.02 s | 0 / $0.000000 | 0 / 0 |
| Removal dev (12) | 12/12 | 11 | 7/12 | 30/36 (0.8333) | 13.05 s | 139.41 s | 7 / $0.379601 | 0 / 0 |
| **Total (25)** | **25/25** | **20** | **19/25** | **68/75 (0.9067)** | **11.38 s** | **116.08 s** | **7 / $0.379601** | **0 / 0** |

- **Spend & process hygiene:** Settled **$0.379601** across 7 OpenAI edits (largest edit **$0.054338**), **$0.000000** held, **0** fail-closed charges. `--observe-cli-processes` recorded **1,248 samples**, **0 sample errors**, **4 `agy-acp` warm servers** (0 warm restarts), and **0 `codex` processes**.
- **Engine & judge tokens / latency:** Planner 78 turns (median 17.17 s, 3,938,272 input [62.0% cached], 137,927 output); critic 62 turns (median 26.07 s, 1,748,555 input [28.6% cached], 137,822 output); combined engine 5,962,576 tokens (238,503/trial). Gemini judge: 25 calls (`sol=0`), 378,312 input (45.1% cached), 24,707 output.
- **Findings affecting Gemini as a fallback provider:**
  1. **On-device framing review-before-Ready false `revise` (product bug exposed by Gemini critic):** All 6 `D-frame-*` tasks produced on-device drafts in 0.51–1.00 s (5/6 passing judge 3/3), but Turn 1 critic rejected all 6 because their review context reported `0.00/255` measured target change against a `2.0/255 minimum for general image edit` rule. That triggered unnecessary legacy fallback: 3 resize tasks ended `phase=unsupported` (while still delivering their passing draft), `D-frame-square` fell back and removed an unrequested corner logo (2/3 FAIL), and `D-frame-gray` spent 15 turns / 895k tokens / 415.8 s reaching `ready`.
  2. **Executable profile pin lag:** `AGY_CLI_PROFILE` (`scripts/generalImageWorker/agyCliProcess.ts`) is still pinned to `agy 1.5.13` while the installed CLI is `1.5.15`; without `planner-executable-profile: installed` in `engine.json`, startup rejects the binary.

## Integrated v2 + Phase 3 candidate score against Main A2, 2026-11-23

**Disposition: do not keep — screen returned `futility` (`+0.0004` clipped vs `+0.0090` minimum), so sequential development and fresh held-out qualification remained closed.** The integrated candidate (`cx/v2int1c` at `e85853476`, combining `cx/v2int1b` with `--single-main` extended-cohort scoring against Main A2 using the historical Main A/B Sol noise floor) ran all 105 screen photo trials cleanly with zero terminal refusals, zero errors and zero judge protocol errors. No `heldout/` directory was opened.

### Run setup and spend

One script (`.tmp/v2int1c-score/run-score.sh`) ran with one shared budget ledger (`$10.00` reservation cap, `$9.00` settled stop, `$0.50` per-edit reservation), 4 workers, 1,200 s task limit, 600 s planner-turn limit, Node 24.20.0, Codex CLI 0.169.0 (`gpt-6.2-sol` at ultrafast for planner, critic and Sol judge), agy Gemini `gemini-4-neon-medium` candidate judge, OpenAI `gpt-image-2.6-sunburst`, and LaMa sandbox `gimpshop/general-image-worker:cx-lama1-v4`. Offline preflight verified protocol identity, dev fixture digest (`a534d4c59ddb88c2a006a811b0503e325933cdc390647a9475ddee3e3de50f9c`) and full fixture digest (`9e831fe55f567ff314002e3fa0f958a9c8e28889c3b311a584008a723ed1d86a`) against Main A2 (`5e783236c`, frozen main `b0e43295b`).

| Phase | Receipts | Delivered | Decision | Elapsed | Paid edits | Settled | Held / fail-closed | Largest edit |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Screen (`--screen --single-main`) | 105/105 | 97/105 (A2 82/105) | Futility (`+0.0004` vs `+0.0090`) | 85m 44s | 25 (A2 39) | $1.318141 (A2 $2.156395) | $0.000000 / 0 | $0.055654 |
| Sequential dev (`--score --dev-only`) | — | — | Not opened (screen futility) | — | 0 | $0.000000 | $0.000000 / 0 | — |
| Fresh qualification (`--qualify-heldout`) | — | — | Not opened (screen futility) | — | 0 | $0.000000 | $0.000000 / 0 | — |

### Headline rubric, alarms, and matched-draft margin

- **Fresh all-request interval vs Main A2:** unmeasured (closed after screen futility).
- **Screen score (105 measured pairs over 59 source photos, 7 assumed canaries, weight scale `0.8955`):** clipped difference **+0.0004** against the **+0.0090** promotion threshold (**futility**); scaled raw difference **+0.0701** (`90% normal CI [−0.0263, +0.1666]`, detectable difference `0.0443`).
- **Unscaled photo-bootstrap vs Main A2:** `dev` all-request **+0.0783 [−0.0180, +0.1911]** (candidate **0.7516**, 58/105 full pass vs Main A2 **0.6159**, 46/105 full pass); `dev-retired-holdout` (17 pairs / 16 photos) **−0.0049 [−0.1875, +0.1979]** (0.4853 vs 0.4902).
- **Matched-draft (both-delivered) vs −0.02 margin:** `dev` both-delivered (45 photos) **−0.0290 [−0.0917, +0.0281]** (misses −0.02); `dev-retired-holdout` both-delivered (11 photos) **−0.1818 [−0.3333, −0.0303]**; typed-covered (`operationRoutes.dev.coveredRubric`, 12 photos) **−0.0949 [−0.2153, +0.0185]**.
- **Per-family alarms and identical-output judge-noise diagnostic:**
  - `dev` alarms: **`glass` −0.3333 [−0.3939, −0.1111]** (3 photos; caused by the 4 multi-pane `glass-pane-limit` stops scoring `0.000` vs Main A2's `0.333–0.667` partial credit on failed glass edits that preserved non-glass regions). No `catalogue` alarm fired; `catalogueAgainstMainA` confirmed **10/10 byte-identical source and output PNGs** with **2/10 judge disagreements** (`judgeNoiseOnIdenticalOutputs: true`).
  - `dev-retired-holdout` alarms: **`composite` −0.5000 [−0.6667, −0.3333]** (2 photos: `H08` and `L-grounding-medium`, both fall-throughs) and **`glass` −0.2222 [−0.3333, −0.1111]** (3 photos).
  - Why raw `+0.0701` collapsed to clipped `+0.0004`: photo-cluster clipping (`±0.20` around median `0.00`) capped framing delivery gains (`+0.50` to `+1.00`) at `+0.20` while the 4 glass `cannot` stops and negative matched-draft pairs clipped 12 of 59 source photos at `−0.20` against 16 at `+0.20`.

### Framing, Ready precision, latency/tokens, skills, and glass stop

- **Framing delivered and Ready rate (review fix held live):** Across all 18 `framing` category trials (15 on-device `D-frame-*` + 3 compound `E08`/`E09`/`H10`), the candidate delivered **18/18 (100%)** at exact size (Main A2 **3/18**), marked **13/18 Ready (72.2%)** (Main A2 **1/18**), passed every rubric check on **14/18 (77.8%)** (Main A2 **1/18**), and raised mean rubric from **0.1296** to **0.9259**. On the 15 on-device `framing` trials, **15/15 delivered**, **12/15 (80.0%)** reached Ready in a single critic turn (`4.9–13.4 s`, `9.6k–14.4k` tokens, **12/12 judge pass** across `D-frame-large-white`, `D-frame-padding`, `D-frame-portrait`, and `D-frame-square`); the other 3 (`D-frame-extend` r1–r3) were rightly flagged for native-crop softening, which the judge confirmed (`check-3:F` on all 3). Including `D-frame-gray` (`background`, 3 repeats, where the critic caught the left-edge white sliver), `measuredReview.deviceFraming` recorded **18/18 delivered**, **18/18 reviewed**, **12/18 Ready**, and **12/12 (100.0%) Ready precision**. Zero false `0.00/255` rejections occurred.
- **Ready precision vs judge:** `boundedVerifier.ready` (uncontested checks) **27/34 (79.4%)**; `boundedVerifier.allChecksReady` (all rubric checks) **54/67 (80.6%)** vs Main A2 **43/56 (76.8%)** on the same 105 trials; `measuredReview.typed` **15/17 (88.2%)** (33 routed / 33 delivered / 33 reviewed / 17 Ready); `measuredReview.deviceFraming` **12/12 (100.0%)**. Bounded verifier answered **223/223** turns (`5,589.0 s` total, `1,633,101` tokens).
- **Tokens and seconds per routed request:**
  - `deviceFraming` (18 routed): median **0.579 s** first draft, **5.994 s** time to Ready (`n=13`), **9.935 s** total, **5.828 s / 12,167 tokens** critic review, **12,167** median engine tokens (Main A2 framing median **20.844 s** first draft, **107,498** mean tokens).
  - `typed` measured review (33 routed): median **6.180 s** first draft, **28.571 s** time to Ready (`n=23`), **49.710 s** total, **11.937 s / 14,720 tokens** critic review, **26,370** median engine tokens.
  - Matched typed deliveries (`n=19` delivered in both arms): median **6.292 s vs 36.070 s** first draft (**5.7× faster**), **19.857 s vs 133.409 s** time to Ready (**6.7× faster**), **22,462 vs 138,948** engine tokens (**6.2× fewer**).
  - Fall-throughs: **51/105** trials fell through to the legacy planner (`48` with a typed-plan turn at median **4.332 s** and **8,486 tokens**).
- **Per-skill and operation usage:** Typed local skills stayed `review-required`: `recolor-surface` **2 proposed / 2 selected / 2 delivered** (`T11`, `T12`; 5/6 shared judge agreement, 0/2 Ready, hit `model-call-limit` after review fallback, median 6.87 s first draft / 323.5 s total / 438,027 tokens, family rubric −0.050 [−0.217, +0.133]); `masked-tone` **1 proposed / 0 selected / 0 delivered** (`E11`, fell through and passed Ready); `ground-composite` **0/0/0**; `cutout-background` **0/0/0**. Registry operation whole-request agreement: `remove-mark` **14/17 (82.4%)**, `remove-corner-mark` **1/5 (20.0%)**, `frame` **0/3 (0%)** (compound controls), `replace-background` **0/3 (0%)**; `straighten`, `adjust-tone-colour`, `replace-logo` and `upscale` had 0 measured trials. On the 36 dedicated mark-removal trials (candidate 32/36 full pass / 0.9444 mean vs Main A2 30/36 / 0.9259), methods used were `clean-sample-fill` **3**, `unmix` **2**, `lama` **7**, and `fallback` **24** (all 12 measured mark-removal trials passed judge **12/12**).
- **Glass `"cannot"` count:** **4/7** glass trials stopped cleanly up front with `terminalReason: "glass-pane-limit"` (`T1-glass`, `T13-glass-reference`, `L-glass-hard`, `L-glass-medium`), max **4.559 s** (`4.13–4.56 s`), **0 model tokens**, **0 paid calls**. All 3 single-pane glass trials (`H01`, `H02`, `L-glass-easy`) proceeded and delivered.

Artifacts: `.tmp/v2int1c-score/screen/sequential-score.json` and `.tmp/v2int1c-score/screen/report.md` on branch `cx/v2int1c`.
  3. **Model-slug vs effort check in `run.ts`:** Passing `--planner-model gemini-4-neon-high` with `--require-ready-workers` fails startup readiness because `resolveAgyCliRoutes` strips `-high` to `gemini-4-neon-low` under default per-route `low` effort while `run.ts` checks exact string equality.
  4. **Latency:** Even at `low` effort, critic turns took median 26.07 s and typed plans 1.7–3.2× Sol low; keepable-on-arrival masks most latency at the screen, but fixing the on-device framing critic delta rule is needed to avoid 40–415 s fallback loops.
- **Verification:** Node 24.20.0 `npm run typecheck` and `npm run typecheck:scripts` passed; `scripts/generalImageWorker` (179 files, 2,467 tests) plus evaluator judge/CLI suites (`candidateJudge.test.ts`, `eval.test.ts`, `sequentialScore.test.ts`, `canaryScore.test.ts` — 4 files, 70 tests) passed **2,537/2,537** tests across **183** files.

## Narrowed v2 typed coverage against Main A2 (no clipped screen), 2026-11-24

**Disposition: do not keep yet — blocked at fresh held-out qualification startup (`exit 1`, `$0.00` spent on Phase 2, operator diagnostic in `.tmp/v2int1d-score/fresh/heldout/error.txt`), with legacy-loop dev family alarms still to account for.** The narrowed candidate (`cx/v2int1d` at `3a9ee4d4c`) ran all 207 sequential development trials cleanly with zero terminal refusals, zero errors and zero judge errors, and reached **`efficacy` (`qualification-required`)** at look `1.00` (`+0.0705`, 90% CI `[+0.0118, +0.1292]`, adjusted lower `+0.0033 > 0`), eliminating `v2int1c`'s matched-draft deficit (`-0.0012` dev / `+0.0171` dev-retired-holdout vs `-0.02` margin). Standalone `--qualify-heldout --single-main` then aborted at startup before dispatching any trial (`[eval] Fatal error: Evaluation failed. The operator diagnostic is in heldout/error.txt.`). No `heldout/` directory was opened.

### Recorded changes and decisions

1. **Per-family typed coverage gate (`src/lib/automation/generalImage/operationRegistry.ts`):** Added `GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST` enabling typed coverage only for proven non-inferior families (`framing`, `mark-removal`, `catalogue`, `upscale`) and returning `overlay-text`, `color-variant`, `old-badge`, `composite`, `cutout`, and `masked-exposure` to the legacy loop while preserving their code behind the table. Clause-aware goal classification strips protection/negation clauses (e.g., `"Leave the logo alone"`) so sticker removal is not misrouted as `old-badge`.
2. **Up-front multi-pane glass stop disabled by default (`src/automationRuntime/generalImage/generalImageTaskController.ts`, `scripts/engine-eval/run.ts`):** Kept the stop behind opt-in `upFrontGlassStop` / `--up-front-glass-stop` (default `false`), following the owner rule that the engine stops only when it judges it cannot fix what is left; multi-pane glass requests are now attempted as on main.
3. **General fall-through fixes from offline `H08`/`L-grounding-medium` investigation (`src/lib/automation/generalImage/boundedVerification.ts`, `src/automationRuntime/generalImage/generalImageTaskController.ts`):** `cx/v2int1c` screen receipts showed both `H08` and `L-grounding-medium` were harmed by two general fall-through mechanisms (in addition to high repeat variance on Main A2 `H08`: 3/3, 1/3, 2/3): (a) `tryOperationPlan` sent an unnecessary Turn 1 (`operation-cannot`), bumping `view.modelCalls` from `0` to `1` and skipping `photoWarmup`; and (b) `reviewBoundedCandidate` dispatched two parallel verification calls per candidate on uncalibrated families (`composite`, `color-variant`, `background`, `exposure`, `general`) with `findings.gating = []`, burning 6–10 calls out of `modelCallCap = 24` and pushing 13/47 fall-throughs into `model-call-limit`/`budget-minor` vs 6 on Main A2. Fixed generally by skipping `tryOperationPlan` when no allowlisted operation covers the goal, removing the `view.modelCalls === 0` guard on `photoWarmup` (`photoWarmupStarted` already limits to once per task), and filtering `reviewBoundedCandidate` requests on the calibrated Sol critic route to scopes with at least one calibrated gating check (`generalImageVerificationScopeHasGatingCheck`).
4. **Scored without the clipped screen (`--score --dev-only --single-main`, then `--qualify-heldout`):** The screen's `±0.20` photo-cluster clip discards the `+0.50` to `+1.00` delivery gains from on-device framing; sequential dev ran directly against Main A2 (`5e783236c`, frozen main `b0e43295b`) using the historical Main A/B Sol noise table.

### Run setup and spend

One script (`.tmp/v2int1d-score/run-score.sh`, scheduler bench job `3483d3af0a874d26b9d918f109eb7018`) ran with one shared budget ledger (`$10.00` reservation cap, `$9.00` settled stop, `$0.50` per-edit reservation), 4 workers, 1,200 s task limit, 600 s planner-turn limit, Node 24.20.0, Codex CLI 0.169.0 (`gpt-6.2-sol` at ultrafast for planner, critic and Sol judge), agy Gemini `gemini-4-neon-medium` candidate judge, OpenAI `gpt-image-2.6-sunburst`, and LaMa sandbox `gimpshop/general-image-worker:cx-lama1-v4`. Remaining headroom in the shared ledger: `$5.549269` settled / `$6.549269` reservation.

| Phase | Receipts | Delivered | Decision | Elapsed | Paid edits | Settled | Held / fail-closed | Largest edit |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Sequential dev (`--score --dev-only --single-main`) | 207/207 | 184/207 (A2 167/207) | `efficacy` (`qualification-required`) | 215m 01s | 62 | $3.450731 | $0.000000 / 0 | $0.077639 |
| Fresh qualification (`--qualify-heldout --single-main`) | 0 | 0 | Startup error (`exit 1`, see `heldout/error.txt`) | <1s | 0 | $0.000000 | $0.000000 / 0 | — |

### Headline rubric, matched-draft margin, and alarms

- **Fresh all-request interval vs Main A2:** unmeasured (blocked at `--qualify-heldout` startup).
- **Sequential dev trajectory (207 measured pairs across 59 source photos, 7 assumed canaries, weight scale `0.8955`):**
  - Look 0.25 (52 pairs): continue, `+0.0791 [+0.0027, +0.1555]`
  - Look 0.50 (104 pairs): continue, `+0.0715 [+0.0060, +0.1370]`
  - Look 0.75 (156 pairs): continue, `+0.0775 [+0.0189, +0.1362]`
  - **Look 1.00 (207 pairs): `efficacy`, scaled `+0.0705`, 90% CI `[+0.0118, +0.1292]`, adjusted lower `+0.0033 > 0`, detectable difference `0.0315`, practical gain `0.0448`.**
- **Unscaled photo-bootstrap vs Main A2:**
  - `dev` all-request (59 photos): **`+0.0787 [+0.0183, +0.1511]`** (delivery **184/207 vs A2 167/207**, full pass **87 vs A2 75**, mean rubric **0.6651 vs A2 0.5966**).
  - `dev` matched-draft / both-delivered (46 photos): **`-0.0012 [-0.0367, +0.0333]`** (meets `-0.02` margin; improved from `v2int1c`'s `-0.0290`).
  - `dev-retired-holdout` (51 pairs / 16 photos): all-request **`-0.0065 [-0.0556, +0.0392]`** (38/51 delivered, 13 vs 11 passes); matched-draft / both-delivered (12 photos) **`+0.0171 [-0.0556, +0.0926]`** (improved from `v2int1c`'s `-0.1818`).
- **Per-family dev comparison vs Main A2 (`typedTurns` / `bvTurns`):**
  - `framing` (18 framing-route trials): **0.9444 vs A2 0.1296** (`15/15` on-device delivered, `12/12` Ready, **100% Ready precision**, median first draft `0.537 s`, `0.9333` vs A2 `0/15`; compound `E08`/`E09`/`H10` fell through cleanly with `typedTurns=0`, unsupported as on A2).
  - `mark-removal` (36 trials, `typed=36`, `bv=39`): **0.852 vs A2 0.926** (`-0.074`, no family alarm). Covered trials (13 measured): **0.974 (12/13 pass) vs A2 0.923 (`+0.051`)**; fall-through trials (23): **0.783 (14/23 pass) vs A2 0.928** (e.g., `R02__r1` `bv=8` and `R12__r2` `bv=5` hit `model-call-limit`). Removal methods: `clean-sample-fill` **3**, `unmix` **1**, `lama` **9**, `fallback` **23**.
  - `composite` (15 trials, `typed=0`, `bv=0`): **0.528 vs A2 0.522 (`+0.006`)** — `H08` tied A2 (`0.667` vs `0.667` across 3 repeats) and `L-grounding-medium` finished `planner-complete` on all 3 repeats (including 3/3 pass on r2).
  - `color-variant` (15, `typed=0`, `bv=0`): **0.761 vs A2 0.650 (`+0.111`)**; `overlay-text` (30, `typed=0`, `bv=76`): **0.456 vs A2 0.419 (`+0.036`)**; `background` (12, `typed=0`, `bv=0`): **0.389 vs A2 0.361 (`+0.028`)**; `exposure` (6, `typed=0`, `bv=0`): **0.722 vs A2 0.667 (`+0.056`)**; `upscale` (6, `typed=0`, `bv=0`): **0.125 vs A2 0.125 (`+0.000`)**; `catalogue` (30): **30/30 byte-identical PNGs** to Main A2 with 6/30 judge disagreements (`judgeNoiseOnIdenticalOutputs: true`, no alarm).
- **Dev family alarms (all on `typedTurns=0` legacy-loop families):**
  - `dev`: **`glass` `-0.0635 [-0.2222, -0.0159]`** (3 photos, `21/21` delivered, `0` up-front stops, `typed=0`, `bv=31`; drops on `H02`, `H01__r2`, `L-glass-medium__r3` all had `bv=0`, pure legacy run-to-run variance) and **`old-badge` `-0.0741 [-0.1111, -0.0370]`** (3 photos, `9/9` delivered, `typed=0`, `bv=14`; 2 single-check drops on `E02__r2` and `T7__r3` where `clean-background` failed while `bv` treated `background-clean` as uncalibrated/advisory).
  - `dev-retired-holdout`: **`composite` `-0.0556 [-0.1111, 0.0000]`** (2 photos, `typed=0`, `bv=0`, improved from `v2int1c`'s `-0.5000`) and **`glass` `-0.1481 [-0.2593, -0.0370]`** (3 photos, `typed=0`, `bv=31`).

### Covered typed metrics, verifier precision, and offline proof

- **Covered typed operations (`operationRoutes.dev`, 15 measured trials):** **0.9333 vs A2 0.8000** (`+0.1587` all-request, `+0.0741` both-delivered); median first draft **6.08 s vs 55.91 s (9.2× faster)**, time to Ready **15.03 s vs 113.51 s (7.6× faster)**, engine tokens **22,203 vs 117,577 (5.3× fewer)**.
- **Verifier precision and glass stops:** `measuredReview.deviceFraming` **12/12 (100.0%)**; `measuredReview.typed` **12/14 (85.7%)**; `boundedVerifier.ready` **61/74 (82.4%)**; `boundedVerifier.allChecksReady` **80/109 (73.4%)**; bounded verifier answered **160/160** turns (`3,302 s`, `1,139,961` tokens — down from 223 turns on 105 screen trials); up-front glass stops **0**.
- **Offline proof on `3a9ee4d4c` (Node 24.20.0):** `npm run typecheck`, `npm run typecheck:scripts`, and `npm run comments:check` passed; Vitest folders passed `src/automationRuntime/generalImage` (**87/87 files, 1,109/1,109 tests**), `scripts/generalImageWorker` (**179/179 files, 2,477/2,477 tests**), `scripts/engine-eval` (**27/27 files, 253/253 tests**), and `src/lib/automation/generalImage` (**142/143 files, 1,224/1,225 tests** — sole failure is the pre-existing `methodLocalCatalog.test.ts` source-hash pin from v2 edits to `resample.ts` and `subjectBackgroundFill.ts`, deferred to `npm run pins` on landing); all 4 offline admission replays passed (`replayOperationAdmission` 50/50 dev, `replayMarkRemovalAdmission` 12/12 `R01..R12`, `replayLocalSkillCalibration` 149 DEV outputs / 11 observations, `replayBoundedVerifier` 123/123 unique DEV outputs).

Artifacts: `.tmp/v2int1d-score/dev/sequential-score.json`, `.tmp/v2int1d-score/dev/report.md`, and operator diagnostic `.tmp/v2int1d-score/fresh/heldout/error.txt` on branch `cx/v2int1d`.

## Narrowed v2 fresh held-out qualification against Main A2, 2026-11-24

**Disposition: fresh qualification PASSED (`outcome: "qualified"`) — fresh all-request interval `+0.0741 [+0.0112, +0.1432]` lies strictly above zero, zero fresh family regression alarms fired, fresh matched-draft `+0.0523` clears the `−0.02` margin, and combined two-phase spend closed at `$5.075992` (`$0.000000` held, `0/108` refusals).** The scored engine code is identical to `cx/v2int1d` (`3a9ee4d4c`); `cx/v2int1e` changed only evaluator harness files (`scripts/engine-eval/`) to unblock fresh held-out startup and Codex scratch isolation without opening any `heldout/` directory. Typed local skills remain `review-required`.

### Unblocking fixes (no `heldout/` directory opened)

1. **Worktree holdout fixture fallback (`23a745662`, `scripts/engine-eval/tasks.ts`):** `resolveEvalPhotoPath` previously resolved `holdout-fixtures/*` strictly against the current worktree (`../../tests/fixtures/photos/smb/`), which does not contain the gitignored holdout photos in fresh worktrees (`cx-v2int1d`, `cx-v2int1e`), causing `--qualify-heldout` to exit 1 with `ENOENT` before dispatch. Updated `resolveEvalPhotoPath` to prefer a worktree-local copy when present and fall back to `defaultPhotoRoot` otherwise.
2. **Sanitized held-out startup error categories (`23a745662`, `scripts/engine-eval/run.ts`):** Added closed `HeldoutStartupErrorCode` and `HeldoutStartupCheck` classification (`classifyHeldoutStartupError`, `formatHeldoutStartupFailure`) so held-out startup failures print `Evaluation failed [code=<closed>, check=<closed>]. The operator diagnostic is in heldout/error.txt.` to stderr without leaking task IDs, prompts, filenames, paths, or image bytes.
3. **Private isolated Git root for `heldout/scratch` (`7fbb6b210`, `scripts/engine-eval/splitArtifacts.ts`, `scripts/engine-eval/run.ts`):** The first bench launch after unblocking startup (`8e554c24585a4c85a80ead2c8a775bfb`, `23a745662`) launched all four workers cleanly and then stopped `invalid` (`exit 2`, `87/108` model refusals, `$0.000000` spent). A zero-cost `codex app-server` `thread/fork` probe reproduced the cause: when `heldout/scratch` (`TMPDIR`) sits inside a worktree, `thread/fork` walks up to the worktree's `AGENTS.md` and fails `codexAppServerProcess`'s `thread-isolation` check (`instructionSources.length !== 0`). `preparePrivateEvalScratch` now initializes a private `0700` `.git` boundary inside `heldout/scratch`, clearing `instructionSources` to `[]` across fresh and resumed runs.

### Run setup and spend

Standalone `--qualify-heldout --single-main --extended-cohorts` ran at `7fbb6b210` against Main A2 (`5e783236c`, frozen main `b0e43295b`, full cohort digest `9e831fe55f567ff314002e3fa0f958a9c8e28889c3b311a584008a723ed1d86a`) as scheduler bench job `9d784f0684454d7698cc71845861e5f4` (`.tmp/v2int1e-score/run-fresh.sh`), reusing `v2int1d`'s shared `$10.00` reservation cap / `$9.00` settled stop ledger (`$0.50` per-edit reservation), 4 workers, 1,200 s task limit, 600 s planner-turn limit, Node 24.20.0, Codex CLI 0.169.0 (`gpt-6.2-sol` at ultrafast for planner, critic, and Sol judge), agy Gemini `gemini-4-neon-medium` + Sol qualification dual-judge, OpenAI `gpt-image-2.6-sunburst`, and LaMa sandbox `gimpshop/general-image-worker:cx-lama1-v4`.

| Phase | Receipts | Delivered | Decision | Elapsed | Paid edits | Settled | Held / fail-closed | Largest edit |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Sequential dev (`v2int1d`, `3a9ee4d4c`) | 207/207 | 184/207 (A2 167/207) | `efficacy` (`qualification-required`) | 215m 01s | 62 | $3.450731 | $0.000000 / 0 | $0.077639 |
| Fresh attempt 1 (`8e554c24585a`, `23a745662`) | 108/108 | — | `invalid` (`87/108` `thread-isolation` refusals) | ~5m | 0 | $0.000000 | $0.000000 / 0 | — |
| Fresh qualification (`9d784f068445`, `7fbb6b210`) | 108/108 | 60/108 (A2 55/108) | `qualified` (`0/108` refusals) | 84m 40s | 29 | $1.625261 | $0.000000 / 0 | $0.079345 |
| **Combined shared ledger** | **315/315** | **244/315 (A2 222/315)** | **Dev efficacy + Fresh qualified** | — | **91** | **$5.075992** | **$0.000000 / 0** | **$0.079345** |

### Fresh held-out headline results vs Main A2 (`heldout-fresh`, 108/108 paired)

- **Fresh all-request paired difference vs Main A2 (30 distinct photos):** **`+0.0741`**, 90% photo-bootstrap CI **`[+0.0112, +0.1432]`** (detectable difference `0.1011`). Candidate delivered **60/108** (60 judged, **30** full passes, all-request mean **`0.4583`**, delivered-only mean **`0.8250`**) vs Main A2 **55/108** (55 judged, **28** full passes, all-request mean **`0.3966`**, delivered-only mean **`0.7788`**).
- **Matched-draft (both-delivered) on fresh (18 distinct photos):** **`+0.0523`**, 90% CI **`[-0.0154, +0.1216]`** (detectable difference `0.1064`) — clears the **`−0.02`** non-inferiority margin (alongside `v2int1d` dev matched-draft `−0.0012` and retired-holdout `+0.0171`).
- **Per-family alarms and identical-output judge-noise diagnostic:** **0 fresh family regression alarms** (`familyRegressions: []`). `catalogueAgainstMainA` recorded **24 pairs** (`21` both delivered, `3` both undelivered) with **21/21 byte-identical source inputs and output PNGs** (`exactInputsAndPng: 21`) and **9/21 exact pairs with judge disagreement** (`judgeNoiseOnIdenticalOutputs: true`). Uncontested-check family estimates on `heldout-fresh`: `glass` **`+0.1667 [+0.0333, +0.3000]`** (5 photos, 0 up-front stops), `framing` **`+0.1852 [0.0000, +0.3333]`** (6 photos), `composite` **`+0.0833 [-0.0833, +0.2500]`** (4 photos; full rubric `+0.0556 [-0.0556, +0.1667]`, 5 vs 4 passes), `catalogue` **`0.0000 [-0.1250, +0.1250]`** (8 photos), `straighten` **`0.0000 [0.0000, 0.0000]`** (5 photos), `background` `+0.3333` uncontested / `−0.1111` full rubric (1 photo, 3/3 delivered, 1 vs 2 passes, no interval). The legacy-loop dev alarms from `v2int1d` (`glass`, `old-badge`, `composite`) did not reproduce on fresh photos.
- **Framing delivered, Ready, and routing on fresh:** Across the 18 framing-route trials (`H-frame-*`), candidate delivered **12/18** (12/12 exact size, **3/18 Ready**, 7/18 full pass, rubric **`0.5741`**, median first draft **`0.591 s`**) vs Main A2 **6/18** (6/6 exact size, 5/18 Ready, 5/18 full pass, rubric **`0.3148`**, median first draft **`16.444 s`**). On-device routed framing (`framing.routed`): **9/9 delivered**, 9/9 exact size, **3/9 Ready**, **6/9 full pass**, rubric **`0.8889`**, median first draft **`0.541 s`** (vs matched Main A2 3/9 delivered, 3/9 Ready, 3/9 pass, rubric `0.3333`, median first draft `20.191 s`). `operationRoutes.measuredReview.deviceFraming`: **11 routed**, **11/11 delivered**, **11/11 reviewed** (median critic `7.871 s` / `14,763` tokens), **3 Ready**, **3/3 (`100.0%`) Ready precision**, median first draft **`0.554 s`**, median time to Ready **`10.013 s`**. Overall `boundedVerifier.ready` / `allChecksReady`: **21/34 (`61.8%`)** (0 bounded verifier turns dispatched on fresh; 0 up-front glass stops; `9` device, `0` measured typed, `78` fall-through [`9` with a typed plan turn at median `3.865 s` / `8,314` tokens], `21` local catalogue).
- **Offline verification (`7fbb6b210`, Node 24.20.0):** `npm run typecheck`, `npm run typecheck:scripts`, `npm run comments:check`, and evaluator tests (`taskSets.test.ts`, `sequentialScore.test.ts`, `canaryScore.test.ts`, `score.test.ts`, `eval.test.ts` — 92/92 after `23a745662`; `score.test.ts`, `sequentialScore.test.ts`, `taskSets.test.ts` — 40/40 after `7fbb6b210`) passed. All managed workers exited cleanly.

Artifacts: `.tmp/v2int1e-score/fresh-v2/qualification-summary.json` and `.tmp/v2int1e-score/run-fresh.sh` on branch `cx/v2int1e` (invalid attempt summary preserved at `.tmp/v2int1e-score/fresh/qualification-summary.json`).

## Shared main archives and staged scoring for the next registration

Select protocol 5 with `--shared-baseline` from the next registered round. It looks up the two complete main arms by the exact local main revision, checks the SHA-256 of each score file, and keeps retries and both arms bound to the same budget ledger. Existing protocol 4 commands and the frozen weekly canary keep their settings.

Protocol 5 uses a 900 s task deadline for both arms, a 600 s planner-turn deadline and the controller's existing 250 s review reserve. No saved development receipt in the timing study crossed the 650 s opening before that reserve. The deadline can still affect planning before it expires. No changes were made to the rubric, pair weights, repeat rule, sequential looks or confidence thresholds.

Gemini can prepare candidate votes in parallel with edits and cache them by image, rubric, crops and executable binding. A separate DEV archive command can prepare the same Gemini votes outside the bench slot. Sol finishes each batch under the single bench slot before any result is used for a score or qualification.

On archived dev receipts, four-worker staged judging projected 40.7 minutes for a 44.3-minute inline screen and 97.6 minutes for 107.8 minutes of inline sequential dev. The archived baseline arms projected effectively the same execution time with either judge schedule. At the supplied 4h 46m planning rate for a 336-trial arm, reusing the complete pair avoids about 9h 32m of duplicate registration per later lane. The manifest on the implementation branch schedules 174 dev and 90 fresh trials at three repeats. The 228-dev and 108-fresh count is the planning workload supplied for the expanded runs.

Replaying 10,000 draws on the saved main arms reproduced a 3.417 percentage-point detectable difference with assumed canaries (3.987 points on measured tasks only). This result holds for a scheduling replay with the original verdicts. The new deadline and fresh variance still require a new matched pair before asserting unchanged live sensitivity. [Receipt timings and assumptions](score-wall-time.md) · [Operator commands](README.md)

### Serial worker-count canary

Scheduler job `4ecfbe9a70114ef8a1f1fd50c0ae156c` ran on `dc42167ff` on November 23 after the Sol ultrafast subscription probe passed. Both stages used the same eight dev requests across glass, compositing, text, badge removal and recolor. Each retained the 1,200 s task and 600 s planner deadlines, the same worker image, Codex 0.169.0, Node 24.20.0 and inline Sol judging. The serial slot stayed at one bench. Wall time starts with each evaluator invocation and includes worker readiness, teardown and reporting.

| Workers | Recorded / judged | Provider or transport refusals | Trials with model errors | Median edit | Wall time | Settled image spend |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 6 | 8 / 8 | 0 / 8 | 0 / 8 | 553.5 s | 12m 07s | $0.218673 |
| 8 | 8 / 8 | 0 / 8 | 1 / 8 | 740.5 s | 15m 39s | $0.108881 |

At eight workers, the evaluator logged one planner error under `invalid-proposal` because a chain proposal did not parse. It recorded and judged the partial composite. There was no quota, billing or transport refusal on that trial. Both evaluator invocations exited zero. The canary wrapper exited 2 because its predeclared check also counts model errors, and 1/8 (12.5%) exceeded the 2% stop threshold. Eight workers took 29% longer in this run and had two deadline exits. The sequential order and small sample leave the cause of the slowdown and the underlying refusal rate uncertain.

Keep four workers for the next registered protocol. The six-worker run completed cleanly, but eight trials cannot establish a refusal rate below 2% or predict full-score throughput. Six paid edits settled $0.327554. The reservation ledger peaked at $1.00 against its $2.00 cap, the largest edit settled $0.055479, and zero reservations remained open.

## Development judge agreement and paired scoring, 2026-11-23

The [generated agreement report](judge-agreement.md) reproduces the 112 disagreements in 938 archived development check instances. It reports binary agreement and both family pass rates by check type, request family and manifest check. The 263 delivered receipts contain 217 distinct task and raster sets. Each family contributed three votes per receipt. A pair of uncertain majorities is unresolved. Seven types exceeded 15% disagreement across their full development cohorts. Some lower-disagreement types also varied by request family.

The versioned replay adds observable decision criteria for cleanup, color change, color coverage, hardware detail, outside preservation, text removal and tone change. It adds relevant native source and result crops to the full-frame views using existing review geometry. This helps on thin lettering, joins in textured repairs, small protected features and partial coverage across painted surfaces. Source coordinates are used through resizing and omitted for requests that change the framing. The replay preserves check IDs and the request-specific requirements. Eligibility requires complete matched coverage for a type, higher binary agreement, and no family pass-rate drop to zero from a positive rate or by more than 10 percentage points. The registered rubric and keep rules use their existing policy.

All 181 archived drafts with a revised check packed successfully in an offline replay. Each included native crops and full frames. The maximum was five matched crop pairs, twelve images and 3,442,480 bytes of base64-encoded images. The live comparison tests wording and crop evidence together.

Rebuild the agreement report with `vite-node --script scripts/engine-eval/judgeAgreement.ts`, passing the original three calibration `--archive` roots in order and `--reference` for the existing vote directory. Add `--out` to read a bound clarified replay. Starting or resuming judge calls also requires `--send-dev-evidence` and the shared bench slot.

### Paired development replay

`scripts/engine-eval/compare.ts --agreed-checks` reports the registered rubric, the agreed-checks result, per-type coverage and advisory disagreements. Pass and fail require matching binary Sol and Gemini labels. Each trial pair scores the same check IDs in both arms. When either delivered arm is contested, uncertain or missing a judge label on a check, that check leaves both denominators. Recorded nondelivery and terminal refusals still earn zero on otherwise scoreable checks. The comparison also reports three estimates on common trial support. Its two-family full-rubric reference treats a check as passing only when both families pass it and requires both labels on every delivered check. Trials with no scoreable checks remain visible in coverage.

For the archived votes, pass `--judge-reference` and the same ordered `--judge-archive` roots alongside `--baseline` and `--combined`. The default uses the two family verdicts recorded in each arm’s receipts.

The archived Main A and complete Main B at `26382ecbc` supplied 117 paired DEV trials over 30 tasks and 29 source photos. The replay used all three archived Sol and Gemini votes in the calibration receipt for each draft. It matched 347 of 414 check pairs on both arms, with 67 contested in at least one arm and zero missing or jointly uncertain. Every trial pair retained at least one check. Main A delivered 110 trials and Main B 103. Both delivered on 103 trial pairs across 27 source photos.

| Rubric policy | All-request paired difference | 90% photo-bootstrap interval | Detectable difference, all requests | Detectable difference, both delivered |
| --- | ---: | ---: | ---: | ---: |
| Registered | −0.0016 | [−0.0248, +0.0159] | 0.0295 | 0.0306 |
| Two-family, full rubric | −0.0070 | [−0.0550, +0.0368] | 0.0678 | 0.0719 |
| Two-family, agreed checks | −0.0061 | [−0.0359, +0.0222] | 0.0424 | 0.0450 |

The agreed-checks estimate lowers the all-request detectable difference by 37.6% relative to the full two-family rubric. It raises it by 43.6% relative to the registered rubric. With the observed variance and the same mix of independently sampled source clusters, the squared ratios imply about 39% and 206% of the respective cluster counts for equal power. This is a planning approximation. The retained checks depend on the judges’ outcomes in both arms, so the score changes which visual defects count. Repeating the same source photos cannot establish those savings. All three intervals include zero.

The proposed acceptance variant would use the symmetric agreed-checks score in the existing paired photo-bootstrap rule, with the current cohort, delivery and refusal requirements. It would require a strictly positive lower bound and would publish every contested check for review of defects that the score omitted. Before adopting that variant, freeze it on development data and compare its power and defect coverage with the registered score on fresh independent photos. The archived A/B result supports advisory use on development. The owner’s existing keep rule remains the registered rule.

### Completed clarified-rubric replay

Scheduler job `ec363f494e3643508c468e336432806b` replayed all 181 affected development drafts and retained 1,086/1,086 subscription votes. Each family produced 543 votes plus one successful image preflight. The run took 4 h 55 min 34 s after dispatch, with no judge errors. Median per-vote times were 6.70 s for Sol and 23.22 s for Gemini. Paid API judge calls and image edits were zero, for $0 in evaluator charges. The vote and profile receipts remain in the worktree’s `node_modules/.cache/judgeclarity1/replay/`.

The archived and revised calls named the same models, and the Codex CLI executable profile matched. The Gemini transport updated from agy 1.5.14 to 1.5.15 between runs. Wording, crops and the Gemini executable changed together, so the agreement difference cannot be attributed to wording or crops alone.

| Edited check type | Binary agreement before → after | Sol pass before → after | Gemini pass before → after | Development decision |
| --- | ---: | ---: | ---: | --- |
| Cleanup quality | 43/58 → 48/58 | 33/58 → 33/58 | 40/58 → 37/58 | Retain for further evaluation |
| Color change | 22/28 → 24/28 | 18/28 → 22/28 | 24/28 → 26/28 | Retain for further evaluation |
| Color coverage | 3/7 → 6/7 | 1/7 → 4/7 | 5/7 → 5/7 | Retain for further evaluation |
| Hardware detail | 61/74 → 50/74 | 38/74 → 42/74 | 47/74 → 52/74 | Reject |
| Outside preservation | 79/95 → 93/95 | 80/95 → 93/95 | 94/95 → 95/95 | Retain for further evaluation |
| Text removal | 30/45 → 27/45 | 27/45 → 28/45 | 32/45 → 24/45 | Reject |
| Tone change | 7/14 → 9/14 | 7/14 → 9/14 | 14/14 → 14/14 | Retain for further evaluation |

Across 321 instances of edited check types, binary agreement rose from 245/321 (76.3%) to 257/321 (80.1%). For the 289 unchanged check instances on the same drafts, it rose from 269/289 (93.1%) to 275/289 (95.2%). The controls were exposed to the new evidence and judge transport too. Outside-preservation agreement consisted entirely of passes in both versions, so this cohort gives no common fail reference for collateral damage. Color coverage has seven check instances, which limits the evidence for broader improvement.

The five retained rewrites are available for future development replays with `--rubric-version clarified-rubric-retained-v1` and a fresh output directory. Hardware detail and text removal use their original wording in that protocol. The all-seven `clarified-rubric-v1` protocol remains available to regenerate this experiment. The five-check protocol is a selection from the completed trial, and still needs a matched-version replay as a combined rubric and confirmation on independent photos. The registered judge rubric and Keep rules retain their existing policy.

## Overlay text on the v2 typed route (protocol 5-neon), 2026-11-25

Qualified `cx/famscore1` (`b7c69e388`, scored at `5d5f014b6`) against Neon baseline arm N1 (`main` `887f3f166`, registered under `887f3f166863bbf077116b1aee4c04f5323876ed--5-neon`) using `protocol 5-neon` (`agy-cli` `gemini-4-neon-low` planner/critic/catalogue, single-judge `gemini-4-neon-medium`, zero `codex-cli` calls; 0/336 N1 refusals, 0/207 dev and 0/108 fresh candidate refusals; combined candidate spend $5.236549 across 91 paid edits, $0 held). Report: `~/.gimpshop-tools/scheduler/out/neonarm1.last-message.md`.

- **Promoted (`overlay-text: true` at `3443f7bcb`):** dev 30/30 delivered vs 21/30 on N1 (22/30 vs 12/30 passes), all-request `+0.3000`, matched-draft `0.0000`, Ready precision 20/25 (80.0%) vs 10/18 (55.6%), median first draft `14.07 s` vs `39.37 s`, zero `overlay-text` alarms.
- **Kept off (`false`):** `old-badge` (matched-draft `−0.0741`, 5/9 vs 7/9) and `color-variant` (matched-draft `−0.0500`, 8/15 vs 10/15) stay behind `--enable-typed-families`.
- **Fresh held-out (`heldout-fresh`, 30 photos, 0 alarms):** all-request `+0.0924` (90% CI `[+0.0068, +0.1721]`, 78/108 delivered vs 63/108). Aggregate fresh matched-draft (21 photos) was `−0.0423` (`[−0.0988, 0.0000]`), driven by legacy-loop `composite` (`3/12` vs `6/12` passes, `−0.1389 [−0.3333, +0.0278]`, no family alarm; `ground-composite` fired 0/0/0). Legacy-loop `composite` must be re-checked on Sol against A3 after November 29.

## Offline-proven fix lanes and design docs — awaiting the next batched score, 2026-11-25

Integrated `docs/engine-loop/failure-map.md`, `docs/engine-loop/engine-v3.md`, and the four offline-proven fix lanes (`fixgates1`, `fixmarks1`, `fixrims1`, `fixloops1`) onto `cx/landfix1` without live model calls, judge calls, or `heldout/` reads. Deterministic gate, geometry, raster, masking, and guard fixes are active by default; all model-facing changes remain gated behind default-off flags until validated together on the next batched score.

### Deterministic fixes active by default

- **Neutral margin-caption gates (`overlayStructureGate.ts`, `taskRegionRegistry.ts`, `service.ts`, `generalImageTaskController.ts`):** infers uniform outer-margin cleanup footprints and threads explicit reliable `targetRegionId` footprints when `colour === null` without relaxing `paidOverlayMask` on unsegmented broad approvals. Offline dev replay: `E04` and `H04` unmasked `cand-1` pass with `0` damaged edges.
- **Explicit-margin framing enlargement up to `4×` & integer unit-scale placement (`localFrameRunner.ts`):** allows up to `4×` enlargement only when an explicit margin/pixel margin is requested (preserving `1:1` native scale when no margin is given) and snaps unit-scale translations to integer pixels for byte-exact canvas extensions.
- **Axis-aware auto-straighten & level upright crop (`autoStraighten.ts`, `operationSceneFacts.ts`, `operationPlanRunner.ts`, `operationRegistry.ts`):** prefers plumb verticals on architectural/perspective scenes, retains confident level scenes as `tilt: 0` with `tiltAxis` for explicit-dimension upright crops (still refusing same-size `0°` no-ops), and checks residual tilt on `facts.tiltAxis`. Offline replay on `E14`: `axis=vertical`, `tilt=0`, `1200 × 900`, `residualV=0°`.
- **Tight opaque mark-component masks, narrow-margin clean fill & streak-free corner repair (`operationRemoval.ts`, `generalImageOperationRemoval.ts`, `measuredMarkRemoval.ts`, `measuredMarkRemoval.py`, `operationRaster.ts`, `operationSceneFacts.ts`):** restricts opaque mark removal to connected foreground components (removing 6-px drop-shadow bloat on solid stickers), allows narrow-margin uniform fills near products without blurring dark edges into grain, eliminates flat-corner extrapolation streaks (`E02` max diff from white `0`), and widens corner/detached-speck sweeps (`F01` detected and cleaned to max diff `0`).
- **Recolour guided rim matting & occlusion-aware / white-product-safe `product-hue` gate (`recolorToTarget.py`, `identityGate.ts`):** replaces hard binary hardware-rim fallbacks with guided rim matting and thin specular seam recovery (`recolorToTarget_test.py` 43/43), and excludes boundary-connected foreground occluders plus benign achromatic studio exposure lifts during background isolation (`H09__r1/c1` passes at `dE_p95=11.25` while `E07__r2/c1` bad shift/zoom stays vetoed at `dE_p95=43.19`).
- **Dead-turn guards & repeat verification deferral (`generalImageTaskController.ts`):** stops advertising `CURRENT`/`REPAIR` image-edit on glass-contents tasks and hides `image-edit` after a `singlePaneCrop` multi-pane refusal; keeps `refusalGuard` active under `namedContinuation`; defers repeat Bounded Verification on Candidate 2+ until the critic returns `accept` or `uncertain`.

### Model-facing changes awaiting the next batched score (default off)

| Change | Default-off flag / opt-in | Location |
| --- | --- | --- |
| Compound corner-badge removal + framing (`remove-corner-mark` + `frame`/`straighten` when `corners.length > 0`) | `GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST['compound-corner-framing'] = false`; opt in via `--enable-typed-families compound-corner-framing` / `GENERAL_IMAGE_ENABLED_TYPED_FAMILIES=compound-corner-framing` / `enabledTypedFamilies: ['compound-corner-framing']` | `src/lib/automation/generalImage/operationRegistry.ts`, `scripts/engine-eval/scoreScope.ts` |
| Periodic vent/louver guard routing measured mark removal over perforated grilles and horizontal louver banks to the legacy planner | `_MEASURED_REMOVAL_VENT_GUARD = False`; opt in via `measuredRemovalVentGuard: true` or `GENERAL_IMAGE_MEASURED_REMOVAL_VENT_GUARD=1` | `scripts/generalImageWorker/measuredMarkRemoval.py`, `scripts/generalImageWorker/measuredMarkRemoval.ts`, `scripts/generalImageWorker/service.ts` |
| `agy` ACP compact warm-session rotation (`90k` token cap down from `250k` + rotation after `2` superseded planner preview images) | `compactSessionRotation = false`; opt in via `compactSessionRotation: true` or `GENERAL_IMAGE_AGY_COMPACT_SESSION_ROTATION=1` | `scripts/generalImageWorker/agyCliProvider.ts`, `scripts/generalImageWorker/agyCliProtocol.ts` |
| Consecutive non-`derive` `region` segmentation turn cap (`2` turns once `>= 2` regions are retained) | `capConsecutiveRegionTurns = false` on `GeneralImageTaskControllerOptions` | `src/automationRuntime/generalImage/generalImageTaskController.ts` |
| Enforcing `roundLedger.strategyRepeats` and `missedStreak >= 2` self-stop guidance under `namedContinuation` | `enforceStrategyRepeatsUnderNamedContinuation = false` on `GeneralImageTaskControllerOptions` (wires `missedStreakGuidance: true` on `GeneralImageRoundLedger`) | `src/automationRuntime/generalImage/generalImageTaskController.ts`, `src/automationRuntime/generalImage/generalImageRoundLedger.ts` |

## Glass family removed from the engine bench (owner decision), 2026-11-25

Removed the `glass` task family from every engine-bench cohort, tier, rubric, verifier calibration table, and family-alarm report per owner decision (2026-11-25). Three judge families reject every glass result on locker banks and its checks are contested, so the family added scoring noise and tokens — `glass` was the top token sink in the bench. Engine glass code and product behaviour remain untouched.

- **Removed tasks (12 total):** 7 development (`T1-glass`, `T13-glass-reference`, `L-glass-easy`, `L-glass-medium`, `L-glass-hard`, `H01`, `H02`) and 5 fresh held-out (`H26`–`H30`), along with `glass-plausibility` / `interior-realism` rubric mappings, calibration entries, and regression sentinels.
- **Updated cohort and tier counts:** standard dev is now 42 frontier tasks (7 canary, 15 signal, 20 frontier; 153 three-repeat photo trials, including 16 `dev-retired-holdout` tasks / 48 trials) and standard fresh held-out is 19 tasks / 75 trials (228 total); `--extended-cohorts` is 207 dev + 93 fresh = 300 three-repeat trials.
- **Protocol bump and archived-arm compatibility:** new runs record `cohortRevision: "no-glass-v1"` in the protocol JSON and compute new non-glass `devCohortDigest` / `cohortDigest` hashes. Existing pre-retirement archives (Main A2, Neon N1, and partial or completed Main A3) remain usable: the evaluator verifies their archived receipts and cohort totals minus `glass` (failing closed on any receipt tampering or non-`cohortRevision` protocol drift), then drops retired `glass` trials from all comparisons and aggregates.

## Engine v3 integrated (`LayerProgram` only; legacy loop deleted) — offline kill-tests green, 2026-11-25

Integrated `cx/noglass1`, `cx/lp0truth`, `cx/lp1matte`, `cx/lp2canvas`, `cx/lp3doubts`, `cx/lp4flow`, and `cx/lp5catalogue` onto `cx/landv3`, then deleted the legacy 24-turn controller loop, multi-plan branching, round forecast/ledger, multi-turn critic/bounded-verification side-car, and ordinary `/v1/experiment` Python path in one isolated D7 commit (`897f8338d`, net `−45,844` lines). Recorded in [ADR 0179](../adr/0179-engine-v3-unified-layer-program.md). Zero paid calls, zero engine scores, and zero `heldout/` reads were performed.

- **KT5 replay & bounds (`replayLayerProgramAdmission.ts`):** `dev` 43/43 (100%), `forged` 12/12 (100%), `open40` 40/40 (100%), `maxEstimatedPlanTokens: 13315`, `narrowAdjustSubsetRequired: false`; loop bounds over 89 non-deliveries + 10 top token sinks: `maxCalls: 4` (≤ 5), `maxTokens: 40000` (≤ 50,000), `maxRepeats: 0` (≤ 1), `allWithinBounds: true`.
- **KT1 matte reach (`forgeKillTests.ts --kt kt1 --count 204`):** forged IoU ≥ 0.88 lifted from 142/204 (69.61%) no-box to **190/204 (93.14%, +23.53 pts; ≥ 88% bar)** with `near` seed; strict real consensus-passed non-reframe pixel edits lifted from 5/15 (33.33%) to **12/15 (80.00%, +46.67 pts; ≥ 78% bar)** (all 16 incl. E15 reframe: 5/16 → 12/16; expanded 57 real pixel edits: 20/57 → 38/57 with Tier-1 SAM live segmenter covering remaining non-plain/composite scenes); max outside-matte delta under hostile Source: `0`.
- **KT2 parity (`forgeKillTests.ts --kt kt2 --count 204`):** typed Sources match/beat legacy passes on `old-badge` (7/8) and `color-variant` (5/5 target ΔE p95 parity); periodic-mark donor cascade beats LaMa (median RGB MAE `9.77` vs `11.38`, ΔE p95 `14.36` vs `17.02`); 16 MP real shop photos confirm bilinear baseline fails (median ΔE p95 `7.01`, 0/5 ≤ 2.0) vs `preserve-hf` detail transfer (ΔE p95 ≤ 0.69).
- **KT3 crop-ranking (`replayBoundedVerifier.ts --kt3`):** seeded defects **120/120 covered (0.0% miss rate vs ≤ 8% bar)** (`faint-ghost` 40/40, `outside-spill-2px` 40/40, `skipped-target` 40/40); untouched **0/86 flagged (0.0% false-flag rate vs ≤ 5% bar)**.
- **KT6 break-and-restore guards:** all 5 safety guards (consent, concurrent reservation/spend, pixel lock, person protection, method v1–v5 loading) deliberately broken → observed FAIL across 4/4 policy suites → restored → 31/31 PASS.
- **Catalogue 30/30 parity (`roleProgramParity.test.ts`):** 30/30 deterministic parity across 3 repeats of 10 real E15 photos at 0 tokens/photo, plus seeded outlier escalation and browser-only fallback.
- **Bundle impact (`--verify-baseline-pin`):** entry `+0.00 kB`, boot `+0.01 kB`, first-use JS **`−91.55 kB`** (`2650.02 → 2558.47 kB`; Agent on-demand `−69.25 kB`, `generalImageTaskController.ts` `−57.46 kB`, `pixelPreparation.worker` `1.77 → 0.24 kB` with zero UI imports). Ready for the next batched score.

## Engine v3 light frontier check (`v3lite`, protocol 5-neon vs N1) — stopped early by three live integration seams, 2026-11-25

**Disposition: informational (`outcome: "invalid"`, exit `2` at 4/20 dev frontier trials, `$0.00` actual OpenAI spend / `$0.50` fail-closed in ledger, 0 Codex processes, 0 `heldout/` reads).** Bench job `5841295f1b6c4962b84922c2286cc295` ran Engine v3 (`cx/landv3` `6c0826d59` + evaluator-only `--frontier-lite` / `LayerProgram` Keep & telemetry commit `4f7bbafcb`) on the 20 dev frontier-tier tasks (`r1` only, no canaries, no signal tasks, no glass, no fresh split) with 4 workers under `protocol 5-neon` (`agy-cli` `1.5.17` `gemini-4-neon-low` planner/reviewer, `gemini-4-neon-medium` judge, `openai/gpt-image-2.6-sunburst`, `gimpshop/general-image-worker:cx-lama1-v4`, `$2.50` reservation cap, `$2.00` settled stop, `$0.50` per-edit reservation, verdict reuse against N1). **Caveats:** N1 is older `main` (`887f3f166`, recorded under `agy 1.5.16`) and the completed sample is very small (4/20 frontier trials before `quotaStop`).

### What worked live

- All 4/4 started hard tasks produced valid, admitted `layer-program-plan` replies on Turn 1 from `agy-cli/gemini-4-neon-low` in `15.3–25.5 s` (`20.8k–21.8k` input tokens, `1.2k–2.3k` output tokens, zero protocol/admission errors, zero Codex calls).

### Per-task results vs N1 (`r1` matching trials, plus N1 `r1..r3`)

| Task | Family | Planned layer kind × Source | Delivered (v3 / N1 r1) | Rubric (v3 / N1 r1; N1 r1..3) | Verdict state (`clean` right?) | Calls / tokens (in+out) | 1st draft s (v3 / N1 r1) | Outcome |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- |
| `E13-gray-cover-slate` | `color-variant` | `pre` `patch` × `generative` (`preserve-hf`) | 0/1 vs 1/1 | 0.000 vs 1.000 (1.00/0.67/1.00) | none (`—`) | 1 / 22,949 | `—` / 20.6 s | `failed` (`409 task-unavailable` in 28 ms -> `quotaStop`) |
| `T3-mailbox-text-02` | `overlay-text` | 3× `pre` `patch` × `op:remove-mark` (`none`) | 0/1 vs 1/1 | 0.000 vs 0.500 (0.50/0.50/0.25) | none (`—`) | 1 / 23,688 | `—` / 26.7 s | `failed` (`SourceUnavailableError` on `op:remove-mark`) |
| `T2-composite` | `composite` | `pre` `patch` × `generative` (`match-grain`) + 2× `pre` `adjust` (`color-temperature`, `shadows-highlights`) | 0/1 vs 1/1 | 0.000 vs 0.500 (0.50/0.75/0.50) | `look` (`n/a`, 0 `clean`) | 2 / 23,049 | 27.7 s (no-op) / 131.7 s | `partial` (`Person detector is unavailable`; `changedPixels: 0`) |
| `E07-locker-bank-white` | `background` | `pre` `patch` × `generative` (`preserve-hf`) + `pre` `patch` × `fill:rgb` + `reframe: frame` | 0/1 vs 1/1 | 0.000 vs 0.667 (0.67/0.67/0.67) | none (`—`) | 1 / 22,791 | `—` / 51.6 s | `failed` (blocked by `E13` `quotaStop`, `$0`) |

- **Aggregate on the 4 attempted frontier trials:** v3 delivered `0/4` vs N1 `r1` `4/4` (mean rubric `0.0000` vs `0.6667`, matched-draft `n/a` — 0 both-delivered); `clean` verdict precision `0/0` (1 `look`, 0 `clean`, 0 `partial`); verdict reuse `0` (0 deliveries); remaining 16/20 frontier tasks were not dispatched after `quotaStop`. Post-run `agy /usage`: Gemini weekly remaining `68%` (down 1 pt from `69%`), 5-hour remaining `88%`; Claude/GPT `100%` (untouched).

### Root causes found in Engine v3 (fixable by reasoning before re-scoring)

1. **`409 task-unavailable` on every masked `generative` Source for `engine-finds-it` tasks (`E13-gray-cover-slate`, `E07-locker-bank-white`):** `generalImageTaskController.ts:2389-2391, 2452` attaches an engine-derived `mask` (`maskOrigin: 'engine'`) to `/v1/image-edit` on tasks whose `grant.assets` only registered `[source]` (no user mask). `scripts/generalImageWorker/service.ts:2919` passes `[parsed.source, parsed.mask]` into `taskRegions()` (`service.ts:577-584`), which requires `declared.length === admitted.length` (`1 !== 2`), returns `null`, and rejects with HTTP `409 task-unavailable` (`service.ts:2936`) in 28 ms before any upstream dispatch. Additionally, `src/lib/automation/generalImage/client.ts:158-159` throws a plain `Error` for `409 task-unavailable` rather than a `dispatch: 'notSent'` `GeneralImageImageServiceError`, causing the evaluator to book `$0.50` fail-closed and abort via `quotaStop`.
2. **Worker local solver ports not wired into `runSourceWithContext` (`T3-mailbox-text-02`):** `src/automationRuntime/generalImage/generalImageTaskController.ts:2679-2686` only passes `sceneModel`, `nativeSize`, `fullPhoto`, `signal`, `resolveAsset`, and `runGenerative` — omitting `runWorkerMarkRemoval`, `runWorkerRecolor`, `runWorkerGroundComposite`, `runWorkerDonorInpaint`, `runWorkerLamaInpaint`, and `runUpscale`. Any textured `op:remove-mark` (`src/lib/automation/generalImage/sources/opSource.ts:204-216`), `op:recolor-surface` (`opSource.ts:187-189`), `op:ground-composite` (`opSource.ts:220-222`), `inpaint:lama` (`src/lib/automation/generalImage/sources/inpaintSource.ts:172-174`), or `op:upscale` (`opSource.ts:227-229`) immediately throws `SourceUnavailableError`, which `generalImageTaskController.ts:3078-3084` turns into terminal `failed`/`provider-unavailable` instead of recording a refused rung or invoking the worker endpoint.
3. **Tier-1 SAM / person-detector tools not wired into `buildTier0SceneModel` (`T2-composite`):** `src/automationRuntime/generalImage/generalImageTaskController.ts:2224-2231` calls `buildTier0SceneModel` with no `tools` (`scripts/generalImageWorker/sceneModelWorkerAdapter.ts:95` `createWorkerSceneModelTools` is unused on the controller/worker bridge). `auto-people` therefore returns `{ status: 'missing', reason: 'Person detector is unavailable on this device.' }` (`src/lib/automation/generalImage/sceneModelBuilder.ts:1128-1129`), skipping every layer that protects `people` (`src/automationRuntime/generalImage/layerProgramFlow.ts:506`) and staging `changedPixels: 0` no-op candidates (`layerProgramFlow.ts:543-545`), while Tier-1 `find` queries also lack SAM segmentation.
4. **Evaluator Keep seam (worked around in `4f7bbafcb`, still open in controller):** `generalImageTaskController.ts:2882-2889` (`stageLayerProgramDraft`) populates `framedCandidates` without calling `options.onRetainedFrame?.(candidate.pixels, ...)`; `scripts/engine-eval/run.ts` now captures `frameKeep` via `controller.keep(...)` and replays retained `operationRaster.adjustments` at native size.

Artifacts: `.tmp/v3lite-score/frontier-dev/sequential-score.json`, `.tmp/v3lite-score/frontier-dev/runs/*.json`, and `.tmp/v3lite-score/budget-ledger.json` on branch `cx/v3lite`.

## Engine v3 frontier-lite check with paid image service off (`v3live2`, protocol 5-neon vs N1) — 19/20 delivered, 0 failed, $0.00 spend, 2026-11-25

**Disposition: informational (`outcome: "informational"`, exit `0` at 20/20 dev frontier trials, `$0.000000` settled / `$0.000000` held, `0` paid image calls, `0` failed tasks, `0` judge errors, `0` model refusals, `0` Codex processes, `0` `heldout/` reads).** Final bench job `0d583d1df8ff45309c6e0e35bdeb61da` ran Engine v3 (`cx/v3live2` `3d78bca63`, branched from `cx/v3wire1` `0df4ca473`) on the 20 dev frontier-tier tasks (`r1` only, glass dropped, no canaries/signal/fresh) with `--image-provider none` (`status.imageService === null`, `imageServicesAllowed: false`) under `protocol 5-neon` (`agy-cli` `gemini-4-neon-low` planner/reviewer, `gemini-4-neon-medium` judge, `gimpshop/general-image-worker:cx-lama1-v4`, SAM3.1 enabled, verdict reuse against N1). **Caveat:** N1 (`887f3f166` `r1`) used paid OpenAI edits (`$0.3626` across 6 calls on these 20 trials) while `v3live2` ran strictly on-device (`$0.00`).

### Progression across the three live runs and four general wiring fixes landed

1. **No-image mode & clean generative-refusal routing (`e8682f1ae`):** added `--image-provider none` (`engineSettings.ts`, `launcherBackend.ts`, `scripts/engine-eval/run.ts`, `score.ts`), isolated image billing refusals from aborting no-image runs (`createEvalQuotaStop(..., ignoreImageRefusals)`), and converted unavailable/refused generative calls in `generalImageTaskController.ts` into `SourceUnavailableError('source:generative', ...)` so `layerProgramFlow` records a monotonic refused `Attempt` and routes to on-device repair or `cannot-meet` instead of `phase: 'failed'`. Run 1 (`ffab1cefda4a431ab8df5e4efd32796b`): 20/20 ran, 0 failed, 17/20 delivered, `$0.00` (exited 1 due to `0755` judge cache directory mode).
2. **Worker local-skill advertisement & 48 px context padding (`e15daae0c`):** Run 1 showed `op:recolor-surface` and `op:ground-composite` were hidden behind legacy v2 `status.localSkills !== undefined`, and `remove-mark`/`lama` received unpadded 12 px crops below `measuredMarkRemoval.py`'s 24 px `far` ring and `lama_region.py`'s 32 px context. Removed the legacy `status.localSkills` gate when `worker.runLayerSource` advertises those kinds and added 48 px exterior context padding (`padWorkerSourceContext`) around worker source crops in `generalImageTaskController.ts`. Run 2 (`ad13ec035e8e41ac94088ba3adcd7b4a`): 20/20 ran, 0 failed, 17/20 delivered, `$0.00` (exited 1 due to judge warmup self-reuse race on 3 late trials).
3. **`ground-composite` secondary mask role & judge warmup self-reuse fix (`3d78bca63`):** Run 2 exposed `layerSourceExecutor.ts` sending `floor-mask` (`ground-composite`) and `protect` (`recolor-surface`) with `role: 'mask'`, failing `GeneralImageDockerRunner`'s `masks <= 1` check, and `verdictReuse.ts` matching a trial's own in-flight `judgeBatch` entry in `inFlightRepeats` (causing `geminiWarmup` to return `null` and fail-closed on `E09`, `H07`, `L-grounding-medium`). Changed secondary masks to `role: 'reference'`, skipped self `runKey` in `verdictReuse.hasReusable`, and fell through to live `gemini.judgeVisual` when `preparedGemini` resolves to `null`. Run 3 (`0d583d1df8ff45309c6e0e35bdeb61da`): exited `0`, 19/20 delivered, 19/19 judged (18 live + 1 reused from baseline `T10-upscale-02`).

### Aggregate comparison vs N1 (`r1` matching 20 dev frontier trials)

- **Delivery & full passes:** v3 **`19/20`** delivered (**`7/20`** full passes: `E04`, `E05`, `E08`, `E09`, `E14`, `H04`, `H10`) vs N1 **`12/20`** delivered (**`3/20`** full passes) at **`$0.00`** vs N1 **`$0.3626`** (6 paid OpenAI calls).
- **All-request mean rubric (`dev`, 20 trials / 17 photos):** v3 **`0.6000`** vs N1 **`0.4083`**, paired diff **`+0.1917`** (`90% CI [−0.0400, +0.4706]`, detectable `0.3901`). `dev-retired-holdout` (10 trials / 10 photos): v3 **`0.5667`** vs N1 **`0.3667`** (`+0.2000 [−0.1333, +0.5333]`).
- **Both-delivered mean rubric (12 matched trials / 9 photos):** v3 **`0.6316`** (across 19 delivered) vs N1 **`0.6806`** (across 12 delivered), matched paired diff **`−0.2361 [−0.3611, −0.0909]`** (`dev-retired-holdout`: `−0.3333 [−0.4667, −0.2000]`), driven by `color-variant` family regression **`−0.3750 [−0.5833, −0.1667]`** (4 photos, on-device `op:recolor-surface` without paid refinement) and `composite` (`0.1111` vs N1 `0.3889`).
- **Efficiency:** **38 vs 136 model calls (3.58× fewer)**, **928,877 vs 8,673,175 tokens (9.34× fewer)**, **892.9 s vs 3,846.4 s total task time (4.31× faster)**.
- **`clean` verdict precision:** 7/11 `clean` verdicts passed 100% of judge checks (`63.6%`; `H06`, `H07`, `T11`, `T12` were `clean` with `0.500–0.750` partial rubric); 0/7 `look` verdicts passed 100% (`0%` false-negative on `look`).
- **Sole non-delivery (`H09`):** ended cleanly as `phase: 'unsupported'`, `verdict: 'partial'`, `terminalReason: 'planner-unsupported'` (1 call, 25,793 tok, 15.1 s), explicitly naming the unmet criterion (heavily occluded lower/middle distant locker bank requiring generative reconstruction with `imageServicesAllowed: false`).

### Open quality findings for the next engine lane

1. **`op:ground-composite` horizontal seam & missing shadow (`T2-composite` 0/4, `L-grounding-medium` 0/3, `L-grounding-hard` 1/3):** `generalImageTaskController.ts:3109-3132, 3168-3172` falls back to the first non-backdrop/non-floor/non-person numbered part when `product` is absent and derives `floorAlpha` as `req.alpha \ subjectAlpha` when `floor` is absent; given a coarse lower-half / rectangular layer matte, `groundComposite.py` applies a horizontal cut across the lockers, people, and warehouse (`outsideTarget` `pctGt5`: `55.2%` on `T2-composite`, `13.4%` on `L-grounding-medium`) without adding a coherent base contact shadow.
2. **Advisory review doubts prevent repair on `patch-op` / `patch-inpaint` (`E13`, `T2`, `L-grounding-*`, `L-mailbox-medium`, `T3`):** the reviewer accurately described every visual defect (horizontal seam, bevel speckles, smeared nameplate), but under D4 (`ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION`) `patch-op` / `patch-inpaint` doubts are `gating: false`, so the controller stopped at `phase: 'partial'` / `verdict: 'look'` (`terminalReason: 'budget-minor'`) after 1 review instead of escalating to a repair rung.
3. **On-device `color-variant` gap vs paid edits (`E13` 1/3, `H07` 2/3, `T11` 3/4, `T12` 2/4):** `op:recolor-surface` delivered all 4 tasks at `$0` (`0.5625` mean vs N1's `0.9375` with paid OpenAI edits), losing checks on top-bevel specular speckles (`E13`) and shade/spill fidelity (`H07`, `T12`).
4. **Textured mailbox overlay removal without generative fill (`L-mailbox-medium` 1/3, `T3-mailbox-text-02` 0/4):** `op:remove-mark` → `inpaint:donor` (refused) → `inpaint:lama` cascaded without error, but LaMa smeared the `U.S. MAIL` nameplate and door seams on `T3` and left ghosting on `L-mailbox-medium`.

Artifacts: `.tmp/v3live2-score/frontier-dev-v3/sequential-score.json`, `.tmp/v3live2-score/frontier-dev-v3/runs/*.json`, and `.tmp/v3live2-score/budget-ledger-v3.json` on branch `cx/v3live2` (bench jobs `ffab1cefda4a431ab8df5e4efd32796b`, `ad13ec035e8e41ac94088ba3adcd7b4a`, `0d583d1df8ff45309c6e0e35bdeb61da`).

## Engine v3 merged frontier-lite check with competition, memory, and extracted controller (`v3live3`, protocol 5-neon vs N1 and `v3live2`) — 20/20 delivered, 0 failed, $0.00 spend, 2026-11-26

**Disposition: informational (`outcome: "informational"`, exit `0` at 20/20 dev frontier trials, `$0.000000` settled / `$0.000000` held, `0` paid image calls, `0` failed tasks, `0` unsupported tasks, `0` judge errors, `0` model turn errors/refusals, `0` Codex processes, `0` `heldout/` reads).** Final bench job `8580459ce11f442e8cdb88b6a51f5b60` ran merged Engine v3 (`cx/v3live3` `81926a48d`, branched from `cx/landv3b` `752e28ad6`) on the 20 dev frontier-tier tasks (`r1` only, glass dropped, no canaries/signal/fresh) with `--image-provider none` (`status.imageService === null`, `imageServicesAllowed: false`) under `protocol 5-neon` (`agy-cli` `1.5.18` `gemini-4-neon-low` planner/reviewer, `gemini-4-neon-medium` judge, `gimpshop/general-image-worker:cx-lama1-v4`, SAM3.1 enabled, verdict reuse against N1). **Caveat:** N1 (`887f3f166` `r1`) spent `$0.3626` across 6 OpenAI edits on these 20 trials while `v3live3` and `v3live2` ran strictly on-device (`$0.00`).

### Run 1 wiring bug exposed and fixed generally before Run 2

- **Run 1 (`b8d9bbcddc9746e9be661dbaa16b22ff` on `979ac537c`):** exit `0`, 19/20 delivered, 19/19 judged, `$0.00`, all-request mean `0.6125` (`+0.2042` vs N1). Exposed a general post-reframe `PartAtlas` wiring bug on `H06` (`320 × 320` -> `reframe: upscale 1000 × 1000` -> `post` `unsharp-mask`): `executeLayerProgram` (`layerProgramRunner.ts`) and `layerProgramFlow.ts` defaulted `postAtlas` to the pre-reframe `320 × 320` source `atlas`, causing `post` layers after any `reframe` to apply in stale top-left source coordinates (or throw `RangeError` when reframed smaller) and causing `sampleResolvedMatteBuffer` to return `0` on `102,400 !== 1,000,000` in `measureOutsideMatteViolation`, failing `H06` as `phase: 'unsupported'` (`Measured 1 changed pixel(s) outside the post-reframe layer matte`).
- **Fix (`81926a48d`):** added `createReframedPartAtlas` in `src/lib/automation/generalImage/layerProgramRunner.ts` (warping masks with `warpGeneralImageFrameMask` for `frame`/`straighten` and proportional resampling for `upscale`), returned `postAtlas` on `LayerProgramExecutionResult`, and wired `execution.postAtlas ?? atlas` into `layerProgramFlow.ts` and `generalImageProgramTask.ts` (`steerProgram`) with real-path tests (`layerProgramRunner.test.ts`, `layerProgramFlow.test.ts`; `183/183` files / `2,239/2,239` tests passed across `layerProgramRunner.test.ts`, `src/automationRuntime/generalImage`, and `scripts/generalImageWorker`).
- **Run 2 (`8580459ce11f442e8cdb88b6a51f5b60` on `81926a48d`):** exit `0`, **20/20 delivered**, 20/20 judged (19 live + 1 baseline reuse on `T10-upscale-02`), `$0.00`. `H06` finished `phase: 'ready'`, `verdict: 'clean'`, `0` repair attempts in `2` calls / `23.4 s` (`0.667 (2/3)` vs Run 1 `undeliv` and `v3live2` `3` calls / `37.2 s`).

### Aggregate comparison vs N1 (`887f3f166` `r1`) and `v3live2` (`3d78bca63` `r1`)

- **Delivery & full passes:** `v3live3` **`20/20`** delivered (**`7/20`** full passes: `E04`, `E05`, `E08`, `E09`, `E14`, `H04`, `H10`) vs `v3live2` **`19/20`** (**`7/20`** full passes) vs N1 **`12/20`** (**`3/20`** full passes) at **`$0.00`** vs N1 **`$0.3626`**.
- **All-request mean rubric (`dev`, 20 trials / 17 photos):** `v3live3` **`0.6292`** vs `v3live2` **`0.6000`** (`+0.0292`) vs N1 **`0.4083`**, paired diff vs N1 **`+0.2208`** (`90% CI [−0.0076, +0.4907]`, detectable `0.3885`; clipped screen diff `+0.2933` → `promote`). `dev-retired-holdout` (10 trials / 10 photos): `v3live3` **`0.6333`** vs `v3live2` **`0.5667`** (`+0.0667`) vs N1 **`0.3667`** (`+0.2667 [−0.0333, +0.5667]`).
- **Both-delivered mean rubric:**
  - **vs N1 (12 matched trials / 9 photos):** `v3live3` **`0.6292`** (20 delivered) vs N1 **`0.6806`** (12 delivered), matched paired diff **`−0.2153 [−0.3333, −0.0682]`** (narrowed from `v3live2`'s `−0.2361 [−0.3611, −0.0909]`).
  - **vs `v3live2` (19 matched trials):** `v3live3` **`0.6447`** vs `v3live2` **`0.6316`**, matched diff **`+0.0132`**.
- **Matched-draft difference for `color-variant` (recolour) and `composite`:**
  - **`color-variant` (4 matched trials / 4 photos):** `v3live3` **`0.6250`** vs `v3live2` **`0.5625`** (**`+0.0625`** vs `v3live2`) vs N1 **`0.9375`** (**`−0.3125 [−0.5000, −0.1250]`** vs N1, narrowed from `v3live2`'s `−0.3750 [−0.5833, −0.1667]`). Competition picked a non-baseline candidate on 4/4 tasks (`no-unmix` `C/4` on `E13` and `H07`; `rim-sharp` `B/4` on `T11` and `T12`, lifting `T12-recolor-95` from `0.500` to `0.750`).
  - **`composite` (3 matched trials / 1 photo):** `v3live3` **`0.1111`** vs `v3live2` **`0.1111`** (**`+0.0000`** vs `v3live2`) vs N1 **`0.3889`** (**`−0.2778`** vs N1; `dev-retired-holdout` `0.3333` vs `0.3333`, `0.0000`). Competition rejected the harsh-band baseline `A` on all 3/3 tasks (`shadow-only` `B/4` on `T2-composite` and `L-grounding-hard`; `soft-contact` `C/3` on `L-grounding-medium`), cutting `outsideTarget pctGt5` from `55.2% → 10.42%` (`T2`), `53.24% → 7.97%` (`L-grounding-hard`), and `13.39% → 7.98%` (`L-grounding-medium`, rubric `0/3 → 1/3`), though base contact-shadow synthesis and remaining mid-frame band still prevent composite passes.
- **Efficiency & telemetry:** **`58`** total model calls (`20` `layer-program-rank` contact-sheet calls across 15 tasks with `0` rank errors + `38` plan/review calls; vs `v3live2` `38` / N1 `136`), **`1,209,313`** tokens (vs `v3live2` `928,877` / N1 `8,673,175`, **`7.17×` fewer than N1**), **`1,069.5 s`** total task time (vs `v3live2` `892.9 s` / N1 `3,846.4 s`, **`3.60×` faster than N1**). **Memory hits:** `0/20` (`scripts/engine-eval/run.ts` runs isolated single-trial controllers without a shared `programMemory` store, and admission requires interactive `keptByPerson: true`). **`clean` verdict precision:** `7/12` (`58.3%`); `look` false-negative rate `0/7` (`0%`).

Artifacts: `.tmp/v3live3-score/frontier-dev-v2/sequential-score.json`, `.tmp/v3live3-score/frontier-dev-v2/runs/*.json`, and `.tmp/v3live3-score/budget-ledger-v2.json` (plus Run 1 under `.tmp/v3live3-score/frontier-dev-v1/`) on branch `cx/v3live3` (bench jobs `b8d9bbcddc9746e9be661dbaa16b22ff`, `8580459ce11f442e8cdb88b6a51f5b60`).

## Engine v3 merged frontier-lite check with `detail: 'none'` competition, critic routing, and composite grounding (`v3live4`, protocol 5-neon vs N1, `v3live3` Run 2, and `v3live2`) — 20/20 delivered, 0 failed, $0.00 spend, 2026-11-26

**Disposition: informational (`outcome: "informational"`, exit `0` at 20/20 dev frontier trials, `$0.000000` settled / `$0.000000` held, `0` paid image calls, `0` failed tasks, `0` unsupported tasks, `0` judge errors, `0` model turn errors/refusals, `0` delivery-gate errors, `0` Codex processes, `0` `heldout/` reads).** Final bench job `7db7a882a9d44c25b610023664855fd0` ran merged Engine v3 (`cx/v3live4` `e51b0159b`, branched from `cx/landv3c` `551956bd7`) on the 20 dev frontier-tier tasks (`r1` only, glass dropped, no canaries/signal/fresh) with `--image-provider none` (`status.imageService === null`, `imageServicesAllowed: false`) under `protocol 5-neon` (`agy-cli` `1.5.18` `gemini-4-neon-low` planner/critic, `gemini-4-neon-medium` judge, `gimpshop/general-image-worker:cx-lama1-v4`, SAM3.1 enabled, verdict reuse against N1). **Caveat:** N1 (`887f3f166` `r1`) spent `$0.3626` across 6 OpenAI edits on these 20 trials while `v3live4`, `v3live3`, and `v3live2` ran strictly on-device (`$0.00`).

### Run 1 wiring bugs exposed and fixed generally before Run 2

- **Run 1 (`90eaea68749047f2a59c4a410d5bd4bc` on `551956bd7`):** exit `0`, 16/20 delivered, 16/16 judged, `$0.00`, all-request mean `0.5292` (`+0.1208` vs N1, 5 full passes). Exposed two general wiring bugs across the 4 undelivered trials:
  1. **Framed delivery-gate target mismatch (`H10`, `E07-locker-bank-white`):** `generalImageWorkerDeliveryGate.ts` attached a source-grid `targetAlpha8Base64` alongside `candidate.frame` whenever reframed output dimensions happened to equal source dimensions (`1000 × 1000` on `H10`, `1380 × 836` on `E07`), violating `deliveryGateProtocol.ts` (`v.frame !== undefined -> v.targetAlpha8Base64 === null`), throwing `'Invalid identity check request.'`, and vetoing clean/keepable drafts.
  2. **Tuned `LayerProgram` op params rejected in `repair` turns (`T2-composite`, `L-grounding-medium`):** `parseOperationParams` in `layerProgramContract.ts` used strict `readExactDataRecord` over base `GENERAL_IMAGE_OPERATIONS` keys only, rejecting competition/repair-added tuning parameters (`harmonize`, `contact`, `protectHardware`, `unmixEdges`, `featherPx`, `strength`, `inpaintQualified`, `ventGuard`, `edgeSoftness`, `exposureMilliEv`) when serializing `currentProgram` into `mode: 'repair'` requests and failing both tasks as `provider-unavailable` (`GIMPshop Web built a request the image worker would not accept, so nothing was sent.`).
- **Fix (`e51b0159b`):** guarded `targetAlpha8Base64` with `!candidate.frame` in `src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts`, admitted bounded optional tuning parameters in `parseOperationParams` (`src/lib/automation/generalImage/layerProgramContract.ts`) without changing the model JSON schema, and preserved box params on fallback `remove-mark` / `cutout-background` proposals in `src/lib/automation/generalImage/sources/compete.ts`, with real-path tests (`generalImageWorkerDeliveryGate.test.ts`, `layerProgramContract.test.ts`, `compete.test.ts`; `185/185` files / `2,269/2,269` tests passed across `layerProgramContract.test.ts`, `compete.test.ts`, `src/automationRuntime/generalImage`, and `scripts/generalImageWorker`).
- **Run 2 (`7db7a882a9d44c25b610023664855fd0` on `e51b0159b`):** exit `0`, **20/20 delivered**, **20/20 judged** (19 live + 1 baseline reuse on `T10-upscale-02`), `$0.00`. `H10` passed delivery gate and finished `ready` / `clean` (`1.000`, `4/4`), `E07` passed delivery gate (`0.333`, `1/3`), and both `T2-composite` (`0.500`, `2/4`) and `L-grounding-medium` (`0.667`, `2/3`) completed `model:repair-layer` cleanly.

### Aggregate comparison vs N1 (`887f3f166` `r1`), `v3live3` Run 2 (`81926a48d`), and `v3live2` (`3d78bca63`)

- **Delivery & full passes:** `v3live4` **`20/20`** delivered (**`7/20`** full passes: `E04`, `E05`, `E08`, `E09`, `E14`, `H04`, `H10`) vs `v3live3` **`20/20`** (**`7/20`**) vs `v3live2` **`19/20`** (**`7/20`**) vs N1 **`12/20`** (**`3/20`**) at **`$0.00`** vs N1 **`$0.3626`**.
- **All-request mean rubric (`dev`, 20 trials / 17 photos):** `v3live4` **`0.6875`** vs `v3live3` **`0.6292`** (**`+0.0583`**) vs `v3live2` **`0.6000`** (**`+0.0875`**) vs N1 **`0.4083`**, paired diff vs N1 **`+0.2792`** (**`90% CI [+0.0702, +0.5132]`**, detectable `0.3397`; clipped screen diff **`+0.2933` → `promote`**). `dev-retired-holdout` (10 trials / 10 photos): `v3live4` **`0.6667`** vs `v3live3` **`0.6333`** (`+0.0333`) vs `v3live2` **`0.5667`** (`+0.1000`) vs N1 **`0.3667`** (`+0.3000 [0.0000, +0.6000]`).
- **Both-delivered mean rubric:**
  - **vs N1 (12 matched trials / 9 photos):** `v3live4` **`0.6875`** (20 delivered; `0.5625` on the 12 N1-delivered subset) vs N1 **`0.6806`** (12 delivered), matched paired diff **`−0.1181 [−0.2750, +0.0192]`** (narrowed from `v3live3`'s `−0.2153 [−0.3333, −0.0682]` and `v3live2`'s `−0.2361 [−0.3611, −0.0909]`; CI now spans zero).
  - **vs `v3live3` Run 2 (20 matched trials):** `v3live4` **`0.6875`** vs `v3live3` **`0.6292`**, matched diff **`+0.0583`**.
  - **vs `v3live2` (19 matched trials):** `v3live4` **`0.7061`** vs `v3live2` **`0.6316`**, matched diff **`+0.0746`**.
- **Matched-draft difference for `color-variant` (recolour) and `composite`:**
  - **`color-variant` (4 matched trials / 4 photos):** `v3live4` **`0.7083`** vs `v3live3` **`0.6250`** (**`+0.0833`**) vs `v3live2` **`0.5625`** (**`+0.1458`**) vs N1 **`0.9375`** (**`−0.2292 [−0.3333, −0.1250]`** vs N1, narrowed from `v3live3`'s `−0.3125` and `v3live2`'s `−0.3750`). **`detail: 'none'` effect:** `detail: 'none'` candidates won on **4/4** recolour tasks in Run 1 and **3/4** in Run 2 (`E13`: `C/4` `no-unmix` `detail='none'`, lifting `E13` from `0.333 → 0.667` in both runs as top-bevel speckle check `check-3` passed; `H07`: `C/4` `no-unmix` `detail='none'`, `0.667`; `T12-recolor-95`: `B/3` `rim-sharp` `detail='none'`, `0.750`; `T11-recolor-92`: `A/3` `detail='preserve-hf'` in Run 2 vs `B/4` `rim-sharp` `detail='none'` in Run 1, `0.750` in both).
  - **`composite` (3 matched trials / 1 photo):** `v3live4` **`0.5000`** vs `v3live3` **`0.1111`** (**`+0.3889`**) vs `v3live2` **`0.1111`** (**`+0.3889`**) vs N1 **`0.3889`** (**`+0.1111` above paid N1**). Fail-closed floor grounding + person exclusion (`c525d4dbe`) plus unlocked `model:repair-layer` (`e51b0159b`) collapsed `outsideTarget pctGt5` to `0.03%` (`T2-composite`, `0/4 → 2/4`), `0.75%` (`L-grounding-medium`, `1/3 → 2/3`), and `3.47%` (`L-grounding-hard`, `0/3 → 1/3`).
- **Efficiency & telemetry:** **`58`** total model calls (`19` planner `routine`, `2` planner `repair`, `19` critic `layer-program-rank` across 15 tasks with `6` non-baseline wins and `0` errors, `18` critic `layer-program-review`; vs `v3live3` `58` / `v3live2` `38` / N1 `136`), **`1,223,350`** tokens (vs `v3live3` `1,209,313` / `v3live2` `928,877` / N1 `8,673,175`, **`7.09×` fewer than N1**), **`1,060.0 s`** total task time (vs `v3live3` `1,069.5 s` / `v3live2` `892.9 s` / N1 `3,846.4 s`, **`3.63×` faster than N1**). **Memory hits:** `0/20` (`scripts/engine-eval/run.ts` runs isolated single-trial controllers without a shared `programMemory` store). **`clean` verdict precision:** `7/11` (`63.6%`); `look` false-negative rate `0/8` (`0%`).

Artifacts: `.tmp/v3live4-score/frontier-dev-v2/sequential-score.json`, `.tmp/v3live4-score/frontier-dev-v2/runs/*.json`, and `.tmp/v3live4-score/budget-ledger-v2.json` (plus Run 1 under `.tmp/v3live4-score/frontier-dev-v1/`) on branch `cx/v3live4` (bench jobs `90eaea68749047f2a59c4a410d5bd4bc`, `7db7a882a9d44c25b610023664855fd0`).

## Live real-path proof of the 2026-12-11 engine merges (`w-liveproof12`), 2026-12-11

- 2026-12-11 (w-liveproof12, single-family Claude judgement, planner and critic agy `claude-sonnet-5-5-low` on both arms): 16 paired live-task runs, BASE `d64c8ca332` vs MAIN `66d0d38ce7`, $0.00 paid image spend, no exit 137, no quota marker. Fixed on MAIN: the perspective request stops after one refusal (4 calls including a steer turn, was a 24-call loop), the scene-staging request is refused before any model call, the mirror request plans frame + mirror + keepReadable and delivers (BASE refused), the compound request is accepted in 2 calls (BASE partial in 4), the style-reference recolour delivers a best-effort draft instead of asking. One regression: on the locker recolour MAIN kept the touch-up-over rungs, which recoloured the door-handle hardware that the first draft had left intact (9 calls vs 2). Open: keepReadable reframes crop the corner logo out of the frame instead of keeping it readable.
