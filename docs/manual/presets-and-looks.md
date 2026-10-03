# Presets, looks, and auto enhance

**Quick start:** audition a look or automatic correction on the intended layer, inspect the resulting editable stack, and keep only the version that works for the image at its delivery scale.

This chapter covers the four preset families in GIMPshop Web and the four histogram-driven
Auto corrections. They exist for the same reason: to get a whole stack of decisions onto a
layer in one step, without giving up the ability to open that stack afterwards and change
every value inside it.

Everything here runs in your browser. No preset, look, or Auto command sends anything to a
server, and none of them is gated behind the Pro workspace, a hosted build, or a feature flag.
The Inspector is one of the four panels available in both Essentials and Pro.

## The four families at a glance

| Family | What it puts on the layer | Built-ins | Needs |
| --- | --- | --- | --- |
| **Look presets** | Editable adjustment/filter nodes appended to the layer's effect stack | 24 | A selected raster or adjustment layer |
| **Auto corrections** | One configured **Levels** or **Channel Mixer** node, derived from the layer's histogram | 4 commands | A selected raster layer with visible pixels |
| **Layer Styles (FX) presets** | Editable layer styles appended to the layer's style list | 11 | A selected raster layer |
| **Type Style presets** | Typography values written onto a text layer, or into the Text tool's options | 6 | A selected editable text layer (Inspector) / the Text tool (options bar) |

Three of the four are purely non-destructive: they add nodes or styles that render on the GPU
and can be re-ordered, faded, disabled, or deleted afterwards. Type Style presets are the
exception in kind, not in reversibility — they rewrite the text layer's typography metadata and
the layer's pixels are re-rendered from it. The text stays editable, and one undo restores the
previous typography.

Every one of these lands as a **single undoable history command**. There is no "half-applied"
preset.

## Where each thing lives

| Surface | What it contains |
| --- | --- |
| Inspector → **Looks** (collapsed by default) | The look preset chip row, its search box, and **+ Save look** |
| Inspector → **Layer Styles** → the preset row | The FX preset chips, their search box, and **+ Save styles** |
| Inspector → **Type styles** (text layers only, collapsed by default) | The Type Style chips, their search box, and **+ Save Type** |
| **Image** menu, top four items | **Auto Levels**, **Auto Color**, **Auto Contrast**, **Auto White Balance** |
| Tool Options bar, Text tool, first control in that group | The **Type style preset** dropdown, which sets the tool's defaults rather than a layer |
| Command palette (`Cmd/Ctrl+K`) | Every look, FX, and Type Style preset as a runnable command, plus the four Auto commands |
| Canvas contextual action bar (**Essentials only**) | On a raster layer, **Auto Contrast** and the **Vivid** look appear as suggestions. The bar is hidden entirely in the Pro workspace, so this route does not exist there |

There is no dedicated keyboard shortcut for any individual preset. `Cmd/Ctrl+K` and then the
preset name is the fast path.

---

## Look presets

A look preset is a small ordered list of adjustment operations with configured parameters.
Applying one appends real effect nodes to the selected layer, exactly as if you had added each
operation by hand and dialled it in. Nothing about the preset survives as a link — after
applying, there is no "preset" attached to the layer, only the nodes.

### Opening the Looks row

The Inspector's **Adjustments & Filters** card has a **Looks** disclosure below the selected
effect editor and installed-effect stack.
It is **collapsed by default**, and its summary shows the total count (for example `24 looks`,
rising as you save your own). Click the row to expand it. The open/closed state is remembered
per browser; **Window ▸ Reset Workspace** collapses it again but does not touch your saved
presets.

Collapsing the row while a preview is running cancels the preview and restores the canvas.

### The 24 built-in looks

Each look is listed here with the operations it appends, in order. Node counts are what the
button tooltips report.

