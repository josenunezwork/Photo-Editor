# ADR 2281 — A layered file can be made from nothing, and its words stay words

Decided by the lead, 31 December 2026: what `words(…)` gives becomes a text layer when it is laid into a page. Built by the lane for layered files.
For programs in the closed box, under both fronts.

**What may now happen.**
- A program makes a layered file with no file to start from: photos, cut-out things, shadows, shapes and words, each a layer.
- Words that a program lays into a file stay text there, with font, size and color (`kit/textLayer.ts`). So a list can fill them later, and a person can
  change them in Photoshop. The finished picture has the same pixels as before.
- A layered file is a list too: `await layers('sheet.psd').all` are its layers, each a picture and a line of its own.

**What stays words, and what does not.**
- A layer that was only a picture of words stays a picture. A column of a list cannot fill it, and the command line says so and makes nothing.
- Words that were painted on a photo or bent along a circle are a picture.

**What still may not happen.**
- A file that a program only opens and saves may not change. An unchanged layer keeps its bytes.
- An old finished picture inside the file is not given again as the new one.
- What its photo cuts off at the bottom gets no shadow on a floor.

**What was measured.** Of 20 files saved by Photoshop, 20 now come back to the byte through a line that changes nothing; before, none did. Drawn by our
own code, 20 are within 2 of 255 of the picture that Photoshop had stored. For a file made from nothing, our reader, the picture stored in it and the
Mac's own viewer agree to the pixel.

**Not proven.** Nothing was opened in Photoshop. Long titles in a square size come out small.
