**p1decisions vs matched main · 1,813,048 vs 1,764,753 tokens · 84 vs 86 calls · 10/20 vs 11/20 Ready. Main wasted 12 of 18 follow-up reviews (66.7%, 290,041 tokens).**

## Matched development run

p1decisions used **2.7% more tokens**. It spent **123,624 fewer tokens on ranking** and **177,121 more on review**. H07 alone added four reviews and 124,947 total tokens while staying Ready. L-grounding-medium added three reviews and finished Partial on the branch after finishing Ready on main. Both runs delivered 20 drafts and passed all independent judge checks on 7 tasks. The mean fraction of judge checks passed was 0.6417 on main, 0.6583 on the branch and 0.6875 in the archive. One run per revision leaves model variation unresolved.

| Stage | Main calls | Main tokens | p1decisions calls | p1decisions tokens | Branch token change | v3live4 calls | v3live4 tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Plan | 19 | 392,276 | 19 | 382,997 | -9,279 | 19 | 503,833 |
| Rank | 20 | 272,222 | 11 | 148,598 | -123,624 | 19 | 254,161 |
| Review | 37 | 890,223 | 44 | 1,067,344 | +177,121 | 18 | 418,112 |
| Repair | 10 | 210,032 | 10 | 214,109 | +4,077 | 2 | 47,244 |
| Total | 86 | 1,764,753 | 84 | 1,813,048 | +48,295 | 58 | 1,223,350 |

Calls in the task table are in **plan / rank / review / repair** order. Archive comparisons use the exact saved result PNGs. Main matched the archived bytes on **6/20** tasks and p1decisions on **7/20**. E14 was byte-identical across all three arms and went from Ready in the archive to Partial in both current arms. It still passed all three judge checks in both current arms.

| Task | Main calls | Main tokens | Main phase | Branch calls | Branch tokens | Branch phase | Archive phase | Main vs archive | Branch vs archive |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E04-one-margin-caption | 1/1/1/0 | 51,390 | ready | 1/0/1/0 | 38,350 | ready | ready | byte-identical | byte-identical |
| E05-both-margin-captions | 1/2/1/0 | 66,716 | ready | 1/0/1/0 | 39,379 | ready | ready | byte-identical | byte-identical |
| E07-locker-bank-white | 1/0/2/2 | 110,652 | partial | 1/0/1/1 | 66,324 | partial | partial | different | different |
| E08-square-single-locker | 1/1/1/0 | 54,117 | ready | 1/0/1/0 | 39,310 | ready | ready | byte-identical | byte-identical |
| E09-square-locker-bank | 1/1/1/0 | 54,387 | ready | 1/0/1/0 | 39,551 | ready | ready | different | different |
| E13-gray-cover-slate | 1/2/8/1 | 281,129 | partial | 1/1/7/1 | 237,593 | partial | ready | different | different |
| E14-straighten-crop | 1/0/1/1 | 63,744 | partial | 1/0/2/1 | 86,992 | partial | ready | byte-identical | byte-identical |
| H04 | 1/0/1/1 | 61,398 | ready | 1/0/1/0 | 39,608 | ready | ready | different | byte-identical |
| H06 | 1/0/1/1 | 68,414 | partial | 1/0/1/1 | 68,116 | partial | ready | different | different |
| H07 | 1/1/1/0 | 60,338 | ready | 1/1/5/1 | 185,285 | ready | partial | different | different |
| H09 | 1/0/1/1 | 69,764 | partial | 1/0/2/1 | 95,944 | partial | partial | different | different |
| H10 | 1/1/1/0 | 60,637 | ready | 1/0/1/0 | 45,713 | ready | ready | byte-identical | byte-identical |
| L-grounding-hard | 1/1/2/0 | 86,636 | ready | 1/1/4/0 | 138,502 | ready | partial | different | different |
| L-grounding-medium | 1/1/1/0 | 59,416 | ready | 1/1/4/1 | 157,406 | partial | partial | different | different |
| L-mailbox-medium | 1/2/6/1 | 202,741 | partial | 1/1/4/1 | 143,294 | partial | partial | different | different |
| T10-upscale-02 | 0/0/0/0 | 0 | partial | 0/0/0/0 | 0 | partial | partial | byte-identical | byte-identical |
| T11-recolor-92 | 1/1/1/0 | 57,039 | ready | 1/1/1/0 | 56,064 | ready | ready | different | different |
| T12-recolor-95 | 1/1/1/0 | 57,128 | ready | 1/1/1/0 | 56,368 | ready | ready | different | different |
| T2-composite | 1/3/4/1 | 182,724 | partial | 1/1/3/1 | 124,543 | partial | partial | different | different |
| T3-mailbox-text-02 | 1/2/2/1 | 116,383 | partial | 1/3/3/1 | 154,706 | partial | partial | different | different |

