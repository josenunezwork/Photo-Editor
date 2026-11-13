# Common workflows

Start with the outcome heading that matches your task. Each route names its preconditions, the current menu path, and the result you should check before moving on.

Use these short routes when you know the result you want but not where GIMPshop Web puts the
controls. They describe the current browser app: normal editing stays on this device. Cloud backup
is the hosted build's only project-file upload and is enabled per project. Separately, a configured
hosted Agent Run can send one explicitly selected and consented bounded turn through its service;
the `agentic` artifact can contact a provider only after you select that source and arm a run with
your own key.

Each workflow ends with the boundary that matters. Follow the linked reference chapter when you
need every option or failure state.

## Open work and keep it editable

**Outcome:** get an image on screen and preserve its layers and live effects.

1. From the **Project Hub**, choose **New Canvas**, **Open File**, or **Open Sample Document**.
2. Edit in the document tab that opens. Other tabs keep their own document, view, and History.
3. Before a major change, choose **File ▸ Save Project As…** and save a `.gimpshop` file.
4. If the tab limit is reached, save and close one document before opening another.

**Expected result:** `.gimpshop` preserves editable layers, masks, effects, text, vectors, guides,
and annotations. A browser session can hold at most **24** live document tabs, subject to the per-tab
and aggregate memory budgets.

**Boundary:** saving a project does not save Undo history. Exported raster files are flattened
delivery copies, not substitutes for an editable project.

See [Documents, tabs, and file formats](documents-and-files.md),
[History, undo, and the visual scrubber](history-and-undo.md), and
[Saving, exporting, and delivery](saving-and-export.md).

## Improve tone without baking pixels

**Outcome:** brighten, correct, or compare a photo while keeping the adjustment editable.

1. Select the target layer.
2. Open **Inspector**, choose **Add**, and select an adjustment such as
   **Brightness-Contrast**.
