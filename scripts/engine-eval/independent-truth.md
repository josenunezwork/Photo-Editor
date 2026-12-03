# Development truth and sealed qualification

## Development requests

Use `--census-dev` with `runInterleavedAb.ts` to select the 24 frequency-sampled catalogue requests. The existing development manifests and removal requests remain available through the original flags. The census selection uses 24 distinct products and the take proportions from the owner catalogue census. It uses the recorded target boxes for evaluation and leaves target discovery to the engine. All 24 requests have a zero paid image-call cap.

Select **canary14** in an interleaved run with `--census-dev --only C11,C12,C13,C14,C15,C16,C17,C18,C19,C20,C21,C22,C23,C24 --passes 1`. Keep the full `--census-dev --passes 3` run weekly.

### devHard24

Prepare the marked inputs with `replayMarkRemoval.py prepare --photo-root <shared SMB photo root> --out <removal directory>`. The 20 file-backed tasks use the checkout's `tests/fixtures/photos/smb` when available and the shared root from `tasks.json` in detached arms. The four R tasks come from the prepared `--removal-dev` directory with the marks already applied.

```sh
npx --no-install vite-node --script scripts/engine-eval/runInterleavedAb.ts \
  --live --tasks scripts/engine-eval/devHard24Tasks.json --removal-dev "$REMOVAL_DIR" \
  --only C01,C02,C03,C04,C05,C06,C07,C08,C09,C10,T11,T12,E05,E06,E09,E14,N21,N22,N23,N24,R02,R04,R07,R11 \
  --arm "A=$REV_A" --arm "B=$REV_B" --image "A=$IMAGE_A" --image "B=$IMAGE_B" \
  --sam-python "$SAM_PYTHON" --sam-checkpoint "$SAM_CHECKPOINT" --sam-code-root "$SAM_CODE_ROOT" \
  --budget-micros 0 --passes 3 --out .tmp/ab-devhard24
```

Use revisions that both include JSON measure loading so the arms seal the same task definitions. Defined measures for delivered trials appear in each pass's `evaluation.json`. The A/B verdict continues to use the paired rubric. Estimate the smallest detectable difference after measuring three repeat passes.

For the first native-size live check, use a zero-image-budget probe and record wall time and any 512 MiB worker out-of-memory failure per task. The interleaved driver uses the evaluator's 300-second default timeout. Give the standalone probe an explicit timeout so slow native delivery can be distinguished from the memory limit.

```sh
VITE_AGENTIC_BUILD=true npx --no-install vite-node --script scripts/engine-eval/run.ts \
  --tasks scripts/engine-eval/devHard24Tasks.json --set hard --split dev \
  --only N21-studioneat-pen-recolor,N22-studioneat-adapter-white,N23-fishwife-sardines-white,N24-fishwife-tuna-white \
  --planner-provider codex-cli --budget-micros 0 --image-provider none --skip-judge \
  --task-timeout-sec 600 --docker-image "$PROBE_IMAGE" --out .tmp/devhard24-native-probe
```

Recompute saved readings for zero cost with one `--archive` per pass. Add `--json` for numeric receipts, `--source-self` to measure each input against itself, or `--removal-dev "$REMOVAL_DIR" --only <IDs>` to select the registered marked tasks alongside file-backed tasks. Each archive is a single pass with `runs/<taskId>/source.png` and, for delivered trials, `result.png`.

```sh
npx --no-install vite-node --script scripts/engine-eval/scoreSavedMeasures.ts \
  --tasks scripts/engine-eval/devHard24Tasks.json --archive "$PASS_A1" --archive "$PASS_B1"
```

The calibration replay used passes A1–A3 and B1–B3 under `~/.gimpshop-tools/paid-receipts/hardten/ab-c01-c10`. C03 A2, A3 and B2 matched the 10.57% source residue and scored 0.000, while A1 reached 0.98%. C08 B2 matched the 0.68% source residue and scored 0.000, B3 reached 0.15%, and B1 had no saved result. C07 B3 reached 0.00422% residue (0.00% at display precision) against 1.63–1.64% in the other passes.

