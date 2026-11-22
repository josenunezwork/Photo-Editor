# Score the image engine

Develop with the dev set. The benchmark operator opens the fresh split when a candidate clears the dev scoring boundary and shares held-out cohort totals. Keep held-out trials, crops, logs, and the budget ledger in the local private `heldout/` directory. The repository contains the manifest. Keep the operator role separate from the agents tuning on dev results. [Acceptance rules and baseline ledger](ledger.md)

## One scoring command

Before dispatch, establish the authorized upstream charge bound described in the ledger and set `CAP_MICROS` to that cap in microdollars. Run from the branch being measured in a clean worktree. Set `NEAR_MISS_ROOT` to the saved 18b report directory containing the three hash-bound drafts. Set `OUT` to a fresh local directory. Set `BASELINE` and `BASELINE_NOISE` to the `score.json` files from the complete Main A and Main B runs. Keep both dev receipt directories and Main A’s private held-out receipts beside their respective score files. Reuse the pair while the scored engine on local `main`, fixtures and registered protocol match.

For qualification, make the private `holdout-fixtures/` directory available under `tests/fixtures/photos/smb/` in the worktree running the evaluator. Git ignores the photo bytes. The evaluator checks the held-out fixture bytes and crop bounds when dev clears an efficacy boundary.

```sh
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

~/.gimpshop-tools/scheduler/slot run --class bench -- \
  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- \
  --score --out "$OUT" --baseline "$BASELINE" --baseline-noise "$BASELINE_NOISE" \
  --near-miss-root "$NEAR_MISS_ROOT" --budget-micros "$CAP_MICROS" --image-cost-micros 500000 --concurrency 4 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli --agy-judge \
  --docker-image gimpshop/general-image-worker:experimental-toolkit-v2 \
  --port 49382 --planner-turn-timeout-sec 600 --task-timeout-sec 1200
```

With both saved arms, `--score` runs dev for up to three repeats, looking for futility or efficacy at four registered boundaries. A task can use one repeat when all six baseline receipts agree for each of its photos and the offline audit passes. The audit requires a detectable difference within 10% of the three-repeat schedule and a 95% Wilson upper bound at or below 5% on null efficacy. If it fails, the evaluator schedules all three repeats. With `--agy-judge`, an efficacy stop opens the complete three-repeat fresh cohort. Qualification still requires a strictly positive lower bound on the paired fresh-photo bootstrap. A Sol-only candidate that reaches efficacy reports `qualification-required`. `--screen` in place of `--score` runs one dev repeat and returns `futility` or `promote`. A promoted candidate can enter full sequential scoring with a fresh output and budget scope. That command runs its own first repeat.

The evaluator starts all managed workers before dispatch and checks that they advertise the requested routes. The worker CLI’s `fast` setting maps to Codex `ultrafast`. The separate judge also uses Sol at ultrafast, with high reasoning effort on the subscription. The protocol binds Codex version, Docker image ID and run settings. New archives carry independent dev fixture and rubric receipt digests. Older archives are checked against the saved dev totals before dispatch and Main A’s full digest is verified before qualification.

Add `--agy-judge` to a candidate command to send its visual judging evidence to agy Gemini on the subscription. This covers dev and, after efficacy, the fresh qualification set. The evaluator applies conclusive measurements to candidate receipts and saved baseline receipts, sends Gemini one call for the visual checks on a result, and sends Sol one call for uncertain, contested or uncalibrated checks. In fresh qualification, every visual pass requires a pass from both Gemini and Sol. Run the response-bearing subscription probes before using this option for a live candidate.

`--agy-judge` caches complete verdicts under `.engine-eval-judge-cache` beside the output directory. Pass `--judge-cache <directory>` to share a different private local cache across candidate commands. Its development and fresh verdicts stay in separate private directories. Matching source, result, optional original, rubric, crops and judge binding reuse the same verdict. Each receipt records cache hits and any token usage reported by either judge. The ledger carries the archived timing estimates.

Use a successful, response-bearing subscription probe on the requested Codex model and tier before starting. A model quota or billing refusal stops new provider dispatch while in-flight work settles. For a transient planner, critic, or Codex judge refusal, the scorer waits one second and retries that turn once. Terminal model refusals fail their photo trial and earn zero quality credit. A run with terminal model or transport refusals on more than 5% of planned photo trials is invalid. Keep incomplete receipts and their spend in the shared ledger. Use `score.json` only from a complete command with exit code zero.

To register a new main pair after the scored engine changes, leave out `--baseline-noise` and run `--score` twice in separate output directories with a **single** shared ledger. Omit both baseline flags for Main A and pass A’s `score.json` as `--baseline` for Main B. Create a private `heldout/` directory with mode 0700 and pass `--budget-ledger /absolute/path/heldout/noise-budget.json` to both invocations. Use `--budget-scope main-a` and `--budget-scope main-b` respectively. The authorized cap applies to combined settled and in-flight reservations across both runs. An OpenAI provider charge above a reservation invalidates the run and prevents further dispatch. See the ledger for the upstream cost-limit constraint.

## Read the output

- `sequential-score.json` records the schedule seed, baseline identities, paired dev looks, and final outcome. A clean exit records a completed decision. Only `qualified` indicates a gain supported by the fresh cohort. When the fresh cohort runs, the file includes its paired cohort totals and interval.
- `score.json` contains cohort and family aggregates from a complete fixed score and can serve as a baseline archive.
- The 19 previous held-out tasks contribute to development and appear in the `dev-retired-holdout` breakdown. The fresh 24-task set supplies the `heldout` and `heldout-fresh` rows.
- Pass denominators and descriptive rubric means use photo trials. Every catalogue photo gets its own score, including when another photo in the set fails. An undelivered draft earns zero quality credit in all-request results. The paired primary score gives each manifest task equal weight.
- Measured scores are grouped by check type and range from 0 to 1. The first-draft median uses photo trials with a progressive or selected draft. USD per photo trial includes billed image costs and any retained uncertain reservations. The Codex subscription has zero incremental per-call charge in the ledger.
- The existing per-trial dev report and contact sheets are available for iteration. The runner creates `OUT/heldout/` privately for `--split all`. A standalone `--split heldout` requires a fresh `--out …/heldout`. Held-out runs use the built-in manifest and do not accept per-task filters.
- To run just the dev cohort, use `--split dev` without `--score`. Legacy invocations without a split default to the hard dev tasks. With an explicit split, omit `--set` to include every set in that split.
- To compare saved dev receipts without dispatching any edits, run `npx vite-node scripts/engine-eval/compare.ts -- --rubric-only --baseline "$A" --combined "$B"` with the two dev output directories. This replay also reads older receipts for diagnosis.
- To replay the sequential rule without dispatching edits, run `npx vite-node --script scripts/engine-eval/replaySequentialScore.ts --a "$BASELINE" --b "$BASELINE_NOISE"` with the two saved score files. The replay reads only development receipts and estimates stage timing at four workers.

Before starting an engine lane, read [lessons.md](lessons.md): why earlier attempts were rejected and what to watch for.
