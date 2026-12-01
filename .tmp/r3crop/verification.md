# Selective crop verification

The implementation is `91eb3e2f8` on top of `60e72296f`. The development-photo receipt is `3ad346639`. No paid or held-out run was made.

## Crop and browser

Fifteen manually annotated development photos passed crop admission, preview and native replay. All requested margins and target bounds fit within the outputs. Three photos required explicit padding and refused with padding disabled. The nine unit-scale Keeps copied the in-photo bytes exactly, including the in-photo part of the padded Keep. The contact sheet shows a visible solid-padding seam on the peanut bottle and the source logo clipped beside the parcel door. The saved S28 input produced a crop containing the door, keys and window.

The real Ask UI at 1440 × 900 rendered a 2730 × 1536 preview from one loopback fixture planner reply. History remained empty. Clicking Keep This Result produced a 4768 × 2682 document from the 5760 × 3840 source and added one History entry. Cmd+Z restored the original size, layer ID and visibility with no entries left. The separate 12 MP CanvasHost test compared the entire kept raster against the exact native source slice and verified that a forged Keep receipt could not publish. The loopback fixture made zero worker compute calls and zero image-service calls.

Preview and native replay took medians of 1447 ms and 678 ms across the 15-photo run on the shared host. The largest preview elapsed time was 16,465 ms. The crop adds zero packed worker-program characters. The measured compact planner schema was 10,607 bytes with a 65,536-byte limit.

## Test summaries

| Command or scope | Result |
|---|---|
| `npm run typecheck` with Node 24.20.0 | Exit 0 |
| Crop-focused Vitest | Test Files 5 passed (5). Tests 13 passed, 112 skipped (125). |
| `npm run engine:guards -- packing` | Test Files 2 passed (2). Tests 11 passed, 10 skipped (21). |
| E15 parity with extended timeouts in a temporary test copy | Test Files 1 passed (1). Tests 2 passed, 2 skipped (4). Saved-look PNGs 30/30 and RoleProgram PNGs 30/30 matched their pins. |
| Combined direct Vitest folder run | Test Files 21 failed, 355 passed (376). Tests 64 failed, 4118 passed, 1 todo (4183). Vitest reported one `onTaskUpdate` RPC timeout. Forty-two test failures were reported as test timeouts. |
| `src/automationRuntime/generalImage` within that run | 39 files and 537 passing tests. |
| `scripts/generalImageWorker` within that run | 146 files, 1846 passing tests and 29 failures. |
| Targeted main and candidate worker reruns | Six of six passed on each revision. |
| Retest of runner and canonical-key tests | Test Files 1 failed, 1 passed (2). Tests 1 failed, 48 passed (49). All 40 runner tests passed. The canonical-key follow-up test still timed out. |

The red-first wire test confirmed that main rejected `reframe.kind: crop`. The same run reproduced the types-only assertion in `layerProgramTypes.test.ts` and the source digest mismatch in `methodLocalCatalog.test.ts` on main. Other mixed folder failures lack individual baseline attribution beyond the targeted reruns above.

## Removal replay

The archived-output replay matched 46 saved outputs byte-for-byte through preview and native publication on main and the candidate. The archive has no saved routed output for `diagonal-multi-surface-47`, `diagonal-multi-surface-48`, or `native-49` through `native-52`. The slow full solver replay was stopped after ten main-arm cases. The six-case rerun timed out at the first case on both revisions before either arm wrote a receipt. Those six cases remain unverified, with no intentional differences allowed. The removal plans contain no crop reframe, so the removal proof checks a control path. All 15 crop plans reached the new branch.
