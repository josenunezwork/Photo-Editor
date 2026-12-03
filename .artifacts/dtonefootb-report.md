READY (implementation 3640a92b7; receipts in the commit that adds this file)

Built by Claude Opus 5.5 (Codex out of weekly quota). It continues the Codex lane's work in this worktree. That lane stopped BLOCKED at 216406192 because the photo gate failed.

# Pre-mortem

1. **Photos that already work change.** Cannot happen: only components whose trace is multi-support take the new branch. Controls stay byte-identical. Proof: the frozen-field tests (flush, diagonal, pedestal) and the photo gate's identical hashes on 65-18, mailbox-05, mailbox-15 and Smirnoff on every route.
2. **Passes offline, fails live.** The changed code is on-device and deterministic: Ask's creative-partner floor shadow, `frameSubjectOnBackground`/`replaceSubjectBackground` with `shadow:'rebuild'`, and saved Looks with `shadow:'add'`. Nothing in `scripts/generalImageWorker` or `src/automationRuntime/generalImage` calls it (checked with `git grep`). The photo gate calls the shipped functions directly.
3. **A guard fires on ordinary inputs.** The activation counters are 0 on all four controls and 1 on all four legged photos, on the source mask, the rebuilt field and the framed silhouette.
4. **Product pixels get written.** 0 writes on alpha==255 pixels in all 30 route/photo comparisons. Thin protected neighbours are covered at scale 1 and 2 (existing tests).
5. **Ideas bundled.** Four corrections went in together, but each has its own failing-first test (below). Ablating the spread value alone moved framed coverage from about 75% to 81–83% and changed nothing else in the gate.
6. **A predicted number used as a bar.** Every bar compares against main on identical inputs.
7. **The model step fails for an unrelated reason.** No model is involved.
8. **Too noisy to read.** The measures are deterministic pixel counts. No rubric was used.
9. **Latency or size limits bite.** No model calls were added and the worker is unchanged. The Look adds one component-labelling pass over the placed raster; I did not time it.
10. **Report lost.** The verdict is on the first line and the numeric receipt is committed.
11. **Held-out data touched.** Photos were opened by exact path through `safeToneDevPath`. No fixture root was walked by my scripts. Disclosure: I ran the whole `methodLocalRunner.test.ts` once. Its existing cases call `readdir` on the named development folders `smb/lockers` and `smb/lockers-1000`, not the smb root or any held-out folder. No names were printed and nothing from them shaped the code or the numbers.
12. **A guard that never runs the changed code.** Every new test asserts `multiSupportComponents === 1`, or fails on the old code for a reason that only the multi-support branch explains. The photo gate records `executed=1` on each legged photo.

