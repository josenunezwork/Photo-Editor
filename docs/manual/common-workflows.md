# Common workflows

Start here to get a dependable result, then follow the linked chapter when you need the full
reference. These workflows assume a WebGL2-capable browser and that **Cmd** means **Ctrl** on
Windows and Linux. The Project Hub is the starting point; open or create a document before using
editor commands that need one.

## Choose what you want to accomplish

| Outcome | Start here | Detailed reference |
| --- | --- | --- |
| Edit one photo and deliver an image | [Open, edit, save, export](#open-edit-save-and-export) | [Saving and export](saving-and-export.md) |
| Isolate or repair part of an image | [Select, refine, and mask](#select-refine-and-mask-a-region) | [Selections](selections.md) |
| Change size, framing, or perspective | [Choose the right geometry tool](#choose-the-right-geometry-tool) | [Transform and crop](transform-and-crop.md) |
| Remove a small flaw or replace a region | [Retouch a region](#retouch-a-region) | [Painting](painting.md) |
| Improve tone, colour, or a look reversibly | [Build a non-destructive look](#build-a-non-destructive-tone-colour-or-look) | [Adjustments](adjustments.md) |
| Review and deliver a set of images | [Run a project workflow](#run-a-project-workflow) | [Project Hub](project-hub.md) |
| Decide between a manual and automation surface | [Choose an automation route](#choose-an-automation-route) | [Automation and agents](ai-and-automation.md) |
| Recover work or diagnose a problem | [Recover, troubleshoot, and work accessibly](#recover-troubleshoot-and-work-accessibly) | [Performance and privacy](performance-and-privacy.md) |

[![Project Hub Start section with the main create, open, folder, and sample routes](../screenshots/project-hub.jpg)](../screenshots/project-hub.jpg)

<sub>The Project Hub is the front door · choose the outcome first, then verify the named result and recovery signal below · click for full resolution</sub>

## Open, edit, save, and export

**Use this when:** you want one editable master plus a flat file to share.

**Before you start:** have a supported image, or choose **Open the sample document** from the Hub.
The editable master is a `.gimpshop` download; browser downloads are requests, so confirm the file
arrived where you expect.

1. In the Hub, choose **Open File**. To practise without your own file, choose
   **Open the sample document** instead.
2. For a safe first edit, open **Inspector**, expand **Looks**, and apply **Vivid**. Hovering or
   focusing only previews the look; click it or press **Enter** to add its two editable nodes.
3. Press **Cmd/Ctrl+Z** once to confirm the edit is reversible, then redo it with
   **Shift+Cmd/Ctrl+Z** if you want to keep it.
4. Choose **File ▸ Save Project As…**, give the download a `.gimpshop` name, and save the editable
   master. Reopening that master retains the layers and effects, but not the ordinary undo timeline.
5. Choose **File ▸ Export for Web…**, explicitly select **Document**, then choose the format,
   dimensions, and metadata for delivery.
   Use **Quick Export PNG** only when its fixed PNG output is what you want.
6. Check the downloaded flat file in its destination before closing the tab.

**Result:** a layered `.gimpshop` master and a separate flattened delivery file. See
[Saving a project](saving-and-export.md#saving-a-project-gimpshop) and
[Export for Web](saving-and-export.md#export-for-web--the-delivery-preview).

**If it does not work:** save and export are unavailable in the Hub; open a document first. If an
export fails, reduce output dimensions, free memory, or try another supported format.

**Next:** [Build a non-destructive look](#build-a-non-destructive-tone-colour-or-look) or
[Run a project workflow](#run-a-project-workflow).

## Select, refine, and mask a region

**Use this when:** only part of a layer should be edited, protected, or revealed.

**Before you start:** open a document and select the layer you intend to affect. A selection is a
document-wide coverage mask; it constrains compatible edits, but it is not itself a layer mask.

1. Choose **Marquee** (**M**) from the toolbar, then set **Rect** or **Ellipse** in Tool Options. In
   Essentials, open **More tools** for **Lasso**, **Magnetic Lasso**, or **Magic Wand**; Pro shows all
   four selection tools directly.
2. In Tool Options, choose **New**, **Add**, **Sub**, or **Int**, then mark the region.
3. Press **Shift+Q** for **Quick Mask** when an edge needs hand repair. Paint white to add selection
   coverage or use Eraser to remove it; the red overlay is the unselected area. Press **Shift+Q**
   again to return to marching ants.
4. Refine with **Select ▸ Feather…**, **Grow…**, **Shrink…**, **Border…**, or **Color Range…**.
5. To keep the reveal or conceal operation editable, choose
   **Layer ▸ Masks ▸ Add Mask from Selection**.
6. Press **Cmd/Ctrl+D** so the still-live selection does not also clip later mask painting. Confirm
   the mask thumbnail—not the pixel thumbnail—is active, then inspect and repair the edge at a useful
   zoom.

**Result:** the layer mask controls what is revealed without deleting the source pixels. Direct
painting and retouching still change raster pixels and rely on History or a saved version for
recovery.
See [selection tools](selections.md#the-selection-tools), [selection algebra](selections.md#selection-algebra-new-add-sub-int), and [painting into a mask](painting.md#painting-into-a-mask).

**If it does not work:** confirm the correct layer is active and unlocked. If an effect ignores the
selection, use an operation that respects it or convert the intent into a layer mask.

**Next:** [Retouch a region](#retouch-a-region) or [Build a non-destructive look](#build-a-non-destructive-tone-colour-or-look).

## Choose the right geometry tool

**Use this when:** you need to decide whether to alter framing, document dimensions, a layer, or the
image content itself.

**Before you start:** save a project or version before a large change. Geometry is undoable, but a
version survives the session where ordinary history does not.

1. Use the **Crop** tool to remove outer canvas area interactively; use
   **Image ▸ Crop to Selection** when the selection already defines the final frame.
2. Use **Image ▸ Canvas Size…** to change the document boundary without resampling layers.
3. Use **Image ▸ Image Size…** to resample the whole document when its pixel dimensions must change.
4. Use **Edit ▸ Free Transform** for one layer’s scale, rotation, skew, or perspective.
5. Under **Layer ▸ Transform**, choose **Fit Layer to Canvas/Selection** or
   **Fill Layer to Canvas/Selection** to scale one layer; choose **Crop Layer to Canvas/Selection**
   to cut that layer to the named boundary.
6. Use **Image ▸ Content-Aware Scale…** only when you want the document resized while attempting to preserve
   important image content; inspect the result before delivery.

**Perspective caution:** a perspective-warped layer is reliable for direct Free Transform and
translation, but current document crop/resize/flip/quarter-turn paths and some layer crop/rotation
paths do not consistently remap its four corners. Save a `.gimpshop` master, reset the perspective
before combining those operations, or verify every warped layer before delivery.

**Result:** the change is applied at the correct scope instead of accidentally resampling or
cropping the wrong thing. See [Transform and crop](transform-and-crop.md#the-one-idea-that-explains-the-rest).

**If it does not work:** check whether the target layer is locked, grouped, or an adjustment layer.
For an exact numeric result, prefer the relevant size dialog to drag handles.

**Next:** [Select, refine, and mask a region](#select-refine-and-mask-a-region) or
[Open, edit, save, and export](#open-edit-save-and-export).

## Retouch a region

**Use this when:** a small defect, duplicated object, or unwanted area needs a local repair.

**Before you start:** zoom in, work on the correct raster layer, and make a selection when the repair
must not spill outside an edge.

1. For a small blemish, press **J** or choose **More tools ▸ Healing Brush** in Essentials.
   **Alt/Option-click** a clean nearby source, then drag over the defect.
2. For literal pixel copying, press **S** or choose **More tools ▸ Clone**. **Alt/Option-click** the
   source, then drag over the target.
3. For an already selected unwanted region, choose **Edit ▸ Content-Aware Fill** when a synthesized
   surrounding fill is more useful than manual strokes.
4. Choose **Edit ▸ Smooth Fill (Poisson)** when smoothing the selected area is the intended repair.
5. Inspect at 100% and undo or adjust the selection if the repair crosses a meaningful edge.

**Result:** a local raster edit recorded in History. See [Clone](painting.md#clone),
[Healing Brush](painting.md#healing-brush), and [Repairing a selected region](painting.md#repairing-a-selected-region-instead-of-painting-it).

**If it does not work:** ensure a raster layer is active, it is not locked, and the selection is not
empty. Use Clone rather than Healing when exact texture transfer matters.

**Next:** [Open, edit, save, and export](#open-edit-save-and-export).

## Build a non-destructive tone, colour, or look

**Use this when:** you want to adjust exposure, contrast, colour, or a style and keep it editable.

**Before you start:** select the intended layer. Effects remain editable in that layer’s stack;
destructive photo actions are a different path.

1. Open **Inspector** in the right dock. Under **Adjustments & Filters**, choose **Add**, then start
   with **Brightness-Contrast**, **Levels**, or **Curves**.
2. Alternatively, choose a tone or colour operation near the bottom of **Image**, or a blur,
   sharpen, noise, pixel, stylise, or distort operation from **Filter**.
3. Reorder, toggle, or bypass stack entries to compare the result.
4. Apply a look preset when it is a good starting point, then revise the individual entries.
5. Save the project before exporting a flattened delivery copy.

**Result:** an editable effect stack, not baked pixel changes. See [Adding an operation](adjustments.md#adding-an-operation), [editing parameters](adjustments.md#editing-parameters), and [Looks](adjustments.md#looks-preset-stacks).

[![A Brightness-Contrast node selected in Inspector with Brightness and Contrast both set to 0.1](../screenshots/non-destructive-adjustment.jpg)](../screenshots/non-destructive-adjustment.jpg)

<sub>The capture scenario proves a real canvas-pixel change, native Undo and Redo, and pixel restoration after Undo · click for full resolution</sub>

**If it does not work:** check that the layer is visible and the effect is enabled; use an adjustment
layer when the intended target is the backdrop rather than a single layer.

**Next:** [Open, edit, save, and export](#open-edit-save-and-export).

## Run a project workflow

**Use this when:** you have a folder or set of files to review, edit, version, and deliver.

**Before you start:** create or open a Project in the Hub. Project metadata, versions, and snapshots
are local by default. Hosted Cloud backup is a separate, per-project opt-in and does not make
handle-backed originals or undo/recovery data leave the device. Keep a local `.gimpshop` master;
the current in-flight backup runner can miss an edit made while an earlier backup is completing.

1. In the Hub, create a project, then use **Add files…** or **Add folder…** to bring in candidates.
2. Use ratings and pick/reject flags, or open **Cull** for keyboard-first review.
3. Open a candidate and edit it. In Pro, open the **Project** panel and choose the control labelled
   **Add current document to _project name_** to store a Library snapshot, then reopen that snapshot
   from the project.
4. For a snapshot-backed document, use the history control labelled
   **Save a new version of _document name_** before a major revision. If that control is absent,
   save a `.gimpshop` master instead.
5. For a guaranteed output format, open the document in the editor and choose
   **File ▸ Export for Web…**. **Known limitation:** **Export shown**, **Export picks**, and the
   Project-panel **Export all documents (PNG)** action can retain a linked file's original bytes
   under a planned `.png` name; verify those downloads before delivery.

**Result:** an organised, locally stored project with cull decisions, versions, and deliberate
delivery files. See [Adding files](project-hub.md#adding-files-to-a-project), [Culling](project-hub.md#culling-star-ratings-and-pickreject-flags), and [Project-level delivery](saving-and-export.md#project-level-delivery-library).

[![Scene Study project with three local sample documents and review metadata](../screenshots/project-detail.jpg)](../screenshots/project-detail.jpg)

<sub>A populated local project · ratings and flags are review metadata, not proof that their persistence succeeded · click for full resolution</sub>

**If it does not work:** re-grant browser permission for a file-backed source, check Library storage,
or confirm that a browser download completed. A version is not a replacement for a `.gimpshop` or
external delivery copy.

**Next:** [Open, edit, save, and export](#open-edit-save-and-export).

## Choose an automation route

**Use this when:** you know the outcome but need the safest appropriate route to a proposal,
repeatable run, reviewed procedure, or manual edit.

**Before you start:** open a document if the route needs image state. A plan, preview, consent card,
or suggested command never grants mutation authority by itself.

1. Choose the **command palette** for a known command, tool, or menu action; open it with
   **Cmd/Ctrl+K** and launch the existing action.
2. Choose **Agent Run** from the top bar or **Window ▸ Panels ▸ Agent Run…** for the on-device local
   planner. State a bounded goal, then review the exact preview and proposal; acknowledgement and
   review remain required before a mutation.
3. Choose **Project Hub ▸ saved project ▸ Documents ▸ AI & Automation** for project-first planning,
   local region treatment, or optional provider-backed routes; read its privacy and consent
   boundary first.
4. Choose **Window ▸ Panels ▸ Open Automation Panel in Pro Workspace** from Essentials, or
   **Show Automation Panel** in Pro, for repeatable closed **Recipes**. Use the floating **Jobs**
   launcher for durable, reviewable batches; review the canary, progress, and download requests.
5. Open Agent Run, then choose its **Reviewed Procedure** tab when you have a supported procedure
   file and can inspect, bind, and step through its admitted operations.
6. Choose the manual tools when the outcome requires hands-on judgement, an unsupported action, or
   an operation you do not want an automation surface to attempt.

**Result:** a route that matches the intended authority and privacy boundary rather than treating a
planner as an executor. See [Agent Run](agent-run.md#what-agent-run-is-and-what-it-is-not),
[AI and Automation](ai-and-automation.md#read-this-before-you-use-it-for-privacy),
[Recipes](automation-recipes.md#what-a-recipe-is), and [Reviewed procedures](reviewed-procedures.md#how-do-i-run-a-reviewed-procedure).

[![Agent Run exact local preview with its no-network acknowledgement still unchecked](../screenshots/agent-run-local-preview.jpg)](../screenshots/agent-run-local-preview.jpg)

<sub>Preparing an exact preview grants no edit authority · the checked-in fixture makes zero requests to non-app origins · click for full resolution</sub>

**If it does not work:** read the disabled reason, keep the document and revision stable for the
review, and switch to a manual tool if the requested capability is not admitted.

**Next:** [Recover, troubleshoot, and work accessibly](#recover-troubleshoot-and-work-accessibly).

## Recover, troubleshoot, and work accessibly

**Use this when:** the app reopened after a crash, a command is unavailable, performance is tight, or
you need a keyboard or high-contrast route.

**Before you start:** do not dismiss a recovery prompt casually. In the current build, **Discard**,
**Esc**, the close button, and clicking outside **Restore previous tabs?** delete the listed
checkpoints. Choose **Restore** first if the work might matter.

1. Restore recovered tabs, then save an editable `.gimpshop` master promptly; recovery restores
   visible 8-bit pixels, masks, and selection, not ordinary undo history or full float precision.
2. Use the command palette for a command you cannot locate. It opens with **Cmd/Ctrl+K**; close it
   with **Esc** or its close button rather than expecting the shortcut to toggle it closed.
3. Check the History Memory tile and save a project or version before a snapshot-heavy change. At
   about 70% the bar becomes a brighter accent; at 90% it becomes danger.
4. For a diagnostic export, use the notification bell’s **Export diagnostics**, then review and
   redact it before sharing: it may contain the page URL, raw browser errors and stacks, module
   filenames, build identity, and user agent.
5. From a fresh page, press **Tab** to reveal **Skip to canvas** and activate it when you want to
   bypass the editor chrome. To use the tool palette, follow the normal Tab order to the
   **Editor tools** toolbar, then use **↑/↓**, **Home**, and **End** to move and select a tool. Use
   **Enter** or **Space** on a focused native History button. Turn on your operating system’s
   reduced-motion or forced-colors mode when needed.

**Result:** preserved recoverable work, a safer bug report, and a practical keyboard route. See
[Crash recovery](performance-and-privacy.md#crash-recovery-and-the-protection-indicator),
[History](history-and-undo.md#memory-accounting), and [Accessibility](accessibility.md#getting-around-with-the-keyboard).

[![History panel previewing an earlier opacity state without moving the live timeline](../screenshots/history-scrubber.jpg)](../screenshots/history-scrubber.jpg)

<sub>History visual scrub is read-only · the visibly soft enlargement records the current thumbnail-cache limitation · click for full resolution</sub>

**If it does not work:** save the current state, reduce document or output size, re-grant file
permission, and consult the relevant chapter’s troubleshooting section. The default standalone build
has no document-content upload path and blocks third-party connections, but same-origin app, asset,
and update traffic can still occur.

**Next:** return to the workflow above that matches the task.
