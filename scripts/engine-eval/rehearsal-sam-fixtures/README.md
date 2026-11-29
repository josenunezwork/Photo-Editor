# SAM 3.1 responses for the removal rehearsal

These compressed worker responses come from the 52 planted development cases.
The first capture used main's grounding at `934f3be4473f10a2ca8ff84e7a6a60bb97a8bb29`.
The captures on `f4f655971ff9624cf82421ed46b5f004b0ebe0a8` and
`9074afb2c23ee65bfe9bef5634f33487ea3629ba` added responses for the prompts those
revisions issue. The capture on `11f847560` adds the visual-noun, scoped-crop and
sub-box requests used by mark grounding. All use the fixed local SAM 3.1 Multiplex worker on Apple MPS.
The fixtures contain masks and response metadata. Source photos are prepared
separately from the development photo root.

Each record binds the SAM protocol, input RGBA digest, input dimensions, and
exact text or geometric prompt to its response. The live worker adapter reads
each response and applies its own score and mask cleanup. A saved no-match
response replays as a no-match. A missing prompt or changed pixel digest stops
the run. Request IDs and timings are normalized for storage.

## Replay and regenerate

Run these commands from the rehearsal checkout with the development photos
and the pinned local Python dependencies available. For a branch comparison,
run the same rehearsal scripts with each revision's engine and worker sources.
Use the same prepared inputs, fixture directory, and already-installed Docker
image for all arms. Give each arm a separate output directory.

```sh
slot="$HOME/.gimpshop-tools/scheduler/slot"
"$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/rehearseStructuredRemoval.ts \
  --out .tmp/rehearsal-real --photo-root "$DEV_PHOTOS" --docker-image "$LOCAL_WORKER_IMAGE"
```

Use `--measure-masks` in place of `--docker-image "$LOCAL_WORKER_IMAGE"` for
mask measurements without removal scoring. Use `--prepared` in place of
`--photo-root "$DEV_PHOTOS"` to reuse the five inputs per case already in
`--out`. Use `--simulate-sam` with the solver to replay the former mixed
classical/eroded setup.

To regenerate, set `SAM_ROOT` to the local installation described in
[Local SAM Selection and Image Tasks](../../../docs/SAM_LOCAL_SETUP.md). Start
with an empty fixture directory on main, then capture from each branch whose
grounding needs extra prompts. A capture adds only missing requests.

```sh
"$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/rehearseStructuredRemoval.ts \
  --capture-masks --out .tmp/rehearsal-real --prepared --sam-fixtures .tmp/new-sam-fixtures \
  --sam31-python "$SAM_ROOT/.venv/bin/python" \
  --sam31-checkpoint "$SAM_ROOT/weights/sam3.1_multiplex.pt" \
  --sam31-code-root "$SAM_ROOT/muggled_sam"
```

## Reading the metrics

`sam-metrics.json` lists the worker adapter's candidates for each query.
`sam-summary.txt` pools pixel counts per group, using the union of the
returned candidates. Use each `find` case's `selectedSam` field to compare the
mask actually admitted by grounding, since the returned candidates can include
unrelated detections. A route that uses classical grounding gets a separate
SAM box probe for measurement and keeps its original grounding at replay. Ink and
companion support come from the planted alpha before JPEG re-encoding, with
alpha greater than 4. Companion support excludes ink. The union and eroded masks
use alpha at least 128. The erosion column evaluates the old operation on all
52 cases so it can be compared group by group. The previous rehearsal actually
injected it on 15 cases.

Ghost and delivery scores use the same fixed queries, seeds, local solver
competition, and native replay as the earlier rehearsal. For revisions that
lack the native write observer, the exterior audit uses the possible write
footprint and coverage metrics use the projected preview mask. Later
revisions can report the exact admitted native mask.
