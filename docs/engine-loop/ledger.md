# Image engine improvement ledger

Iterate on dev receipts and native crops. Freeze the candidate before the benchmark operator runs the complete score and shares held-out family totals. Keep the benchmark fixture bytes, routes, settings and judge fixed while comparing a candidate with main.

## Accept rule

A change qualifies when the relevant fresh-photo family’s visual pass gain over main exceeds the absolute A-to-B change on main. Use the same rule for the mean rubric to check that the pass gain reflects improved results across repeats. Check the full held-out cohort for quality regressions beyond the main-to-main differences, and check measured preservation, coverage, draft latency and spend alongside the visual scores. A change that improves only dev or the older tasks on previously used photos remains unproven. Qualifying a family without a fresh case requires adding one before the candidate is scored. An incomplete or provider-refused run cannot qualify a candidate. Review visual quality on the intended evidence before making product claims.

## Split

| Set | Dev tasks | Held-out tasks from the existing benchmark | New held-out tasks |
| --- | ---: | ---: | ---: |
| Hard | 13 | 0 | 0 |
| Everyday | 10 | 5 | 10 |
| Difficulty ladder | 6 | 3 | 0 |
| Follow-up | 2 | 1 | 0 |
| Total | 31 | 9 | 10 |

The catalogue task adds nine photo trials to each dev repeat. Three repeats give 120 dev and 57 held-out photo trials per score. The ladder and follow-up reuse some hard-set photos. The fresh-photo family breakdown is therefore required for acceptance. The ten added sources are distinct from all earlier manifest sources and references.

## Main baseline and repeatability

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
