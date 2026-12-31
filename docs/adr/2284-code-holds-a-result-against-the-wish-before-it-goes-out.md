# ADR 2284 — Code holds a result against the wish before it goes out

Decided by the lead after the first measure of 84 wishes on sample photos, 31 December 2026. It works on the short road, at the desk, for sets and on
the command line, under both fronts. In the app only behind **New Ask**, which is off by default.

**Why.** 20 of 84 results were wrong and called done. For some of them no model is needed to see it.

**What code now asks** (four files in `askRoad/`).
1. Does the picture have the shape or the size that the wish names in numbers? (`shapeAsked.ts`)
2. Was a picture drawn and never saved, though the program says that it is done? (`neverSaved.ts`)
3. Did each photo get its picture, where the wish is about all of them? (`fewerThanAsked.ts`)
4. Were words of the wish that only say where or how written on the picture? (`wishWritten.ts`)

**What may now happen.**
- The writer hears what is plainly not as asked and may mend it. Where it stays so, the person is told.
- Whoever looks at the result is told what code found, so that nobody asks for the words that were just taken out.
- A photo may stay as it was where the program says so, names it, and has changed another one.

**What still may not happen.**
- Code does not guess. A format that the wish names in words, or as one of two, is left alone.
- These checks do not call a result right. They name four faults and nothing else.
- They do not throw a result away.

**What was measured.** Replayed with no model over 157 saved runs: they catch 5 of the 20 wrong results of the sample measure and hold back no usable
one. They catch none of the 8 wrong ones among wishes on shop photos. In 12 live turns with the small model the shape and the missing save were mended,
and the words that were written along in one of two rounds.

**Not proven.** The check of the shape rests on one wish of that measure. "Stays as it was" is read from words in English, German and Spanish, and a
little French.
