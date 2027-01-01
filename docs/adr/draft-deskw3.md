# ADR draft: what the desk's card shows while it works and at its end

Status: draft. The setting is off.

- **On the way** the card shows small the picture that the last stage left, marked "Not finished yet". The photo on the canvas stays as it is until the result. The host copies each of these pictures into `views` of the job and tells a row. The card fetches one only to draw it. A mask is not told.
- **The line says what is being done,** in the app's words. What a stage is called, what is looked at and what is done again are words of the writer and stand in quotation marks. Under the line run the time since the job began and the answers or the money so far. Steps are not counted: after a look more are written, so the count would grow along.
- **At the end** stands the first sentence of the note, whole, up to 18 words. A longer one is not cut, for its first half could say something else: the card says that the note stands under "More". There are also the whole note and what made the result.
- **Doubts and a refusal** always stand in full.
- **A warning belongs in a doubt,** not in a later sentence of the note, which stands behind "More". A program hands such doubts to `cg.finish` beside its note. The card says whose word it is, and its button reads "Keep Anyway". They do not send the program back.
- **What was checked stays true.** A try that was held against the wish is told as such at once, with what was found. If Claude cannot go on afterwards (the process died, the plan is used up), the card says that first and then the faults that were found, and never that nobody has checked it.
- **Pictures that were finished before a program broke off** are offered: how many, that nobody has checked them, and buttons to see or to discard them.
- **One question by key is allowed a little less than the limit** of a wish: 94 percent of it. The size of an answer is reckoned from its letters before it is sent, and the largest question of a sweep came to 5 percent more than reckoned.

## Words and layers

- **Words are set in the closed program box,** which only Electron can open, and the host is no Electron. So main holds the boxes and the frames go over the wire (`boxWords.ts`, `deskWords.ts`). Only the app's own programs run in them. There are as many as the Mac has room for, each opened at its first program and closed with its job.
- **A layered result lies on the photo as its layers:** groups, places, mixing, and words that stay text, all as one step of Undo. Where the lowest layer is the photo itself, only what is new of it comes, and the photo stays in sight below.
- **The layers are held against the finished picture of the program** once they are on the graphics card. Where the app shows them otherwise, that picture lies there as before and the layered file is a file. Where they look alike, the flat picture beside them is no file of its own any more.
- **Words are put where their picture shows them.** A file names the middle of a line by its ink and the app by the width of its letters. At 228 pixels the line jumped by 2 pixels when a letter was changed, and now by less than one.
- A file with masks, adjustments or smart objects is a file, as before.

## A result of 50 megapixels

- What is new in a wholly new picture was found with numbers of 64 bits for all of it at once: 3.3 GB. Now it is done in strips.
- A Mac keeps large blocks that a process let go as the process's own. After ten checks they came to several GB that nobody used, and they counted against the limit of 6 GB. The desk's Python now gives them back at once (`MallocLargeCache=0`). Measuring a wholly new picture of 50 megapixels takes 2.3 GB at its most instead of 7.0, one on a new ground 3.3 instead of 5.9. Plain arithmetic on large pictures takes up to twice as long for it: some tenths of a second in a program at 24 megapixels, which as a whole ran no slower.
