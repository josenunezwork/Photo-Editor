# Where engine scoring spends wall time

The two complete baseline arms at `7207f2793` recorded 348 development trials. Editing used 587.5 worker-minutes and Sol judging used 66.4. Judging accounted for 10.2% of edit-plus-judge time. The newer dual-judge screen at `56b3fe608` spent 34.5 of 158.6 worker-minutes judging (21.8%). A shared baseline pair can save more time than either change to the judge queue on its own.

## Development receipt measurements

`totalMs` runs through the editing loop and task retirement. `judge.durationMs` covers the judge phase. Catalogue local execution is included per photo. Catalogue authoring is counted once from each `catalogue/*/method.json`. The capacity gap is four times the interval from the first trial start to the last trial finish, minus trial spans and catalogue authoring. It includes unlogged work, queue underfill, stage and split interleaving, and any pauses, so it is an upper bound on worker idle time. Worker startup, bench-slot wait and final report generation are outside the receipt interval.

| Archive | Dev trials | Receipt span (min) | Editing (worker-min) | Judging (worker-min) | Capacity gap (worker-min) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `plan-baseline4.report/main-a` | 174 | 100.0 | 282.7 | 32.6 | 83.7 (20.9%) |
| `plan-baseline5.report/main-b` | 174 | 109.3 | 304.8 | 33.8 | 97.6 (22.3%) |
| `cx-v2phase2b/screen-complete` | 93 | 44.5 | 124.1 | 34.5 | 18.8 (10.5%) |
| `cx-v2phase2b/sequential` | 177 | 108.3 | 333.0 | 66.2 | 32.7 (7.5%) |

The first two arms include 1.1 worker-minutes of catalogue authoring in total. Their phase totals leave less than a worker-minute of residual work *within* recorded trial spans. Fresh and setup time cannot be isolated with these dev intervals. The last row stops at the final dev receipt. All data above came from dev `runs/*.json`, dev `catalogue/*/method.json`, and published score aggregates.

Worker IDs from the two newer dev logs isolate the drain at look and repeat boundaries. Sum the time from each slot’s final receipt to the last receipt in its stage, starting at stage entry for slots with no receipt. These drains accounted for 18.3 of 18.8 unassigned worker-minutes in the screen and 31.6 of 32.7 in sequential development. The remaining capacity includes setup between trials and work outside receipt timestamps.

| Family, complete A/B pair | Dev trials | Edit median (s) | Edit p90 (s) | Edit p95 (s) | Edit max (s) | Judge median, judged only (s) | Judge time (worker-min) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Background | 18 | 72.1 | 228.8 | 249.2 | 249.2 | 11.6 | 2.2 |
| Catalogue | 60 | 1.6 | 1.8 | 1.8 | 3.7 | 12.5 | 13.6 |
| Color variant | 36 | 222.0 | 312.4 | 324.2 | 355.5 | 12.5 | 8.6 |
| Composite | 30 | 194.0 | 286.7 | 312.8 | 330.4 | 10.7 | 6.2 |
| Exposure | 12 | 31.4 | 90.6 | 96.8 | 96.8 | 20.7 | 3.8 |
| Framing | 18 | 31.3 | 76.9 | 78.0 | 78.0 | — | 0.0 |
| Glass | 42 | 180.3 | 274.4 | 278.0 | 336.6 | 11.4 | 9.2 |
| Old badge | 48 | 37.5 | 83.7 | 101.4 | 127.7 | 8.8 | 8.7 |
| Overlay text | 66 | 94.7 | 252.8 | 277.7 | 365.9 | 12.6 | 12.3 |
| Straighten | 6 | 36.8 | 55.7 | 55.7 | 55.7 | — | 0.0 |
| Upscale | 12 | 2.4 | 2.8 | 2.9 | 2.9 | 15.8 | 1.9 |
| All | 348 | 59.0 | 261.7 | 282.3 | 365.9 | 11.9 | 66.4 |

