# Glossary

For people who work on the code. The words a person sees on the screen are the words we use in the code, too. When a
label changes, the new word goes into the table and the old one under "Not" (see [AGENTS.md](../AGENTS.md)). Ids, stored
keys, `data-` attributes and chunk names keep their older words, because changing them would break saved work.

## Editor and shell vocabulary

| Say | What it is | Where | Not |
| --- | --- | --- | --- |
| Shell | The frame of the app around the photo, and what it remembers | `src/ui/layout/`, `src/lib/shell/` | |
| Top row | The bar across the top: brand, menus, Ask, the Essentials and Pro switch, command search. `TopBar` draws the row, `MenuBar` only its menus | `src/ui/layout/` | top bar parts |
| Essentials and Pro | The two workspaces: which controls and panels show | `src/lib/shell/`, `src/state/slices/` | |
| Editor chrome | Tool options, toolbar, document tabs, panels and status bar, which arrive in one file after the start. `lazyEditorChrome.ts` loads them, `EditorChromeSkeleton` holds their places | `src/ui/layout/` | editor surfaces |
| Ask button | The button in the top row that opens Ask and lights up while Ask works or a draft waits (`AskTopBarButton`) | `src/ui/layout/` | local agent run shortcut |
| Ask panel | The panel beside the photo that holds Ask (`AskPanel.tsx`); `agentWorkspaceLayout.ts` remembers its width | `src/ui/automation/agentRun/workspace/`, `src/lib/shell/` | agent workspace shell |
| Next-steps strip | The small bar over the photo in Essentials with up to three suggested commands and Ask. `nextStepsStrip.ts` decides when it shows, `contextualCommands.ts` picks the commands | `src/ui/canvas/overlay/`, `src/lib/shell/` | contextual action bar |
| Tool option controls | The sliders and switches in the row above the photo. `toolOptionControls.ts` describes them, `ToolOptionsBar.tsx` draws them | `src/lib/shell/`, `src/ui/layout/` | tool status |
| Status hint | The sentence in the status bar that says what the tool does next (`statusHints.ts`) | `src/lib/shell/` | tool hint: `ToolHint` is the hint shown once on the photo |
| Readout | The small plate of figures on the photo during a drag (`photoReadoutText.ts`) | `src/ui/canvas/` | HUD pill: only the performance display is a HUD |
| View bar | Zoom and view control at the bottom right of the photo (`CanvasViewBar`) | `src/ui/canvas/overlay/`, `src/lib/shell/` | canvas HUD |
| Selection bar | The bar on the photo with the size of a selection and its actions (`SelectionBar`) | `src/ui/canvas/`, `src/lib/selection/` | selection HUD |
| Crop frame | The box the Crop tool draws, with shade, grid and grips (`cropFramePainters.ts`) | `src/ui/canvas/overlay/` | geometry frame |
| Brush ring | The circle at the pointer that shows size and softness. `brushCursorRing.ts` measures it, `brushRingPainter.ts` draws it | `src/lib/shell/`, `src/ui/canvas/overlay/` | brush HUD, brush ring metrics |
| Photo frame | A shape a photo is seen through; several in a pattern are a collage, and the pattern is its layout | `src/lib/layer/`, `src/state/slices/photoFrameSlice.ts` | layout frame (that is guide data), New from Photos and New Collage from Photos (a person reads Photo Collage) |
| Sizes of a picture | The picture and what **Same in Another Size** made from it. They share a size link (`src/model/SizeLink.ts`); the size that has a change is the giver, one that lacks it is behind | `src/ui/canvas/another-size-lazy/`, `src/lib/document/` | variants, linked copies |
| Badge | A price or a few words on a drawn shape: a group with one live shape and one live text | `src/ui/badges/`, `src/lib/badge/`, `src/model/shapeWithWords.ts` | a count or mark on a control |
| Adjust panel | The panel with the selected layer's settings and its adjustments (`AdjustPanel.tsx`) | `src/ui/panels/`, `src/ui/panels/adjust/` | Properties panel, inspector |
| Adjustments list | The adjustments on the selected layer, applied from top to bottom | `src/ui/panels/adjust/` | effect workspace |
| Adjustment search | The Search box in the panel's Add picker (`adjustmentSearch.ts`) | `src/lib/shell/` | op search |
| Levels and Curves | The two tone editors over the histogram (`LevelsAndCurves.tsx`) | `src/ui/panels/adjust/` | tone widgets |
| Find in Layers | The search box at the top of the Layers panel. `src/lib/layer/layerSearch.ts` decides what matches | `src/ui/panels/`, `src/lib/layer/` | layer find tools |
| Filter dialog | The window a filter opens from the Filter menu, with its preview and loupe | `src/ui/dialogs/` | photo action |
| History | The steps of one document that Undo, Redo and the History panel walk through | `src/state/`, `src/ui/panels/` | |
| Bookmark (History) | A name a person gives to one step. It lasts for the session and holds no picture | `src/lib/history/`, `src/ui/panels/` | snapshot: that is a captured copy |
| History Brush | Paints a place of the chosen layer back as it was when the photo was opened, or at the step marked in History. `historyBrushPixels.ts` keeps those pixels, `layerPixelRecord.ts` knows how they were laid out anew since | `src/ui/canvas/hooks/`, `src/lib/document/` | |
| Save These Steps | The dialog that turns steps of the History into an automation (`SaveStepsDialog.tsx`) | `src/ui/panels/` | history recipe recorder |
| Open Documents | The list of all open documents (`OpenDocumentsDialog`) | `src/ui/layout/` | document navigator: the Navigator is the map of the photo |
| Recent files | The names of files opened before; no pictures (`recentFiles.ts`) | `src/lib/recent/` | a bare "recent" |
| Safety copy | A project's copy in a folder the person picked, written by itself after each change and brought back with **Bring Back Projects** | `src/lib/library/safetyCopies/`, `src/ui/projects/safety-copies-lazy/` | auto backup; **Back Up Project** makes one file by hand, Cloud backup is the hosted version's |
| Project file | One photo with its layers, `.gates`. A whole project in one file is a project archive, `.gatesproject`; a person makes one with **Back Up Project**. Files from an earlier version end in `.gimpshop` and `.gimpshoproj`, and the code still calls the format gimpshop | `src/lib/project/` | |
| Export encoder | Turns finished pixels into the bytes of one format (`exportEncoders.ts`); `exportFormats.ts` lists the formats | `src/lib/export/` | encode, encoding |
| Export size presets | Saved sets of sizes for an export (`exportSizePresets.ts`) | `src/lib/export/`, `src/ui/dialogs/` | workspace |
| AI mark | The entry in a file that says an image model painted the picture or a part of it. A layer remembers it (`aiMade`), `aiMark.ts` holds the switch, `metadata.ts` writes it | `src/lib/layer/`, `src/lib/export/` | watermark, AI label |