## Runs and accounting

The matched comparison uses main `b82077aae` and the saved p1decisions `frontier-v2` run at `e4bfa7b9e`. Both used 20 named frontier development requests, one `r1` trial per request, four workers, agy 1.5.18 with Gemini 4 Neon Low for plan, rank, review and repair, and Gemini 4 Neon Medium for the separate evaluator judge. Both used the same LaMa worker image `cx-lama1-v4`, SAM 3.1, a 900-second task timeout and a 600-second planner-turn timeout. The main and branch checkpoints have the same fixture digest. The original `v3live4` archive at `e51b0159b` used a different evaluator protocol. Its 20 task IDs, prompts and saved source PNG bytes match the two current arms.

Both arms used `--image-provider none --budget-micros 0`. The evaluator paid-image ledgers report zero calls, zero settled spend and zero held reservations. The authorized agy model turns supplied the model receipts. The saved receipt hashes bind the source and delivered PNGs. Calls come from `plannerTurns`, which records subscription model turns even when the task's metered `modelCalls` field reports zero. Tokens are reported input plus output tokens, including cached input as reported, with no additional cache-read charge added to the token counts. A repair turn counts even if it returns `cannot-meet`. The separate evaluator judge is outside these engine totals.

## How the follow-up reviews were classified

The table includes each review after a task's first visual review. The review ordinal counts visual reviews only. The turn number also counts planning, ranking and repair. Candidate IDs come from the draft and delivery-check order in the receipts. A delivery check may start after the first critic request starts, and several drafts may be checked between two requests. I used the latest check by the end of each turn and cross-checked the retained draft against the selected ID, its saved PNG and its review findings. Files are compared with SHA-256 on their saved PNG bytes.

**Incoming repair in final** asks whether the draft examined by this call replaced its predecessor in the delivered result. **Repair triggered / final** looks forward from this call to the next review or the finish. **Discarded** means the engine delivered a draft from an earlier review. **Intermediate** means the engine continued to a later delivered draft and the receipts cannot isolate the earlier step's contribution. **Retained change** requires distinct candidate bytes and delivery of the replacement. **Unknown** means a necessary snapshot is missing. Neither a new candidate ID nor a different critic note alone establishes a change in delivered pixels. The definite waste count includes discarded reviews and byte-identical repeats. It excludes intermediate and unknown cases. The broader count shows how many reviews failed to deliver their own distinct draft, including intermediate cases.

Findings are compared by defect, location and severity as reported by the critic. Repetition or regrouping of the same defect counts as stayed. When there is no next review, the table gives the actual finish phase and any rollback or refusal. Ready and Partial are engine finish states. Full rubric passes are separate judge outcomes.

The main evaluator ran with its existing `--record-round-drafts` option. These LayerProgram receipts emitted no extra round PNGs, so the analysis uses the retained candidate PNGs and gate timeline. The evaluator retains the six most recent eligible candidate snapshots. Main E13 lost its first two snapshots, and branch E13 lost its first, so the branch's review 2 cannot establish byte parity with its predecessor.

## Follow-up review outcomes

| Reviewed repair | Main reviews | Main review tokens | p1decisions reviews | p1decisions review tokens |
| --- | ---: | ---: | ---: | ---: |
| Discarded or same bytes | 12 | 290,041 | 13 | 326,753 |
| Intermediate, followed by another delivered draft | 4 | 104,364 | 6 | 154,463 |
| Changed bytes and retained | 2 | 52,389 | 5 | 120,924 |
| Exact change unknown | 0 | 0 | 1 | 25,748 |
| **All reviews after the first** | **18** | **446,794** | **25** | **627,888** |

