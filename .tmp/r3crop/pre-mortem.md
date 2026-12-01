# Selective hero crop pre-mortem

I recorded the design checks in the session before writing the failing wire test. The points below identify the evidence used for each risk.

| Risk | Design and evidence |
|---|---|
| 1. Existing removal or framing changes | The planner must explicitly return the new crop kind. Replay the same 52 saved removal cases against main, and compare the E15 saved-look and RoleProgram PNG digests with their pins. |
| 2. Offline checks miss a wire or live step | S28 recorded `planner-unsupported`. Its saved source PNG goes through the new crop wire and retained renderer. The worker contract test exercises proposal packing and admission. The browser uses the real app and worker service with a local fixture planner. |
| 3. Refusal disables ordinary crops | Fifteen development plans run with their selected policy and a second geometry check with refusal. Count pads and refusals, and explain any refusal that affects a feasible crop. |
| 4. Product, neighbouring detail, or native pixels change | Geometry tests use fractional bounds and a source edge. The pixel test places a touching same-colour neighbour, verifies zero changed input bytes, checks retained output byte-for-byte and projects the neighbour permission. The CanvasHost test compares the exact native slice and restores the document in one Undo. |
| 5. A bundle of ideas confounds the result | The only new operation is selective crop. Verify the requested size, product containment, padding decision and publication independently. |
| 6. A predicted gain becomes a gate | Compare old outputs with main or recorded PNG digests. New crop checks use the stated pixel and geometry contract. |
| 7. The model judge measures an unrelated failure | Local arithmetic and byte comparisons judge the crop. The browser planner and review are fixtures. |
| 8. Noise obscures the result | No live model score or judge is used. Record render times as observations. |
| 9. Preview latency or packing limits regress | Crop invokes the existing Plan turn and zero worker pixel programs. Check the compact schema and worker packing, and time the local preview and native Keep. |
| 10. Evidence gets lost | Commit the code and receipts and link the native outputs and preview captures. |
| 11. Held-out data leaks in | Enumerate the three named development folders and the saved S28 source. The scripts reject held-out names and resolved symlink destinations. |
| 12. A green test never reaches crop | Count the calls that admit the crop wire, produce the crop frame, and replay native pixels. Report the 52 removal rows separately because those plans contain no crop. |
| 13. Scope exceeds the lane | Implement one primitive. Perspective, shadow synthesis and matching a reference look remain separate items. |
