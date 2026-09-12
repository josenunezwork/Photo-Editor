# Delegated mutation evidence

These are summaries returned by the implementation owners from completed tool transcripts. They are not reconstructed raw test logs. Dedicated on-disk mutation logs were not retained for these early cycles. Commit objects, test discriminators and restoration hashes remain available locally. Later root/admission/cooperative/notification/bundle cycles have separate JSON receipts and hashed raw logs.

## Pixel owner

Owner commits: `2af49cc2660f79643a4fb151d06ea51856d13797` and `741bb7e0c669f8c9c8147db1be2882d89c98caa2` (integrated through the PERF3 commit series).

| Deliberate mutation | Reported red evidence |
|---|---|
| Recompute full energy at every seam | 657 energy evaluations versus 288 allowed |
| Branch on rounded alpha instead of continuous alpha | Three corrected resampling tests fail |
| Always return lower LUT endpoint | Two exact byte oracles fail |
| Remove LUT fast return | 43,053 direct encodes versus less than 2,152.65 |
| Narrow coordinate fractions to Float32 | Rounding-sensitive differential fails; coordinate-table implementation was later rejected |
| DP strict less-than changed to less-than-or-equal | Seam [1,2] differs from expected [2,2] |
| Remove energy compaction or local refresh | Independent iterative seam oracles fail |
| Restore unused final scratch compaction | Deterministic source work guard fails |
| Remove resampling checkpoint | Zero suspensions instead of more than one |

Pre-generator source restoration SHA-256: `80f8c9861f0a733996c33f7b0049b82010c346385b945428c9dbacd390287fab`. Cooperative handoff source: `757ce800bd43dbb0ede98fc5c153d3b42c587204b3718b4b34c264565bd62cf4`; tests: `f61e559aca1e931ca6cfc7d873eaccd55842cb8b8eae3092902164db69efd006`. These identify those historical stages, not the final product file.

Narrowing the adjacent-seam refresh band survived and was not shipped. The initial map-setup checkpoint mutant also survived an inadequate aggregate suspension count; root subsequently added stage-specific guards and killed that mutant along with insertion scheduling, cold-LUT publication/yields, weighted transpose and row/tail checkpoints. See `pixel-checkpoint-mutants.json` for the later fourteen compiling red mutations and exact restoration. The initially surviving worker-drain test was separately closed by the multi-checkpoint oracle in `bundle-margin-mutants.json`.

## PNG owner

Owner commits: `3d0884b825b0b53db3a1c012e6e04445861ff481` and `000272ff1f961715f3474011fedd1628ad6a7d01`.

| Deliberate mutation | Reported red evidence |
|---|---|
| Prune only when strictly greater | 2,244 indexed reads versus 502 expected |
| Reverse first-row skip guard | Five failures, including filtered-stream/PNG parity and 492 versus 502 reads |
| Clone the winner instead of reusing row buffers | Allocation/source work guard fails |
| Change left/up-left Paeth tie | Complete PNG bytes fail at zlib levels 0, 6 and 9; residual 63 differs from expected 65 |
| Restore generic None filtering | 502 reads versus 170 expected, plus direct-None source guard failure |

The unrelated left-versus-up Paeth tie mutant survived and is not counted as proof. Focused PNG tests passed 12/12 after each cycle. First-cycle source/test restoration hashes: `7c9a73f49c918fc3b6ffce01a9b2f2c889b2a824f82634d6940a121e2b296df0` / `9abbefa00d69991f52ad4c916849d655ee74797ee2766ba70de57f6f25c297fe`. Final direct-None source/test hashes: `1a800008f2a36330480cb41f10b7f4156a6272b96c329b9d0a6648040a635290` / `3617af3f380a9230a0e58612e9e1f63118dc725b0d4b0b59ee173b9139f713dd`.

## CAS owner

Owner commits: `8c2f60de`, `06cfc6c4` and `a9dabe58a2125fc1438755db9a0e29fd06628f54`. Early transcript evidence covers busy/admission/cleanup contracts, exact +2 publication/currentness, real-store receipt/impostor checks, cooperative cancellation and the deterministic 1,024-step fallback. The committed discriminators are `CanvasView.deferredPixelWork.contract.test.ts`, `contentAwareScalePublication.test.ts`, `contentAwareScaleCooperative.test.ts`, `contentAwareScaleAccessibility.contract.test.ts` and `editorStore.test.ts`.

The retained `/tmp/editorStore.weak-receipt.before-mutant.ts` matches final `editorStore.ts` SHA-256 `1f50428f9d09f2ff9d631916b017e3ac8de8d6ab4b84076d555f07f3a50641be`. The owner's first strong-value edit failed compilation (TS2345), which is type evidence only. Root then exercised a compiling strong-receipt mutation against the real resolver and retained `strong-receipt-mutant.log`; that behavioral failure is distinct from the compiler rejection. The cooperative pre-mutant backup predates the later 1,024-step amendment and is not a final-source comparator.

The committed `strong-receipt-mutant.log` has trailing terminal whitespace normalized for the repository diff check. The unchanged raw log remains at `/private/tmp/photo-perf3-evidence/strong-receipt-mutant.log`, SHA-256 `c465aef66aea6b0592e6f872c8a59c63f0fe6c111f5ff41020b4853000ab0498`. Its assertion and outcome text is unchanged. The manifest hashes the normalized committed copy.
