# Image engine improvement ledger

The rules a score is judged by. Runs are not recorded here any more; the record of November 2026 is in git:
`git show b97b12a577:docs/engine-loop/ledger.md`.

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

Three scored repeats give 174 dev photo trials, including 57 in the `dev-retired-holdout` breakdown. The development catalogue adds nine photo trials per repeat. The fresh held-out set has 30 distinct source photos across 24 tasks, including two four-photo catalogue tasks. It contributes 90 photo trials over three repeats to both the `heldout` and `heldout-fresh` rows.

## Sequential candidate scoring rule

Freeze the candidate and register the two complete, protocol-matched main archives before dispatch. Development comparisons pair by task, source and repeat against the mean of the two archived rubric scores. The analysis retains equal weight for scheduled manifest tasks, averages repeats within each task-photo and clusters by source. The historical standard error is the A/B pair estimate over the registered candidate schedule times √0.75, the variance ratio for comparing a new arm with the mean of two equally variable independent arms. At each look, use the larger of the observed paired standard error and the historical standard error scaled by √(registered candidate trials / paired trials). The detectable difference is 2.4865 times the schedule’s historical standard error. The earlier adaptive replay used the full development cohort for the variance floor. These calculations use measured pairs. The [canary assumption](#zero-differences-for-dev-canaries) sets the scale for the reported estimates and thresholds.

Use four prespecified development looks at 25%, 50%, 75% and 100% of planned dev trials. Round up to a whole dispatch so a catalogue repeat stays together. Drain in-flight work before evaluating a look or advancing to the next repeat. Task order is seeded before dispatch and shuffled within each repeat. Recompute the paired difference at each look, with a central 90% normal interval. Stop for futility when its upper bound falls below +0.05 rubric points. Stop for efficacy when the adjusted lower bound is strictly positive and the point estimate reaches the detectable difference. The one-sided normal critical values are 2.808, 2.576, 2.327 and 1.881. Their nominal alpha spends are 0.0025, 0.005, 0.010 and 0.030, totaling 0.0475 by the Bonferroni bound without assuming independent looks. This controls nominal alpha under the normal approximation. An unresolved final dev look is inconclusive.

`--screen` reports futility or promotion from one repeat of the eligible dev tasks. The [current screen rule](#variance-based-repeats-within-tiers) limits the influence of large paired swings on a single source. With the two-family judging route selected, a dev efficacy decision opens the fixed three-repeat fresh qualification cohort, including at the final dev boundary. Qualification requires the fresh cohort's paired 90% photo-bootstrap lower bound against Main A to exceed zero and valid receipts, settlements and refusal counts. The sequential result publishes held-out cohort aggregates. Dev decisions and early stops have a separate receipt from a complete main score.

## Tiered dev scoring and weekly canaries

Candidate runs do not run the canaries. Each dev canary contributes an assumed zero difference to the candidate score. An earlier merge took badge removal from 3/3 to 0/3 through a protocol bug. The weekly check scores every valid canary under both judges and repeats each miss once. See the [weekly command and cost estimate](README.md#weekly-canary-regression-check).

A canary passes at least five repeats under each judge. A frontier task passes at most one under each judge. The remaining tasks are signal, including tasks that divide the two judges. Of 49 scored dev tasks, seven are canaries, 26 are frontier and 16 are signal.

### Variance-based repeats within tiers

Use the two validated main archives to apply the six-outcome repeat rule to signal and frontier tasks. Fifteen of the 42 candidate dev tasks qualify for one repeat. The other 27 get three. The screen runs one repeat of all 16 signal tasks and the 14 frontier tasks with differing archived outcomes. The seven canaries keep their weekly check.

For the screen, compute the paired mean for each source photo with the existing task weights. Clip each photo mean to within 0.20 rubric points of the median photo mean, then average the clipped means using their original weights. Promote at a clipped gain of at least 0.01. The screen publishes both the clipped and raw differences. This rule limits the influence of isolated swings, including on photos shared by several requests. An improvement concentrated on a few sources can also contribute less to promotion. The sequential rule still uses the unclipped paired score and its four registered looks.

### Zero differences for dev canaries

The seven dev canaries each get one task’s weight with a paired difference of exactly zero in `--screen` and sequential `--score`. Reports mark each row **assumed — weekly check**. The candidate run supplies no canary evidence. The weekly `--set canary` run is the regression check for these tasks.

At each look, let `W` be the sum of measured task weights. A complete task contributes one unit across its photos and repeats. Multiply the measured mean difference, standard error, interval bounds and thresholds by `W / (W + 7)`. The historical error floor, screen clipping and statistical decisions are computed on measured pairs. The assumed zeros add no information, so the smaller standard error on the reported scale carries no precision gain. Scaling the gain and its thresholds together preserves every screen and sequential decision. The candidate's measured pair count, source count, timing, delivery and judge evidence come from actual receipts.

## Judge calibration

### model consensus, not human ground truth

The replay uses saved DEV source, result and follow-up original images. All three families receive the same request, rubric, whole images and native crops with anonymous filenames. Each fresh rejudge call evaluates one output. The blind label pass uses a separate shuffle and a fresh call per family and output.

One flip means that three calls to the same family on a fixed output disagree on a check. Pairwise disagreement compares the families’ three-call majorities. The reference comes from the separate blind pass. It admits unanimous labels, records splits as contested, and uses unanimous passes and failures to calculate sensitivity and specificity. Each family helps form its own reference through its fresh label. Wilson 95% intervals describe the contested share of the enriched pack, whose related photos and checks limit inference.

Once the full calibration qualifies, two of three family majorities must pass a check. Check types above 15% observed contested are reported and excluded from acceptance. A type without complete reference evidence stays uncalibrated.

The subscription replay is resumable with `scripts/engine-eval/rejudge.ts`. Use the same `--archive` arguments and private `--out` directory for `--phase rejudge`, then `--phase label`, with `--send-dev-evidence` for those two phases. `--phase report` rebuilds the tables from the local call receipts.
