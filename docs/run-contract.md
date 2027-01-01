# Reading a run (`run-v1`)

For a program outside this repository that starts one of our batch tools and needs to know what happened to each photo.
A tool that follows this contract writes two files in its output folder, the same two whatever the tool is:

| File | What it holds |
| --- | --- |
| `<out>/run-v1/run.json` | The run: which tool, when, how many photos, how many of each verdict, what it cost |
| `<out>/run-v1/photos.ndjson` | One line of JSON for each photo |

**Status, 22 December 2026:** `catalogue:one-shape`, `catalogue:consistency`, `catalogue:fix`, `marketplace:batch` and
`method run` write it, beside their own reports, which have not changed. `catalogue:fix` writes it with `--report`, and
`method run` without `--layer-program`; their other modes do not. For any other command use its own report.

To read a run yourself, use `npm run run:read -- <out>`: it shows what happened, and every photo that needs you with its
reason, the place on the photo when the tool knows it, and the next step.

## Read `verdict` and `reason`, not whether a file exists

A held photo may have a file too: it is kept so that a person can see what went wrong.

| `verdict` | Meaning | What to do |
| --- | --- | --- |
| `pass` | Made, and every check passed | Use the files in `outputs` |
| `look` | Made, but something is in doubt | Show it to a person first |
| `held` | The tool judged it unfit | Do not use its files. Fix the cause, or do it another way |
| `failed` | The tool could not judge the photo | Repair the file or the setup, then run again |

There will be no fifth word in v1. `pass` is the computer's answer, not a person's approval: some photos that pass are
still not good.

## In ten lines

```python
import json, pathlib, subprocess
code = subprocess.run(command).returncode          # 0 or 2: finished. Anything else: it did not finish.
folder = pathlib.Path(out) / "run-v1"
run = json.loads((folder / "run.json").read_text("utf-8"))
assert run["contract"] == "run-v1" and run["state"] == "finished" and code == run["exit"]["code"]
photos = {}
for line in (folder / "photos.ndjson").read_text("utf-8").split("\n")[:-1]:   # the part after the last newline never counts
    photo = json.loads(line)
    photos[photo["key"]] = photo                   # the last line for a key wins
ready = [p for p in photos.values() if p["verdict"] == "pass"]
yours = [(p["source"]["path"], p["verdict"], p["reason"]) for p in photos.values() if p["verdict"] != "pass"]
```

## Exit codes

A command uses these codes only when you add `--exit-codes run-v1`. Without it, its own codes stay as they were, so
check `state` in `run.json` instead of comparing the two.

| Code | Meaning |
| --- | --- |
| 0 | Finished, and every photo passed |
| 2 | Finished, and some photos need you: at least one is `look`, `held` or `failed` |
| 1 | Did not finish. Photos are missing, and a line may be from an earlier run in the same folder |
| 64 | Bad arguments. Nothing was started, and the files may be from an earlier run |

Any other code, or a signal, means the same as 1. A tool that was killed leaves `state` at `running`.

## While it runs, and when it stops early

`npm run run:read -- <out> --json` prints one object: `run` and `photos` as they are in the two files, and what became of the run:

| `state` | Meaning |
| --- | --- |
| `running` | The process in `process` is working on the folder |
| `finished` | Every photo has its answer |
| `stopped-by-you` | Ctrl+C, or a SIGTERM, ended it |
| `died` | Its process is gone and said nothing |
| `did-not-finish` | It ended on an error, which is in `problem` |

`goOn` says what to run to get the rest. It is null while the run works and when it finished, or when it is not known.

Each of the `total` photos is counted once: in `done`, answered by this run, those it checked and kept included; in `doneEarlier`,
finished by an earlier run and not checked by this one yet, so it may keep them or make them again; or in `left`. A count can be a
second old, and is null when it is not known. `catalogue:release`, `catalogue:prepare` and other commands that do not write `run-v1`
take the folder too: while one works, `state` is `running` and every count is null. `run` is null when the folder has no record, for
such a command and while a first run is still getting ready.

