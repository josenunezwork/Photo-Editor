# The pixel provenance inspector

The Pixel Provenance Inspector answers one question: *why is this pixel this colour?* You point at a
single pixel, and the app replays the compositor's own pipeline for that coordinate — the source
sample, every adjustment node in order, every enabled layer style, the mask, the opacity, and the
blend with the backdrop — and shows you the colour after each of those checkpoints, for every visible
layer.

It is a read-only tool. It makes no edit, adds no history entry, does not mark the document dirty,
and produces no file. It is also a one-shot tool: one click gives you one snapshot. Nothing keeps
updating afterwards.

[![Pixel Provenance Inspector showing ordered GPU checkpoints for one layered-sample texel](../screenshots/pixel-provenance.jpg)](../screenshots/pixel-provenance.jpg)

<sub>Fixed layered-sample texel · compositor stages stay in pipeline order · inspection adds no edit or History entry · click for full resolution</sub>

## What the inspector is, and what it is not

**It is** a set of real renders. Each row you see is a colour that the WebGL compositor actually
produced for a variant of your document in which everything after that checkpoint has been
temporarily removed. No blend equation, mask, layer style, clipping rule, or operation is
re-implemented in TypeScript for the purpose of explaining it — the same shaders that draw your
canvas produce the numbers in the table.

**It is not** a colour picker, an eyedropper, or a measurement tool for exports. It reports what
the on-screen composite contains at one coordinate, broken down by stage. If you want a colour to
paint with, use the eyedropper; if you want statistics for the whole image, use the Scopes panel.

**It is not** an automation surface. It is available only through the editor UI, which means
it stays searchable in the command palette for you but is withheld from the agent command registry.
Automation callers cannot open it or read its values.

## Opening the inspector

1. Open or create a document. The command is disabled without one, and the menu explains why:
   **Open or create a document before inspecting pixel provenance**.
2. Choose **View ▸ Inspect Pixel Provenance** in the Pro workspace (or press `Cmd+K` / `Ctrl+K` in
   either Essentials or Pro and search `inspect pixel` — the entry is titled **Inspect Pixel
   Provenance** and is grouped under **View**). There is no keyboard shortcut for this command.
3. The pointer becomes a crosshair over the canvas and a notice appears:
   **Click the image to inspect its pixel provenance.**
4. Click one pixel with the primary (left) mouse button. The dialog opens with the result.

Details worth knowing about the armed state:

- **Only a primary-button press starts an inspection.** Moving the pointer over the canvas never
  evaluates anything, and never triggers GPU work. A secondary-button click while armed falls
  through to the normal canvas behaviour and leaves the tool armed.
- **Press `Esc` to cancel** before clicking. The crosshair disarms and nothing is evaluated.
- **Arming the inspector cancels annotation placement.** If both were somehow armed, the
  provenance click wins.
- **Switching documents disarms it** and clears any open result.
- The evaluation code is fetched only at the moment you click, not when the app boots.

## Reading the dialog

The dialog is titled **Pixel Provenance Inspector**, and its subtitle states the contract: each value
is a read-only checkpoint from the actual GPU compositor, in pipeline order. It opens on the answer —
the headline block below — with every layer section closed; open a layer to read its stages.
Low-visibility consecutive stages inside a layer stay collapsed until expanded.

### The headline block

At the top you get:

- **Pixel X, Y** — the integer document coordinate that was sampled. Fractional canvas coordinates
  are floored, so the row describes exactly one texel.
- **The largest contributor sentence**, for example:
  *Blend With Backdrop on “Sky” moved this pixel most (ΔE 9.75).* If no evaluated stage changed the
  pixel at all, it reads instead: *No evaluated stage changed this pixel perceptually.*
- **The agent step**, when a historical recorded agent step made one of the stages, for example
  *Agent step 2 · checkpoint 3 made “Curves” on “Sky”.*
- **The final colour** of the composite at that coordinate, as a swatch plus numeric values.

### Layer sections

Below the headline is one section per contributing layer, in the compositor's own traversal order:
bottom layer first, top layer last. Layers that are hidden, or whose opacity is zero, are skipped
entirely and never appear.

Each section is a closed disclosure headed with the layer name and its stage count (for example
**Sky · 4 stages**). Opened, it starts with a summary line in the form
`Mask 50% · Opacity 75% · multiply`:

- **Mask** is the mask value sampled at that same coordinate, as a percentage. A layer with no mask,
  or with its mask disabled, reads **Mask 100%**. If the mask value cannot be read — a non-raster
  layer carrying a mask, or a mask whose texture is not resident — it reads **Mask unavailable**. A
  coordinate that falls outside the mask's own pixel bounds reads **Mask 0%**.
- **Opacity** is the layer's own opacity, as a percentage.
- The last item is the layer's blend mode, printed with its internal identifier (`multiply`,
  `soft-light`, and so on).

### The three columns

Each layer's table has the columns **Stage**, **Contribution**, and **Output**.

- **Stage** names the checkpoint, adds a **Disabled** marker when the underlying node is off, states
  whether the value is pointwise or full-resolution, and lists that stage's parameters separated by
  `·` (for example `stdDevX: 2 · stdDevY: 2`, or `blend mode: multiply · opacity: 75%`).
- **Contribution** is a bar plus a numeric `ΔE` reading. The bar reaches full width at ΔE 25 and
  saturates there; the tooltip repeats the exact figure as *Perceptual contribution ΔE n.nn*.
- **Output** is the colour after that stage: a swatch, the HEX value, `RGBA8 (r, g, b, a)`, and —
  when the browser supports the deep-colour readback path — `RGBA16 (r, g, b, a)`.

## The stage vocabulary

Stages are planned per layer, in pipeline order. Which ones appear depends on the layer.

| Stage | When it appears | What it means |
| --- | --- | --- |
| **Source sample** | Every raster and group layer | The layer's own pixels before any effect, style, mask, opacity, or blend. Rendered against a transparent backdrop, so lower layers are not baked into it. |
| **Backdrop sample** | Adjustment layers only | An adjustment layer has no pixels of its own, so its first checkpoint is the accumulated backdrop it will operate on. |
| *Operation name* | One row per adjustment node in the layer's effect stack | Named with the operation's registry label, for example **Gaussian Blur** or **Curves**, in stack order. Each row is the colour after that node and everything before it. A node that is switched off still gets a row, labelled *(Disabled)*, and its output is unchanged from the previous row. |
| *Style name* | Raster layers with enabled layer styles | One row per enabled style, in the compositor's real placement: below-layer styles (**Drop Shadow**, **Outer Glow**) first, then the above-layer styles. Disabled styles get no row. |
| **Layer Mask** | Raster layers with a mask that is present and enabled | The colour after the mask is applied. |
| **Opacity** | Non-adjustment layers whose opacity is not 100% | The colour after layer opacity. Parameters show `opacity: n%`. |
| **Blend With Backdrop** | Every non-adjustment layer | The final checkpoint: the accumulated backdrop is restored and the layer's real blend mode and opacity are applied by the normal blend shader. |
| **Adjustment Mix** | Adjustment layers | The adjustment layer's equivalent of the blend row, carrying its `opacity: n%`. |

Two consequences of this plan are worth internalising:

- **On a non-adjustment layer, everything before the blend row is rendered against a transparent
  backdrop.** This is deliberate: it keeps the source sample honest instead of silently mixing lower
  layers into it. Only the blend row shows the layer interacting with what is underneath. Group
  descendants are the exception — they *are* the group's source, so they stay visible for the
  group's own rows. Adjustment layers are the other exception: because an adjustment layer has no
  pixels of its own, *every* one of its checkpoints — the backdrop sample, each node, and the
  Adjustment Mix — keeps the accumulated backdrop underneath it.
- **Layers above the one being explained are hidden for its rows**, except for the group
  relationships the renderer needs (a group keeps its descendants; a nested layer keeps its ancestor
  groups).

## How the ΔE ranking works

Contribution is measured as CIE76 ΔE — a perceptual distance in Lab — between a row and the row
immediately before it, not as a raw RGB difference. Two colours whose bytes differ but which look
identical score near zero, which is exactly the point: the ranking answers "what did I *see* change",
not "what integers changed".

Reading caveats, all of them real properties of the calculation:

- **ΔE is measured against the previous row in the whole inspection, not per layer.** The first row
  of a layer is therefore measured against the last row of the layer below it. Because those two
  rows are rendered in different backdrop contexts, treat the first row of each layer as a context
  change rather than as a contribution.
- **ΔE uses the 8-bit RGB triplet only. Alpha is not part of it.** A stage that changes only
  transparency can legitimately show ΔE 0.00.
- The very first row of the whole inspection has no predecessor and always reads ΔE 0.00.
- **The largest contributor is chosen across all layers**, among rows with a non-zero ΔE, and that
  row is always shown expanded.

