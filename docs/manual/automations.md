# Repeat a recorded automation on a folder

A recorded automation is an edit you did once and saved, so it can be repeated
on other photos. This page covers running one on a whole folder from the
command line. Run the commands from the GIMPshop Web checkout with its npm
dependencies installed. Nothing is uploaded: the run works on your computer
and calls no model.

```sh
npm --silent run automation:run -- --automation /shop/bright.automation.json \
  --in /shop/photos --out /shop/bright-run [--recursive]
```

Pass `--help` or `-h` to print usage and exit codes (exits 0). Per-photo progress
is written to stderr; the final summary line and any error go to stdout.

Use **Save to File…** in the app to get the automation file. The app prepares
the file when you save it; a file that was never opened and saved in the app
is refused.

## What you get

- A PNG for each photo the automation finished cleanly, named after the
  original (`shoe.jpg` becomes `shoe-result.png`). With `--recursive`,
  photos in sub-folders keep their sub-folders.
- `report.json` in the output folder: for every photo, its fingerprint
  (sha256), whether it was released or held, the output name, and a plain
  reason when held. Held photos are counted by reason.
- Photos are taken in name order, and the same inputs give the same files on
  every run.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Every photo was released. |
| 2 | The run finished but at least one photo is held. See `report.json`. |
| 1 | The file, a folder or an option cannot be used. Nothing was run. |

## Held photos

- **needs-the-app**: the automation crops the photo, or adds or changes text or
  layers. The command line cannot do that yet, so every photo is held and no
  PNGs are written. Run the automation from the project in the app.
- **has-a-person**: the automation says to skip photos with a person, and one
  was found.
- **needs-a-look**: the edit ran, but the result is doubtful (for example a
  cut-out that did not come out clean). No PNG is written for it.
- **could-not-read**: the photo could not be opened.

## Safety

- The output folder must be new or empty. It is never merged with an earlier run.
- The input folder is only read.
- Any path containing "holdout" or "heldout" is refused.

See it: [recording an automation, saving it, running it on a project, and exporting the results](../readme/record-automation.gif).