Add `--wait` to be answered when no run is working in the folder any more, and `--timeout SECONDS` to wait no longer than that:
the exit code is then 124. Start the batch command first. Do not tell a live run from a dead one by `state` in `run.json`: it is
`running` for both.

The first Ctrl+C or SIGTERM starts no more photos, finishes and writes down those in hand, which can take a minute, and gives the
folder back. Only with a `--sam` model of `marketplace:batch` are the photos in hand left for the next run, because Ctrl+C ends that
model too. A second one ends the command at once. Either way it ends by that signal and not with a code, so that a shell loop over
folders ends too, also when the last photo was already in hand and the run is `finished`.

Running the same command again makes only the photos that are left. A command with `--fresh` is different: it makes every photo again
each time. The message after the stop, and `goOn`, say when to leave the option out. `method run` starts its folder over, so once
the first photo is made it goes on without the option. The other commands replace one photo after another: while the folder still
holds earlier photos, only the same command makes them all again.

A run keeps `<out>/run-v1/now.json` while it works. It is for `run:read` only and can change at any time.

## `run.json`

| Field | Meaning |
| --- | --- |
| `contract` | Always `run-v1` |
| `runId` | Names this run. A run that is continued after a stop keeps it |
| `tool`, `toolVersion` | The command, such as `catalogue:fix`, and the version of its code |
| `kind` | `make`: every `pass` has at least one file. `check`: the tool only judges, so `outputs` may be empty |
| `state` | `running`, `finished` or `stopped`. Treat any other word as not finished |
| `startedAt`, `finishedAt` | UTC. `finishedAt` is null while it runs |
| `settings.sha256` | Same value, same settings |
| `inputs.photos`, `inputs.sha256` | How many photos the run set out to do. Same digest, same photos with the same content |
| `totals` | `pass`, `look`, `held` and `failed`. Final only when `state` is `finished`; then they add up to `inputs.photos` |
| `cost` | Left out when nothing was paid. See below |
| `exit` | `code` and `meaning`. Null while it runs |
| `problem` | Why it stopped (optional) |
| `leftOut` | Files and subfolders in the input folder that were no photos of this run (optional): `path` relative to that folder, and `why` in one word, such as `not-an-image`, `unsupported-format` or `subfolder-not-read`. They are not in `totals` and never change the exit code |
| `answers` | What a person answered once for the whole run (optional), by the name of the question: `smallPhotos`, `beside` or `pieces` |
| `details` | The tool's own reports (optional). Their format can change at any time |

## A line of `photos.ndjson`

| Field | Meaning |
| --- | --- |
| `key` | Names the photo, in this run and in the next one with the same input folder. Do not take it apart |
| `source.path`, `source.sha256` | The original, relative to the input folder, and the digest of its bytes. The digest is null when the file could not be read. Match photos by digest, not by name |
| `settings` | Digest of everything except the photo that decides the result |
| `size` | `width` and `height` of the original as it is shown, after the turn its file asks for (optional). Every box below is in these pixels |
| `verdict` | See above |
| `code` | Why, as a word your program can compare. Null for a `pass` |
| `reason` | Why, as a sentence for a person. The wording can change; do not compare it |
| `outputs` | Files made: `path` relative to the output folder (not to `run-v1/`), `sha256`, and optionally `width`, `height`, `role`. Always empty for `failed` |
| `outputs[].placed` | How the original sits in that picture (optional): its point (px, py) is at (px × `scale` + `x`, py × `scale` + `y`) |
| `replaced` | Earlier files made for this photo that a newer result took the place of (optional). They are kept, most of them in `<out>/.replaced-outputs/`, and are not the answer |
| `ms` | Working time, or null |
| `notes` | More codes and reasons (optional). They do not change the verdict, and a `pass` can have them |
| `at` | What was found for `code` and for the notes (optional), the deciding one first: `code`, and a `box` on the original, a `value`, or both. `limit` is what the value was held against. For `photo-too-small` and `enlarged` they count times larger; for `stands-smaller` they are shares of the frame, the product's and the others' |
| `cleared` | What the tool moved, joined or took away on purpose (optional): `box`, `what` (`logo`, `words`, `piece`) and `how` (`erased`, `left-out`, `moved`, `kept-together`). It is not damage |
| `question` | What a person has to answer before the photo can go on (optional): `about` names the run answer that settles it, or is `engine` for a question of the image engine, with the question in `text` |
| `from` | Set when the photo was made from another run's result (optional): that `runId`, and the `sha256` of the file it took. `source` stays the original |
| `steps` | What was done, in order, each with its own `verdict`, `code`, `reason`, and optionally `ms`, `effect` and `cost` (optional). An `effect` of `sends` or `spends` means that something left this computer |
| `cost`, `timings`, `detail` | Optional. `detail` is the tool's own wording, for support |