| Look | Nodes it appends |
| --- | --- |
| **Vivid** | Vibrance, Brightness-Contrast |
| **Dramatic** | Brightness-Contrast, Vibrance, Sharpen, Vignette |
| **Warm Sunset** | Color Temperature, Vibrance, Vignette |
| **Cool Cinematic** | Color Balance, Vibrance, Vignette |
| **Vintage** | Gradient Map, Color Temperature, Vignette, RGB Noise |
| **Matte Fade** | Brightness-Contrast, Vibrance, Color Temperature |
| **Portra Soft** | Exposure (85%), Color Temperature, Vibrance, Clarity (75%), Film Grain (70%), Vignette |
| **B&W Film** | Black & White, Brightness-Contrast, Vignette, RGB Noise |
| **Sepia** | Black & White, Photo Filter |
| **Dreamy Glow** | Glow, Vibrance |
| **Cross Process** | Color Balance, Vibrance, Brightness-Contrast |
| **Teal & Orange** | Split Toning, Vibrance, Clarity, Vignette |
| **Bleach Bypass** | Vibrance (desaturating), Brightness-Contrast, Clarity |
| **Clarity Pop** | Clarity, Vibrance |
| **Pencil Sketch** | Brightness-Contrast, Sketch |
| **Comic Book** | Vibrance, Comic |
| **Oil Painting** | Vibrance, Oil Paint, Clarity |
| **Lomo** | Vibrance, Brightness-Contrast, Light Leak (80%), Vignette |
| **Tilt-Shift Mini** | Vibrance, Brightness-Contrast, Tilt-Shift |
| **Cinematic Flare** | Split Toning, Lens Flare (85%), Vignette |
| **Retro Dither** | Brightness-Contrast, Vibrance, Dither |
| **Vintage Sepia** | Sepia, Brightness-Contrast, Vignette |
| **Cyanotype** | Tritone, Brightness-Contrast |
| **Risograph** | Vibrance, Tritone, Brightness-Contrast |

The percentages in parentheses are the node's **Adjustment/filter opacity** as the preset ships
it — Portra Soft, Lomo, and Cinematic Flare deliberately arrive partly faded. You can change
that on any node after applying.

### Auditioning a look before you commit

The help line under the search box states the interaction exactly:

> Hover or focus to preview · click or press Enter to apply · Esc restores

- **Mouse or pen hover** starts a preview after a short delay (120 ms), so sweeping across the
  chip row does not thrash the canvas.
- **Keyboard focus** — `Tab` onto a chip — starts the preview immediately, with no delay.
- **Touch does not hover.** On a touchscreen a tap applies the look directly; there is no
  preview stage.

While a preview is live the chip is highlighted and a HUD appears at the top of the canvas
reading, for example, `Previewing Vivid · 2 editable nodes`. Screen readers get the same
information plus `Press Enter or Space to apply, or Escape to restore.`

**Ending a preview.** Move the pointer away, move focus away, or press `Escape`. Pressing
`Escape` on the chip also announces `Vivid preview canceled. Original appearance restored.`
A preview is also dropped automatically when the window loses focus, when the tab is hidden,
when you change layers or documents, when the document revision changes, when the preset
scrolls out of the current search results, and when you collapse the **Looks** row.

**What an audition does not touch.** The preview is a compositor-only document with a transient
revision. It does not change save state, dirty state, history, project data, recovery data,
exports, the Scopes panel, the Navigator, handoff output, or automation output. Starting a look
audition does clear an active **Solo** and any layer blend-mode preview, because those are the
same transient-preview channel.

If **Before/After** comparison is open, the Before side keeps bypassing all effects and the
After side includes the audition.

### Applying

Click the chip, or press `Enter` or `Space` while it is focused. The preview you were looking at
is what you get: preset node ids and any procedural seeds are derived from the document id,
document revision, layer id, and preset id, so the audition and the commit produce identical
nodes. Grain and noise do not jump when the preview becomes editable.

