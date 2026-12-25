# Engine loop: why attempts were rejected, and what to watch for

Read this before starting an engine lane. Each entry says what was tried, what happened, the most likely reasons, and the warning signs to check for next time. The numbers come from the lane reports and the scoring record of November 2026 (`git show b97b12a577:docs/engine-loop/ledger.md`); round 18b, the two main runs (A and B) and the noise table are the reference points.

## 1. Engine lanes tuned to single bench photos (rounds 12–18)

**Tried:** about ten lanes, each aimed at one hard bench photo — glass (engglass4, glassreal2, glassground1), mailbox text (engmailbox45, engt3shadow, engmailbox6, mailboxhw1), upscale (engupscale1–3), composite (compseam1, engcomp3), recolor (recolorrims1).

**Result:** the hard bench went from 9/39 (round 16) to 7/39 (round 18b); every pass was a badge removal.

**Likely reasons**
- Each lane fixed what one photo showed and was checked on that same photo, so gains did not carry to other photos.
- Each "gain" came from one run; the noise table later showed identical code moving from 7/30 to 3/30 on fresh photos.
- The on-device sandbox (numpy, Pillow, PyMatting, scipy, numba) was asked to invent lighting, reflections and missing metal it cannot produce.
- Our own checks blocked the image model when it could help: the glass path allowed one pane of 47; the structure check withheld 9/9 OpenAI mailbox drafts; the upscale structure check rejected sharper results — and the T9 fixture's framing differed from the native photo, so even a correct enlargement failed fidelity (upscalecal1c).

**Watch for**
- A brief that names one bench photo as its target.
- A gain measured once, on the photo the lane worked on.
- A check that rejects everything a family produces — test it against the ground-truth photo first.
- Asking 2D helpers for 3D effects.

## 2. Engine merge live checks that came back red (england1, 1b, 1c)

**Not a rejected idea** — each red found a real integration bug that unit tests missed: crop labels in a geometry-only protocol field; critic requests above the worker's 10-preview limit; a 48-component mask sent where one pane is allowed.

**Watch for**
- Limits defined separately in schema, parser, worker and controller. Share one constant.
- New request shapes that have never been replayed through both the client validator and the worker's admission limits. Replay offline before a paid run.

## 3. Scoring runs that produced no valid score

**What happened:** noise and harness runs were invalidated by 23–32% planner refusals when two 8-worker benches ran at once; a rerun pointed at the wrong revision; a cap below peak reservations stopped a run early; lanes refused to spend because of a theoretical overage.

**Watch for**
- More than one bench at a time (the bench slot is now 1 — keep it there).
- The scored revision: record it and re-run on exactly that revision.
- Caps set from settled spend. Set them from peak settled-plus-reserved (Main A peaked at $4.12 while settling $2.92).
- Bare `provider-refused` with no cause. Refusal causes are now logged; read them before re-running.

## 4. Harness phase 1 — snapshots, branching from any snapshot, attempt ledger (harness-score2, harness-score3)

**Result:** rejected. Per finished trial it was about equal to baseline; follow-ups were worse (2/9 against 4/9). It used more paid edits per task and hit its $3.50 cap at 131/177. 11 planner turns failed with a protocol error found only on that branch. The mechanisms worked: 120 dead ends refused, 58 critic turns skipped.

**Likely reasons**
- Memory and branching do not help while there is no exact target: the critic still misjudged results, so "best snapshot" was often not the best.
- Branching multiplies attempts and cost before the verifier is reliable.
- The extra ledger context in planner requests is the likely source of the protocol error (not confirmed).

**Watch for**
- Search features added before the verifier agrees with the judge.
- Rising cost per task.
- Growth in planner request size.

## 5. Checklist-first engine, first score (harness-checklist1)

**Result:** not a test of the idea. The app rejected the checklist before any edit in 135 of 177 trials: crop sizes above the renderer's 512 px limit, and an "outside the edit area unchanged" check offered for tasks with no edit area.

