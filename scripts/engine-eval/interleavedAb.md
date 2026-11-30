# Interleaved engine comparison

Run this before a live development comparison. The saved-draft command reads receipts and creates a report entirely offline. Add `--verify-workers` to export the revisions and verify two separate loopback workers. The offline workers use a fixture backend. A supplied Docker image is inspected locally and is never pulled in this mode.

```sh
npx vite-node --script scripts/engine-eval/runInterleavedAb.ts \
  --arm A=HEAD --arm B=HEAD --passes 1 \
  --dry-run --verify-workers --require-ties --only R01 \
  --removal-dev "$DEV_REMOVAL_FIXTURES" --out .tmp/r01-ab-offline \
  --saved "A1=$ARCHIVE_A/r01-pass#r1" --saved "B1=$ARCHIVE_B/r01-pass#r1"
```

Use one `--saved` per arm and pass, with the optional `#rN` selecting a specific repeat in an archive. Omit `--only` to match the requests present in all supplied saved passes. Use `--arm C=<revision>` to include a third arm. Passes alternate direction, for example `A1 B1 B2 A2 A3 B3` or `A1 B1 C1 C2 B2 A2 A3 B3 C3`. The output directory must be fresh. R01 is shorthand for `R01-grey-grille-price-tag`. As a standard development comparator, the command accepts only DEV tasks and needs a fixture directory for the generated removal cases.

`--verify-workers` and `--live` require revisions that advertise the host Python manifest on worker status. Saved-draft comparisons can still read archives from older revisions.

## Fresh runs

After live evaluation is authorized, replace the saved archive flags, `--dry-run` and `--verify-workers` with `--live`. Supply `--image A=<tag or sha256 ID>` for every arm and the three absolute SAM paths `--sam-python`, `--sam-checkpoint` and `--sam-code-root`. Use `--image A=build` to build the base Dockerfile in that arm's export. Select an already installed LaMa image when the cohort needs it. Use the same image ID for a same-revision tie smoke. `--docker-socket` overrides the local image-worker Colima socket.

The live evaluator uses the installed Neon Low planner and critic, and one installed Neon Medium judge for the absolute and pairwise rubric. Model calls send development evidence to those routes. Image service is off by default. To enable OpenAI image edits under a hard cap, pass `--budget-micros <cap>` and submit the entire command once through the shared benchmark scheduler. Each pass uses a distinct scope in the same evaluator ledger. The existing evaluator reserves 500000 micros per image edit and stops after an over-reservation settlement. The tool never reads or writes workstation engine settings.

`--require-ties` fails the run on a missing or different draft with zero judge calls. A one-pass two-arm R01 run at the same revision enables that check automatically. A one-source result has no photo-cluster confidence interval.

## Evidence

- `arm-A.json` and the corresponding receipts for other arms bind the detached Git revision, worker PID and loopback port, Git-verified host Python sources, packed program SHA-256 hashes, baked Python hashes, immutable image ID, and selected fixture digests. The authenticated status response supplies the host Python hashes and confirms the runtime and routes. The same process measures the packed programs before serving the arm.
- Fresh pass directories retain the chosen result, candidate and round drafts, effective and removal masks, routes and timings. Saved mode references the original receipt directories and records their checkpoint revisions separately from the requested worker revisions.
- `report.md` and its JSON counterpart show the 90% photo-cluster interval for the rubric difference and the signed pairwise preference, delivered counts, first-draft and terminal timings, and a blank cause column. Failed or unscored comparisons remain visible in the denominators. Identical rasters receive zero paired delta without model calls. The absolute level is left unknown for those drafts.
- Review evidence includes AB and BA sheets, the fitted-overlay source gradient and attenuation round-trip residual when available, and 1:1 PNG crops. The round trip compares gradients over the grounding mask interior. A constant ink term cancels when subtracting two pixels, so older receipts with an opacity but no ink color still supply evidence. The strip identifies structure loss for review and does not establish which draft best satisfies the full request. An unregistered fitted crop blocks that pair's live preference.

## Offline qualification

- The R01 smoke started two fixture workers from `e68f9b9f3` on separate loopback ports. Both verified 35 Python blobs, 25 packed programs, the selected Docker image, and the same DEV input. Saved R01 drafts from two passes at `c82582062` gave one delivered pair and zero rubric or pairwise calls. The three-arm saved check gave three delivered ties with zero calls.
- The historical R01 and R12 archives from `c82582062` and `0493ccf31` produced six matched pairs in the prescribed order. R01 tied in each pass. All seven retained R12 gradient strips showed a lower mean round-trip residual for the measured-removal draft, which preserved the door seam and lettering. The old pairwise result preferred LaMa in five of six R12 repeats. The offline run produced comparison evidence for a new judgment. It used no model.
- The regression tests reconstruct contradictory absolute verdicts on identical bytes, a swapped host Python blob, and a translucent mark over a sharp seam. They also exercise the eight-call rubric and pairwise sequence with a local test judge and retain its split.
- Both TypeScript checks passed. The evaluator tests passed 86/86 on Node 24.20.0. The worker and runtime folders passed 2,391/2,391. The catalogue checks passed both 30-digest paths using Python 3.11 with NumPy in isolated mode. A private 1440 × 900 Chromium session displayed six R12 review images at 1:1.
