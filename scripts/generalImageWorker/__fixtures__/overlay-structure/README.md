# Mailbox overlay preservation

The PNGs are lossless copies of the 1000 × 1000 working rasters in the engine evaluation reports. For each case, `source.png` and `openai-first.png` are from the first repetition of the OpenAI Sunburst run (engbench16), using the exact saved first candidate. `gemini-pass.png` is the delivered result from the first repetition of the Gemini run (engbench14), which passed all four judge criteria. The two reports used the same source pixels.

The structural check compares paired native-scale edges outside the source-derived strokes and associated shadow. The test covers the three observed failures and three observed passes without invoking either provider.