**Likely reasons:** model-generated structured output was scored before checking that the app would accept it.

**Watch for**
- Any model-generated plan, checklist or schema. Replay its admission offline on every task (cheap, no paid calls) and require at least 95% acceptance before a paid score.

## 6. Checklist-first engine, rescore (harness-checklist2)

**Result:** about equal to baseline — fresh held-out 7/30 (A 7, B 3), all held-out 13/57 (A 14, B 11). Recolor improved beyond noise; overlay text regressed beyond noise; first drafts slower (median 63 s).

**Likely reasons**
- **The checklist is too lenient.** It passed 94 of 148 judged trials while the judge passed 37; 59 results passed the checklist and failed the judge. The checklist does not yet check what the judge checks: tan left in vents and frame strips, ghosting along seams, how real glass interiors look.
- **A mechanical stop ended runs early.** On the tan-to-navy locker the baseline got a clean result on its third attempt; the checklist engine stopped after two attempts under the "two rounds that move nothing" rule while its critic was still listing specific, fixable problems. The promised tool switch never fired, and the run record had an empty checklist.
- **Checklist generation before the first edit** probably added the extra first-draft time.

**Watch for**
- How often a checklist pass predicts a judge pass — target at least 70%, measured on dev trials only.
- Any quality stop that is not the engine's own judgement. Owner rule since 2026-11-21: it stops only when it judges it cannot fix what is left, or when everything passes.
- First-draft time per family.
- Regressions inside one family hidden by an even total.

## 7. Planner model comparison (plannercmp2)

**Result:** not a rejection. Sol stayed planner and critic: about equal quality to Neon (8 against 9 passes on 22 matched trials) and roughly 9× faster. Carbon stopped on a protocol error on its first glass task. Neon did better on follow-ups (4/4 against 2/4).

**Watch for**
- A protocol error that ends a whole model run — fix the route before comparing quality.
- Follow-ups as their own measure; a Sol-planner, Neon-critic pairing is untested.

## Rules these lessons produced

- Score every engine change on dev plus held-out against a protocol-matched main run, with one bench at a time. Use the paired rubric rule in the ledger.
- Use saved engine state for cheap development checks. Start each acceptance score with a fresh output and budget scope. If it is interrupted, resume from its own verified receipts with the same pinned inputs and ledger.
- Replay generated structures and new request shapes offline before paying for a score.
- Calibrate the verifier (critic, checklist, measured checks) against the judge before adding search.
- No mechanical quality stops; safety limits (allowance, consent, Stop, time limit, paid-call cap) stay and are named in the result when they end a run.

## 8. LaMa local inpainting as a planner tool (lama1, 2026-11-22)

**Result:** not promoted. The dev screen's clipped gain was −0.0065 against a +0.0081 promotion threshold; overlay text +0.030 [−0.047, +0.139] and badge +0.056 [0.000, +0.111], neither beyond noise. Offline, on nine shop photos with synthetic marks, it was far better than the current local routes: masked RGB error 48.78 → 6.11 for text and 23.36 → 7.39 for badges, all exterior bytes preserved, median 2.04 s, 311 MiB peak at 512 px. Branch `cx/lama1` (image `cx-lama1-v4`, SHA-pinned weights) is kept.

**Likely reasons**
- The planner seldom chose it: no badge trial called LaMa. Offering a better tool to a planner that does not pick it does not move the score.
- The screen has few removal trials (7 overlay, 3 badge), so a real per-edit gain is under the detectable difference.
- Some grille openings and small hardware detail came back less faithful; the judge may weigh those.

**Watch for**
- A tool that wins offline but is used in only a few trials. Count calls per family before scoring.
- Reuse it as a deterministic executor (v2 registry `remove-corner-mark`, Phase 3 `remove-margin-text`) where routing does not depend on the planner choosing it, and score it on removal-heavy cases with repeats.

## 9. Standard/Deep limits and a per-family helper manual (limits1, 2026-11-22)