One history command is created, labelled `Apply Vivid` (the preset's own label). One undo removes
the entire look. The last node of the applied stack becomes the selected effect, so the node
editor below is already showing something you can tune.

Confirmed application reports the added nodes and offers contextual **Undo**. If the editor cannot
confirm the outcome, it asks you to review the effect stack before applying again. Leaving the
source retires that source's feedback.

Because the seed derivation includes the document revision, applying the same grainy look a
second time later produces a *different* grain pattern. That is intentional variety, not a bug;
set the node's **Seed** by hand if you need two layers to match.

### Searching the chip row

The search box is labelled **Search look presets** with the placeholder `Search looks…`. A
counter next to it shows `visible/total` and its tooltip spells it out (`24 of 24 look presets
visible`). Matching is deliberately broad — a query matches when it is contained in:

- the preset label (`portra`, `teal`),
- the node count phrasing (`3`, `3 nodes`), or the words `look` / `preset`,
- any contained operation's type id, display label, or **category** (`grain`, `Vignette`,
  `Stylize`, `Noise`).

With no matches you get the inline message `No look presets match “xyz”. Clear search to show
every look preset.` and a **Clear search** button.

### After applying

The applied nodes are ordinary effect nodes. Everything in the effects chapter applies: drag to
re-order, toggle the eye to bypass one, use **Solo** to isolate one, drag the
**Adjustment/filter opacity** readout to fade a single node, use the selected-effect toolbar’s
**Full Reset** to return a node to operation defaults, or delete nodes you did not want.
**Reset Strength** restores only the fade amount and keeps the parameters. Stacking two looks
appends both; nothing is de-duplicated.

A custom Look preserves disabled nodes. Select one to edit it, then use **Enable Effect** beside
its controls to include it in the stack, even when its row is hidden by search. Solo temporarily
shows an available disabled effect without changing its stored enabled state.

---

## Auto enhance

The **Image** menu opens with four histogram-driven corrections:

- **Auto Levels**
- **Auto Color**
- **Auto Contrast**
- **Auto White Balance**

They are one-click, not one-shot: each appends a **configured editable node** rather than baking
a correction into pixels. Auto Levels, Auto Color, and Auto Contrast each add a **Levels** node;
Auto White Balance adds a **Channel Mixer** node. The new node is selected immediately, so the
Inspector shows its controls and you can adjust the result rather than accept it.

Each lands as one history command named after the menu item (`Auto Levels`, `Auto Color`,
`Auto Contrast`, `Auto White Balance`).

### What each one computes

All four read a 256-bin histogram of the **selected layer**, sampled from the layer *after* its
current effect stack, downsampled to at most 192 px on the long edge. Fully transparent pixels
are excluded from the counts.

| Command | Node added | What it does to the histogram |
| --- | --- | --- |
| **Auto Levels** | Levels | Stretches the **red, green, and blue** channels independently between their own black and white points. Gamma stays at 1. Corrects flat contrast per channel, and will shift colour balance as a side effect. |
| **Auto Color** | Levels | Same per-channel stretch, **plus** a per-channel gamma chosen so that channel's mean lands on the midpoint. This is the cast remover. Gamma is clamped to 0.25–4. |
| **Auto Contrast** | Levels | Stretches the **composite value channel only**, using the luminance histogram. Colour relationships are left alone. |
| **Auto White Balance** | Channel Mixer | Grey-world balance: sets the `Red ← Red`, `Green ← Green`, and `Blue ← Blue` gains to `overall mean / channel mean`, clamped to 0.4–2.5. |

The black and white points are found by clipping **0.4% of samples** from each end of the
histogram, so a handful of specular pixels or one crushed shadow does not define the endpoints.
The white point is always forced at least 0.01 above the black point.

The histogram is sampled in the perceptual/sRGB space the layer is displayed in, and luminance
uses the Rec. 709 weights (0.2126 R, 0.7152 G, 0.0722 B).

