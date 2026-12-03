# ADR 0182 — Keep Native Partial Surgical Repair

Status — Accepted. Decided by the planning session under the owner's delegation on 2026-12-02.

The post-draft surgical repair used to roll back every native-grid repair that left a finding unresolved, keeping the draft and handing only the untouched draft to the scoped paid crop. It now keeps a witness-verified native partial repair as one more retained patch on the same Keep, and a remaining paid-eligible finding starts the scoped paid crop from that kept repair, so the paid patch replays on top of it at Keep. When no local write is retained, the paid crop starts from the draft as before. An unresolved native finding with neither a retained local write nor paid evidence still returns no surgery, so the removal fallback stays available. Native findings carry no working-grid scope.

The shared 262,144-pixel surgical window is replaced by a single-window cap: at most 1,048,576 pixels on the working grid and at most the native ROI execution limit of 1,500,000 pixels on the native grid. A larger window is skipped; nothing is tiled. Wider windows become eligible for the existing scoped surgical paid crop. ADR 0181's caps are unchanged: one surgical claim per source and layer, and the same hold.

Evidence, all at $0 through the real `repairLayerProgramDraft`, published through native Keep. The 168-case damage bank has 84 native-scale and 84 vendor-scale cases. Each case ran on a native grid, with the bank crop as native and half size as working, and on the working grid.

| Arm | Cases changed from main | Result |
| --- | ---: | --- |
| Native grid, native-scale cases | 3 of 84 (3 of 72 defective, 0 of 12 shams) | All 3 improved. Defect MAE 41.52 → 35.89, 96.34 → 51.54 and 86.44 → 73.19. Authorized-area MAE 3.20 → 2.77, 2.73 → 1.47 and 2.45 → 2.08. |
| Native grid, vendor-scale cases | 2 of 84 (0 shams) | Both improved. Defect MAE 100.43 → 59.54 and 24.41 → 16.37. |
| Working grid, all 168 | 0 | Byte-identical preview and Keep. |

In every arm, zero pixels changed outside the authorized area, on protected parts or in alpha. None of the changed bank cases carried paid evidence. The paid checkpoint chain is covered by a unit test: a kept native partial repair is the checkpoint, and Keep replays it exactly.

The damage-repair rehearsal now has a native-scale mode. It upsamples each bank crop 4× as the native source and keeps the original as working. In that mode, all 84 test-split cases reach the native path, each with a 324,224-pixel native window that the old cap skipped. Of those, 60 improve against the draft, none worsen, and no sham changes. In native-scale mode under the scoped mock, no bank case dispatched a paid crop, so the wider window adds no paid dispatches on this bank. The rehearsal's paid guard admits crop-only surgical dispatch and holds the whole-layer clean plate. Without that guard, the working-scale scoped mock over the bank aborted on a whole-layer request it cannot score. It now completes all 84 cases with 16 crop-only dispatches, at most one per case and none on shams. The four of those that write outside the four-pixel truth collar, while staying inside the authorized area, are byte-identical to main run case by case.

A 1,048,576-pixel window repairs in 0.27–0.45 s on either grid, with zero writes outside the authorized area.

The effect matters for 12–16 MP photographs and wide marks. On roughly 1 MP shop images the native change does nothing, and the expected live gain from the wider window is within the live noise floor. Revisit the cap if a wider window costs visible latency after a draft, or if a fresh photograph shows a kept partial repair that reads worse than the draft.

See [surgical repair ordering](../../src/lib/automation/generalImage/layerProgramRepair.ts), [native ROI execution](../../src/lib/automation/generalImage/nativeRoiExecution.ts), and [ADR 0181](0181-paid-image-generation-default.md).
