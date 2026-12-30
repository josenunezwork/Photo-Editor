# ADR 2224 — Ask keeps its word: one yes for what the card names, and nothing made is lost

Status: proposed, off (only in the Mac app started with `--program-box`). Lane roadfix, 29 December 2026. Builds on `draft-askroad.md`.

**What a person gets.** The card before a payment names every photo, every sentence and who gets them, and the yes counts for that card alone. Stop, Escape, Back, a closed photo, a crash or a full disk cost no finished file and no paid picture. Who marked a part of the photo gets only that part changed.

**Why.** Twelve readers found 186 points in the joined road. Most came from a few causes: a yes that was remembered longer than what it was given for, results that lived only in the step that made them, and a judge that said "Done" when nobody had looked.

**Decided**
1. **One gate for all that is paid** (`askRoad/passes.ts`, `gateFor`). The steps of a round wait until each has come to the gate or to its end; then one card names them all. The next round has its own card. There is always somebody to ask: without one nothing is paid. A lost reply is asked again only after a yes of its own.
2. **A card names origins, not steps.** A picture that a program put together, and a drawing made from a drawing, name every file that something of it may come from.
3. **Words out of a file do not leave,** also when a program takes them apart into single signs.
4. **The limit is one for the whole wish,** with all its sentences: 6 pictures and 50 cents. Each picture is counted as 10 cents until its price is known. What never left costs nothing.
5. **What stands is known at every moment** (`onStands`). Whoever stops gets it, with the words that nobody has looked at it yet. When its photo closes, it goes on as a file, and the next bar offers it. The app asks before it is closed over such files.
6. **Saving can be finished later.** Each file is noted as saved by itself, so a second press saves only the rest.
7. **No look, no "Done".** A look that got no answer is told as such and not asked twice; a fault once found is kept. A photo that came back unchanged, smaller, or lighter or darker as a whole is found by measuring.
8. **A marked part is a border, not a hint.** The app itself puts everything outside of it back.
9. **Both windows use one runner** (`program-box-lazy/programOver.ts`).

**Turned down.** Guards at each place where something could be lost or sent: the gate and `onStands` make those places impossible. Putting a new layer below the person's own text: the model would have to be told, and that cannot be judged without paid runs.

**Sent.** Nothing new. The place of the marked part goes to the writer in words.

**Open.** Google's image model takes no limit for a single picture. By its price list one could cost about 54 cents when it thinks as long as it may; the most ever seen is a third of the 10 cents counted. So the card says that no picture is *begun* that takes the wish past 50 cents, and promises no more.