The broader no-distinct-draft count is **16/18 on main (88.9%, 394,405 review tokens)** and **19/25 on p1decisions (76.0%, 481,216)**, including intermediate results. Looking forward from each follow-up review, **13 main reviews (316,641 tokens)** and **17 branch reviews (422,004 tokens)** led to discarded drafts or no retained change. One main review and three branch reviews triggered a directly retained change. Three on each arm led to intermediate drafts. The remaining one main review and two branch reviews confirmed the terminal Ready drafts without starting another repair.

Main T2 illustrates why the findings and delivery columns differ. The third and fourth reviews reported an added contact shadow and then a resolved floor cutoff. The evaluator recorded delivery of the first draft with its shadow still missing. All three follow-up reviews are counted as discarded.

### Matched main

| Task | Review / turn | Tokens | Reviewed draft | Incoming repair in final | Repair triggered / final | Next findings or finish |
| --- | --- | --- | --- | --- | --- | --- |
| E07-locker-bank-white | 2 / 4 | 25,242 | C2 | discarded | no retained change | Stayed. The model replies cannot-meet. The first draft finishes Partial with the same defects. |
| E13-gray-cover-slate | 2 / 4 | 25,390 | C2 | intermediate | intermediate | Worse. The critic reports an added bottom strip and grey hinge spots while the other edges remain. |
| E13-gray-cover-slate | 3 / 5 | 25,771 | C3 | intermediate | intermediate | Worse. Blue spill onto the protected lock returns. The halo and coverage misses remain. |
| E13-gray-cover-slate | 4 / 7 | 26,105 | C4 | intermediate | intermediate | Stayed. The same top and bottom strips, halo, holes, hinges and lock tint are reported. |
| E13-gray-cover-slate | 5 / 8 | 27,098 | C5 | intermediate | retained change | Stayed. The remaining lock halo, slight tint and unpainted edges persist. The engine later retains this sixth draft. |
| E13-gray-cover-slate | 6 / 9 | 26,600 | C6 | retained change | discarded | Improved. The critic stops reporting the lock tint and bottom strip. The lock halo, top fringe, holes and hinges remain. |
| E13-gray-cover-slate | 7 / 11 | 26,556 | C7 | discarded | discarded | Worse. The next review again reports tint on the lock rim, along with the halo and top edge and hinge misses. |
| E13-gray-cover-slate | 8 / 12 | 27,064 | C8 | discarded | no retained change | Stayed. The engine stops and delivers the sixth reviewed draft as Partial. |
| L-grounding-hard | 2 / 4 | 25,789 | C2 | retained change | none | The replacement finishes Ready. Its six notes describe passes, and the independent judge still passes only 1 of 3 checks. |
| L-mailbox-medium | 2 / 5 | 21,731 | C2 | discarded | discarded | Stayed. Smudges and the damaged label remain. The critic flags warped seams and damage to label 1. |
| L-mailbox-medium | 3 / 6 | 23,245 | C3 | discarded | discarded | Worse. An opaque grey fill replaces the text with a shape and obscures both locks, both labels and the door divider. |
| L-mailbox-medium | 4 / 7 | 22,035 | C4 | discarded | discarded | Stayed. The opaque fill, unblended edges and obscured hardware remain. |
| L-mailbox-medium | 5 / 8 | 20,418 | C5 | discarded | discarded | Stayed. The defect changes from a flat fill to blotchy inpainting. The locks and label 2 remain damaged. |
| L-mailbox-medium | 6 / 10 | 22,537 | C6 | discarded | no retained change | Stayed. The engine stops and retains the first draft as Partial. |
| T2-composite | 2 / 4 | 24,846 | C2 | discarded | discarded | Improved. The critic reports a contact shadow and matching light. The floor cutoff remains and a faint wall step appears. |
| T2-composite | 3 / 6 | 25,595 | C4 | discarded | discarded | Improved. The critic reports the floor cutoff gone and the contact shadow intact, with a remaining warm edge fringe. |
| T2-composite | 4 / 9 | 26,167 | C5 | discarded | no retained change | Stayed. The engine stops and delivers the first draft as Partial, losing the later shadow and lighting improvements reported by the critic. |
| T3-mailbox-text-02 | 2 / 5 | 24,605 | C2 | discarded | no retained change | Stayed. The model replies cannot-meet. The first draft finishes Partial. |