The 59 saved deliveries had 0 changed pixels outside the target boxes, 0 changed pixels across 71 protected-crop comparisons, and 0.00% edge change across all 59 wordmarks. Source-self scored 0.000 on all ten C overlays and 1.000 on all 29 preservation readings across the 24 tasks. The four native store files matched their recorded dimensions and SHA-256 digests.

## Offline truth

The independent bank has 168 cases on 24 photo sources. Fit and test contain 12 distinct sources each. Each half covers six mark families and an unmarked sham on white, studio, and textured surfaces at both 1 MP and native 12+ MP. The generator opens six named real photographs and draws the other sources procedurally. No fixtures directory is scanned.

The generator records seed, source and raster digests, codec versions, and the sampled art parameters. Pillow draws each mark and compresses the marked and clean frames separately through the same sampled codec stages. Use the same Pillow and codec versions to reproduce exact bytes. The worker receives a native-size crop and a coarse rectangle. The score averages absolute RGB error inside the physical or codec-affected support, using the authorized rectangle for sham requests, and counts exterior, protected, forbidden and alpha writes. The route under test is the shipped measured-removal Python with optional LaMa disabled. The older routed v1 and v2 banks, catalogue digests, and Keep replay belong to the separate identity guard.

Run from the repo with a Python environment containing the existing Pillow, NumPy and SciPy dependencies.

```sh
"$HOME/.gimpshop-tools/scheduler/slot" run --class test -- python3 -B \
  scripts/engine-eval/truthRevisionReport.py --main 40bf5141d --revision HEAD \
  --out .tmp/truth-revision.json
```

Use `--guards` with the combined guard ratchet JSON and `--identity` with the saved-input identity JSON to include those receipts in the same report. The revision and main SHA in each receipt must match. Optional `--live` accepts a matching fresh interleaved A/B `report.json`. A live rubric difference appears with a 90% photo-clustered interval and the smallest detectable difference at 80% power. A difference smaller than the MDE is unresolved.

## Guard ratchet

Run the full `neighbours`, `worker`, and `census` guards and retain each JSON with its `--out` flag. The census needs the two prepared development banks passed as `--replay-dir` and `--physics-v2-dir`. All three runs must use the same checkout. Then run:

```sh
npm run engine:guards -- ratchet --neighbours .tmp/neighbours.json \
  --worker .tmp/worker.json --census .tmp/census.json --out .tmp/ratchet.json
```

Each failing neighbour or worker cell counts once even if several observations fail. The census counts never-evaluated predicates separately from those evaluated and never true. The ratchet rejects a failing count above its ceiling, a reduced replay bank, or a targeted function with zero observed executions. When main improves, lower the corresponding checked-in ceilings using the full matching receipts. The raw audit commands continue to return failures for any protected or exterior write.

## Sealed qualification

**Only the orchestrator may launch this command**, after freezing a candidate and reviewing offline truth, guard, identity and development A/B evidence. Use an operator-private checkout with access to the private qualification pack and its Git common directory. Source-only originals require privately prepared clean counterparts and authorized locators before this deterministic scoring command can use them. The lane tests use a dummy directory. The tool makes no model calls.

The sealed directory contains `qualification.json` with version `1` and a `cases` array. Each record supplies `family`, `clean`, `marked`, and `box`. The two images must be plain files immediately inside the directory. The box is the half-open pixel rectangle `[left, top, right, bottom]` the worker may edit. Supply at least two distinct clean sources per represented family. Family names are limited to `text`, `logo`, `badge`, `sticker`, `caption`, `engraving`, and `sham`.

```sh
"$HOME/.gimpshop-tools/scheduler/slot" run --class test -- npx --no-install vite-node \
  --script scripts/engine-eval/qualifiedAggregateRunner.ts \
  --sealed "$PRIVATE_QUALIFICATION_DIR" --main "$FULL_MAIN_SHA" --revision "$FULL_CANDIDATE_SHA"
```

Qualification runs both revisions' measured-removal worker against the same bytes and reports a numeric aggregate and pass/fail per family. A family fails if its mean truth error or total exterior writes increase, or if the candidate changes alpha or writes outside permission. The process only emits the aggregate JSON. The parent captures worker output and diagnostics. The shared Git common directory keeps a private use ledger with a revision claim created atomically before any pack reads. A failure or interruption consumes the revision's use. Keep the ledger with the authoritative qualification repository.