3. Adjust its controls. Use **Solo**, `Y`, or hold `\` to compare the effect with the original.
4. Leave the node in the effect stack so it can be changed, bypassed, reordered, or removed later.

**Expected result:** the canvas updates immediately, the Inspector shows a live node, and native
Undo remains available.

**Boundary:** **Layer ▸ Stamp Visible**, merge/flatten commands, photo actions, and exports write
rendered pixels. They are not equivalent when the desired result is an editable adjustment.

See [Non-destructive adjustments](adjustments.md),
[Layers, groups, and masks](layers.md), and [Filters and photo actions](filters.md).

## Repair a small blemish

**Outcome:** repair one small local spot without choosing a source first.

1. Select an unlocked raster layer.
2. Press `J` or choose **Healing Brush**.
3. With a brush no larger than 32 px, click the blemish once. **Spot Heal** chooses one bounded local
   source for that click.
4. When you need a specific texture—or use a larger brush—Alt/Option-click a source, then click the
   target.

**Expected result:** the repair becomes one **Healing brush** History entry. The sampled texture is
combined with the tone around the target.

**Boundary:** automatic source selection is one bounded spot per click, not a drag-to-heal gesture.
Healing refuses a locked or non-raster target, mask editing, Quick Mask, and unsupported transformed
layer cases rather than sampling an unsafe source.

See [Painting, filling, and retouching](painting.md).

## Create wrapped, editable text

**Outcome:** keep type editable while fitting it into a fixed area.

1. Press `T` or choose **Text**, then click the canvas and enter the text.
2. Select the text layer and open the Inspector's **Text box** section.
3. Set **Box W** and **Box H**. Box width wraps words.
4. Choose **Visible**, **Clip**, or **Auto-fit** from **Text box overflow**. **Auto-fit** reduces the
   rendered size to keep lines inside the box.
5. Use the layer-wide font, alignment, paragraph, decoration, and spacing controls as needed.

**Expected result:** the layer remains editable text. Its sidecar can preserve bounded character
style runs and paragraph overrides from supported import/project paths, while the Inspector controls
edit the layer defaults.

**Boundary:** **Rasterize text layer** keeps the pixels but ends editable type. **Return to point
text** removes the fixed box; point text breaks only at explicit newlines.

See [Text and vector layers](text-and-vector.md) and
[Saving, exporting, and delivery](saving-and-export.md).

## Return a waiting item to its decision surface

**Outcome:** find local work waiting for attention without treating the inbox as an execution queue.

1. In the **Project Hub**, choose **Review**.
2. Read the row's waiting state and consequence.
3. Choose **Open in Agent Run** or **Open in Jobs**.
4. Make the actual decision on that destination surface.

**Expected result:** the button navigates to the existing decision surface. It does not approve,
apply, resume, or alter the item by itself.

**Boundary:** **Waiting on You** is a partial, read-only projection. It can show parked assignments
and Automation Jobs needing attention; deferred decisions and repair offers are explicitly not
included yet. With nothing waiting the section says **Nothing is waiting on you** and names what
will appear there.

See [The Project Hub](project-hub.md), [Agent Run](agent-run.md), and
[Automation recipes](automation-recipes.md).

## Ask the local planner for a reviewed proposal

**Outcome:** describe a bounded edit while retaining explicit review and native Undo.

For the shorter route — describe the change in **Ask** itself and press **Keep** — see
[Ask](ask.md). The steps below leave Ask for the specialized Agent Run workspace.

1. Open **Ask** from the top-bar **Ask** button (accessible name **Open Ask**),
   **Window ▸ Panels ▸ Ask…**, or `Cmd/Ctrl+K` and search **Ask** — *agent run* still matches it.
   Then, in Ask, open **Advanced Details** and choose **End Ask & Open Agent Run**: the steps below
   are that workspace's **Ask**, **Watch** and **Decide** regions, not the Ask surface you came from.
2. In **Ask**, enter a concrete goal, such as “Increase the active layer’s brightness slightly.”
3. Choose **Prepare Exact Preview**, inspect the preview, and acknowledge the local-planner segment.
4. Choose **Ask Local Planner For A Proposal**.
5. Review the exact proposed operation in **Decide**. Approve only that displayed edit, then inspect
   the result and choose the appropriate keep/undo control.

**Expected result:** the keyless planner runs in this browser and proposes one validated operation at
a time. An accepted edit is an ordinary History command.

**Boundary:** the local planner has no filesystem, browser, script, save, export, batch, arbitrary
spatial, or general UI authority. A preview, segment acknowledgement, and per-edit review remain
separate gates; a proposal is not a quality guarantee.

See [Agent Run](agent-run.md), [Reviewed procedures](reviewed-procedures.md), and
[History, undo, and the visual scrubber](history-and-undo.md).

## Use a provider only in the `agentic` BYO-key artifact

**Outcome:** distinguish the default on-device planner from the optional browser-provider path.

1. Confirm that the build is the explicit `agentic` artifact, not the default standalone or hosted
   artifact.
2. Open **Provider keys**, supply your own supported provider key, and select that provider source.
3. Prepare and inspect the exact preview, then complete the run-bound arming/consent gesture.
4. Review every proposal and result through the same local gates used by other Agent Run sources.

**Expected result:** only the `agentic` artifact can offer these browser-native OpenAI or Gemini
sources. Storing a key makes a source selectable; it never authorizes a request on its own.

**Boundary:** standalone and hosted artifacts compile these transports out. The key is never written
to a project, recipe, receipt, export, or Cloud backup, and `auto` selection cannot spend it. A
shipped credential remains forbidden in every artifact.

See [Agent Run](agent-run.md) and
[ADR 0046](../adr/0046-byo-key-browser-provider-transport.md).

## Prepare a transparent web export

**Outcome:** inspect and export a scoped, size-controlled delivery image.

1. Choose **File ▸ Export for Web…** or press `Shift+Cmd/Ctrl+E`. In Essentials, choose **More
   export options** to reach the full form; Pro opens it directly.
2. Choose the format, output matte, metadata, and an **Export scope** of **Document**,
   **Selection**, or **Layer**.
3. Inspect **Preview backdrop** and **Encoded size**. Add responsive sizes if needed.
4. Choose **Export 1 Selected File** (or **Export N Selected Files**) only after checking the live
   preview.

**Expected result:** the current scope is encoded with the selected options. The canonical manual
capture shows a PNG on the **Grid** backdrop with **Layer** scope and a transparent **474 × 152**
source; those dimensions describe that sample layer, not a product limit or default.

**Boundary:** an export is rendered output and does not preserve editable `.gimpshop` structure.
AVIF appears only when the browser's encoder probe succeeds. The responsive-size queue holds at most
eight outputs.

See [Saving, exporting, and delivery](saving-and-export.md),
[Documents, tabs, and file formats](documents-and-files.md), and
[Colour, profiles, and scopes](color-management.md).
