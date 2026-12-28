# Drive the editor from a program

What a person does with the menus, a program can do too: a script of yours, a coding agent, or another app on your
computer. This page helps you pick a way, shows a first example that works, and says what a program may not do.

To repeat an edit you made by hand, you need no program: [record it](manual/automations.md).

- [Which way fits](#which-way-fits)
- [In an open editor](#in-an-open-editor)
- [Recipes](#recipes)
- [Projects from the shell](#projects-from-the-shell)
- [Programs that speak MCP](#programs-that-speak-mcp)
- [With a model](#with-a-model)
- [What a program may not do](#what-a-program-may-not-do)
- [If you change this part of the code](#if-you-change-this-part-of-the-code)

## Which way fits

| You have | Use |
| --- | --- |
| A folder of pictures, and nobody needs to see the editor | The [batch tools](BATCH_TOOLS.md) |
| The editor open in a browser that your script controls | [The page's own functions](#in-an-open-editor) |
| Projects on this computer, and a shell | [`automation:project`](#projects-from-the-shell) |
| An AI app or an editor plugin that speaks MCP | [The local endpoint](#programs-that-speak-mcp) |
| A coding agent that should find its own way | The [agent kit](../automation-agent-kit/README.md); let the agent read [AGENT_RULES.md](../automation-agent-kit/AGENT_RULES.md) first |
| A sentence that a model should turn into an edit | In the app, [Ask](manual/ask.md); in a script, [a model](#with-a-model) |

The commands on this page run in a copy of this repository, after `npm ci`.

## In an open editor

Every copy of the app has the object `window.gimpshopAutomation`. It is there as soon as the page's `<html>` element says
`data-gimpshop-automation="ready"`, a moment after the first screen. Call it from Playwright with `page.evaluate`, or try it
in the browser's console. With a photo open:

```js
const editor = window.gimpshopAutomation;

const { commands } = editor.listEditorCommands({ query: 'dehaze' });     // find it
const { command } = editor.previewEditorCommand({ id: commands[0].id }); // read what it wants
const done = await editor.runEditorCommand({                             // run it
  id: command.id,
  parameters: { patchRadius: 7, omega: 0.9, smoothRadius: 20 },
});

done.outcome; // 'completed'
await editor.runEditorCommand({ id: 'editor.edit.undo' });
```

A search puts the best named command first. When no command has all the words, you get those that have most of them.

**One place of the photo.** The main thing as a whole is `editor.select.subject`. For any other place do not guess coordinates:
`editor.select.photo-map` numbers up to 60 parts of the photo and says of each where it lies, how large, of what color, how light and how
sharp it is. With `{ picture: true }` the answer also holds the photo with the numbers on it (`receipt.map.picture`, a JPEG as a data address:
hand it to your model as a picture, not as text). Then select by a sum, and run any command inside that selection:

```js
const { receipt } = await editor.runEditorCommand({ id: 'editor.select.photo-map', parameters: { picture: true } });
await editor.runEditorCommand({ id: 'editor.select.parts', parameters: { parts: '12 + 13 - 4, grow 3, soft 2' } });
```

One thing in light and shadow often has several numbers. The answer to `editor.select.parts` names the numbers beside what it selected, and
with `{ picture: true }` it holds a picture of it with the rest dark: look at it before you edit. A shadow, a glow or a patch of light has no sharp
edge: end the sum with `grow` and `soft`, each a hundredth of the photo's width, such as `grow 25, soft 25`.

A sum may also say `the darker half of 7`, `the left third of (9 + 10)`, `the lighter 20% of 5`, `the rim of 5, 8 wide`, `all - 6`, and after a
comma `shrink`, `smooth` or `fill`. The numbers stay with their places while the photo is edited.

To move a thing, select it without its shadow and run `editor.edit.move-a-thing` with `right` and `down` in pixels, below 0 for left and up.
Its shadow comes along, the place it left is filled, and one Undo puts it back.

Find, read, run: this works for every command of the menus. What you read in the second step:

| Field | Means |
| --- | --- |
| `enabled`, `disabledReason` | Whether it can run now and, if not, why, often with the command that helps |
| `parameters` | The values it takes without opening a window, with their limits. Give every one that is neither marked `optional` nor has a `default`; what you leave out takes that `default`, or is as the command's own window starts, and a refusal says when it is needed after all. A value outside the limits is refused, not corrected, and the refusal names it. `text` is shown as it is and never opened or run; `layer` counts from the top of the Layers panel, 0 is the chosen one; `number` for an adjustment counts from the newest, starting at 1 |
| `requiresInput` | Without `parameters`, it opens a window for a person. Add `allowUi: true` only when somebody sits there |
| `requiresConfirmation` | It deletes something, or it reaches outside the editor (files, downloads, the clipboard). Add `confirmed: true` only when the person has said yes |

What you get back in `outcome`:

| Outcome | Means |
| --- | --- |
| `completed` | The change is there |
| `invoked` | It started and something changed, but the editor cannot say whether it has finished |
| `opened-ui` | A window is open and waits for a person |
| `unverified` | It ran, and the editor saw no change. `reason` says why, when the editor knows. With `found: 0` in `receipt` it looked for something in the photo, such as a sky, and there is none. Look before you go on |

A refused command throws an error. Its message says why, and its `code` is one of a fixed list, such as `params-invalid`,
`input-required` or `command-disabled`.

Some commands look for something first and then repair it: Find Specks, Find Cables and Wires, Hide Private Details, Touch Up
Portrait, Clean Up a Page and Restore Old Photo. With values they do both in one step. Their `receipt` says how many they
`found` and where: each place is `x`, `y`, `width` and `height` in pixels of the photo as it is afterwards, at most 100 of them.
When there was nothing to do, the outcome is `unverified` and `receipt.reason` says why.

Hide Private Details covers only what it is sure of. Everything else it saw is in `stillVisible`, with `why`: `unsure` or
`not asked for`. Look at those places, and at the whole picture: it can miss some. What it hid cannot be brought back from an
exported picture.

### A folder, one photo at a time

Open the photos you need, run the command on each, and save each one. Numbers of open photos are in `getStatus().openPhotos`.

- **Like this one.** Open the photo before and after your edit first, then each other photo:
  `editor.image.learn-from-pair` with `before: 1, after: 2` reads what light and color were changed and does the same to the photo
  in front, as adjustments. It learns light and color only, not a crop or a repair. No model is asked.
- **Straighten.** For files, `npm run photos:check -- --in photos --out NEW_DIR --straighten` measures each photo and turns the
  crooked ones. In the editor, read the angle off an edge that should be level or upright, then `editor.image.rotate-by-angle`
  with `degrees` (above 0 turns clockwise) and `corners: 'crop'`. Look at the result: a thing that stands near the border can
  lose a piece, and `'keep'` keeps all of it.

### More functions

| For | Functions |
| --- | --- |
| What is open | `getStatus()`: photo, size, top-down `layers` (up to 100, each with the names of its `adjustments`), `activeLayer.adjustments` (newest first; `changes` says whether one works on the whole layer or only on the area that was selected), selection, Undo steps (`history.latestSteps` names the last 20, newest first), and all `openPhotos`, one of them `inFront`; `editor.window.open-documents` (`photo`) brings another to the front; use `editor.layer.choose-layer` (`number`) and `editor.layer.choose-layers` (`from`, `to`) to switch layers without adding History |
| Pictures in | `openImageDataUrl({ dataUrl, name, mode })` with a PNG, JPEG or WebP; `mode` is `open` for a new tab or `place` for a layer. `createBlankDocument({ width, height, name })` |
| Light and color | `correctPhotoTone(policy)`: measures the photo, corrects within the limits you set, and says what it left alone |
| Recipes | `listRecipes()`, `validateRecipe(recipe)`, `runRecipeById(id, values)`, `runRecipeJson(json, values)`, `runRecipeVariantsById(id, jobs)`, `importRecipeJson(json)`; `values` fills in the recipe's words |
| Projects | `listProjects()`, `createProject(name)`, `addPhotosToProject()`, `queryProjectDocuments()`, `openProjectDocument(projectId, documentId)`, `setDocumentRating()`, `setDocumentFlag()`, `renameDocuments()`, `exportDocuments()` |
| Versions | `saveDocumentVersion()`, `listVersions()`, `restoreVersion()` |
| Many photos | `runProjectBatch()` and `runProjectSelection()` for a recipe, `runProjectLook()` for a saved look, `getProjectBatchStatus()` |

`editor.file.export-as` saves the open photo with values: `format`, `name`, `width`, `quality`, `maxKilobytes` and `photoData`.
Exports arrive as downloads; in Playwright, wait for the `download` event. All functions and all their fields stand in
[gimpshop-automation-tools.json](generated/gimpshop-automation-tools.json), which you can also hand to a model as its list of
tools. `getManifest()` returns the same.

### When a script cannot reach that object

**Send an event.** A browser extension, for example, shares the page's events but not its objects. The commands are the
same, with dashes in their names:

```js
window.addEventListener('gimpshop:automation-result', (event) => console.log(event.detail), { once: true });
window.dispatchEvent(new CustomEvent('gimpshop:automation-command', {
  detail: { id: 'my-1', command: 'run-editor-command', payload: { id: 'editor.image.exposure' } },
}));
```

The answer has your `id`, `ok`, and `result` or `error`.

**Use the box.** An agent that can only look and click switches to **Pro**, opens the **Automation** panel, then
**Developer & Agent Integrations**, pastes `{ "command": "…", "payload": { … } }` into **Agent Command** and presses **Run Agent Command**.

## Recipes

A recipe is a list of steps in a file: a look, a headline, an export. How to write one, and every step there is, is in
[Recipes](manual/automation-recipes.md). `npm run automation:validate -- --recipe my-recipe.json` checks a file without the
app; `--command my-command.json` does the same for a command.

## Projects from the shell

`automation:project` opens the app in a browser, runs one command on the projects in that browser profile, and prints the
answer. It works with an app on this computer only, so start one first, for example with `npm run dev`.

```sh
npm run automation:project -- --url http://127.0.0.1:5173 --profile ./my-profile --command add.json --out ./answer-1
```

| `add.json` holds | Gives |
| --- | --- |
| `{ "command": "create-project", "payload": { "name": "Spring" } }` | The project and its `id` |
| `{ "command": "add-photos-to-project", "payload": { "projectId": "…", "paths": ["/photos/cup.jpg"] } }` | The ids of the photos, and what was skipped |
| `{ "command": "query-project-documents", "payload": { "projectId": "…", "query": { "rating": 4 } } }` | The photos with four stars or more, 50 at a time; go on from `nextOffset` |
| `{ "command": "export-documents", "payload": { "projectId": "…", "documentIds": ["…"], "preset": { "format": "jpeg", "longEdge": 2000, "quality": 0.9 } } }` | The files, written into the output folder. Nothing is enlarged |

- The profile is a folder of your choice. Use the same one each time: the projects live in it.
- The output folder must be new each time.
- Looks from the shell, and what the exit codes mean, are in
  [Saved looks from the command line](manual/automation-recipes.md#use-a-saved-project-look-from-the-command-line).

## Programs that speak MCP

An AI app or an editor plugin on this computer can send commands to the editor you have open:

```sh
npm run automation:mcp-companion
claude mcp add --transport http gimpshop http://127.0.0.1:5173/__gimpshop/mcp
```

The first line starts the app with the endpoint. The second is how one such program learns the address; others have a
setting for it.

**Nothing runs by itself**, not even a question about the open photo. A command waits in the **Automation** panel (in Pro,
under **Developer & Agent Integrations**), marked **External · MCP**. You press **Load Into Agent Command**, then **Run Agent Command**, or
**Dismiss**. The program then reads the answer with `gimpshop-request-status`. Up to eight commands wait at a time, ten minutes
each, and only while the panel is open does the app look for them.

The endpoint exists only in this development server, never in a finished build, and answers only programs on the same computer
that are not web pages. All its tools: [mcp-tool-catalog.json](generated/mcp-tool-catalog.json).

## With a model

A script can hand a model a sentence and get back a command for the editor:

```sh
npm run automation:ai-edit -- --mock --instruction "Denoise this image" --out ./report.json
```

- `--mock` is a free rehearsal without a model or a key. The command is in the report under `agentCommandJsons`.
- `--live --allow-remote-content` instead of `--mock` asks a real model. Your sentence, and the picture if you add `--image`,
  go to the provider and cost money there. Gemini is asked by default, with the key in `GEMINI_API_KEY` or
  `GOOGLE_API_KEY`; `--provider openai` uses `OPENAI_API_KEY`.
- To give several pictures the treatment that turned one picture into another, use `npm run automation:ai-treatment-run`.
  It stops after the first picture, so that you can look at it before the rest.

Keys stay in the environment of your shell. Never write one into a command, a recipe or a page: the functions in the
browser take none.

## What a program may not do

- **More than a person at the window.** There is no command for a shell, for code, for a web address or for reading your
  disk. Pictures come in as data, or as paths that you give to `automation:project`.
- **Decide for the person.** Deleting, exporting and copying need `confirmed: true`. Results of a look wait until
  somebody presses **Keep**.
- **Work in two places at once.** Commands take turns, also across several tabs of the app. If the browser cannot arrange
  that, nothing runs; `getStatus().automationExecution` says so.
- **Hide its traces.** Every edit of an open photo is a step in History that Undo takes back.

## If you change this part of the code

- **One list declares every command:** `src/lib/automation/recipe/commandManifest.ts`. The page's functions, the events, the
  box, the endpoint and the agent kit all come from it. A new menu command reaches programs by itself, and
  `npm run agent:parity:check` asks for a decision about it.
- **How well a program manages:** `scripts/agent-exam/run.ts` gives sixty wishes to an AI program that has only these commands, and
  looks at the photo afterwards. It is run by hand; how, stands at its top.
- **Do not edit what is generated:** `docs/generated/` and `automation-agent-kit/`. Run `npm run automation:manifest` and
  `npm run automation:agent-kit`; `npm run automation:artifacts:check` compares.
- **Why it is built this way:** [the endpoint for other programs](adr/0015-mcp-companion-endpoint.md),
  [Ask as the only place for AI](adr/0101-ask-only-ai-surface.md). How the parts fit together is in
  [Architecture](ARCHITECTURE.md#automation-architecture).

### Checks that ask a real model

`npm run automation:agent-eval-ladder` checks the planning code without a model. The commands with `gemini` in their name ask
one and cost money. Five of them can keep the model's answers with `--record` and use them again with `--replay`, which
needs no key and no network: `automation:agent-gemini-canary`, `automation:agent-invariant-gemini-canary`,
`automation:agent-gemini-replay-canary`, `automation:agent-gemini-eval` and `automation:gemini-workflow-canary`. In CI,
`npm run automation:cassette-replay` plays back what was recorded; with nothing recorded, it says so and passes.

**The corpus ships empty and is never fabricated.** A recording may come only from `--record` with a real key; how, and what
to change afterwards, is in [tests/cassettes](../tests/cassettes/README.md).