### Reading the result

Open the Inspector's **Histogram** disclosure to see what the node did. Its summary shows the
sample count. The histogram strip can isolate a single channel and switch between linear and log
scale, which is the practical way to see whether Auto Levels clipped something you cared about.

Because the histogram is measured through the existing effect stack, running an Auto command
twice compounds it — the second reading sees the first correction's output. If you want to
retune, undo or edit the node you already have rather than adding another.

---

## Layer Styles (FX) presets

Layer styles are the shadow/glow/stroke/overlay family that renders around and over a layer.
An FX preset appends one or more configured styles to the selected layer.

The preset row lives inside the Inspector's **Layer Styles** disclosure, which appears for
**raster layers** — including text and shape layers, which are raster layers with live sidecar
content. It is collapsed by default and its summary counts the styles currently on the layer
(for example `3 styles`), not the number of presets available.

### The 11 built-in FX presets

| Preset | Styles it appends |
| --- | --- |
| **Soft Shadow** | Drop Shadow |
| **Hard Shadow** | Drop Shadow (tight, high-contrast) |
| **Outline** | Stroke, centred |
| **Neon Glow** | Outer Glow, Stroke |
| **Sticker** | Stroke (outside, 10 px white), Drop Shadow |
| **Glow Pop** | Color Overlay, Outer Glow |
| **Embossed** | Inner Glow, Inner Shadow |
| **Chrome** | Gradient Overlay, Inner Shadow, Stroke |
| **Gold Foil** | Gradient Overlay, Bevel & Emboss, Inner Shadow, Drop Shadow |
| **Beveled Button** | Bevel & Emboss, Drop Shadow |
| **Frosted Glass** | Inner Glow, Stroke (inside), Drop Shadow |

**Gold Foil** is the four-style metallic treatment intended for titles and cards.

### Applying and searching

Click a chip to apply. There is no hover audition for FX presets — the chips apply on click. The
tooltip and accessible name both state the size of what you are about to add:

> Apply Neon Glow - appends 2 editable layer effects to the active layer

The search box is labelled **Search layer style presets** with the placeholder
`Search style presets…`. It matches the preset label, the style count phrasing (`2`,
`2 effects`), the words `fx` and `preset`, and any contained style's type id or display label —
so `bevel`, `shadow`, `outer-glow`, or `Gradient Overlay` all narrow the row. With no matches:
`No layer effects presets match “xyz”. Clear search to show every FX preset.`

Applied styles behave like any hand-added style: re-orderable by drag, individually toggleable,
resettable to defaults, and deletable. The eye button in the **Layer Styles** header bypasses or
re-enables the whole style stack and names how many styles that is.

---

## Type Style presets

A Type Style is a typography bundle: font family, size, weight/bold, italic, alignment, line
height, letter spacing, and colour. There are six built-ins.

| Style | Font | Size | Weight | Align | Line | Track | Colour |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Hero** | Sans (Inter) | 72 px | Bold | Left | 1.08 | -1 | `#FFFFFF` |
| **Poster** | Display | 96 px | Bold | Center | 0.95 | 0 | `#F8FAFC` |
| **Editorial** | Serif | 56 px | Italic | Left | 1.18 | 0.2 | `#F4EFE7` |
| **Caption** | Sans (Inter) | 24 px | Regular | Left | 1.35 | 0 | `#D6D6DF` |
| **Annotation** | Sans (Inter) | 32 px | Bold | Left | 1.2 | 0.5 | `#FFD166` |
| **Mono Label** | Mono | 20 px | Bold | Left | 1.25 | 1 | `#B9F6FF` |

The chip tooltip repeats the whole summary, in that order — for example
`Apply Hero: Sans (Inter), 72 px Bold, Left, Line 1.08, Track -1, #FFFFFF`.

### Two different places, two different meanings

This distinction matters and is easy to trip over.

