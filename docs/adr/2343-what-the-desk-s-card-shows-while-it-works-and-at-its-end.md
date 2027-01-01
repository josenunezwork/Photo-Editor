# ADR 2343 — what the desk's card shows while it works and at its end

Status: draft. The setting is off.

- **On the way** the card shows small the picture that the last stage left, marked "Not finished yet". The photo on the canvas stays as it is until the result. The host copies each of these pictures into `views` of the job and tells a row. The card fetches one only to draw it. A mask is not told.
- **The line says what is being done,** in the app's words. What a stage is called, what is looked at and what is done again are words of the writer and stand in quotation marks. Under the line run the time since the job began and the answers or the money so far. Steps are not counted: after a look more are written, so the count would grow along.
- **At the end** stands the first sentence of the note, whole, up to 18 words. A longer one is not cut, for its first half could say something else: the card says that the note stands under "More". There are also the whole note and what made the result.
- **Doubts and a refusal** always stand in full.
- **A warning belongs in a doubt,** not in a later sentence of the note, which stands behind "More". A program hands such doubts to `cg.finish` beside its note. The card says whose word it is, and its button reads "Keep Anyway". They do not send the program back.
- **What was checked stays true.** A try that was held against the wish is told as such at once, with what was found. If Claude cannot go on afterwards (the process died, the plan is used up), the card says that first and then the faults that were found, and never that nobody has checked it.
- **Pictures that were finished before a program broke off** are offered: how many, that nobody has checked them, and buttons to see or to discard them.
- **A wish by key never comes to more than its amount.** Before a question leaves, its words are held at a token for each of their bytes, since no token is smaller, with its pictures by their size and the longest answer that it may have. Reckoned by usual words, a made-up wish with very dense print had come to 1.4 percent more than its dollar. The price is that a wish which has spent most of its amount ends a question sooner.

## Words and layers

- **Words are set in the closed program box,** which only Electron can open, and the host is no Electron. So main holds the boxes and the frames go over the wire (`boxWords.ts`, `deskWords.ts`). Only the app's own programs run in them. There are as many as the Mac has room for, each opened at its first program and closed with its job.
- **A layered result lies on the photo as its layers:** groups, places, mixing, and words that stay text, all as one step of Undo. Where the lowest layer is the photo itself, only what is new of it comes, and the photo stays in sight below.
- **The layers are held against the finished picture of the program** once they are on the graphics card: at full size, and each place of 8 by 8 pixels for itself. So a price that is missing in the file counts although it is a small part of the photo. Good layers come out within one level at every pixel. Where they look otherwise, or where that could not be seen (the photo changed meanwhile, the card gave no picture), the finished picture lies there, the layered file is a file, and the card says so. A file without a finished picture is a file. Where they look alike, the flat picture beside them is no file of its own any more. A finished picture that was saved as JPEG hardly ever passes.
- **See-through layers are mixed as in Photoshop, to their thinnest edge.** The opening of a file keeps the app's own mixing where little more than the edges are see-through; around large letters that was up to 40 levels lighter than the program saw.
- **The card names the way to the layered file,** Export Layered File in the File menu. That file was read back with psd-tools: its layers, groups and mixing are there, and its words are text.
- **Words are put where their picture shows them.** A file names the middle of a line by its ink and the app by the width of its letters. At 228 pixels the line jumped by 2 pixels when a letter was changed, and now by less than one.
- A file with masks, adjustments or smart objects is a file, as before.

## A result of 50 megapixels

- What is new in a wholly new picture was found with numbers of 64 bits for all of it at once: 3.3 GB. Now it is done in strips.
- A Mac keeps large blocks that a process let go as the process's own. After ten checks they came to several GB that nobody used, and they counted against the limit of 6 GB. Where the largest photo or layered page that was handed in has more than 36 megapixels, its Python gives them back at once (`MallocLargeCache=0`); this is chosen from the heads of the files before Python starts.
- It costs time, so usual photos go without it. Measured by turns, reckoning and measuring together, against the Python before this change:

| Photo | Processor time without giving back | With it | Most memory before | Without | With |
| --- | --- | --- | --- | --- | --- |
| 2 MP | -1.3 % | +145 % | 0.5 GB | 0.4 GB | 0.3 GB |
| 12 MP | -1.4 % | +92 % | 2.5 GB | 1.7 GB | 1.2 GB |
| 24 MP | -1.7 % | +60 % | 4.7 GB | 3.2 GB | 2.0 GB |
| 48 MP | -1.3 % | +41 % | 9.2 GB | 6.2 GB | 3.7 GB |
