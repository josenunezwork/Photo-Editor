# ADR 2215 — A program that Ask wrote may run in a closed box in the Mac app

Status: draft, a prototype behind a switch that is off. Decided by lane codebox on 29 December 2026 on the owner's order
to let Ask reach for code where code helps. It goes live only if lane askcode finds that it helps enough.

## What may now happen
- Only in the Mac app, and only when it was started with `--program-box`: a person runs a JavaScript program from
  Layer ▸ Ask About Files… on the open picture, or on up to 200 files.
- The program is handed a list of names, photos, Photoshop files or texts, or the open picture, and asks for one after
  the other. It gives back layers, pictures, texts, changed copies, new names for files, and an answer in words.
- New layers are a draft on the canvas. Keep is one step of History; Undo takes it back. Everything else is saved by a
  press on Save, as a new file; a copy never has the name of a file that was handed in.

## What still may not happen
- No model, agent, recipe or command line can start a program: there is no command id. A model may write one, after a press
  on the button that shows what is sent (draft-askdoor.md).
- A program reaches no network, disk, key, other project or state of the app. It cannot outlast its time (60 s, 5 s more
  for each file or layer it is handed for the first time, and always 60 s again after a new one, not counting the app's own reading,
  which it may ask for 100 times and four times more for each file or layer) or its memory (6 GB, at most a quarter of the Mac's).
- Words in a file (layer names, texts) are data. They reach the program as values, never as code. What a
  model may be told of a run: draft-askharness.md. A line it is told must exist in the program: a free number could carry words out of the file.

## Why this shape
- **It extends the mask and measurement box** (`src/lib/automation/generalImage/capability/`): same frame without an
  origin, same bridge. That box is safe because its small language is; ordinary JavaScript has no such promise, so here
  the wall is a process: a hidden window with its own session and the system's sandbox, ended by a signal.
- **The web has no box.** A page cannot end another part of itself that takes all memory. The web keeps Ask as it is.
- **The main process does not trust or read what a program says.** The app page checks every result against
  `programBox.ts` before it uses it.

## What the attacks taught
- Chromium gives a frame without an origin a process of its own. Memory counted for the window's page alone saw nothing,
  and two programs took 8 GB. All processes of the window are counted and ended now.
- Memory was counted only while the app waited for an answer. A program in short steps was never seen. One watch runs
  for the whole file now.
- The memory limit is looked at ten times a second, so a program can pass it by about 1 GB before it is ended. A program that
  computes without a pause answers nobody, so twice a second the system itself is asked as well, from outside.
- A program went on computing after its last word. Now each program has a process of its own that ends with it (60 ms).
- Pieces of one byte bought more time. Every piece but the last must be full now, and only new files bring time.
- Code in the box can change its own names, so the ending of a renamed file is checked in the app: it stays what it was.
- The clock stands still while the app reads a layer, so a program that only asked for layers never ended. A second
  attacker found it. The number of questions is limited now.
- Two questions at once gave the second one the pixels of the first, without a word. Questions wait for each other now.

A file that fails is left out and named, and the others still run; if the first three all fail, the run stops.

`node desktop/scripts/codeBoxAttacks/run.mjs` runs all attacks in the real Electron, and `npm run test:heavy` runs them
(`scripts/programBoxAttacks.heavy.test.ts`) on a Mac that has the packages of the Mac app. Elsewhere, so also in the
nightly run on Linux, they are skipped. Before the switch goes on, a gate must run them on a Mac.
