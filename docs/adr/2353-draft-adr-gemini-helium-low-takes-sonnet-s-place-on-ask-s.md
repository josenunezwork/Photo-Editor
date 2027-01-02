# ADR 2353 — Draft ADR — Gemini Helium (low) takes Sonnet’s place on Ask’s ladder

Decided by the owner, 1 January 2027 ("helium replaces sonnet on ladder"). Amends [ADR 2308](2308-a-wish-by-a-python-program-may-climb-a-ladder-of-models-the.md).

**What may now happen.**
- On `npm run ask -- python --ladder`, the steps are `haiku`, `helium`, `opus`. Sonnet is no longer a step of the ladder; everywhere outside `--ladder` (such as `npm run ask -- python` without `--ladder` and the Mac app's Python desk), Sonnet stays what it is.
- `--start` and `--looker` take `helium`; passing `sonnet` there fails with a plain sentence saying Helium took its place.
- Helium is called directly over Google's Generative Language API (`generativelanguage.googleapis.com/v1/models/gemini-helium:generateContent`) with the person's own Google API key (`GEMINI_API_KEY` or `GOOGLE_API_KEY`), with `thinkingLevel: "LOW"` and no tools of any kind. The model name comes from one constant (`GEMINI_HELIUM_MODEL`).
- Before the one yes, the confirmation sentence names Google as a receiver (when Helium can be asked) and states what goes there, alongside Claude.
- Haiku and Helium share one `WishPurse` with the same hard ceiling (`--most`) for all steps together. A model whose price is unknown is refused; missing usage never counts as zero.
- Without a Google key, `--ladder` (when neither `--start helium` nor `--looker helium` is named) runs `haiku` then `opus`, defaults the looker to `haiku`, omits Google as a receiver, and states once plainly that Helium was left out and no other model takes its place.
- `ladderTable.ts` continues to read older `ladder.json` records that have a `sonnet` step, and sums cents and token counts.

**What still may not happen.**
- Helium is never asked through the `agy` CLI (its tools cannot be switched off).
- No Google key is ever printed, logged, passed on a command line, written to a file, or sent in what any model sees.
- No model silently replaces another whose way is missing or lost.
- Nothing is sent to Google or Claude before the person's yes.