### p1decisions

| Task | Review / turn | Tokens | Reviewed draft | Incoming repair in final | Repair triggered / final | Next findings or finish |
| --- | --- | --- | --- | --- | --- | --- |
| E13-gray-cover-slate | 2 / 4 | 25,748 | C2 | unknown | discarded | Worse. The lock halo persists and a sharp lower strip appears alongside the top strip and holes. |
| E13-gray-cover-slate | 3 / 5 | 25,639 | C3 | discarded | discarded | Worse. Blue spill onto the metal lock returns with the grey edging still present. |
| E13-gray-cover-slate | 4 / 6 | 26,416 | C4 | discarded | discarded | Stayed. Lock tint, halo, top and bottom strips, holes and hinges are still flagged. |
| E13-gray-cover-slate | 5 / 7 | 26,612 | C5 | discarded | discarded | Improved. The critic stops reporting lock tint. The halo and grey edge defects persist. |
| E13-gray-cover-slate | 6 / 9 | 26,666 | C6 | discarded | discarded | Stayed. The same halo, strips, holes and hinge issues remain. Two reports are combined. |
| E13-gray-cover-slate | 7 / 10 | 26,004 | C7 | discarded | no retained change | Stayed. The repair ladder stops and the engine retains review 2's draft as Partial. |
| E14-straighten-crop | 2 / 4 | 23,259 | C2 | discarded | no retained change | Stayed. The snap produces a byte-identical retry of the rejected draft. The first draft finishes Partial. |
| H07 | 2 / 4 | 25,981 | C2 | intermediate | intermediate | Improved. The two clipped highlights drop out of the notes. The handle halo remains. |
| H07 | 3 / 5 | 25,705 | C3 | intermediate | intermediate | Stayed. The critic still reports the same tan handle fringe. |
| H07 | 4 / 6 | 25,782 | C4 | intermediate | retained change | Improved. The model repair clears the final reported fringe. The new draft is reviewed as clean and delivered Ready. |
| H07 | 5 / 8 | 25,879 | C5 | retained change | none | The clean draft finishes Ready. |
| H09 | 2 / 3 | 27,108 | C2 | discarded | no retained change | Stayed. The model replies cannot-meet. The first draft finishes Partial with the same defects. |
| L-grounding-hard | 2 / 4 | 26,198 | C2 | intermediate | intermediate | Stayed. The bright leg halo persists through the local touch-up. |
| L-grounding-hard | 3 / 5 | 25,933 | C4 | intermediate | retained change | Improved. The final expansion clears the remaining reported halo. The new draft is clean and delivered Ready. |
| L-grounding-hard | 4 / 6 | 25,542 | C5 | retained change | none | The clean draft finishes Ready. |
| L-grounding-medium | 2 / 4 | 25,255 | C2 | discarded | discarded | Worse. The model repair leaves a hard mid-locker cutoff, a tint shift and smudging. |
| L-grounding-medium | 3 / 6 | 25,903 | C3 | discarded | discarded | Stayed. The cutoff, tint and smudges persist. One repeated contour note drops out. |
| L-grounding-medium | 4 / 7 | 26,193 | C4 | discarded | no retained change | Stayed. The engine stops and rolls back to the first draft, still Partial. |
| L-mailbox-medium | 2 / 4 | 20,830 | C2 | retained change | discarded | Worse. The ghost remains and the critic reports erased numbers, lock and door seam. |
| L-mailbox-medium | 3 / 5 | 21,879 | C3 | discarded | discarded | Improved. The final review omits the old letter ghost and erased lock. The numbers and seams remain damaged. |
| L-mailbox-medium | 4 / 7 | 23,287 | C6 | discarded | no retained change | Stayed. The engine stops and retains review 2's draft as Partial. |
| T2-composite | 2 / 4 | 23,979 | C2 | retained change | discarded | Worse. The model patch puts a dark bar across the lockers, introduces a cutoff and leaves the floor shadow missing. |
| T2-composite | 3 / 6 | 22,532 | C3 | discarded | no retained change | Stayed. The engine stops and retains review 2's draft as Partial. |
| T3-mailbox-text-02 | 2 / 6 | 24,864 | C2 | intermediate | retained change | Stayed. The duplicate flap, corrupted numbers and smearing remain even though the critic combines two notes. |
| T3-mailbox-text-02 | 3 / 7 | 24,694 | C3 | retained change | no retained change | Stayed. The retry is byte-identical to the third reviewed draft. The model replies cannot-meet and that draft finishes Partial. |