## Collapsed rows

Long effect stacks are mostly quiet, and a table of thirty rows that all say "nothing visible
happened" hides the one row that matters. So consecutive rows whose ΔE is below 1.00 — the
approximate just-noticeable difference — are grouped into a single summary row that reads, for
example: **7 stages, no visible change (ΔE below 1.00)**.

- Only **adjustment** and **style** rows can collapse. **Source**, **Layer Mask**, **Opacity**, and
  **Blend** rows always stay visible, and so does the largest contributor even if its own ΔE is tiny.
- A lone quiet row is shown as itself; the summary appears only for two or more in a row.
- The summary is a button. Click it, or focus it and press `Enter` or `Space`, to expand the exact
  intermediate rows. Its disclosure state is announced (`aria-expanded`), and expanding never changes
  the pipeline order — the rows appear in place.

## Why some rows say "full-resolution"

Every row carries one of two labels under its stage name:

- **Pointwise value (single-pixel readback from the canonical render)** — the stage's output at this
  pixel depends only on the same pixel of its input, so attributing the value to this one texel is
  truthful.
- **Full-resolution value (spatial or structural stage)** — the stage's output at this pixel depends
  on more than this pixel, so the value comes from the actual full-size render and cannot be
  reproduced by looking at one texel in isolation.

A row is labelled full-resolution when either of these is true:

1. It is a **style, mask, opacity, or blend** row. These are structural: they involve the layer's
   geometry, another surface, or the backdrop.
2. Its effect prefix contains at least one enabled operation with neighbourhood or image-proportional
   reach. Blur-family and edge-family operations (**Gaussian Blur**, **Box Blur**, **Motion Blur**,
   **Unsharp Mask**, **Sharpen**, **Emboss**, **Edge Detect**, **Glow**, **High Pass**, **Clarity**,
   **Pixelize**, **Oil Paint**, **Tilt-Shift**, **Ripple**, **Waves**, **Chromatic Aberration**,
   **Scanlines (CRT)**, **Spread**, **Comic**, **Sketch**) and warp-domain operations (**Radial
   Blur**, **Twirl**, **Pinch / Bulge**, **Lens Distortion**, **Lens Correction**, **Polar
   Coordinates**, **Kaleidoscope**, **Glitch**) all qualify. An operation the classifier does not recognise is
   treated conservatively as non-local rather than being reported as a local sample.

Because the label is computed on the *prefix*, once a spatial operation enters the stack, every later
adjustment row on that layer is labelled full-resolution too — which is correct, since their inputs
are no longer pixel-local either.

The label is about attribution, not about accuracy. Both kinds of row are read from the real
renderer; the label tells you whether it would have been honest to describe the row as "this texel
in, this texel out".

## The stage cap

An inspection evaluates at most **64 checkpoints**. That bound exists because each checkpoint is a
real composite plus a GPU readback on the UI thread; sixty-four covers a ten-layer document with
several adjustments each, while keeping a pathological thousand-node document from stalling the app.

When a document plans more checkpoints than that, the dialog shows a warning banner naming both
counts — for example:

> **Stage cap reached: 64 of 91 planned stages were evaluated. The omitted stages were not ranked.**

What that means in practice:

- Checkpoints are evaluated in pipeline order from the bottom layer up, so the omitted ones are
  always the topmost part of the stack.
- Omitted stages are counted, but not sampled and **not ranked** — the "largest contributor"
  headline describes only what was evaluated. Do not read it as a claim about the whole document.
- A layer whose every planned checkpoint fell past the cap gets no section at all.
- The final colour shown in the headline is always the true composite readback, taken from the
  unmodified document. The cap never affects it.

To get a complete explanation of a capped document, reduce what the inspection has to walk: hide
layers you are not investigating (hidden layers and zero-opacity layers are skipped entirely and cost
nothing), or inspect a flattened copy.

## Colour values

Every swatch prints its numbers, so values can be read, copied, and compared without relying on
colour perception or on a screen-reader describing a coloured square:

- **HEX**, uppercase, six digits.
- **RGBA8 (r, g, b, a)** — 0–255 per channel, rounded from the renderer's clamped output.
- **RGBA16 (r, g, b, a)** — 0–65535 per channel. This appears only when the browser exposes the
  float colour-buffer capability the deep readback needs. On a device without it, the RGBA16 term is
  omitted and only HEX and RGBA8 are shown. That is a device capability, not an error.