What actually happened: on the inherited implementation, 1 (a detached part's shadow was lost) and 12 (gap guard was too loose at the foot edges) had already occurred. Both are fixed here.

# What changed

**Implementation commit 3640a92b7. Failing-first tests: fe740e65f.** Built on the Codex commits 5c8df2a8f (tests) and 216406192 (implementation), then merged with origin/main (f2a1e539d).

- `src/lib/selection/groundedContactShadow.ts`:
  - A raised span counts as bridge evidence only when it stands between two kept supports, so a dropped notch beside a single base does not activate.
  - New `supportReachLimits`: a foot's shadow spreads at most 35% of the gap toward its neighbour, so shadows of adjacent feet never meet, however close the feet stand.
- `src/lib/selection/subjectBackgroundFill.ts` (`buildRebuiltShadowField`, multi-support branch):
  - Beside a foot, the shadow lies at the foot's lowest contact row instead of following the sloped edge column up its side.
  - Sideways reach is capped by the gap share.
  - A silhouette's feet add up in a local buffer, then combine with other components by maximum, as single-support shadows already do. A detached part keeps exactly its own field.
  - The horizontal spread is the card's "same soft value" (σ = soft), not the plan's 0.85·soft.
- `src/lib/automation/generalImage/methodLocalRunner.ts` (`synthesizeLocalContactShadow`, split out a `castLocalContactShadow` helper):
  - Every part not standing on separate feet keeps main's 4% contact scan with main's parameters. Byte-identical when nothing activates.
  - Multi-support feet are cast in a second pass, with the floor at the foot's lowest row and gap-capped reach. The two passes combine by maximum.
  - The four-corner source-mask guard is kept.
- `src/lib/automation/generalImage/methodLocalCatalog.ts`: implementation digest settled to `1dd685ad…4afb`. The earlier lane digest `23f02dfd…` never landed. Main's `1f7a2fe…` stays in the requires-fresh-qualification cases.

# Failing-first

All five new tests fail on the inherited implementation 216406192 and pass now:

| Test | On 216406192 |
| --- | --- |
| Bridge must stand between kept supports | activation 1, expected 0 |
| Floor midway between close feet stays clear | 1.05e-4, expected 0 |
| Shadow beside a rounded foot stays on the floor | 768 raised pixels, expected 0 |
| A detached part keeps its own rebuilt field | 0.1502 vs 0.1424: summed instead of max |
| Look keeps the shadow of a detached part resting between the feet | 0, expected >0 |

# $0 photo gate (exact named photos, shipped scene-model product matte, frozen main copies as baseline)

| Photo | Activation (src / field / framed) | Coverage vs main: Ask / replace / frame / Look | Gap px | Centre px | Product writes |
| --- | --- | --- | --- | --- | --- |
| 01-61362GY | 1 / 1 / 1 | 99.0 / 99.8 / 82.9 / 127.0% | 0 | 0 | 0 |
| 02-62362TN | 1 / 1 / 1 | 97.7 / 98.3 / 81.6 / 125.7% | 0 | 0 | 0 |
| 03-63362BL | 1 / 1 / 1 | 97.7 / 98.3 / 81.7 / 125.7% | 0 | 0 | 0 |
| 92-vented (legged) | 1 / 1 / 1 | 93.0 / 93.7 / 81.1 / 85.3% | 0 | 0 | 0 |

- **Front-foot contact:** every labelled front foot has contact on all four routes, on all four legged photos.
- **65-18 and Smirnoff:** 0 activation. Ask, replace, frame and Look output, plus the Look shadow layer, are byte-identical to main.
- **mailbox-05 and mailbox-15:** 0 activation; Ask, replace and frame are byte-identical. The Look refuses on both main and lane (`edge-text-or-marks`). Their framed silhouette has 0 multi-support components, so the Look runs the unchanged legacy scan.
- **Checker:** passed, 0 failures.
- **Bar definitions:** gap px are changed pixels in the labelled x-gaps above min(adjacent floors)−4. Centre px are changed pixels within 10 px of each gap's midpoint at floor level.
- **Thin margin:** framed coverage clears the 80% bar by only 1–3 points.
- **Image size:** the legged photos are 1000×1000. There is no 12 MP legged qualification.
- **Visual check:** I looked at 1:1 frame-route crops of 01, 02, 92 and 65-18. Main draws one blob low and left of the front legs. The lane draws a soft shadow under each leg and leaves the floor between legs clear. The per-leg shadows are faint. This was a look at the images, not an editor Keep/Undo browser session.
- **Where the files are:** crops and the gate scripts are in `~/.gimpshop-tools/paid-receipts/dtonefootb/`. The numbers are in `.artifacts/dtonefootb-gate.json`.

# Checks

- **Touched tests:** `groundedContactShadow.test.ts` (8), `subjectBackgroundFill.test.ts` (22) and `methodLocalCatalog.test.ts` (10): 40 passed. `methodLocalRunner.test.ts`: 64 passed, 1 todo.
- **Static checks:** `npm run typecheck`, `npm run typecheck:scripts` and `npm run comments:check` exit 0.
- **Packing:** not run, because the worker did not change.
- **Live check: skipped, $0 spent.** No live engine path reaches these functions. The Ask floor shadow is on-device and deterministic, and is proven through the exact function calls above.

# Decisions (for the integrator to record)

1. **Horizontal spread.** The per-foot field uses σ = soft, the card's "same soft value", instead of the plan's 0.85·soft. That is what lifts framed coverage over 80%; at 0.85·soft it sat at about 75%.
2. **Two new grounding rules.** A foot's shadow is capped at 35% of the gap toward its neighbour, and beside a foot it lies at the foot's lowest contact row. Together they make the zero-gap rule hold by construction rather than by coincidence.
3. **Activation tightened.** The card's bridge evidence now counts only when the raised span lies between two kept supports.
4. **Feathered edges.** Darkening partly covered (alpha < 1) edge pixels under a newly grounded foot is not treated as damage. It is the same (1−alpha)-weighted treatment main already gives its deepest foot, and the card's bar is alpha==255.
5. **Saved Looks.** Saved Looks with `shadow:'add'` on legged silhouettes change output, so they need fresh qualification (digest bump).

# Not done or not verified

- **Integrator only:** `npm run pins` (editor-source pins `subjectBackgroundFill.ts` and `methodLocalRunner.ts`; the new `groundedContactShadow.ts` may need one), lint, build, `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts`.
- **Middle feet:** the card's global-maxima rule still rejects a genuinely lower middle foot in a frontal view. Follow-up.
- **Logo/badge component shadow:** follow-up, per the card.
- **Not measured:** no 12 MP legged photo, no held-out photos, no latency or peak-memory measurement.
- **Historical file:** `.artifacts/dtonefoot-preflight.md` is the superseded dtonefoot preflight. Its BLOCKED verdict about 92-vented was overruled by the orchestrator's correction.
