# Catalogue Fix enlargement receipt

## Pre-mortem

| Failure considered before implementation | Check |
| --- | --- |
| A good catalogue photo is held | The final placement check is strictly above 2.0×. The equality and just-above tests exercise the boundary, and the replay checks every expected transition and all 104 unchanged rows. |
| Offline tests miss the default path | The 142 named census originals go through the real default `catalogue:fix` command. Each arm uses the same reports, runtime and dependencies. An old journal test reaches the resume path. |
| The guard rejects ordinary inputs | The replay counts all correction receipts and separately counts 38 over the cap. The Ask replay cannot exercise this CLI. |
| A change damages adjacent or protected pixels | Real PNG identity checks cover the entire candidate, including product pixels, edges, marks, captions and background. A border-touching synthetic case checks that the retained frame controls the grade. |
| Two changes confound the measured result | One comparison changes the size grade and carries that grade through the CLI and triage. |
| A predicted gain becomes a measured gain | The receipt records exact paired transitions and byte identity. The judge's visual error-rate estimate is outside the measured results. |
| Model or judge errors contaminate the result | The test uses deterministic metadata and hash comparisons, with zero model calls. |
| Run-to-run quality noise hides damage | Comparison uses matched report and source bytes, with the PNG bytes checked independently of timing. |
| Latency or worker packing changes | Correction adds one scalar comparison and a numeric field per photo, with no additional model call or worker program content. Elapsed times are recorded. |
| Evidence gets lost | This receipt binds the baseline and implementation revisions and preserves per-row hashes in `receipt.json`. |
| Held-out data is opened | The script rejects held-out path components and copies each original by its exact census filename. The CLI enumerates only the staged allowlist. |
| A green guard misses the changed code | Each arm has 142 `correct()` operation records. The lane arm records 38 over-cap values, and every one must map to clean-source triage. |
| Scope prevents completion | Verification uses the three owned test files, both typechecks, the digest check, and one paired replay and browser check. |
| Browser port is taken | The browser script selects a free loopback port and starts Vite with `--strictPort`. |

The resume test confirmed the stale-grade risk on the old code. In the first implementation pass, some legacy synthetic fixtures exceeded 2.0× while testing tone, review, or failure handling. Their target sizes were adjusted to exercise those original assertions inside the cap. The replay sandbox also initially denied Vite's config temp write. Both completed arms redirected that cache into the private replay target.

## Replay

Baseline `283cf55938a3a36d37dbc40e7f6b4894d22c9acc`. Implementation `9ea3175df6922fb19be1215ebd7dd627fb15d2c1`. Both ran on Node v26.12.1 with the same frozen reports and verified originals.

| Measure | Baseline | Lane |
| --- | ---: | ---: |
| Candidates written | 142 | 142 |
| Completed | 62 | 52 |
| Review | 80 | 52 |
| Needs clean source | 0 | 38 |
| Failed or abstained | 0 | 0 |
| Re-shoot CSV records | 0 | 38 |
| Newly accepted worse candidates | — | 0 |
| Changed PNGs and product-detail pixels | — | 0 |
| Provider requests and spend | 0 / $0 | 0 / $0 |

Lockers 22, 27, 31, 43, 44, 45, 56, 57, 58 and 66 moved from completed. Lockers 04, 11, 12, 13, 14, 15, 16, 17, 18, 19, 24, 25, 26, 28, 35, 36, 37, 38, 39, 40, 41, 42, 51, 52, 53, 54, 55, 62 moved from review. Mailboxes 20 and 24 and lockers 48 and 49 remained completed. Both Fix invocations in each arm exited 2. The isolated synthetic CLI test distinguishes the new source-size exit from exits caused by review or skipped rows.

The sandbox restricted CLI processes and descendants to each replay output, its private cache, the redirected Vite config cache, and `/dev/null` for writes. Each of the six invocations passed outside-write probes in both the parent and child, plus an external connection denial probe. Egress was limited to loopback. The successful CLI invocations had empty stderr. There were zero successful CLI writes outside the admitted paths. The failed Vite cache attempt during setup was denied. Kernel logs were not a count of every denied attempt. The replay wrapper stored metadata and stdout/stderr separately in the same lane scratch directory.

Fix elapsed time for mailboxes was 22.682 s at baseline and 28.089 s in the lane. Lockers took 40.270 s and 44.125 s, respectively. These were single runs on a shared machine.

In Chromium at 1440 × 900, the clean-source group showed 38 cards. Locker 22 and locker 04 displayed the size reason and a loaded candidate thumbnail. Both full-size links returned the expected PNG hash. Enter on the export link downloaded the 38-record CSV. The four completed controls appeared in Completed.

## Decisions and integration

The corrected GO 3 card and judge's file guards governed the change. The marketplace cap applies to the final Fix placement scale and the existing re-shoot group carries the result. The PNG, original reasons and operation measurements remain available for inspection.

`completed` is a count in triage JSON. The Fix stdout shape gains `needsCleanSource`, while `fixed` still counts written PNGs. Source-size holds leave the completed and tone-kept counts.

Update ADR 0185's Fix exit predicate, triage precedence and summary field list to include `needsCleanSource`. Update the catalogue consistency manual to state the final-transform 2.0× limit, candidate retention, vendor CSV, exit 2 and the summary field. These files are outside the judge's lane file guards. The integrator owns `verify:quick`, pins, and the merged gate.

The demonstration is on the default local Fix route. Ask and the paid image path do not use this correction branch, so the paid live check was skipped. Method, ZIP and fresh held-out scoring were outside the card. The saved-Look digest check is the evidence for leaving its pin in place.

## Tests

- Baseline failing-first selection on unchanged production code, 3 files failed, 8 expected failures, 67 skipped, 14.29 s. The known RGBA and PNG hashes were already verified in this run. Commit `79965c84a` records the test checkpoint.
- Final slot-run, 4 files passed, 87 tests passed, 307.62 s. Catalogue correction 42, IO 17, CLI/process 16, saved-Look digest 12.
- `npm run typecheck` and `npm run typecheck:scripts` both exited 0.
- `npm run engine:guards -- packing` passed 11 tests, 14 filtered out, in 2.92 s. This auxiliary check covers the worker wire and packing, while the catalogue replay exercises the new grade.
- Raw logs, captured run arguments, temporary Vite sandbox profiles and outputs are under `.tmp/fixsrcsize/` in the assigned worktree. The browser script used that same scratch directory. The browser and server exited, all replay and test commands finished, and the temporary Vite cache redirection was removed.
