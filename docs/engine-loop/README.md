# Score the image engine

Develop with the dev set. The benchmark operator opens the fresh split when a candidate clears the dev scoring boundary and shares held-out cohort totals. Keep held-out trials, crops, logs, and the budget ledger in the local private `heldout/` directory. The repository contains the manifest. Keep the operator role separate from the agents tuning on dev results. [Acceptance rules and baseline ledger](ledger.md)

## One scoring command

For the next registered round, use `--shared-baseline`. The evaluator resolves Main A and Main B from the exact local `main` commit under `~/.gimpshop-tools/engine-baselines/<main-revision>/` (or resolves only Main A when combined with `--single-main --extended-cohorts` for `--screen`, `--score --dev-only`, or `--qualify-heldout`; pass `--comparison-main <sha>` to pin an earlier ancestor main revision in the registry). The revision directory contains one registration per arm, each with the score file's canonical path and SHA-256. Keep those score files and their receipt directories in place and private. The evaluator checks the required registrations before dispatch and still verifies protocol, fixture and rubric receipts. Benchmarks already registered with explicit baseline paths keep their commands and protocol.

Before dispatch, establish the authorized upstream charge bound described in the ledger and set `CAP_MICROS` to that cap in microdollars. Run from the branch being measured in a clean worktree. Set `NEAR_MISS_ROOT` to the saved 18b report directory containing the three hash-bound drafts. Set `OUT` to a fresh local directory.

For qualification, make the private `holdout-fixtures/` directory available under `tests/fixtures/photos/smb/` in the worktree running the evaluator. Git ignores the photo bytes. The evaluator checks the held-out fixture bytes and crop bounds when dev clears an efficacy boundary.

```sh
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

~/.gimpshop-tools/scheduler/slot run --class bench -- \
  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- \
  --score --shared-baseline --out "$OUT" \
  --heldout-gemini-replay "$HELDOUT_GEMINI_REPLAY" \
  --near-miss-root "$NEAR_MISS_ROOT" --budget-micros "$CAP_MICROS" --image-cost-micros 500000 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli --agy-judge \
  --docker-image gimpshop/general-image-worker:experimental-toolkit-v2 \
  --port 49382
```