**Inspector → Type styles** restyles the **selected text layer**. It appears only when a text
layer is selected, is collapsed by default, and its summary shows the total number of Type Styles
available (`6 styles`). Clicking a chip rewrites that layer's typography, re-renders its pixels,
and creates one history command named `Apply Hero text style`.

**Tool Options bar → Type style preset** (Text tool active) sets the **tool's** defaults for the
*next* text you create, and also sets the foreground colour to the preset's colour. It does not
touch any existing layer. The dropdown is grouped: **Current** (a single entry labelled
`Type style`, always listed, and selected whenever your settings match no preset), **Built-in**,
and — if you have saved any — **Custom**. Selecting the `Type style` entry does nothing; it is the
"you have edited these by hand" state.

### Value clamping

Applied values are clamped to the text model's ranges: font size 6–400 px, letter spacing
-20 to 80, line height 0.5–3, font weight 1–1000, font stretch 50–200. All six built-ins are
well inside those bounds; a hand-edited custom preset that is not will be clamped, silently, at
apply time.

### Searching

The search box is labelled **Search Type Styles** with the placeholder `Search type styles…`.
It matches the preset id, the label, the font label *and* the raw font family string, the
alignment, the weight description (`bold`, `italic`, `bold italic`, `regular`), the colour in
either case, and several phrasings of the numbers (`72`, `72 px`, `size 72`, `line 1.08`,
`track -1`), plus the words `type style` and `typography`. Empty result:
`No Type Styles match “xyz”. Clear search to show every Type Style.`

---

## Saving your own presets

Each family has its own save button at the end of its chip row. All three begin with the **current
state of the selected layer**. Save Look also lets you choose which captured effects to include.
Edit effect values on the layer before opening the review.

### Save a look

1. Build the effect stack you want on a layer.
2. Click **+ Save look** at the end of the Looks chip row.
3. Review the captured stack in processing order. The name starts as the layer's name plus
   ` Look` (or `Custom Look`). Each row shows its strength and enabled state. Portable effects
   start selected; deselect effects you want to leave out. LUT binary data and unavailable
   operations are excluded with an explanation.
4. Choose **Save**. The result stays in the dialog and names the actual saved Look, including
   any suffix needed to avoid a duplicate custom name.
5. Choose **Show Saved Look** to clear the Looks search, open the row, and reach that saved
   result without auditioning or applying it. **Done** simply closes the review.

Included effects retain their captured parameters, order, strength, and enabled state. Choosing a
subset does not edit the layer. A disabled effect is saved as disabled and will arrive disabled.
Saving requires at least one portable effect and a non-empty name. Unavailable Save controls explain
the source requirement; groups and stacks containing only excluded effects cannot supply a Look.

If the source changes, **Refresh Capture** reads its current settled stack and selects all portable
effects again. Leaving the source retires the old review. A refused save keeps its name and chosen
effects available for **Retry Save**, which uses the same reserved Look identity. An unconfirmed
outcome means the earlier save may already be stored; Refresh starts a new reviewed save and says so.
Admission refusals appear inside the review so you can resolve them before retrying.

Saved looks appear in the same chip row with an accent-coloured border and an `×` delete affordance.
They audition, apply, search, and appear in the command palette exactly like the built-ins.

### Save layer styles

**+ Save styles** opens **Save Layer Styles Preset**, pre-filled with the layer's name plus ` FX`
(or `Layer FX`). Review the captured whole stack in order, including each style's actual parameters
and enabled state. **Save** retains the result; **Show Saved FX** reveals that exact custom preset
without applying it. A layer with no styles cannot supply an FX preset.

### Save a Type Style

**+ Save Type** — tooltip *Save this text layer's typography as a reusable preset* — opens the
**Save Type Style** dialog, pre-filled with the layer's name plus ` Type` (or `Type Style`). It
captures alignment, bold, colour, font family, font size, font weight, font stretch, italic,
letter spacing, and line height from the selected text layer. It does not capture the text
content, layer position or rich-text overrides. The review shows the actual font stack and values.
**Show Saved Type** reveals the saved result without changing any text. Finish a retained text edit
or composition before capturing the style.

