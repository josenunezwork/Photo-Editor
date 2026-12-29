# ADR 2174 — A linked file must be the one its photo was added from

Decided 2026-12-28 by the builder of this change on the coordinator's order. The last point reverses a decision of
18 November (944c44396b); the coordinator said yes to it.

## Context

A supplier's new files, copied over the old ones under the same names, put other products under the photos of a project.
Edits went onto them and they were exported under the old names, without a word.

## Decision

- Every read of a linked file goes through `readLinkedFile` and says whose file it must be (`mustBe`). A file that is no
  longer the one the photo was added from is refused wherever it would be written to or delivered. A read that only shows
  the file says so with `'whatever-is-there'`; the option is required, so the compiler names every new caller.
- The photo's record keeps what its file held (`linkedFile`: SHA-256, size, date), also after an edit is saved. Size and date
  answer first; the bytes are read only when those leave it open. The record stays on this device.
- The app never decides what a replaced file is. The project page asks: the same product (the newer file is taken, and an
  edit's adjustments are given to it again) or another photo (it comes in as a new one, and the old photo waits for its
  own file). One Undo takes the answers back.
- A new file with the name and the pixel size of a photo in the project is offered as its replacement, as one of another
  size is. It is ticked only when the pictures look alike, in color too: by likeness alone the same picture in another color
  passes with up to 0.958 of 1. An edited photo is compared by its own file, since its edit changes its colors.

## Consequences

A photo stored before this version has the SHA-256 only, so its file is read whole once in a session before it is used. A
photo edited before this version has none, and a replaced file under it is not noticed. A file with the same size and the
same date is taken for unchanged.
