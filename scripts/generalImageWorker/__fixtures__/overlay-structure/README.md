# Pictures for the overlay removal tests

Made from the app's own sample photos (`src/ui/hub/samples`), with invented words laid on by code, so that the picture under the
words is known exactly. Each `source.png` is 1000 × 1000. `three-words/clean.png` is the same picture without the red words.
`measured-recovery/` holds the masks and the pixels from before the blue word.

Red words: `rgb(214, 72, 56)` at 72 % over the photo; those of `three-words` also have a soft shadow. Blue word: `rgb(70, 70, 220)` at 72 %.

Read by `test_measured_overlay_fixtures.py` and by `layerProgramFlow.shadowUnion.test.ts`.
