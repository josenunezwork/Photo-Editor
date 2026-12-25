# Common workflows

Start with the outcome heading that matches your task. Each route names its preconditions, the current menu path, and the result you should check before moving on.

Use these short routes when you know the result you want but not where GIMPshop Web puts the
controls. They describe the current browser app: normal editing stays on this device. Cloud backup
is the hosted build's only project-file upload and is enabled per project. The `agentic` artifact can contact a provider only after you select that source and review the sharing card with your own key.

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
2. Open **Adjust**, choose **Add**, and select an adjustment such as
   **Brightness-Contrast**.
3. Adjust its controls. Use **Solo**, `Y`, or hold `\` to compare the effect with the original.
4. Leave the node in the effect stack so it can be changed, bypassed, reordered, or removed later.

**Expected result:** the canvas updates immediately, the Adjust panel shows a live node, and native
Undo remains available.

**Boundary:** **Layer ▸ Merge ▸ Stamp Visible**, merge/flatten commands, photo actions, and exports write
rendered pixels. They are not equivalent when the desired result is an editable adjustment.

See [Non-destructive adjustments](adjustments.md),
[Layers, groups, and masks](layers.md), and [Filters and photo actions](filters.md).

## Repair a small blemish

**Outcome:** repair one small local spot without choosing a source first.

1. Select an unlocked pixel layer.
2. Press `J` or choose **Healing Brush**.
3. Make the ring about as large as the blemish, up to 384 px, and click it once. The whole spot goes, with its soft edge.
4. Drag along a scratch to take it off in one stroke.
5. When you need a specific texture, Alt/Option-click it first, then paint over the blemish.

**Expected result:** the repair becomes one **Healing brush** History entry. The sampled texture is
combined with the tone around the target.

**Boundary:** where nothing nearby fits, the photo stays as it is and a notice suggests **Clone** or
**Content-Aware Fill**. Healing refuses a locked or non-raster target, mask editing and Quick Mask. A straightened, turned or resized photo heals
like any other.

See [Painting, filling, and retouching](painting.md).

## Make a product photo ready for a shop

**Outcome:** the product straight, on a white square, with a soft shadow.

1. Open one product photo. A plain, light backdrop works best.
2. Choose **Image ▸ Make Shop-Ready**. The app finds the product on this device.
3. In the card, switch **Straighten**, **Background**, **Shadow**, **Light** and **Square** on or off.
4. If the card doubts the cut-out, choose **Mend Cut-Out** and correct the edge first.
5. Choose **Export for Shop…**.

**Expected result:** a mask on the photo, a **White Background** layer and a **Shadow** layer, in one **Make Shop-Ready**
History step.

**Boundary:** it works on one visible photo layer without a mask. For all photos of a project at once, see
[Make a whole project shop-ready](project-hub.md#make-a-whole-project-shop-ready); for folders from the command line,
[Prepare a shop catalog](catalogue.md).

## Create wrapped, editable text

**Outcome:** keep type editable while fitting it into a fixed area.

1. Press `T` or choose **Text**, then click the canvas and enter the text.
2. Select the text layer and open the Adjust panel's **Text box** section.
3. Set **Box width** and **Box height**. Box width wraps words.
4. Choose **Visible**, **Clip**, or **Auto-fit** from **Text box overflow**. **Auto-fit** reduces the
   rendered size to keep lines inside the box.
5. Use the layer-wide font, alignment, paragraph, decoration, and spacing controls as needed.

**Expected result:** the layer remains editable text. Its sidecar can preserve bounded character
style runs and paragraph overrides from supported import/project paths, while the Adjust panel controls
edit the layer defaults.

**Boundary:** **Rasterize text layer** keeps the pixels but ends editable type. **Remove Text
Box** removes the fixed box; the text then breaks only at explicit newlines.

See [Text and vector layers](text-and-vector.md) and
[Saving, exporting, and delivery](saving-and-export.md).

## Return a waiting item to its decision surface

**Outcome:** open local work that is ready for a decision.

1. In the **Project Hub**, find the waiting line on the project card or page.
2. Select the line to open the relevant section. If **Activity** is visible, you can also open it
   and choose **Open Project** or **Review Results**.
3. Review the results and use the controls there to make your decision.

**Expected result:** opening a result leaves the photo as it was. Use **Keep** when you want to
apply the prepared edit.

See [The Project Hub](project-hub.md) and
[Automation recipes](automation-recipes.md).

## Ask for a photo edit

**Outcome:** review a draft on the photo before applying an editable change.

1. Open **Ask** from the top bar, **Window ▸ Ask…**, or Search Commands.
2. Enter a request or select a starting point such as **Warmer**.
3. Inspect the draft and choose **Keep**. Use **Undo** to reverse the kept edit.

The on-device route needs no provider. In the `agentic` artifact, **Use a Model** requires explicit review of what is shared before a request is sent. See [Ask](ask.md) for available treatments and boundaries.

## Prepare a transparent web export

**Outcome:** inspect and export a scoped, size-controlled delivery image.

1. Choose **File ▸ Export Image…** or press `Shift+Cmd/Ctrl+E`. Choose **More
   options** to reach the scope and metadata.
2. Choose the format, output matte, metadata, and **What to export**: **Document**,
   **Selection**, or **Layer**.
3. Inspect **Show preview on** and **File size**; type a **Largest file** when the site has a limit. Add responsive sizes if needed.
4. Press the export button (it names the format and size, or **Export N Files**) only after checking the live
   preview.

**Expected result:** the current scope is encoded with the selected options. The canonical manual
capture shows a PNG on the **Grid** backdrop with **Layer** scope and a transparent **474 × 152**
source; those dimensions describe that sample layer, not a product limit or default.

**Boundary:** an export is rendered output and does not preserve editable `.gimpshop` structure.
AVIF appears only when the browser's encoder probe succeeds. The responsive-size queue holds at most
eight outputs.

See [Saving, exporting, and delivery](saving-and-export.md),
[Documents, tabs, and file formats](documents-and-files.md), and
[Color, profiles, and scopes](color-management.md).