Both families keep the captured definition while you name it. Changed settings require **Refresh
Capture**, which keeps the name; leaving the source retires the review. A refused or unconfirmed
save remains visible. **Retry Save** uses the same reserved identity, name and definition. Refresh
starts a new candidate and warns when the earlier save may already exist. **Done** closes a saved
result without applying it.

### Naming rules

All three dialogs require a non-empty name. Runs of whitespace are collapsed to single spaces.
If the name is already taken, a numeric suffix is
appended — `Warm Look`, then `Warm Look 2`, `Warm Look 3`.

There is one asymmetry worth knowing: for looks and FX presets the uniqueness check runs against
**your custom presets only**, so you can save a custom look called `Vivid` and end up with two
chips reading `Vivid` — one built-in, one yours (yours is the accent-coloured one with the `×`).
For Type Styles the check includes the built-ins, so a custom `Hero` is renamed to `Hero 2`.

## Managing and deleting custom presets

Every custom preset chip has an `×` button with the accessible name `Delete <name>`. It opens a
confirmation dialog rather than deleting immediately:

| Family | Dialog title | Body |
| --- | --- | --- |
| Looks | **Delete Custom Look** | `Delete “Warm Look” from this browser’s saved Looks?` |
| Layer Styles | **Delete Layer Styles Preset** | `Delete “Card FX” from browser storage? Applied document settings stay.` |
| Type Styles | **Delete Type Style** | `Delete “Caption Alt” from browser storage? Applied document settings stay.` |

The confirm button is **Delete Preset** in all three.

For every family, a storage refusal leaves the confirmation open with an explanation so you can
retry or cancel. An unconfirmed result asks you to check the current list before trying again.
A missing target is reported as unavailable; it is not counted as a new deletion.

Deleting a preset does **not** touch any layer you already applied it to. The nodes and styles it
produced are ordinary document content and stay where they are.

There is no rename, no edit-in-place, and no re-order for custom presets. To change one, apply it,
adjust the layer, save a new preset, and delete the old one.

### Where custom presets are stored

Custom presets live in your browser's local storage under three keys:

| Family | Key |
| --- | --- |
| Looks | `gimpshop:customPresets` |
| Layer Styles | `gimpshop:customLayerStylePresets` |
| Type Styles | `gimpshop:customTextStylePresets` |

Consequences to be clear about:

- They are **per browser profile and per origin**. A different browser, a different machine, or
  a private window will not see them.
- They are **not written into project files**. Saving a `.gimpshop` project, exporting an image,
  or syncing a project carries the *applied* nodes and styles, never the preset list.
- Clearing site data, or a browser that clears storage on exit, removes them. There is no
  backup, no export-presets command, and no import-presets command.
- Save and Delete in all three families report storage refusals. The list changes only after the storage write
  succeeds; an unconfirmed outcome asks for review instead of claiming success.
- A stored entry that no longer parses is dropped on load rather than breaking the row. For look
  presets, individual nodes whose operation type is unknown to this build are filtered out; the
  rest of the preset still loads.
- **Reset Workspace** does not delete presets. It resets workspace preferences — panel dock
  layout and width, the Inspector disclosures, the Automation panel, rulers, guides and guide
  snapping, the pixel grid, the performance HUD, and the effect comparison state — but it never
  touches the three preset keys.

---

## Using the command palette

`Cmd/Ctrl+K` exposes every preset — built-in and custom — as a runnable command, so you never
have to expand a disclosure to apply one. Three groups:

| Group | Command title | Example search terms |
| --- | --- | --- |
| **Look Presets** | `Apply Portra Soft Look` | `portra`, `grain`, `look preset effect stack adjustment`, node types and categories |
| **Layer Effects Presets** | `Apply Gold Foil FX` | `gold foil`, `bevel`, `fx layer effects style preset`, style type names |
| **Type Style Presets** | `Apply Poster Type Style` | `poster`, `display`, `type style typography text preset`, the tooltip text |

The four Auto corrections are in the **Image** group under their menu titles.

When a command cannot run, the palette says why instead of hiding it:

- Look and FX presets: *Select a non-group layer first*
- Type Style presets: *Select an editable text layer first*

Palette-applied presets take the same path as the chips — same node instantiation, same single
history command — but there is no hover audition from the palette.

---

## Presets, automation, and portable looks

This section describes what happens to presets **outside** the interactive editor. Read
`docs/CAPABILITY_MATRIX.md` for the authoritative availability and authority boundaries; the
Agent Run surface in particular **ships in every build**. Its Gemini companion is local Vite
`serve` only; the separate `agentic` artifact may offer explicitly selected BYO-key sources.

**Recipes.** Automation recipes have `apply-look-preset`, `apply-layer-style-preset`, and
`apply-text-style-preset` steps, each taking a `presetId`. Several built-in recipes use looks
(`teal-orange`, `clarity-pop`, `dramatic`, `portra-soft`).

**Why "portable".** A recipe that is going to run later, in a batch, or on another machine cannot
safely point at a name in a mutable preset list. So a look can travel as a **look preset snapshot**
instead: a versioned, self-describing record carrying the *complete effective parameter map* of
every node, including a deterministic seed where the operation uses one. Snapshots are schema
version 2 against op engine `op-registry-v2`, are bounded (at most 64 presets, at most 64 nodes
per preset), and are validated field-by-field against the operation registry's parameter schemas
before use. A snapshotted job never falls back to the live registry — editing or deleting an
editor preset after a plan was approved cannot change that plan's result.

**Custom presets and automation.** A queued job can resolve a custom look by id from your
editor state, but the closed portable-look policy — the one used by AI Treatment plans and by the
Agent Run `apply_portable_look` tool — carries **built-in looks only**. Custom looks are not
admissible there. The same is true of FX presets: the agent's `apply-style-preset` action accepts
only built-in Layer Styles preset ids.

**What the agent may and may not do.** Applying an audited built-in look is an agent-with-review
capability. The four **Auto** corrections are not: they are classified reviewed-local, meaning
the editor can perform them but a person triggers them. Restyling an existing text layer with a
Type Style preset is also reviewed-local.

**AI Treatment.** Its plan grammar admits **at most one** built-in look per plan, chosen from the
audited portable-look policy, positioned after any safe photo actions. More than one look, a
custom look, or a phase-order violation is rejected locally before anything runs.

---

## What can go wrong

**The look chips are greyed out.**
No layer is selected, or the selected layer is a group. The disabled tooltip reads
*Select a raster or adjustment layer to apply Vivid as editable layer effects*. Select a raster
or adjustment layer.

**A saved look is greyed out even with a good layer selected.**
Its stored nodes reference operation types this build does not have, so nothing survived
filtering. The tooltip is explicit: *Vivid cannot be previewed or applied because it has no
supported adjustment nodes*. The preset cannot be repaired from the UI; delete it.

**Hover does nothing.**
Three common causes: you are on a touchscreen (tap applies directly — there is no touch
preview); you moved off the chip inside the 120 ms delay; or the pointer entered with a button
already held down, which is ignored on purpose so a drag never triggers a preview.

**The preview vanished on its own.**
Expected. Previews are dropped when the window blurs, the tab is hidden, the active layer or
document changes, the document revision changes, the preset leaves the current search results,
or the Looks row is collapsed. The canvas returns to its exact pre-preview appearance.

**An Auto command in the Image menu is enabled but does nothing.**
The two real cases:
- The selected layer is an **adjustment layer**. Auto commands need pixels; the histogram capture
  returns nothing for a non-raster layer and the command exits without adding a node or a history
  entry.