## Where the added reviews appeared

**`0861dfd7c` is the identified repair-policy change.** It routes actionable advisory visual findings into repair. The available receipts identify this mechanism and place the rise in repeat reviews before lean1. They do not isolate the full increase from 18 to 44 to a single SHA.

| Saved receipt | Revision | What it shows |
| --- | --- | --- |
| deliver1 provider-on diagnostic, T2 | `3a0abd560` | One advisory review, no repair, Partial. OpenAI image service was available with zero paid calls on this task. The native receipt-save change did not produce a repeat review here. |
| genesc1 live-1, T2 | `afaed12b0`, child of `0861dfd7c` | The first advisory review was followed by a repair and two more reviews, still Partial. This run used one paid call on T2, so it supplies timing evidence for the mechanism and is outside the matched comparison. |
| lean1 saved main, image off | `d73daf892`, includes `0861dfd7c` and precedes lean1 | On the five shared tasks, reviews already rose from 3 in v3live4 to 8. T2 went 1 → 4 and T3 went 1 → 2, both ending Partial. E14 accounts for the fifth extra call, its first review. |
| lean1 branch, then lean1fix branch, image off | `7f73d11c1`, `ee48f1f12` | The same five tasks used 6 and 11 reviews, respectively. T2 used 2 and 4. T3 used 2 and 5. These later changes can change the number and content of reviews. Neither subset accounts for the full frontier delta. |

`3a0abd560` changed validation and saving of the post-Keep raster in the evaluator. The saved runs put the loop before the lean1 prompt and crop changes. The later lean1fix work restored critic review for framing and changed review coverage and draft retention, which can change first reviews, repair findings and stopping points. There is no 20-task provider-off receipt pair immediately before and after `0861dfd7c`. Treat the 18-to-44 delta as an archive-to-p1decisions observation and the new main run as the estimate of the branch's effect.

Relative to v3live4, the matched main added **19** reviews (18 → 37). **1/19 (5.3%)** directly rechecked a changed draft that finished better than the archive, L-grounding-hard (Partial → Ready). H07 and L-grounding-medium also improved to Ready on main with the same review count as the archive. p1decisions added **26** reviews (18 → 44). **2/26 (7.7%)** directly rechecked changed drafts that finished better, H07 and L-grounding-hard. **7/26** were on those two tasks when intermediate and final reviews are counted together. Relative to matched main, the branch added 12 reviews across six tasks and removed five across four tasks. None of the branch's added reviews occurred on a task whose finish improved over matched main.

## Receipts

- Main `b82077aae` · `.tmp/revcost1/main/{run-checkpoint.json,evaluation.json,runs/}` and `.tmp/revcost1/main.log` in this worktree.
- p1decisions `e4bfa7b9e` · `../cx-p1decisions/.tmp/p1decisions/frontier-v2/{run-checkpoint.json,evaluation.json,runs/}`.
- v3live4 `e51b0159b` · `../cx-v3live4/.tmp/v3live4-score/frontier-dev-v2/{run-checkpoint.json,evaluation.json,runs/}`.
- Historical subsets · `../cx-deliver1/.tmp/deliver1-provider-on-valid`, `../cx-genesc1/.tmp/genesc1/live-1`, `../cx-lean1/.tmp/lean1/{main,branch}`, and `../cx-lean1fix/.tmp/lean1fix/branch`.

The audit verified the checkpoint and receipt digests, the linked source and result evidence hashes for all 60 trials, and the complete model usage for all 228 engine turns. The comparison is development-only and the findings classifications come from saved receipts.
