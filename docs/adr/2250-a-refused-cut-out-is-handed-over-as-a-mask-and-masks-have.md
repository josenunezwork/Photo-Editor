# ADR 2250 — A refused cut-out is handed over as a mask, and masks have tools of their own

Decided by the lane `maskkit` for the owner's line of work "the model works as a good person at the desk does". Status: draft; the number comes at landing.

**What was.** A cut-out that a look found faulty was thrown away, and its writer heard only words. It then drew an outline of the whole thing by eye, which was worse in nearly every case.

**What is now.**
- `cutOut(photo, words, box, {rough: true})` gives what the finder found as a mask, also when the cut was refused, and `mask.wrong` says where it is wrong, in the photo's own pixels. It never asks the image model and never pays.
- The refusal itself names this way, and says the worst places in the pixels of the small picture that its writer reads places in. That small picture goes back to the writer once more with the outline of the refused cut on it.
- `maskOf` and its tools (largest piece, without thin bits, holes, grow, shrink, soften, join, take away, only inside, by color, flood, stroke, pull to the edge) work on pixels in the box; `cut` makes a thing again, with the old ground's color taken out of its rim.

**What stays as it was.** A plain `cutOut` still refuses. A mask that came from a refused cut leaves a doubt on its step, so the person is told beside the result, whatever the program's answer says. Such a result is held back altogether while a look still finds a part that was not reached, and on a new ground also while it faults the edge, as with an outline by eye (`neverOut.ts`). A mask is no picture: `savePicture` and the rest refuse it.

**What is sent.** To the model that writes the program goes one more small copy (640 pixels) of a photo it was given already, with a line drawn on it, and only after a refused cut. Nobody new receives anything, and nothing goes where the person keeps their pictures back.