- The layer has **no opaque pixels** — fully transparent, or not yet uploaded to the GPU. Fully
  transparent pixels are excluded from the histogram, so the sample count is zero and the command
  exits the same way.

Neither case shows a message. If no node appeared in the effect stack and no history entry was
added, nothing ran.

**Auto White Balance barely changed anything.**
Its gains are clamped to 0.4–2.5. A severe cast can exceed that. Follow it with Auto Color, or
open the Channel Mixer node and set the gains yourself.

**Auto Levels shifted the colours.**
That is what it does — it stretches R, G, and B independently. Use **Auto Contrast** when you
want tone corrected and colour relationships preserved.

**+ Save look / + Save styles is disabled.**
The layer has nothing to save. Tooltips: *Add an effect before saving a reusable look preset* and
*Add a layer effect before saving a reusable FX preset*.

**The Save button in the dialog is dead.**
The name field is empty or whitespace-only. Type a name.

**A saved preset disappeared after a reload.**
Local storage rejected the write, or was cleared. Storage errors are deliberately silent — the
preset appears in the current session and does not come back. Check whether the browser is in a
private window or has site data restrictions.

**A duplicate-looking chip appeared.**
You saved a custom look or FX preset with the same label as a built-in. Both are shown; yours has
the accent border and the `×`. Rename by saving a new one and deleting the old.

**The search box says nothing matches.**
Each row has its own inline empty state and its own **Clear search** button:
`No look presets match “xyz”. Clear search to show every look preset.` /
`No layer effects presets match “xyz”. Clear search to show every FX preset.` /
`No Type Styles match “xyz”. Clear search to show every Type Style.`

**A Type Style preset did not change the size I expected.**
Values are clamped on apply (6–400 px, tracking -20 to 80, line height 0.5–3). A custom preset
carrying an out-of-range number is clamped without a warning.

**The Type style dropdown in the Tool Options bar did not change my selected text.**
By design. That control configures the Text tool for the *next* text layer and sets the
foreground colour. To restyle an existing layer, use **Inspector → Type styles**.

---

## Boundaries

- **There is no preset editor.** Presets are captured from a layer's current state. You cannot
  type parameter values into a preset, edit a saved preset, rename one, or re-order the chip row.
- **There is no preset import or export.** No `.preset` file, no clipboard format, no
  presets-in-project. Portable look snapshots exist inside automation plans and recipes, not as
  an interactive save/load feature.
- **Custom presets are single-browser.** They do not sync with hosted projects, do not travel in
  project files, and are lost with site data.
- **Applying a preset appends; it never replaces.** Applying two looks gives you both stacks.
  Nothing detects or removes an earlier preset's nodes.
- **There is no live link back to a preset.** After applying, the layer holds nodes, not a
  reference. Editing or deleting the preset afterwards has no effect on documents that used it.
- **Auto corrections are per-layer, not per-document and not per-selection.** They read the
  selected layer through its own effect stack; they ignore other layers, the composite, and the
  active selection.
- **Auto corrections are not scene-aware.** They are histogram statistics — endpoint clipping,
  per-channel gamma, and grey-world gain. They have no notion of skin, sky, or subject, and are
  not a "fix my photo" model.
- **FX presets need a raster layer** in the Inspector; adjustment layers have no Layer Styles
  section.
- **Type Style presets need an editable text layer.** They cannot be applied to a rasterized text
  layer, because there is no text content left to restyle.
- **No custom preset is reachable by an agent.** The audited portable-look and layer-style policies
  are closed lists of built-ins.
- **A look preset is not a colour-managed LUT.** These are stacks of the editor's own operations
  evaluated in the renderer's working space. A document-local `.cube` LUT is deliberately excluded
  when saving a reusable Look because its binary asset cannot travel with that preset.