**Result:** not kept. Dev screen +0.0425 and sequential dev +0.0632 against the A/B pair, but against item 6 (now main) −0.0281 [−0.0696, +0.0286], so non-inferiority within 0.02 is unproven. Fresh held-out +0.0240 [−0.0161, +0.0619], inconclusive. Call-limit exits fell from 9 to 0 and time-limit exits rose from 0 to 13. Calls per photo fell from 8.13 to 6.47. Scored code is at `121e7df69` on `cx/limits1`.

**Likely reasons**
- Raising the call cap moved runs from the call limit to the time limit. The loop's length, not the cap, is the cost.
- Comparing against the registered A/B pair flattered it. The right comparator is the current main (item 6).

**Keep from it**
- The per-family helper manual cut planner text by 23–55% (63.1 kB to 12.8–42.1 kB) with no sign of harm. Reuse it in v2's plan call rather than re-scoring it on the old loop.

**Watch for**
- A limit change that only moves which limit ends the run.
- Scoring a change against an older baseline when main has moved.

## 10. Engine v2 — what it took to qualify (2026-11-22 to 11-24)

**Result:** landed (`8f7eebc89`). Fresh held-out vs current main +0.0741 [+0.0112, +0.1432], 0 family alarms, matched-draft +0.0523; dev +0.0705 [+0.0118, +0.1292].

**What blocked earlier attempts, and the general fix**
- **No eligible cases (v2phase1):** the bench had no framing-only requests, so the route was never measured. Register cases for a new route before scoring it.
- **Measured passes trusted too early (v2phase2b):** operation checks agreed with the judges only 20–52%. Drafts now pass one review before Ready until a verifier is calibrated.
- **A review rule built for colour edits rejected geometry edits (v2int1, found by the agy portability run):** framing drafts measured "0.00/255 change". Geometry/grid changes are reviewed by size and position.
- **The screen's ±0.20 photo clip hides delivery gains (v2int1c):** a route that turns non-deliveries into passes gains +0.5 to +1.0 per photo; the clip cut it to +0.2. Use sequential scoring for delivery-changing work.
- **An up-front "cannot" scores 0 against partial credit (v2int1c):** the rubric rewards a failed attempt that preserves the scene. Keep such stops off by default unless they win on the rubric.
- **Per-family quality, not just totals:** overlay text, colour variant and old badge lost quality on the typed route; a per-family allowlist kept only framing, mark removal, catalogue and upscale.
- **Fall-throughs lost budget:** an extra typed-plan turn and advisory verifier turns ate the model-call cap on uncovered requests; skip both when nothing covers the request.
- **Evaluator setup in fresh worktrees:** git-ignored held-out photos and repository instructions leaking into the private scratch blocked qualification twice; both fixed generally with sanitized error codes.

**Watch for**
- Judge disagreement on byte-identical outputs (catalogue, every run): check outputs before believing a family alarm.
- Families held off the typed route need their own proof before re-entering the allowlist.

## 11. Retiring a noisy, contested bench family (glass, 2026-11-25)

**Decision:** removed the `glass` family (7 dev and 5 fresh tasks) from all bench cohorts, tiers, rubrics, verifier calibration tables and family-alarm reporting while leaving engine glass code untouched.

**Why**
- Three judge families reject every glass result on locker banks and its glass-plausibility checks are contested, so it added scoring noise without separating real improvements.
- `glass` was the single largest token sink in the bench, slowing every screen, sequential dev run and baseline arm without contributing usable signal.

**Watch for**
- Bench families where independent judge families unanimously reject plausible outputs or contest the primary check — retire or fix the benchmark task instead of tuning the engine to it.
- When retiring a bench family, bump the protocol cohort revision (`cohortRevision: "no-glass-v1"`) and add a fail-closed archive compatibility rule that verifies existing saved arms (A2, N1, partial A3) before dropping the retired family's trials, so prior baselines do not have to be re-run.