With both saved arms, `--score` schedules one repeat of each dev signal or frontier task whose rubric outcomes agree across all six baseline repeats. Other signal and frontier tasks get three repeats. The four registered looks can stop dispatch early for futility or efficacy. Use `--screen` in place of `--score` for one repeat of all dev signal tasks and the frontier tasks with differing baseline outcomes. It reports `futility` or `promote` using a paired score that limits the influence of extreme source-photo swings. Omit `--heldout-gemini-replay` for a screen. A promoted candidate starts sequential scoring with a fresh output and budget scope and runs its own first repeat. All seven dev canaries contribute zero paired difference to both candidate scores and are labeled **assumed — weekly check**. The weekly command measures them for regressions. [Repeat schedule](ledger.md#variance-based-repeats-within-tiers) · [Canary assumptions and replay](ledger.md#zero-differences-for-dev-canaries)

Set `HELDOUT_GEMINI_REPLAY` to the operator’s private replay directory for the same two saved arms. It contains `gemini-transport.json`, `gemini-main-a.jsonl` and `gemini-main-b.jsonl`. The evaluator reads that directory only after dev efficacy in a sequential run. With both judges and the registered replay, the fresh phase runs three repeats of each fresh task outside the canary tier. Qualification requires a strictly positive lower bound on its paired fresh-photo bootstrap. A candidate that reaches efficacy without those qualification inputs reports `qualification-required`. Main A and Main B registration runs still record every task over three repeats.

The evaluator starts all managed workers before dispatch and checks that they advertise the requested routes. The worker CLI’s `fast` setting maps to Codex `ultrafast`. The separate judge also uses Sol at ultrafast, with high reasoning effort on the subscription. The protocol binds Codex version, Docker image ID, run settings and `cohortRevision: "no-glass-v1"`. New archives carry independent dev fixture and rubric receipt digests. Older archives recorded before the `glass` family was retired (A2, N1 and completed or partial A3) remain usable: the evaluator verifies their archived receipts and cohort totals minus `glass`, then drops retired `glass` trials from every comparison and aggregate. Older archives without `cohortRevision` still fail closed on any other protocol field mismatch or receipt tampering.

The shared protocol sets four edit workers, a 900 s task deadline and a 600 s planner-turn deadline for all arms. It runs Sol judging in batches after each sequential edit stage, including repeat boundaries, and after editing each fixed baseline arm. The decision waits for every required verdict. The serial bench slot covers all editing and Sol judging. With `--agy-judge`, up to two agy Gemini judges can prepare votes as edited rasters arrive.

Add `--agy-judge` to a candidate command to send its visual judging evidence to agy Gemini on the subscription. This covers dev and, after efficacy, the fresh qualification set. The evaluator applies conclusive measurements to candidate receipts and saved baseline receipts, sends Gemini one call for the visual checks on a result, and sends Sol one call for uncertain, contested or uncalibrated checks. In fresh qualification, every visual pass requires a pass from both Gemini and Sol. Run the response-bearing subscription probes before using this option for a live candidate.

`--agy-judge` caches complete verdicts under `.engine-eval-judge-cache` beside the output directory. Pass `--judge-cache <directory>` to share a different private local cache across candidate commands. Its development and fresh verdicts stay in separate private directories. Matching source, result, optional original, rubric, crops and judge binding reuse the same verdict. Each receipt records cache hits and any token usage reported by either judge. The ledger carries the archived timing estimates.

Live non-canary runs also reuse verified error-free verdicts when a candidate output is byte-identical (source, result, optional original and rubric hash) to a registered baseline trial or an earlier repeat of the same photo under the same judge policy and mode; qualification mode still requires complete dual-judge evidence (`hasQualificationEvidence`). Weekly `--set canary` runs skip verdict reuse so canaries keep fresh judge evidence.

For family-targeted dev candidate runs (`--screen` or `--score --dev-only`), pass `--scope-families fam1,fam2` or `--scope-from-diff` (mutually exclusive) to run the target families in full alongside one fixed `r1` regression sentinel per other family. Diff-derived scope inspects `operationRegistry.ts` allowlist edits and family-specific executors and fails closed to the full dev cohort whenever shared engine files change. Both flags are rejected on `--register-main`, `--set canary`, and standalone `--qualify-heldout`, so registered baselines and qualification rules stay unchanged.

An operator can prepare agy Gemini votes from saved development edits outside the bench slot. Pass the same private cache directory to the score. This command uses only the agy subscription and requires explicit authorization to send the archived development evidence. The scorer still obtains any required Sol verdict under the slot.

```sh
npx vite-node scripts/engine-eval/primeGeminiCache.ts -- \
  --archive "$DEV_REPORT" --judge-cache "$JUDGE_CACHE" --send-dev-evidence
```

Use a successful, response-bearing subscription probe on the requested Codex model and tier before starting. A model quota or billing refusal stops new provider dispatch while in-flight work settles. For a transient planner, critic, or Codex judge refusal, the scorer waits one second and retries that turn once. Terminal model refusals fail their photo trial and earn zero quality credit. A run with terminal model or transport refusals on more than 5% of planned photo trials is invalid. Keep incomplete receipts and their spend in the shared ledger. Use `score.json` only from a complete command with exit code zero.

### Stop and resume a score

Send `kill -INT <pid>` or `kill -TERM <pid>` to the evaluator PID printed beside its trial count. The first signal stops new trial dispatch and lets active trials finish, including judging and settlement. A second signal asks active trials to cancel at the next safe point. An active catalogue authoring call can finish so the evaluator can save its method. A reservation is released when dispatch is known to have been prevented. If the upstream charge is still unknown, the ledger accounts for the full reservation.

Exit code **75** means the evaluator saved `run-checkpoint.json` and stopped. With `--split all` or `--split heldout`, the checkpoint lives inside the private held-out output. Wait for the evaluator to exit, then run the same command with the same `--out`, revision, fixtures, comparison files, and budget ledger and scope. The evaluator keeps the original cap across attempts. It verifies the saved trial receipts, judge verdicts, and source and result evidence before reuse. Under Protocol 5 deferred judging (`--shared-baseline`), a verified delivered receipt whose judge is still missing counts as edit-complete: the resumed run skips re-editing it, includes it in the deferred judge batch (skipping trials that already have a verified complete verdict), and reproduces the exact sequential looks and fresh qualification decision. It preserves evidence from retried trials under `interrupted/`.

Keep the output directory and budget ledger together. A changed revision, protocol, fixture set, or comparison pin requires a fresh output and budget scope. If an evaluator-only fix is committed on top of the checkpoint's revision without changing engine, task, rubric, or judge-math files, pass `--resume-engine-revision <40-char-sha>` from a clean worktree at that evaluator-only commit (keeping the original `--out`, worktree path, fixtures, and budget ledger/scope); the evaluator verifies clean git ancestry and an evaluator-only diff before preserving the original engine revision and protocol digest. Outputs from earlier versions without a checkpoint need a fresh output for scoring. The ledger and score family totals include charges for earlier attempts. Each individual receipt describes the attempt that produced it. The evaluator writes the final score after reaching a complete decision.

### Register the main pair once

Use the scoring command from a clean worktree at the exact local `main` commit. Omit `--heldout-gemini-replay` and `--agy-judge` (or pass `--extended-cohorts --removal-dev "$MARKED_DEV" --agy-judge` for extended cohorts). Run `--score --shared-baseline --register-main a` and then `--score --shared-baseline --register-main b`, with a fresh output directory and a unique budget scope each time. For stable locations, put the output directories under `~/.gimpshop-tools/engine-baselines/<main-revision>/attempts/`. Main B loads Main A from the registry.

Use a **single** shared ledger for both arms and every retry. Create a private `heldout/` directory with mode 0700 and pass `--budget-ledger /absolute/path/heldout/noise-budget.json` to all invocations. The authorized cap applies to combined settled and in-flight reservations. An OpenAI charge above its reservation invalidates the run and stops dispatch. See the ledger for the upstream cost-limit constraint.

Registration publishes only after a complete score, and the evaluator refuses a second registration of a saved arm before starting workers. Concurrent registrations for the revision are excluded. If a process is killed abruptly, check that it has exited before removing the empty `registering/` lock directory. To retry an incomplete arm, retain the existing report and ledger, then use a fresh output directory and budget scope. Advance `main` to register a new pair for changed engine code or protocol.

## Extended main pair

Use `--extended-cohorts --removal-dev "$MARKED_DEV" --agy-judge` to include the six development framing requests, twelve marked development photos and six operator-owned fresh framing requests. Both arms run every eligible case three times. The frozen main registration commit changes only the evaluator and its task definitions. It uses the same development judge policy as the candidate and saves both judge verdicts for fresh results. Exact judge inputs may reuse verdicts through the shared cache.

Use the same extended cohort arguments, both score archives and the pinned `--comparison-main` for the candidate. Run `--screen`, then `--score` for sequential development. After efficacy, `--qualify-heldout` starts a standalone run from the same candidate commit. It verifies the frozen main arms and uses the embedded fresh verdicts. The operator can share `qualification-summary.json` from the run parent. It contains cohort and family statistics, measured route costs and the catalogue identity audit.

### Qualify against Neon N1 with the image provider off

Use Node 24.20.0 and the registered N1 Docker image. Set `MARKED_DEV` to the registered development mark fixtures or an exact regenerated copy, and set `OUT` to a fresh local path. With the image provider off, the evaluator still uses agy Gemini for planning, review and judging under Protocol 5-neon.

```sh
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"
VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- \
  --qualify-heldout --shared-baseline --single-main --extended-cohorts \
  --comparison-main 887f3f166863bbf077116b1aee4c04f5323876ed \
  --removal-dev "$MARKED_DEV" --out "$OUT/heldout" \
  --planner-provider agy-cli --planner-model gemini-4-neon-low \
  --critic-provider agy-cli --critic-model gemini-4-neon-low \
  --judge-provider agy-cli --agy-judge --image-provider none --budget-micros 0 \
  --repeats 1 --concurrency 4 --docker-image gimpshop/general-image-worker:cx-lama1-v4 \
  --port 49382
```

The evaluator checks all three N1 repeats before pairing the candidate with N1’s `r1`. When `--near-miss-root` is omitted, it restores the registered follow-up drafts from N1 into private scratch and verifies the manifest SHA-256 for each draft. The operator supplies the original photo fixtures. If the development mark fixtures have moved, recover them with the preparation step in `scripts/engine-eval/replayMarkRemoval.py` and point `--removal-dev` at the recovered directory. The evaluator checks each regenerated development mark input against N1’s archived source pixels before accepting its new path.

For an authorized paired image-on rerun, add `--generation-pair "$OFF_OUT/qualification-summary.json"`, use a fresh `--out`, and set `--image-provider openai --image-cost-micros 500000 --budget-micros "$CAP_MICROS"`. Submit the benchmark command with the OpenAI key wrapper through the lane scheduler. The evaluator reruns the requests N1 made paid calls on and carries forward the other image-off receipts with their byte-verified verdicts. The new aggregate summary gives the three comparisons and separately counts where both arms made a paid call.

Main A2 is registered for engine `b0e43295ba774388f6318af8c9f5652271385261` using evaluator commit `5e783236cc57aece4cff12483e1cd1aec8362015` at local ref `refs/engine-eval/baselines/v2fix1b`. Its archive is `/Users/josenunez/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-a2/score.json`. The protocol SHA-256 is `b933236cb6c488039cb3ca653b609e551fec833567e2c8833e21754e7725ad8c`, the development fixture digest is `a534d4c59ddb88c2a006a811b0503e325933cdc390647a9475ddee3e3de50f9c` and the full fixture digest is `9e831fe55f567ff314002e3fa0f958a9c8e28889c3b311a584008a723ed1d86a`. Wait for a valid Main B2 `score.json` with the same identities before using the comparison pair. See [the registration receipt](ledger.md#current-main-expanded-registration-2026-11-23).

The registered `MARKED_DEV` is `cx-v2phase2b/removal-dev` and the registered `NEAR_MISS_ROOT` is `codex/out/engbench18b.report`, both relative to `/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad`. Use those paths when reproducing the fixture digest.

Main B2's partial report is at `/Users/josenunez/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-b2/`. The seven-hour cutoff stopped it at 83 of 228 development receipts, and it produced no `score.json`. A complete Main B2 registration on the same protocol is still required.

### Resume Main A3 at `887f3f166` without changing the engine revision

Main A3 at engine revision `887f3f166863bbf077116b1aee4c04f5323876ed` stopped on Codex weekly quota exhaustion at 177/336 recorded trials (144 delivered, 0 judged) under `/Users/josenunez/.gimpshop-tools/engine-baselines/887f3f166863bbf077116b1aee4c04f5323876ed/attempts/main-a3`.

To finish Main A3 once Codex quota resets without discarding those 144 delivered edits and without changing the registered engine revision:

1. Use an evaluator-only commit on top of `887f3f166863bbf077116b1aee4c04f5323876ed` (either `main` after landing only this evaluator fix and its pins, or a dedicated evaluator-only commit/ref on top of `887f3f166863bbf077116b1aee4c04f5323876ed` if `main` has already taken engine changes).
2. Check out that clean commit in `/Users/josenunez/.gimpshop-worktrees/cx-mainarm3` (the original worktree path is bound in `attempts/main-a3`'s checkpoint protocol digest through the default `tasks.json` path, and already carries `tests/fixtures/photos/smb/holdout-fixtures/`).
3. Run the exact resume command below with `--resume-engine-revision 887f3f166863bbf077116b1aee4c04f5323876ed`. It verifies the evaluator-only diff from `887f3f166863bbf077116b1aee4c04f5323876ed`, reuses all 177 verified receipts without re-editing the 144 delivered trials, finishes the remaining 159 edits, runs the deferred judge batch on every delivered trial, and publishes `~/.gimpshop-tools/engine-baselines/887f3f166863bbf077116b1aee4c04f5323876ed/main-a.json` with `revision: "887f3f166863bbf077116b1aee4c04f5323876ed"`. If `main` has moved past `887f3f166`, subsequent `--shared-baseline --single-main --extended-cohorts` candidates pin `--comparison-main 887f3f166863bbf077116b1aee4c04f5323876ed`.

```sh
cd /Users/josenunez/.gimpshop-worktrees/cx-mainarm3
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

MAIN_REV="887f3f166863bbf077116b1aee4c04f5323876ed"
BASE_ROOT="$HOME/.gimpshop-tools/engine-baselines/$MAIN_REV"
PRIOR="/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad"

~/.gimpshop-tools/scheduler/slot run --class bench -- \
  "$HOME/.config/ai-keys/session-node" "$HOME/.config/ai-keys/session/cli.mjs" run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true node node_modules/vite-node/vite-node.mjs --script scripts/engine-eval/run.ts \
  --score --shared-baseline --register-main a \
  --resume-engine-revision "$MAIN_REV" \
  --extended-cohorts \
  --removal-dev "$PRIOR/cx-v2phase2b/removal-dev" \
  --near-miss-root "$PRIOR/codex/out/engbench18b.report" \
  --agy-judge \
  --out "$BASE_ROOT/attempts/main-a3" \
  --budget-micros 10000000 \
  --settled-stop-micros 9000000 \
  --budget-ledger "$BASE_ROOT/heldout/noise-budget.json" \
  --budget-scope main-a3 \
  --image-cost-micros 500000 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli \
  --docker-image gimpshop/general-image-worker:cx-lama1-v4 \
  --concurrency 4 --task-timeout-sec 900 --planner-turn-timeout-sec 600 \
  --port 49341
```

## Weekly canary regression check

Run on the revision under test from a clean worktree. Set `BASELINE4_REPORT` and `BASELINE5_REPORT` to the saved report roots, `WEEKLY_OUT` to a fresh local path and `WEEKLY_CAP_MICROS` to the authorized cap. Use the original near-miss drafts and fixtures. The command uses the frozen comparison pair so it can detect a regression after the engine on main changes.

```sh
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

~/.gimpshop-tools/scheduler/slot run --class bench -- \
  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- \
  --set canary --out "$WEEKLY_OUT" \
  --baseline "$BASELINE4_REPORT/main-a/score.json" \
  --baseline-noise "$BASELINE5_REPORT/main-b/score.json" \
  --heldout-gemini-replay "$BASELINE5_REPORT/heldout" --agy-judge \
  --near-miss-root "$NEAR_MISS_ROOT" --budget-micros "$WEEKLY_CAP_MICROS" \
  --image-cost-micros 500000 --concurrency 4 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli \
  --docker-image gimpshop/general-image-worker:experimental-toolkit-v2 \
  --port 49382 --planner-turn-timeout-sec 600 --task-timeout-sec 1200
```

Each canary gets one repeat across its photos. Both judges review every delivered photo. A miss or incomplete trial gets one confirmation repeat of the whole task, with fresh judge evidence. A task that fails twice is a regression. The command exits nonzero for a confirmed regression or an incomplete run and writes task IDs, each judge’s baseline pass count and both attempts to the private `WEEKLY_OUT/heldout/canary-score.json`. The terminal summary gives aggregate results.

The seven dev canaries project to about 3 minutes at four workers for the first pass and roughly 3–5 minutes including a typical confirmation stage. Their 42 saved dev trials settled $0 in image charges, with both judges on subscription for the weekly run. For the private portion, add its initial photo count and any confirmation photos. Using the dev canary rate as a planning proxy, each additional photo adds about 1.35 worker-minutes before dividing among four workers. A grouped catalogue and the barrier before confirmations can add idle time. Startup and archive validation add time to both estimates. Paid edits on a regression can change the settled cost. The ledger reserves $0.50 for each OpenAI edit, including those made during confirmation. The private archive operator supplies the held-out counts and authorized cap for a full-run estimate.

## Read the output

- `sequential-score.json` version 2 records the schedule seed, baseline identities, dev tiers, tasks eligible for a single sequential repeat, paired dev looks and final outcome. Each look includes the measured pair and source counts and the weight factor that maps the measured scale to the score with seven assumed zeros. A screen records the clipped score and its scaled promotion threshold alongside the unclipped paired difference. The diagnostic comparison against Main A uses measured pairs. `report.md` and `evaluation.json` list the assumed rows outside their measured results. A clean exit records a completed decision. Only `qualified` indicates a gain supported by the fresh cohort. When the fresh cohort runs, the file includes its paired cohort totals and interval.
- `score.json` contains cohort and family aggregates from a complete fixed score and can serve as a baseline archive.
- Scheduled tasks from the 16 previous held-out tasks appear in the `dev-retired-holdout` breakdown. The fresh qualification cohort supplies the `heldout` and `heldout-fresh` rows. The retired `glass` family (7 dev and 5 fresh tasks) is excluded from all active cohorts, tiers, calibration tables and family-alarm reporting.
- Pass denominators and descriptive rubric means use photo trials. Every catalogue photo gets its own score, including when another photo in the set fails. An undelivered draft earns zero quality credit in all-request results. The paired primary score gives each manifest task equal weight.
- Measured scores are grouped by check type and range from 0 to 1. The first-draft median uses photo trials with a progressive or selected draft. USD per photo trial includes billed image costs and any retained uncertain reservations. The Codex subscription has zero incremental per-call charge in the ledger.
- The existing per-trial dev report and contact sheets are available for iteration. The runner creates `OUT/heldout/` privately for `--split all`. A standalone `--split heldout` requires a fresh `--out …/heldout`. Held-out runs use the built-in manifest and do not accept per-task filters.
- To run just the dev cohort, use `--split dev` without `--score`. Legacy invocations without a split default to the hard dev tasks. With an explicit split, omit `--set` to include every set in that split.
- To compare saved dev receipts without dispatching any edits, run `npx vite-node scripts/engine-eval/compare.ts -- --rubric-only --baseline "$A" --combined "$B"` with the two dev output directories. This replay also reads older receipts for diagnosis.
- To replay the sequential rule without dispatching edits, run `npx vite-node --script scripts/engine-eval/replaySequentialScore.ts --a "$BASELINE" --b "$BASELINE_NOISE"` with the two saved score files. The replay reads only development receipts and estimates stage timing at four workers.
- Add `--tiers-only` to compare the earlier adaptive schedule, the original tiered schedule and the current schedule with and without the seven assumed zeros. It also estimates weekly dev canary timing from saved receipts.

Before starting an engine lane, read [lessons.md](lessons.md): why earlier attempts were rejected and what to watch for.