## Projects and Ask

| Say | What it is | Where | Not |
| --- | --- | --- | --- |
| Start, Projects | The full-screen part of the app around the editor. The code calls the frame the hub and the store behind it the library | `src/ui/hub/`, `src/ui/projects/`, `src/lib/library/` | |
| Project status band | The line above a project's photos that says where the work stands and what comes next | `src/ui/projects/catalogue-flow/` | catalogue band |
| Project undo stack | The saved changes to a project that Undo on the project screens walks through; `recordedWrite` is the only way in | `src/state/` | project change order |
| Looks window | Where a project's Looks are made, tried, applied and reviewed (`ProjectLooksDialog.tsx`). The stored form of a project Look is called a method | `src/ui/projects/project-methods-lazy/` | methods dialog |
| Look results review | The page of that window where a person keeps or drops results (`LookResultsReview.tsx`) | `src/ui/projects/project-methods-lazy/` | project method review |
| Check Consistency | Lists the photos that do not match the rest (`ConsistencyDialog.tsx`) | `src/ui/projects/consistency/` | catalogue check |
| Destinations | The shops and folders a project is exported to, and what each still needs | `src/ui/projects/destinations/`, `src/lib/library/deliverables/` | deliverables |
| Activity | The list of runs on this device (`ActivityDialog.tsx`); one run is a job in the code | `src/ui/automation/jobs/`, `src/lib/automation/project/jobs/` | jobs dialog |
| Apply Recorded Steps | The window that runs saved steps on many photos | `src/ui/automation/applyRecordedSteps/` | project mission |
| Automation, recipe | Saved editing steps as a JSON file. A person sees "automation", the code says recipe | `src/lib/automation/recipe/` | |
| Ask | The one assistant, beside the photo. The folders and ids called `agentRun` mean Ask; the older workspace of that name is gone | `src/ui/automation/agentRun/`, `src/lib/automation/agent/creativePartner/` | Agent Run |
| Draft, Keep | What Ask shows before anything changes; Keep applies it at full size as one step in History | `src/ui/automation/agentRun/creative/` | |
| Image engine | The optional helper on this computer that does the larger edits for Ask | `src/lib/automation/generalImage/`, `src/automationRuntime/generalImage/` | a second assistant |
| Area edit | An engine edit inside a marked part of the photo; nothing outside changes | `src/ui/automation/agentRun/creative/partner/area/` | |

