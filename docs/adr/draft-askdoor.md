# A model the person has connected may write a program for a wish

Status: draft, behind the switch of draft-codebox.md (`--program-box`), which is off. Decided by lane askdoor on 29 December 2026,
on the owner's order that Ask should reach for code where it has no command.

## What may now happen
- Ask goes this way with a wish: a command it knows; what its own records can answer; a thing it can find on the photo; then a
  program; then a question. Where Ask did nothing, or leaves the work to a tool by hand, one button offers a program.
- The button opens Layer ▸ Ask About Files… with the words in it. It sends nothing. The window names the model and what it gets:
  the words, the names of the layers or files, the words inside Photoshop layers, the first 60 lines of a list and cells further
  down that are unlike the others, the places and colors of the things on a photo that is the only picture, and one small
  picture (640 pixels, or a sheet of at most forty small ones, Photoshop files too), which can be left out. "Show All That Is
  Sent" shows the whole text, letter for letter.
- Send and Try is the consent: for this wish, this photo or these files, this model, and at most four answers (six where the
  writer sees its result). It uses the
  person's own command line account or a model on this Mac, through the one door that was there (`desktopCliProviderTurn.ts`).
- The program runs in the closed box. If it fails or only looked, the model gets its own program, the sentence of the command that
  stopped, what the program printed, and small pictures of what it saved, at most twice. The card says so before the first press.
  Without the small picture no picture goes back either.
- Model, thinking and the look at the result are one row in `src/lib/automation/program/writerGears.ts` (lane askone): Sonnet,
  little thinking, no look. With the look, the card says that what comes out goes back.
- Claude's command is started with one sentence of ours in place of its own instructions, and without the person's settings.
  Before, it sent the person's own notes (`CLAUDE.md`) along with every wish, and nothing said so. It still adds the e-mail
  address of the account and which system the Mac runs; no switch of it takes that out, so the card says it.
- A program may ask the person one question instead. The answer is sent only with the next press.
- Also without the look, our own code compares each result with what was given (`kit/signs.ts`, lane askskills). Only when it finds a
  sign, such as words nobody can see or an emptied file, the result goes back once, with small pictures, and the card says so.
- What a program prints can hold the size, the day of taking and the kind of a file (`fileFacts`); never place, owner or camera.
- With more than forty photos (ten, before the lanes were joined: a writer that sees three cannot sort by what is seen), the first three are done and shown; the rest wait for Do All. The rest needs no model.
- A program that worked can be kept as a button. It stays in this app's own storage on this Mac (`gimpshop:program-buttons-v1`,
  at most 40), runs again without a model, and goes with everything else when stored data is erased.

## What still may not happen
- Without the switch, or without a connected model, Ask is as it was. A key for a paid service is not used for programs.
- Nothing is sent when a window opens, when files are chosen, or when a button runs. A wish to undress a person gets no button.
- A program changes no file and no photo by itself: new layers are a draft with Keep and one Undo, everything else is saved as a
  new file on a press.
- An answer without a program in it is never run.
- A draft never lands on another photo: it ends when its photo changes. Run Again uses the same program there and sends nothing.

## Limits, and why
- **The web has no box**, so it has no such button (draft-codebox.md). The web keeps Ask as it is.
- **The Mac app** hands new layers back, not a new canvas size: a wider photo comes as a new file. Changed words in a Photoshop
  file are not drawn again; the app says so with the file.
- `widen` lets even ground go on with its light and grain. An edge that a thing reaches is refused, never guessed.
