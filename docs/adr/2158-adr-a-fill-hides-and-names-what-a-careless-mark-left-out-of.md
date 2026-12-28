# ADR 2158 — ADR — A fill hides, and names, what a careless mark left out of the thing

Date: 2026-12-27

Status: Draft

## Context

A quick mark around a cup often leaves out the handle; around a shoe, the sole. Both fills look at the photo beside the
mark, see that piece, and go on with it into the hole, so part of the thing grows back. Judging the finished place alone
was tried first and dropped: the object finder named something in 5 to 22 of 47 places that were clean.

## Decision

- Content-Aware Fill asks the object finder, on the photo **before** the fill, for the thing at up to five places in the
  mark. Where the answers agree and reach a little way out of the mark, that piece is the rest of the thing. It is hidden
  from the fill. It is never changed on its own.
- The finder looks while the first fill runs. Only where it finds a rest is the place filled anew. Where it finds none,
  the fill gets the same input as before.
- A mark on a sticker or a stain is left alone: there the thing goes on across most of the mark's outline.
- It runs only where the finder is already on the device. Nothing is downloaded, asked for or sent.
- The notice then says that a piece is still there. **Remove It Too** selects it and fills once more: two History steps.
- **Check Last Removal** (`editor.edit.check-last-removal`) tells a program the same. It answers for the newest History
  step only, and with one of a closed list: nothing was taken out, nobody could look, nothing is left, or a piece is
  left. In the last case the piece is selected, as one step, and its box is in the answer. The command may not fill,
  erase, download or send anything, so a program decides on the next fill itself.

## Consequences

- A fill takes longer where a rest is found, and the first fill after a pause waits for the finder to start.
- The area fill in Ask and Move a Thing get the better fill without a notice.
- "Nothing is left" speaks of the thing in the mark. It does not say that the filled place looks right.