Which command fills what today: all give `size` when they opened the photo, except `catalogue:one-shape`. `at` comes from the
damage check of `catalogue:fix` and `marketplace:batch`, from logos that `catalogue:fix` kept, and from photos that are too small in
`catalogue:fix` and `method run`. Only `catalogue:fix` gives `placed` and `cleared`. A photo kept from an older run may have none.

Money is in `usdMicros`, millionths of a US dollar, with the number of `requests`. `unsureUsdMicros` is money that may have
been charged because no clear answer came back; it is not part of `usdMicros`. A photo's cost covers every attempt on it in
this folder. The spend record of the tool that paid stays the authority.

## Running again

Run the same command with the same output folder. A photo is done again only when its file or its settings changed, or when
it `failed`. While a run is going, a photo can have several lines; a finished run has one line for each photo of that run
and none for photos that are no longer in the folder.

Two more things are in `<out>/run-v1/`. Neither is part of the contract's promise, and a run is complete without them:

- `earlier/<runId>/` has the text of the last five records that a new run in the same folder replaced: `run.json`,
  `photos.ndjson` and `request.json`. Running a command again that gives the same answers keeps one copy, not two. Pictures are not
  copied; those that a newer one replaced are in `.replaced-outputs/`.
- `request.json` is the command as it was given: the npm script, its arguments, the input folder, and the small files it read
  (the Look, a report, a list), each with its digest and a copy in `request/`. It belongs to the run with the same `runId` only.

**`request.json` holds full paths of this computer. Leave it out when you send a record to someone.** It holds no key: the
environment is never written, and a command with something that looks like a key or a password is not saved at all.

## What can change

- Fields may be added. Ignore the ones you do not know.
- Codes may be added. For a code that you do not know, go by the verdict.
- Fields and codes are never renamed, removed or given a new meaning. That would be `run-v2`, in its own folder.
- These names are kept for later. Tools do not write them yet:

| Name | Where | Kept for |
| --- | --- | --- |
| `decision` | photo | What a person decided about this exact result: keep, leave out, use the original, fixed, later or redo. Only a person's action in the app can make one; a tool never will |
| `approval` | photo | Which permission a paid or sent step waited for or used. Never the permission itself |
| `attempts` | photo | Earlier answers for the same photo |
| `product`, `shot` | photo | What the photo shows |
| `project`, `startedBy`, `limits`, `plan`, `continues` | run | The project, who or what started it, what it was allowed to do, its steps, and the run it follows |

A photo that waits for a permission or for a person is `held` or `look` with a code such as `waiting-for-permission`.
One that was sent on to the image engine has another entry in `steps`.

## Reason codes

Each code has one next step. Its kind says what the step needs:

- `free`: another choice for a command on this computer. Nothing is sent, unless this photo was sent before: see below.
- `person`: a look, a mark, another photo or an answer.
- `sends`: a photo leaves this computer for the image engine, after the person approves it.
- `set-up`: repair the computer, the tool or the recipe, then run again.

