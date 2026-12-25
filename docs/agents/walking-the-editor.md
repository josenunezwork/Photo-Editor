# Walking the editor

`npm run app:walk` works through the editor at random for minutes or hours, with a real mouse and keyboard, and writes
down how to repeat whatever breaks. It is built on the library of [app:drive](driving-the-app.md); the code is in
`scripts/drive/walk/`. No test or gate runs it.

```bash
npm run app:walk -- --minutes 10 --seed 7                    # starts its own dev server on port 7758
npm run app:walk -- --minutes 10 --seed 7 --url http://127.0.0.1:<port>/
npm run app:walk -- --replay .tmp/walk/<time>/faults/1/steps.json
scripts/drive/walk/night.sh 8                                # a night: other windows, themes and photo sizes each time
```

`--help` lists the rest (`--size`, `--scheme`, `--big` for photos of 24 MP, `--vary`, `--load`, `--out`). `--url` needs a dev server:
the walk reads the open photo and its History through `scripts/drive/page/walkProbe.ts`, which no build serves. Do not edit
`src/` or that file while a walk uses the server, because the page would load itself again.

## What it does

A walk opens a new project of three drawn photos in three tabs and plays up to 400 steps. The steps come from the seed
alone (`steps.ts`): the same seed gives the same list. A walk stays in one mood for 8 to 24 turns (retouching, layers,
adjusting, text, selecting, tabs, saving). About one step in four follows the last at once, without waiting for the app, and
one in two after a save, a command or a change of photo, because the app is still busy then. The others wait until the
page has settled, at most 1.2 seconds. Commands come from the app's own list, through Search Commands.
A dialog that is in the way is finished or left first, as the step's `settle` number says.

It never presses anything of Ask, a model download, a sign-in, an import or an export: the list is `NEVER` in `perform.ts`.
The browser reaches the app's own address and nothing else, not even another program on this Mac, has a clipboard of its
own, answers no file dialog, and keeps its data in a temporary profile that is deleted.

## What must hold

| Looked at | A fault when |
| --- | --- |
| after each step it waited for | a “stopped working” panel, an error or unhandled rejection, a failure notice, a photo that is suddenly empty (in the document or, every third step, in the window) although nothing changed it, a photo in the project that a double click does not open, or a page that stood still for more than 2 seconds |
| every 30 steps | Undo to the start and Redo to the end do not give the same picture at the same step of History, or History lists other steps, two presses do nothing, or a change of photo is still under way after 20 seconds |
| every 60 steps | save, reload and open again do not give the same layers and the same picture |

Undo and saved pictures are the drawn document at 512 pixels, never the window. Undo stops going back after 20 seconds and compares what it
reached. A colour counts as far as it shows: see-through pixels keep one that a save drops. A project keeps 8 bits a channel, so the saved picture may differ in a few pixels.

## What it leaves

`report.md`, worst first: what broke, how often, the shortest steps in plain words and the command that repeats them.
`faults/<n>/` holds `steps.json` (the shortest list), `whole-walk.json`, the last pictures and the console. `state.json` is
written after every walk, so a run that is stopped keeps its findings, and the same `--out` folder is added to.

The night run always ends: a walk that hangs is ended ten minutes after its time, and what a walk that died left running
(its server and browser, named in the file `running`) is ended before the next one starts.

A night needs no build: port 7758, about 1 GB of free disk, and a checkout that nobody edits or merges into meanwhile.

A new fault is tried again and shortened for at most five minutes. Faults with the same message at the same place count as
one. “Did not come back” means timing: replay it a few times, on a quiet Mac and on a busy one.

The walk runs at low priority and waits while the one-minute load is above 40 (`--load`). One run uses one browser; run two at most.

## What it cannot see

Whether something looks right, is in the wrong place or says the wrong thing; what is wrong in the same way before and after
Undo or a save; Ask, projects beyond opening and saving a photo, imports, exports and the Mac app; touch and pen; a fault finer than the
512-pixel picture; and a build, which is faster than the dev server and may differ in timing.
