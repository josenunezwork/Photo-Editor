# Item 5 protect-only grounding repair

## Pre-mortem

See [the Item 5 entry](./_premortem.md#item-5-pre-mortem). The new repair runs before a draft only on an all-skipped plan with missing protect-only finds. The corrected card and judge file guards take precedence over the planning draft. Implementation base is `6fc24667d`, after the Item 1 merge.

## Saved-development replay

The replay read C08 B1 from `hardten/ab-c01-c10/pass-B1/runs/C08-4286d2668e812a75/programs/1.json` under the existing `paid-receipts` root. Program SHA-256 is `6f8dd8fa2f88cd664e52757c7ce50a530e528de3fb0ddbc25b810362a4e9bb80`. The production layer-program flow and Keep renderer ran with deterministic planner, segmentation and layer-source doubles on procedural rasters. The direct control grounded the same shortened noun on the first turn.

| Replay | Planner turns | Repair steps | Executed layers |
| --- | ---: | ---: | ---: |
| Direct short-noun control | 1 | 0 | 3 |
| Same query ID rephrased | 2 | 1 | 3 |
| Shared query renamed | 2 | 1 | 3 |
| Protect dropped | 2 | 1 | 0 |
| Another protect still missing | 2 | 1 | 0 |

Both recovered results matched the direct control's expected raster byte for byte, including 55 protected pixels at preview and 220 at native Keep. Max absolute RGBA delta on protected detail was 0. There were 0 changes in 9,003 preview and 36,012 native pixels outside the original target masks. Both rejected repairs returned the original grounding failure before any source call. Accepted-worse was 0 in this replay. No live or paid calls were made.

The baseline B-arm capture delivered 29/30, with C08 B1 the sole non-delivery, after one planner call and zero image calls. Recovery was established only in offline replay. The 56 C11–C24 canary receipts comprise 14 from `abrun3-codex-capture` and 14 each from interleaved B1, B2 and B3. All 56 delivered progressively before their only review turn. Each had one plan followed by one review. This gives 0 observed Turn-1 all-skipped aborts in those captures.

The failing-first flow run had eight intended missing-repair failures. The classifier and three worker prompt tests each failed before implementation. Bypassing the drop-protect admission made both the generic and saved-program drop cases fail. Both passed after restoration.

## Browser and contract

Chromium at 1440 × 900 ran the real Engine panel and task controller with an offline worker, atlas, and publication port. The panel showed planning during the repair, then Ready to keep. The controller recorded one plan and one repair. The publication port recorded zero requests before Keep and one request after the button click. The preview and native pixel assertions came from the deterministic replay above.

The repair reuses the existing wire context and original program as authority for every write. It admits only a noun change with the original query scope and the corresponding reference rename, then requires all grounding to resolve before execution. The compact ACP system prompt, shared tool prefix and schema definitions passed their existing compatibility checks. The planner prompt hash now checks the original bytes and the new guidance separately.

## Verification totals

| Check | Result |
| --- | --- |
| `npm run typecheck` and `npm run typecheck:scripts` | Both passed |
| Four touched Vitest files with C08 replay enabled | 4 files, 256 tests passed |
| `src/automationRuntime/generalImage` | 53 files, 759 tests passed |
| `scripts/generalImageWorker` | 153 files, 2,033 tests passed |
| Full two-worker run, including the grounding classifier | 207 files, 2,797 tests passed in 208.09 s |
| `npm run engine:guards -- packing` | 2 files, 11 selected tests passed |

The first full run had four timing failures and one obsolete prompt hash. All four timing cases passed in the two-worker rerun, and the replacement prompt assertion passed both focused and broad runs. The card's `verify:quick` command invokes repository-wide lint and changed-test discovery, which conflicts with the lane's verification limits. Both typechecks, the touched suites, the required safety folders, and packing were used for the lane proof.

The measured recovery applies to the Ask layer-program path with offline doubles. Live latency, real-photo visual quality, fresh held-out performance, and the standalone catalogue route have no new measurements. The optional mask-capture step remains for a later card. Source pins and live smokes stay with integration.