**When it is not known whether a photo was charged, there is no other next step than to find that out.** That is so for the
code `outcome-unknown`, on the line, a note or a step, and for any `unsureUsdMicros`. Do not run or send such a photo again.

**When a command sent a photo, or tried to, running it again is not free.** That is so when the photo's `cost`, or that of a
step, has `requests` or `usdMicros` above 0; when a step has an `effect` other than `none` or `files`; and when a note or a
step has the code `service-refused`, `service-failed` or `engine-paused`. Then treat `free` as `sends`, and ask before you run
again after a `set-up` step too.

In this repository `nextStep` in [`remedies.ts`](../src/lib/run/contract/remedies.ts) applies both rules. The table alone does not.

| Code | Comes with | Usual sentence | Next step |
| --- | --- | --- | --- |
| `file-unreadable` | failed | The photo file is damaged or could not be read. | `person`: Open the photo. If it is damaged, get a new copy of the file. |
| `file-not-supported` | failed | This kind of file is not supported. | `person`: Save the photo as a JPEG or PNG. |
| `file-too-large` | failed | The photo file is too large. | `person`: Save a smaller copy of the photo. |
| `file-unsafe` | failed | The file asks for far more memory or time than a photo needs, so it was not opened. | `person`: Open the photo in an editor you trust and save it again as a JPEG or PNG. |
| `color-unknown` | failed | The colors in this file cannot be read reliably. Save it as an sRGB JPEG or PNG. | `person`: Save the photo as an sRGB JPEG or PNG. |
| `photo-changed` | failed | The photo file changed during the run. | `free`: Run the same command again. |
| `tool-error` | failed | Something went wrong in the tool, so this photo was not judged. | `free`: Run the same command again. If it stops here again, leave this photo out. |
| `tool-part-missing` | failed | A part this tool needs is not installed or did not start. | `set-up`: Install or start the missing part, then run the same command again. |
| `took-too-long` | failed | This photo took too long, so it was not judged. | `free`: Run the same command again, with fewer photos at the same time. |
| `not-reached` | failed | The run stopped before it got to this photo. | `free`: Run the same command again to go on. |
| `outcome-unknown` | failed | It is not known whether this photo finished. Check it before you run it again. | `person`: Find out first whether this photo was made or charged. Do not send it again before you know. |
| `result-not-saved` | failed | The result could not be saved. | `set-up`: Make room on the disk or choose another output folder, then run the same command again. |
| `recipe-invalid` | failed | The Look or settings cannot be used, so this photo was not judged. | `set-up`: Correct the Look or the settings, then run again. |
| `check-unavailable` | held, look, failed | A check could not run, so a person should see this photo. | `person`: Look at this photo yourself. If a new picture was made, compare it with the original. |
| `product-not-found` | held, look | No product was found in the photo. | `person`: Mark the product, or use a clearer photo of it. |
| `not-cut-out` | held, look | The product could not be separated from its backdrop. | `person`: Supply a mask of the product, or mark it in the app. |
| `outline-uncertain` | held, look | It is not certain where the product ends. | `person`: Look at the edge of the product. If it is wrong, supply a mask or mark the product. |
| `more-than-one-product` | held, look | There is more than one product in the photo. | `person`: Choose the product to keep, or use a photo of it on its own. |
| `person-in-photo` | held, look | There is a person or an animal in the photo. | `person`: Decide whether this photo belongs in the set. |
| `scene-photo` | held, look | The product is in a room or a busy scene, not on a plain backdrop. | `person`: Use a photo on a plain backdrop, or keep this one as it is. |
| `backdrop-not-plain` | held, look | The backdrop is not plain enough to continue or replace. | `sends`: Ask the image engine for a plain backdrop. You approve before the photo is sent. |
| `product-cut-off` | held, look | The product reaches the edge of the photo and may be cut off. | `person`: Use a photo that shows the whole product, or accept that it is cut off. |
| `needs-marks` | held, look | Nothing says where the product is. Mark it, or supply a mask or a box. | `person`: Mark the product, or supply a mask or a box. |
| `mask-unusable` | held, look | The supplied mask or box is missing or does not fit this photo. | `person`: Supply a mask with the same size as the photo. |
| `part-gone` | held, look | A line of text or another part of the product is gone. | `person`: Compare it with the original. If the part matters, use the original or supply a mask that covers it. |
| `pale-turned-white` | held, look | Pale parts of the product turned white. | `person`: Compare it with the original. If a pale part is gone, use the original or supply a mask. |
| `lettering-damaged` | held, look | Lettering or another fine outline got ragged. | `person`: Read the lettering at full size. If it is ragged, use the original. |
| `product-changed` | held, look | The product itself was changed. | `person`: Compare it with the original. If the product looks different, use the original. |
| `color-changed` | held, look | The color of the product changed. | `person`: Compare the color with the original. If it is wrong, use the original. |
| `backdrop-left` | held, look | Patches of the old backdrop are left. | `person`: Look at the backdrop at full size. If a patch shows, supply a mask of the product. |
| `backdrop-not-clean` | held, look | The backdrop is not clean and even. | `person`: Look at the backdrop at full size. |
| `edge-rim` | held, look | A rim or a color cast shows around the product. | `person`: Look at the edge of the product at full size. If a rim shows, supply a mask. |
| `loose-bits` | held, look | Loose specks or pieces are left beside the product. | `person`: Look beside the product. If something is left there, supply a mask of the product. |
| `shadow-wrong` | held, look | The shadow does not look right or breaks the rule. | `free`: Run again with another shadow setting. |
| `photo-too-small` | held, look | The photo is too small for the size asked for. | `free`: Ask for a smaller size, allow a smaller product in the frame, or use a larger original. |
| `enlarged` | held, look | The photo was enlarged a lot, so it may look soft. | `person`: Look at the picture at full size. If it is soft, use a larger original. |
| `made-smaller` | held, look | The picture is smaller than asked, because the photo is small. | `person`: Check that the smaller size is enough, or use a larger original. |
| `stands-smaller` | held, look | The product stands smaller in the frame than in the other photos, because the photo is small. | `person`: Accept the picture as it is, or use a larger original. |
| `does-not-fit` | held, look | The product does not fit in the shape or size asked for. | `free`: Choose a shape or size that the product fits in. |
| `wrong-size` | held, look | The picture does not have the size or shape asked for. | `free`: Make the picture in the size and shape you want. If the photo cannot reach that, ask for another size. |
| `wrong-position` | held, look | The product is off center or not the usual size in the frame. | `person`: Look at how the product sits in the frame. |
| `crop-too-close` | held, look | The crop runs close to or through something. | `free`: Choose a wider crop. |
| `logo-or-text` | held, look | There is a logo, a watermark or added text on the photo. | `person`: Look at the logo or text. If it has to go, use a clean original or ask the image engine. |
| `logo-not-removed` | held, look | A logo or text could not be removed cleanly. | `sends`: If the photo has no old logo, run again with a look that removes none. Otherwise ask the image engine to remove it. You approve before the photo is sent. |
| `logo-kept` | held, look | A logo was kept, because removing it was not safe. | `person`: Look at the logo that was kept. If it may not stay, use a clean original. |
| `added-logo-problem` | held, look | The logo to add does not fit, cannot be seen well or came out different. | `set-up`: Check the logo file, its size and its corner, then run again. |
| `clean-original-needed` | held, look | What is behind the mark cannot be recovered. Ask for a clean original. | `person`: Ask for a clean original. |
| `light-not-matched` | held, look | Light or color could not be matched to the other photos. | `person`: Compare the light with the other photos of this product. |
| `unlike-the-rest` | held, look | This photo stands out from the rest of the set. | `person`: Compare it with the rest of the set. |
| `corrected-in-part` | held, look | Only some of the corrections could be made. | `person`: Look at what was not corrected. |
| `step-not-possible` | held, look | A step cannot be done on this photo here. Open the photo in the app. | `person`: Open the photo in the app and do this step there. |
| `nothing-to-do` | held, look | Nothing in this run changes this photo. | `person`: Keep the original, or choose a step that changes this photo. |
| `waiting-for-permission` | held, look | This photo needs your permission before it is sent. | `sends`: Approve sending this photo, or leave it out. |
| `spending-limit` | held, look | The spending limit or photo limit was reached before this photo. | `sends`: Set a new limit to send this photo, or leave it out. |
| `service-refused` | held, look | The outside service gave no answer that could be used. | `sends`: Change the words before you send it again, or do this photo by hand. |
| `service-failed` | failed | The outside service could not be reached or failed. | `sends`: Check the connection, then send it again. |
| `needs-an-answer` | held, look | There is a question about this photo that a person has to answer first. | `person`: Answer the question. |
| `engine-paused` | held, look | The image engine paused on this photo and waits for a person. | `person`: Open the photo in the app and decide how it goes on. |
| `check-not-passed` | held, look | The result did not pass a check. | `person`: Look at what the check found. |
| `needs-a-look` | held, look | A person should look at this photo. | `person`: Look at this photo and decide. |

