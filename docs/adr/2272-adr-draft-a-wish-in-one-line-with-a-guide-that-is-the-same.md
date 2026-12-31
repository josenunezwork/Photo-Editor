# ADR 2272 — ADR — Draft: A wish in one line, with a guide that is the same for every wish

Status: draft, lane toolmap, 30 December 2026. Decided by the lead ("build it"), for the program that answers a wish on a photo (ADR 2208). Off: only the test runner asks for the new guide (`runRoad.ts --chain`).

**Why.** In 8,424 programs that models wrote for wishes, the same four or five steps stood around nearly every one: open the photo, cut out, change, save, answer. Every letter of them is written anew, costs time and money, and is a place to be wrong.

**What.**
1. **`photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program** (`programBox/kit/photoChain.ts`). The photo is open, places are as seen on the small picture, the steps run in their order when the program has ended, the result is saved beside the photo under a new name, and what was done is said by itself. Each step calls a command of the kit as a program would. Nothing new works on pixels.
2. **Its guide is made from the code** (`program/chainPage.ts`): one text for every wish, so that it stays kept in front of all of them. Every example in it runs in a test. What a person may count on when asked, refused or answered stands in it word for word as in `PAGE.md`. The commands from before are listed after it, for what no line does, and are explained once a program has stopped.
3. `photo` is the photo for a command, too, where the program has read none under that name.
4. A file that a line prints on the photo, a logo, is not taken for a photo of the wish.

5. **What stays is named**: `keep: find('the label', box)`, a color, or an outline. A bare box is refused where a thing gets a new color, since it also holds some of what changes and left a patch of the old color.
6. **One guide, for photos and for layered files.** `layers('menu.psd').set({…})` (draft-layerset) stands in it with the page's own sentence, and both tell what they did in one place; `.say('…')` puts the program's own sentence there, for a person who writes another language. What is to be looked at in a layered file is told all the same.
7. **At the desk a line takes what is found already**: `photo.find(found[2]).color('#7C1F2B', {keep: 4}).away(found[3])` (draft-fastdesk). What it made is kept as `result`; what is said stays with `finish`.

8. **The front is one typed contract, frozen** (`programBox/kit/lineFront.ts`, version 2): the names, what each call takes and gives, one unit, one spelling for a size. A test pins it. Calls and options are only added from here on, a new one first under `TRIAL`, which no model is told of. What stands behind a call may be made better at any time. An option or a value that a call does not know is refused in words, never left out in silence. `project`, `brand` and `recipe` are kept free as names.
9. **Lines are steps for a program's own code, too.** `await line` gives a picture that goes on like `photo`; so does what `readPicture` reads. A find, a mask or a line goes wherever a place goes. Behind `only` nothing else changes, whatever the next step gives.
10. **A line does not save what it cannot stand behind** (`lineChecks.ts`, `standsBehind.ts`): old color left, patches, a rest of what went, a print off its place are measured from the pixels, a second way is tried by itself, and what is still wrong is told to the writer in place of a file. No model looks for that.
11. **What stands in the one photo is numbered before the first question**, on the road as at the desk (`askRoad/foundFirst.ts`): the writer gets one more small picture with the numbers and takes `found[2]`; no box typed by eye and no question about that cut. Only while lines are on.
12. **Several results of one wish:** whoever looks at one is told the names and sizes of the others, so that it is not sent back for what stands in the other one. This holds for today's page, too.

**What may now happen.** A program without `answer` may end well, if a line in it made something; its sentence then comes from the kit and says only what the steps did.

**What still may not.** A line may do nothing that a program could not do before: the same cards before anything is paid or sent, the same looks at the result, the same names for files, never over a photo that was given. The check that no word out of a file leaves the Mac holds for every word of a line. One word is excepted, the fixed word `clear` that this Mac's own filling is asked with: it stands in our code and never came from a file.

**What was measured.** Old guide against new, 28 answers: a third to two thirds of the letters, as many right (20 against 19), more wrong pictures handed out (5 against 2). After points 8 to 11, eight aimed wishes and two for the newest calls, with Haiku, new guide only, by eye: eight right, one asked back as it should, one honest no, no wrong picture at the end.

**Left.** Lines stay off until the large blind proof. The app does not hand the finds of the first look to the program box yet (`photoRoad.ts`), which has to come before they are switched on.
