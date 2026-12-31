# ADR 2253 — Draft: Ask pays for its page once, and for no question whose answer is known

- Status: proposed, lane quickask, 30 December 2026. The new Ask stays off.

## What was measured
Per call, on saved runs of the road with Sonnet as the writer (lane unasked, 144 wishes of one step) and on 12 open requests:
- The writer is two thirds of the price. Two thirds of what it reads are our own page of commands. The app sent it behind the
  pictures, in one piece with the wish, so the `claude` command kept it for nobody and it was paid in full, at a quarter more, each time.
- 116 of 336 questions to the writer came because its program had made the picture and ended without `answer`, mostly to look at it
  first. In about half of those the next program did the very same and only added the sentence.
- Where a mend was tried at an edge, the large model was asked in both orders at once, though most mends fall at the first.

## Decided
1. **The page goes first, as the system text** (`pageAndTask`, `howToAsk`). It is the same for every wish of its kind, so it is read again for
   a tenth. After a mistake the page stays the same, and the commands it left out come beside the mistake. The bridge holds `system` and
   `prompt` together to what the prompt alone could have before. What is sent is the same text as before, and the card shows it.
2. **DONE and a sentence.** A writer whose program only lacks `answer` still looks at what it made. When it is right it says so in one
   sentence; the program runs once more with that sentence, and what the photo tools made is remembered. Not offered where the program
   made more than it was given: then some of it is for its own look, and only the writer can say which.
3. **The second order of an A/B look only when the first liked the mend.** Both had to like it before, so no decision changes.
4. **All refused steps at once.** A program stops at its first refused step; its writer now hears of the others that were refused with it.
5. **A box that broke down runs the program once more** before its writer is asked for another one.
6. **Side by side:** which thing a cut holds, and whether it is whole. The second answer counts only for the outline it was asked about; when
   filling a solid thing changes that, it is asked again. As many questions at once as the engine says it takes, instead of four.

No look was dropped, and no model was changed for a smaller one.

## Turned down
- Telling the writer to end with `answer` at once, without its own look. In 76 of 163 such programs the next one did something else, so that look may cure faults.
- A smaller model as the writer or for the last decision: nobody has shown that it is as good.