## What the inspector does not touch

These are guarantees of the implementation, not conventions:

- The document's **revision, history, and dirty flag are unchanged**. Undo and redo look exactly as
  they did before you opened the inspector.
- No layer, effect, style, mask, or opacity value is modified. The pipeline variants used for each
  checkpoint are throwaway render-only copies that are never published to the editor's store.
- The GPU state your canvas depends on is restored after each readback — framebuffer, program,
  viewport, scissor, active texture, and bound texture.
- Nothing leaves the browser. Like the rest of the app, the inspector is entirely client-side; no
  pixel, coordinate, or reading is sent anywhere.

## Availability and boundaries

- **Available in both the Essentials and Pro workspaces.** In Pro it sits in the **View** menu; in
  Essentials reach it from Search Commands (**Cmd/Ctrl+K**). Opening it does not switch your workspace.
- **Available in the shipped, hosted build** as an ordinary editor feature. It is not gated behind a
  developer flag, a key, or a companion process.
- **Not available while the Project Hub covers the editor.** The Hub only exposes its own File,
  Edit, View (Appearance), and Help actions, so the palette shows the command disabled with the
  reason **Return to the editor to use this command**. Enter a document first.
- **Not available to automation callers.** The command is human-only by design.
- **No keyboard shortcut.** Use the menu or the command palette.
- **One click, one snapshot.** The dialog does not track later edits. If you change the document,
  close the dialog and inspect again.

## What can go wrong

| What you see | What happened | What to do |
| --- | --- | --- |
| The menu item is greyed out, with **Open or create a document before inspecting pixel provenance** | No document is open. | Open or create a document. |
| The palette entry is disabled with **Return to the editor to use this command** | The Project Hub is covering the editor. | Return to the editor, then run the command. |
| **Choose a pixel inside the document canvas.** | You clicked inside the canvas viewport but outside the image itself — in the surrounding backdrop, or past an edge. | Reopen the command and click within the image. |
| **The renderer is unavailable, so this pixel cannot be inspected.** | The WebGL context is lost or was never created. The inspector reports this once and does not retry. | Close the dialog, let the canvas recover (reload if it does not), then try again. |
| **The renderer has not produced a composite for this document.** | A checkpoint, or the final readback, returned nothing. | Close the dialog and retry after the canvas has drawn. |
| **Open or create a document before inspecting a pixel.** | The document went away between arming and evaluating. | Open a document and run the command again. |
| **Pixel inspection could not complete: …** (or without the detail) | The evaluator module failed to load, or an unexpected error was raised mid-inspection. The message carries the underlying reason when there is one. | Close the dialog and retry. A failed module fetch usually resolves once the app can load its code again. |
| **No visible layer contributed at this coordinate.** | Every layer was hidden or fully transparent, so no section could be built. | Make a layer visible, or pick a coordinate where something is drawn. |
| **Stage cap reached: n of m planned stages were evaluated. The omitted stages were not ranked.** | The document plans more than 64 checkpoints. | Read the headline as covering only the evaluated stages; hide layers you are not investigating and inspect again. |
| **No evaluated stage changed this pixel perceptually.** | Every evaluated row scored ΔE 0 — a fully transparent or entirely untouched region, for example. | Not an error. Pick a pixel where something visible happens. |
| You clicked, and no dialog appeared | The document changed (or was replaced) between your click and the evaluation completing, so the stale result was discarded rather than shown against the wrong document. | Run the command again on the settled document. |
| The click seems to do nothing and the crosshair stays | You used a non-primary mouse button; only a primary-button press evaluates. | Click with the primary button, or press `Esc` to disarm. |
| A large document pauses briefly after the click | Each checkpoint is a real composite and readback executed on the UI thread. | Expected on heavy documents; the 64-stage cap bounds how long it can last. |

Close the dialog with the **×** button (labelled *Close Pixel Provenance Inspector dialog*), by
pressing `Esc`, or by clicking outside it.

## Related reading

- [Canvas and view](canvas-and-view.md) — the wider workflow, including canvas annotations and
  the Before/After comparison.
- [History, undo, and the visual scrubber](history-and-undo.md) — the History panel this inspector
  sits beside.
- [Architecture](../ARCHITECTURE.md) — where the one-pixel readback paths sit inside the compositor.
- [Capability matrix](../CAPABILITY_MATRIX.md) — the project-wide statement of what is shipped,
  what is gated, and what is not promised.
