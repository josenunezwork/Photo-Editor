# ADR 2198 — A model the person has connected may write a program for a wish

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
- What a program prints can hold the size and the kind of a file (`fileFacts`); never place, day of taking, owner or camera (2301-what-lies-in-a-file-beside-its-picture-stays-on-the-mac-when.md).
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

## Amendment: the Ask panel's box leads to the new Ask
Decided by lane askdoor on 29 December 2026, on the owner's word "on by default if good". Only with New Ask on in the Mac app
(draft-askswitch.md) and with a connected account that can do the work. Otherwise nothing of this runs.

**The rule** (`src/lib/automation/askFace/whichAsk.ts`; what is there is read in `host/useNewAskDoor.ts`, no model is asked):
- First the panel reads what only it understands: undo, keep, export, a question about its own work, a set this Mac makes itself.
- (Since 31 December 2026 it keeps everything that this Mac does whole: ADR 2213. Until then:) It also keeps what this Mac does at once, where nothing is sent or paid (light, color, crop, cutout, a shadow), but only when the
  whole sentence is one such change with nothing left over (lane doorrule, 30 December): no part
  named, no condition, no second wish, no measure it cannot keep. A word that reader does not know counts as left over. It keeps words
  about an edit it made before, too, a layer by its name, and a selection; a mark painted or
  an image added in the panel; an answer to its own question, draft, set or running work; its own buttons; and words that name the
  image engine or a command of the app.
- Everything else goes to the bar of the new Ask: for the open photo, or for the photos of a project that the box names, as files.
  A selection goes along: the writer is told where it is, and only that part can change.
- While the bar has work, other words wait in the box. Two results on one photo would hide each other.

**What may now happen:** Enter in the panel's box moves the words into the bar. Since the amendment below it also sends, once the box has said who gets what.
What a project sentence would have made a paid set of the image engine opens the bar, too.

**The way back:** where the new Ask gives up, or no account is there, *Use Earlier Ask* puts the same words into the panel's box. That press
sends and pays nothing either: the panel shows its own price and has its own Send. Words that nobody sent go back to the box when the
bar is closed or the setting is turned off.

**Turned down:** sending at once from the panel's box without saying there who gets what, and *Use Earlier Ask* sending by itself
(after a paid try it could pay a second time without a price).

## Amendment: one press, and results that go back into the project
Decided by the owner on 30 December 2026: two presses, and results of project photos in Downloads, had to go before New Ask can be on by default.

**What may now happen**
- While words that go to the new Ask stand in the panel's box, the box says who gets what, in the words of the bar. The look for it is
  made on this Mac and sends nothing. *Look First* opens the bar without sending.
- Enter or Ask in the box then sends at once, and exactly what that look held: the same photo or files, the same small pictures, the
  same model (`askAhead.ts`). The consent is made in that press.
- It opens the bar without sending, as before, when the first card was not read, when the look is not finished or found nobody, when
  the photo or the photos are not the ones that were named, and for more than forty photos of a project.
- A price still stops the work in the bar. Nothing is bought by the press in the box.
- Keep puts pictures of project photos into that project (`setRun/keepAskFiles.ts`), by the way a set keeps its results: the one
  picture of a photo is its new version, and the version before stays. A picture of several photos, of none, or one of several from
  the same photo is a new photo. All of one Keep is one step of the project's Undo.
- Lists and other files go to Downloads. The bar says where each went.
- Words that nobody has sent are kept on this Mac (`gimpshop:ask-unsent-words-v1`) and are in the box again after the app was killed.
  They go when they are sent, cleared, or New Ask is turned off, and with everything else when stored data is erased.

**What still may not happen**
- Nothing leaves that was not named before the press. A bar that is put up again never sends a second time.
- A photo that was changed meanwhile, has unsaved changes, or is open in another window is not written over. It is named, and its
  result is a new photo beside it.

**Turned down:** choosing one of several results of a photo as its version (nobody can say which), and looking again after the press
(it could differ from what was read).
