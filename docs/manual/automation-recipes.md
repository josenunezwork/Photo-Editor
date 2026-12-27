# Recipes, and looks from the command line

A **recipe** is a list of steps in a small text file: crop to a square, add a look, add a headline, export. You run it
on the open photo, on a pile of files or on a project. Recipes are for people who like to write such a file, or who let
a script or an AI agent write it.

Most people do not need them:

- To repeat an edit you made by hand, [record it](automations.md).
- To give product photos one look, use a [project](project-hub.md#give-every-photo-the-same-look).

Contents: [Run a recipe](#run-a-recipe) · [Many photos at once](#project-batch-automation-queue-to-activity) ·
[Activity](#activity) · [Write your own](#write-your-own-recipe) ·
[Saved looks from the command line](#use-a-saved-project-look-from-the-command-line) ·
[The image engine](#optional-general-image-task)

## Run a recipe

Recipes are in the **Automation** panel, which only the Pro workspace has: switch to **Pro** in the top bar and click
**Automation** in the row of icons under the panels.

1. Open a photo and choose a **Recipe**. **Review Recipe Steps** lists what it does.
2. Under **Run Parameters**, fill in the words it asks for, such as the headline: replace the example between the
   quotation marks.
3. Press **Run**. The steps become layers and adjustments that **Undo** takes back; exports go to your downloads.

These come with the app:

| Recipe | What it does |
| --- | --- |
| **Social Pack Starter** | Square crop, a vivid look, your headline, then a square JPEG and a large PNG |
| **Product Cleanup White BG** | Cuts out the product, then a JPEG on white and a transparent PNG |
| **Thumbnail Cover System** | A vivid look, your title in white, then a JPEG |
| **Brand Watermark Export** | Your brand name in the corner, then a JPEG for a client |
| **Proof Sheet Handoff** | A soft look, then a half-size WebP to show around |

**Run Multiple Variants** runs one recipe several times with other words, for example the same poster with three
headlines.

## Project batch automation (queue to Activity)

In the **Batch** part of the panel:

- **Picked files**: press **Choose**, pick photos, then **Run Batch**. Each photo is opened, changed and exported on its
  own; the open document is not touched.
- **Project documents**: pick a project, then **Queue Project Batch**. The run works through the project in the
  background, and you follow it in **Activity**. Photos you edited before are taken as one flat picture.

Recipes with Content-Aware Fill, Match Color To Below or Extract Palette need a choice on each photo, so they cannot run
on a project.

## Activity

The button with the pulse line at the bottom of the window opens **Activity**: what runs, what waits for you, and what
is done, for looks, recipes and exports. There you can pause a run after the photo it is on, resume it, stop it, read
which photos were left out and why, and download the results as a table. Keep the window open while something runs. If
you closed it, open Activity again and press **Resume**.

## Write your own recipe

Under **Developer & Agent Integrations**, **Copy JSON** gives you the chosen recipe as a starting point. Paste your
version under **Import Recipe** and press **Validate and Save**. It is checked first, and mistakes are named.

```json
{
  "id": "sale-square",
  "name": "Sale square",
  "description": "A vivid look with a sale line",
  "loop": "social-variants",
  "tags": ["sale"],
  "parameters": [{ "id": "headline", "label": "Headline", "required": true, "defaultValue": "Sale ends Friday" }],
  "steps": [
    { "type": "apply-look-preset", "presetId": "vivid" },
    { "type": "add-text-layer", "text": { "content": "{{headline}}", "fontSize": 96, "color": "#ffffff" } },
    { "type": "export", "export": { "fileSuffix": "sale", "format": "jpeg", "quality": 0.9 } }
  ]
}
```

| Step | Needs |
| --- | --- |
| `apply-look-preset`, `apply-layer-style-preset`, `apply-text-style-preset` | `presetId` |
| `apply-photo-action` | `action`, for example `denoise`, `dehaze` or `halftone` |
| `add-text-layer` | `text.content`; if you like `position`, `fontSize` (6 to 2000 px), `color`, `align` |
| `set-foreground-color`, `set-background-color` | `color` as `#rrggbb` |
| `resize-canvas` | `width`, `height`; if you like `anchor` |
| `isolate-subject` | Nothing. Cuts out the main subject |
| `fit-to-window` | Nothing |
| `export` | `fileSuffix`, and `format`: `png`, `jpeg` or `webp`; if you like `scale`, `quality`, `background` |
| `operator-note` | `note`: a reminder for the person, shown while it runs |

`loop` is one of `social-variants`, `product-cleanup`, `thumbnail-cover`, `watermark-branding`, `proofing-handoff`. A
word in double braces is filled in when the recipe runs. Unknown fields are refused. To check a file without the app,
run `npm run automation:validate -- --recipe my-recipe.json`. For scripts and AI agents, the same steps are available as
commands and tools: see [Automation for scripts and agents](../AUTOMATION.md). Programs can also change the strength of
an existing adjustment, remove one, or update an existing text layer in one undoable step.

## Use a saved project look from the command line

A look you saved in a project can be run on that project without clicking. The command opens the app in a browser on
your computer, with the profile folder that holds your projects:

```sh
npm run automation:project -- --url http://127.0.0.1:38100 --profile ./my-profile --command run.json --out ./receipt
```

`run.json` holds one command. The answer is printed and saved in the output folder, which must be new.

| Command | `payload` | Gives |
| --- | --- | --- |
| `list-projects` | none | Projects and their ids |
| `list-project-documents` | `projectId` | Photos and their ids |
| `list-project-looks` | `projectId` | Looks, versions, settings, and how many photos have each |
| `list-project-photo-measurements` | `projectId` | Size and shape of each photo, and whether its background is plain, as far as known |
| `run-project-look` | `projectId`, `methodId`; `version` and `documentIds` if you like | Prepares results, up to 256 photos a run |
| `get-project-look-results` | `projectId`, `methodId`; `jobId` if you like | For each photo: ready, needs a check with the reason, or no look yet |

```json
{ "command": "run-project-look", "payload": { "projectId": "p", "methodId": "studio" } }
```

The results are drafts. Open the project in the app and press **Keep** on the ones you want. The command waits up to 15
minutes (`--timeout-seconds` changes that) and ends with `0` when at least one result is ready, `2` when the run stopped
without one, `3` when it was refused, and `124` when the time ran out; you can go on with the run in Activity.
`npx vite-node scripts/automation-project.ts --help` prints everything.

For a whole folder without a project, see [Run a saved look on a folder](saved-look-cli.md).

## Optional General Image Task

Bigger changes, such as taking a person out of a busy photo or adding something to it, are made by the **image engine**.
It uses an online AI service and can cost money. How to turn it on, what it sends and what it cannot do is on its own
page: [The image engine](general-image-editing.md).