## Words of the automation code

| Word | What it means here | Where |
| --- | --- | --- |
| Task pack, job sheet, brief | Three ways to make recipes: a brief is planned into a job sheet, and each row of it fills in a task pack | `src/lib/automation/recipe/` |
| Procedure | An older JSON language for checked editor steps. V3 names the language, M one way to run it | `src/lib/automation/procedure/` |
| Treatment | A planned set of image changes, from screens that are gone; the command line and the checked operations remain | `src/lib/automation/project/`, `src/lib/automation/spatial/` |
| Canary | A trial on one photo that a person looks at before the rest runs | `src/lib/automation/project/` |
| Companion | A small server on this computer that holds the provider key, so that the page never sees it | `src/lib/automation/provider/` |
| Cassette | A recorded provider answer without keys, played back in tests | `src/lib/automation/provider/` |
| Proposal | One change that a model suggests and our parser accepted. It may be run only after approval | `src/lib/automation/agent/` |
| Grant | Permission with a limited reach and life | `src/lib/automation/agent/trust/` |
| Witness | A revision number or digest that proves a later step still works on what was reviewed | `src/lib/automation/core/` |
| Receipt | A record of what a step tried and did. It proves, but permits nothing | `src/lib/automation/agent/run/` |
| Checkpoint | Saved progress of a run. Resuming asks for consent again | `src/lib/automation/procedure/` |
| Reference image | A generated picture kept on this device with a record of where it came from | `src/lib/referenceImages/` |

## Directory homonyms

The same name in different places. The full path tells them apart.

| Name | Where, and what each is |
| --- | --- |
| `project` | `src/lib/project/` reads and writes project files; `src/ui/projects/` holds the project screens; `src/lib/automation/project/` runs work over many photos |
| `recipe` | `src/lib/automation/recipe/` defines and runs recipes; `src/lib/automation/agent/recipe/` turns recipe steps into proposals |
| `layer` | `src/lib/layer/` changes layers for the whole editor; `src/lib/automation/agent/layer/` checks and runs a model's layer changes |
| `automation` | `src/lib/automation/` holds the rules, `src/ui/automation/` the screens, `src/automationRuntime/` the long-running parts |
| `hooks` | `src/ui/hooks/` is shared; `src/ui/canvas/hooks/` is drawing, pointer and document work on the canvas |
| `history` | `src/state/` holds the steps; `src/lib/history/` adds bookmarks, summaries and thumbnails and is no second history |
| `guards.ts` | `src/lib/guards.ts` tells an object from the rest; `src/lib/automation/guards.ts` also refuses hidden and computed fields in data from outside |

## Mechanical vocabulary

Comments may use these words without explaining them; any other special word is explained on first use in the file.
`npm run comments:check` reads this table.

| Word | What it means |
| --- | --- |
| Fence | A check that stops the work when what it relied on (a revision, an identity, a size) has changed |
| Mint | To create a token that only its owner can create, so that nothing outside can forge it |
| Lease | The sole use of a shared place for a while; its owner can refuse it or take it back |
| Speculative | Shown on the canvas as a suggestion only: never saved, never in History, gone when the offer ends |
| Audition | A result shown on the photo before anything is applied; the person keeps it or lets it go |
| Peek | A view that lasts while a key or button is held and changes nothing |
| Plane | One drawing surface stacked over the photo, with its own beginning and end |
| Carrier | The picture that brings a suggestion's pixels into the compositor and is released with its plane |
| Seat | The fixed place of a floating control over the photo |
| Seam | The small, typed surface through which one part of the code reaches another |
| Quarantine | A command or change that failed its check and stays unusable until it is cleared on purpose |
| Fuse | A limit of the device that trips once and stays tripped until the tab is closed |
