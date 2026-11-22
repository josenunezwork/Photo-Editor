# Score the image engine

Develop with the dev set. The benchmark operator runs both splits for candidate qualification and shares the family totals. Keep held-out trials, crops, logs, and the budget ledger in the local private `heldout/` directory. The repository contains the manifest. Keep the operator role separate from the agents tuning on dev results. [Acceptance rules and baseline ledger](ledger.md)

## One scoring command

Before dispatch, establish the authorized upstream charge bound described in the ledger. Run from the branch being measured in a clean worktree. Set `NEAR_MISS_ROOT` to the saved 18b report directory containing the three hash-bound drafts. Set `OUT` to a fresh local directory. To compare, set `BASELINE` to the complete main run’s `score.json`. Omit `--baseline "$BASELINE"` to record the first baseline.

```sh
export PATH="$HOME/.npm/_npx/387698761821791d/node_modules/node/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"

~/.gimpshop-tools/scheduler/slot run --class bench -- \
  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run \
  --profile photo-editor --aliases openai -- \
  env VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- \
  --score --out "$OUT" --baseline "$BASELINE" --near-miss-root "$NEAR_MISS_ROOT" \
  --budget-micros 8000000 --image-cost-micros 500000 --concurrency 8 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli \
  --docker-image gimpshop/general-image-worker:experimental-toolkit-v2 \
  --port 49382 --planner-turn-timeout-sec 600 --task-timeout-sec 3600
```

`--score` runs both splits three times. It starts all managed workers before dispatch and checks that they advertise the requested routes. The worker CLI’s `fast` setting maps to Codex `ultrafast`. The separate judge also uses Sol at ultrafast, with high reasoning effort on the subscription. The scorer binds the baseline to the manifest, photo and draft bytes, Codex version, Docker image ID, and run settings before starting workers.

Use a successful, response-bearing subscription probe on the requested Codex model and tier before starting. A model quota or billing refusal stops new provider dispatch while in-flight work settles. For a transient planner, critic, or Codex judge refusal, the scorer waits one second and retries that turn once. Terminal model refusals fail their photo trial and earn zero quality credit. A run with terminal model or transport refusals on more than 5% of planned photo trials is invalid. Keep incomplete receipts and their spend in the shared ledger. Use `score.json` only from a complete command with exit code zero.

For a main noise pair, run the command twice in separate output directories with a **single** shared ledger. Create a private `heldout/` directory with mode 0700 and pass `--budget-ledger /absolute/path/heldout/noise-budget.json` to both invocations. Use `--budget-scope main-a` and `--budget-scope main-b` respectively. Use A’s `score.json` as B’s baseline. The $8.00 budget applies to the combined settled and in-flight reservations across both runs. An OpenAI provider charge above a reservation invalidates the run and prevents further dispatch. See the ledger for the upstream cost-limit constraint.

## Read the output

- `score.json` contains only family aggregates, with a separate family breakdown for the ten newly added photos. The report’s deltas are current minus baseline.
- The pass denominator is task repeats. The ten-photo catalogue is one task per repeat and passes when every member’s rubric passes. An undelivered draft earns zero quality credit. Judge and measurement counts show how much evidence was observed.
- The mean rubric is the average fraction of visual checks passed per task repeat. Measured scores are grouped by check type and range from 0 to 1. The first-draft median uses photo trials with a progressive or selected draft. USD per task includes the full batch where applicable, billed image costs and any retained uncertain reservations. The Codex subscription has zero incremental per-call charge in the ledger.
- The existing per-trial dev report and contact sheets are available for iteration. The runner creates `OUT/heldout/` privately for `--split all`. A standalone `--split heldout` requires a fresh `--out …/heldout`. Held-out runs use the built-in manifest and do not accept per-task filters.
- To run just the dev cohort, use `--split dev` without `--score`. Legacy invocations without a split default to the hard dev tasks. With an explicit split, omit `--set` to include every set in that split.

Before starting an engine lane, read [lessons.md](lessons.md): why earlier attempts were rejected and what to watch for.