Percentiles use nearest rank except the median, which averages the middle two values for even samples. Edit p99 was 333.3 s. Of the 348 trials, 47 exceeded 240 s and 11 exceeded 300 s. All 11 delivered and earned rubric credit. The largest individual edit was mailbox text at 365.9 s. Three glass requests used 11.76M combined planner and critic tokens over their 18 trials, including cached inputs, and occupied 76.1 worker-minutes. They earned partial rubric credit. Recolor and composite also produced long edits. On the newer sequential run, dev edit p95 was 370.7 s, p99 was 503.5 s, and the longest was 506.9 s.

## How much time baseline registration adds

The published older pair took 138m 33s and 119m 47s for 174 dev plus 90 fresh trials per arm. The current planning figure supplied for a 228-dev, 108-fresh arm is 4h 46m. At that rate, two registrations add 9h 32m to a lane. If a candidate then needs a 30–45m screen and a 1–3h full score, registration accounts for 72–86% of the combined wall time. For three lanes on the same main, one shared registration avoids four arms, or 19h 04m at the supplied rate. These are sequential bench-slot totals. The first lane still needs the pair, and an occupied bench slot adds its own wait.

## Deadline proposal

Register a 900 s task deadline, keeping the existing 600 s turn deadline and 250 s review reserve. The 650 s before the reserve exceeds the slowest measured development edit (506.9 s) by 143.1 s. A shorter deadline would risk changing the controller's repair decisions well before the timer fires. The 900 s cap removes up to five minutes from an individual task that would have hit 1,200 s. None of the 618 development receipts in this analysis reached 650 s, so a simple time-truncation replay would save zero minutes on these archives. Changes to deadline-aware planning can still alter outputs. The next arm pair and fresh evaluation must establish the new detectable difference.

## Replay with batched judging

The scheduling replay sorts dev receipts by recorded start time, groups catalogue work by task and repeat, and queues work on the first available worker. It preserves the archived candidate looks and repeat barriers. Inline timing charges each worker for the recorded edit and judge durations. Batched timing queues Gemini on two workers as each edit group finishes, ignores provider time on recorded cache hits, and runs Sol after the edit stage. The replay uses the same receipts and rubric verdicts in both columns. It models neither worker startup nor quota pauses. Its estimate for the archived candidate screen is within 0.2 minutes of the observed dev receipt span. The older baseline dev spans contain additional unassigned time.

| Archived dev workload | Inline, four workers | Batched, four workers | Batched, six workers if qualified | Batched, eight workers if qualified |
| --- | ---: | ---: | ---: | ---: |
| 93-trial screen | 44.3 min | 40.7 min | 30.3 min | 25.7 min |
| 177-trial sequential dev | 107.8 min | 97.6 min | 72.7 min | 62.4 min |
| Main A, 174 dev trials | 80.8 min | 80.8 min | 55.1 min | 42.5 min |
| Main B, 174 dev trials | 86.1 min | 86.0 min | 58.7 min | 44.8 min |

At four workers, plan for roughly 26–42 minutes on screens that previously took 30–45 minutes. For a score whose dev workload matches the measured example, subtract about ten minutes from the old 1–3 hour range and budget the original fresh-phase allowance. Early futility can save fewer minutes. A cold baseline arm still needs about 4h 46m at the supplied current-cohort rate, with no measurable benefit from Sol batching on the archived dev arms. A later lane on the same revision spends zero wall time running baseline arms. These projections assume comparable routes, cache-hit rates, provider behavior and bench availability.

The batching replay changes no verdict, task weight, look, repeat count or threshold. The earlier published 3.417 percentage-point detectable difference on the all-task dev scale is identical if those archived verdicts are held fixed. Actual detectable difference for a newly registered pair depends on its outcomes. The shorter deadline, service behavior under higher concurrency and fresh-photo variance require live evidence before an equivalence claim.