## The older words

What each tool's present words become. [`outcomes.ts`](../src/lib/run/contract/outcomes.ts) has the full list, with every
reason word. A reason can make an answer stricter: a photo that a tool calls `held` because the file is damaged is `failed`.
So is one that the tool broke on. A tool's own count of `held` is therefore `held` and `failed` here together.

| Where | `pass` | `look` | `held` | `failed` |
| --- | --- | --- | --- | --- |
| Plain answers (`catalogue:fix`, `catalogue:one-shape`, `marketplace:batch`, `studio:crops`) | pass | look | held | |
| `marketplace:batch` CSV, checker column | pass | warn, fail | held | error |
| Batch journal (`rows.ndjson`) | | completed | abstained | failed |
| Contact sheet groups | completed | review, needs-clean-source | abstained | failed |
| `catalogue:prepare` | prepared and approved for release | prepared | held | error |
| `catalogue:fix`, what was done | | corrected-fully, corrected-partly | skipped | |
| `catalogue:release` | released | | held | |
| Release person check | clear, set-aside | | person, unavailable | |
| Paid outline | | admitted | refused, not-sent, kept-here | failed |
| `method run` | written | | needs-check | |
| `catalogue:tone` | ok | look | held | error |
| `automation:run` | released | | held | |
| `studio:crops`, one size | ready | | held | |
| A photo in an app job | succeeded | | skipped | uncertain |
| A photo under a Look in the app | ready | draft | needs-you | |
| Project grid | ready | | needs-check | |
| Ask on a set | | ready | needs-engine | error |
| Image engine task | | ready, partial | unsupported | failed, expired |
| Image engine task that a command sent | | ready, partial | unsupported, needs-input, held | failed, expired |

Words for work that is still going (queued, running, planning and so on) and for a person's decision (kept, fixed, set
aside) have no verdict. The grid shows a photo that a person set aside as `held`; here that is not `held`.

A photo that a named reviewer accepted or suggested keeps its verdict here: a name is not a check that passed. `run:read`
counts those answers beside the others, under `named` with `--json`.

## For a tool that writes it

The types, checks, reader and writer are in [`src/lib/run/contract/`](../src/lib/run/contract/index.ts), with a
[sample run](../src/lib/run/contract/samples/run.json) and its [lines](../src/lib/run/contract/samples/photos.ndjson).
A tool that sends a photo gives its `cost`, also when nothing was charged, or a step with the `effect` `sends` or `spends`:
the next step depends on it.
`RunWriter` puts `finished` in `run.json` only after every photo has its line on disk. `scripts/run/runFolder.ts` keeps the
files, and `scripts/run/request.ts` the command. They have a folder of their own because `method run` already keeps a different `run.json` in its output folder.
