# Text and vector layers

**Quick start:** use Text, Pen, or Shape to create editable content, adjust it in the Adjust panel, and rasterize only when a pixel-only command requires it.

This chapter covers editable type, the font browser, Type Styles, and the Shape and Pen
tools. It is the manual's only home for that material.

Everything described here runs entirely in the browser. Nothing in this chapter is
Pro-workspace only, hosted-build only, or gated behind a flag: the Text, Pen, and Shape
tools, the Adjust panel sections, the Type Styles, and the handoff snippets behave identically
in the Essentials and Pro workspaces. The only visible difference is toolbar placement —
Essentials keeps **Text** directly on the toolbar and puts **Pen** and **Shape** under
**More tools**, with their normal shortcuts intact. Pro has all three on the toolbar, where
Pen shares its button with Direct Selection: hold it to see the other.

---

## What a text layer is

A text layer is a normal raster layer that carries an editable text sidecar. The layer's
`type` never changes; the pixels you see are re-rendered from the sidecar every time you
change it. That is why a text layer composites, masks, clips, takes adjustments and layer
styles, and warps through the perspective transform exactly like any other layer.

Every text layer has a layer-wide default style: content, font family, font size, color, alignment
(`left` / `center` / `right` / `justify`), bold, italic, optional numeric font weight and width,
letter spacing, line height, baseline shift, underline, strikethrough, caps, paragraph spacing and
indent, bounded-box width/height and overflow, and an x/y position in layer-local pixels. The stored
sidecar can also preserve bounded character-style runs and paragraph overrides. The Adjust panel edits
these layer defaults; imported mixed runs remain represented rather than being erased from the
model.

Consequences worth knowing before you start:

- **Point text and text boxes are distinct.** Point text has no fixed box and breaks at typed
  newlines; when a line would run off the photo, the text becomes a box that ends at the photo's edge. Set **Box width** and **Box height** in the Adjust panel to make a bounded text box; its width wraps
  words, and **Visible**, **Clip**, or **Auto-fit** controls overflow. **Remove Text Box** removes
  that box.
- **`y` is the top of the first line**, not a baseline. Each following line sits
  `font size × line height` pixels lower.
- **Alignment is anchored at `x`.** Left-aligned text starts at `x`; centered text is
  centered on `x`; right-aligned text ends at `x`.

## What a vector layer is

The Shape and Pen tools produce **vector layers**, built on exactly the same idea: a
`raster` layer carrying live geometry that is re-rasterized on every committed edit. The
compositor never learns about vectors, so a vector layer behaves like any other layer in the
stack: it composites, masks, clips, takes adjustments and layer styles, and warps through the
perspective transform exactly like a plain raster layer, and what you see and what the document
stores can never disagree.

The geometry is a list of shapes. Each shape has a path (one or more subpaths of bezier
anchors, each subpath open or closed), a fill (`#rrggbb`, alpha, on/off, and optionally a
gradient), and a stroke (`#rrggbb`, alpha, width in source pixels, on/off, plus alignment,
caps, joins, miter limit, and an optional dash pattern). Shapes paint in array order — index
0 first, so later shapes sit on top. Fill uses the nonzero winding rule.

Every one of those style fields beyond the original color/alpha/width is **optional**. New vector
shapes start with a solid fill and the stroke disabled. When a legacy or partial record enables a
stroke without the newer fields, it normalizes to centered, solid, round-capped, and round-joined.
A document saved before those fields existed therefore opens with its earlier rendering semantics.

**Gradients are mixed in linear light.** The editor's working space is linear sRGB, and the
browser's own gradients interpolate in sRGB — which is what produces the classic muddy
midpoint. The ramp is therefore sampled here first: the midpoint of a black-to-white gradient
comes out at 188, not 128.

Two labels appear throughout the UI, and they are derived, not chosen:

- **Path layer** — every subpath is open. That is what the Pen tool produces when you do not
  close the path.
- **Shape layer** — at least one subpath is closed. That is what the Shape tool always
  produces.

Both text and vector rasterization go through an offscreen canvas2d as a deliberate,
documented exception to the WebGL2-only rule; canvas2d never composites anything.

---

## Creating text

### With the Text tool

1. Press **T** (or pick **Text** in the toolbar).
2. Set up the typography in the options bar first if you want to — a new layer takes the
   current options, not a default.
3. Click on the canvas. The click point becomes the text's x/y.

The layer is created with the tool's current **Text**, **Font**, **Size**,
**Line height**, **Letter spacing**, bold/italic, and alignment, and takes its color from the **foreground** swatch.
The on-canvas editor opens immediately with the placeholder selected, so you can type over it
right away.

If you click on an existing **unlocked** text layer instead of empty canvas, the Text tool
opens that layer's on-canvas editor, with the caret where you clicked, rather than stacking a
new layer on top. The hit test
uses rendered glyph coverage plus a small padding of `max(4, font size × 0.15)` pixels, so
you do not have to hit a stroke exactly.

The status-bar hint for the tool reads: *Click to add text, or drag a box for it. Click existing
text to edit it.*

### With the dialog

**Layer ▸ Add Text Layer…** opens a form with Name, Text, Font, Style (bold/italic and
alignment), Size, Line height, Letter spacing, and Color. It seeds itself from the current tool options and
the foreground color, and proposes a layer name such as `Text 1`.

**Add Text Layer** stays disabled until both Name and Text contain something other than whitespace, and a
line above the buttons says what is missing — *Enter a name to add the layer.*, *Enter some text
to add the layer.*, or *Enter a name and some text to add the layer.* Nothing else restates
the fields.

### Badges

**Layer ▸ Add Badge…**, the **Badges** button in the Shape tool's options, or *badge*, *price*, *sale* or
*sticker* in Search Commands opens a sheet with twelve drawn badges. They wear colors taken from the photo;
the last pair is the two current colors. Hold the pointer over one to see it on the photo. A press puts it into
the calmest corner that is still free, or a free place along the edges once the corners are taken, and its words are
open for typing: what you type replaces them. Prices and percentages are written as your region writes them.

A badge is a group with a shape and a text, and both stay editable. With the Move tool it moves as one; pick the
shape or the text in the Layers panel to move that alone. What you draw, write or paste while a badge is chosen
goes above it, never into it. While you type, the words keep to the middle of the
shape and get smaller before they leave it, and this holds for any shape grouped with one centered text. Adding
a badge and typing its first words is one step in History.

A text dragged over any shape snaps with its middle to the middle of the shape.

### Defaults and limits

| Field | Tool default | Accepted range |
| --- | --- | --- |
| Content | `New text` | any string; newlines preserved |
| Font | `Inter, system-ui, sans-serif` | any CSS font stack |
| Size | 48 px | 6 – 2000 |
| Line height | 1.25 | 0.5 – 3 |
| Letter spacing | 0 px | −20 – 80 |
| Weight | 700 when bold, 400 otherwise | 1 – 1000 |
| Width % | 100 | 50 – 200 |
| Alignment | Left | left / center / right / justify |
| Bold / Italic | Bold on, Italic off | — |

Out-of-range numbers are clamped, not rejected. A value that is not a finite number leaves
the current value alone. A color that is not a parseable hex value is ignored and the
previous color is kept.

---

## Editing text on the canvas

Double-click a text layer with either the **Move** tool or the **Text** tool to open the
inline editor over the canvas. A single click with the Text tool on an existing unlocked
text layer opens it too, with the caret where you clicked; a double-click with Move starts with all
the text selected. Opened from another tool, the edit borrows the **Text** tool, so the options bar
shows the text's settings, and gives the earlier tool back when it ends.
Double-clicking the layer's **T** in the Layers panel also opens it, with any tool active.

The editor is a floating text area, positioned and rotated to match the layer, and styled
with that layer's font, size, weight, width, style, tracking, line height, alignment, and
color, scaled by the current zoom. A small strip beside it has **Cancel** and **Apply**.

- **Esc**, **Cmd+Enter** (**Ctrl+Enter** works too) or the **Apply** button keeps what you typed.
- **Cancel** is the one way to drop the edit; nothing is written to the document and no History entry is
  created. If you had changed anything, the notice offers **Bring Back**, which reopens the edit as
  you left it unless the photo or that text has changed since.
- Clicking away, or choosing another tool, applies the edit. The click does nothing else.
- Nothing else takes the keyboard while you type: an answer from Ask or a panel that finishes loading
  waits until you go there yourself. If the photo changes meanwhile, the edit carries on and still
  applies. If its layer goes, your words stay open as new text.
- **Cmd+B** and **Cmd+I** (Ctrl on Windows and Linux) turn bold and italic on and off for the
  selected letters, or for all of the text when none are selected.
- Drag the frame to move the text, or hold **Cmd** (Ctrl on Windows and Linux) and drag from
  anywhere on it.
- Applying an unchanged edit writes nothing. A real change, including a move, produces one
  **Edit text** History entry.
- Text applied empty keeps its layer, and the notice offers **Delete Layer**.
- Locked layers do not open the editor at all. If a layer becomes locked while an inline draft is
  already open, the draft stays visible. Unlock the layer, copy the draft if needed, then cancel
  and start a new text edit; unlocking does not resume the retained draft.

While the edit is open, font, weight, size, color, bold, italic and letter spacing, in the options bar
or the Adjust panel, change the selected letters; with only a caret, or everything selected, they
change all of the text. Alignment and line height are always for all of it. Where the letters differ,
the control shows **—** (Bold and Italic show a small dash), and one choice gives them all the same
style. **Weight** is in the options bar when the font has more weights than Regular and Bold.

---

## Editing text in the Adjust panel

Select a text layer and the Adjust panel shows a **Text** section. Its header shows the
rounded `x, y` position and a copy button (**Copy text layer content**).

Controls, in order:

- **Content** — a text area labeled *Text layer content*. It edits a local draft; the draft
  is written on blur. **Esc** while focused abandons the draft. Selecting a different layer
  also discards an uncommitted draft rather than carrying it across.
- **Place text** — one row of four icon buttons, each named by its tooltip and accessible name:
  *Center text in canvas*, *Fit text to canvas*, *Fit text to canvas width*, *Text to selection*.
  Below it, the labeled **Rasterize text layer** button with its one-sentence warning. All except
  *Text to selection* are disabled on a locked layer, with the tooltip naming the reason (for
  example *Unlock the text layer to center it*).
- **Font** — the full [font browser](#the-font-browser).
- **X** / **Y** — integer position, clamped to `0 … source size − 1`.
- **Size** (6–2000) and **Line height** (0.5–3, step 0.05).
- **Letter spacing** (−20–80, step 0.5) and **Weight** (1–1000).
- **Width %** (50–200), with the note *Variable fonts map Weight to wght and Width to wdth.*
- **Align** — Left / Center / Right / Justify toggle group. Justify spreads each line to both edges
  of the box by widening its word spaces, so it needs a fixed text box to have a measure to fill
  (it warns without one), and the last line of a paragraph stays ragged.
- **Space before**, **Space after**, **Indent**, and **Baseline** — paragraph distances in pixels.
  A negative Indent hangs the first line, and paragraph spacing opens real vertical space between
  the `\n`-separated paragraphs instead of requiring typed blank lines.
- **Color** — a color swatch showing the current hex value.
- **Bold** and **Italic** toggles, plus **Underline** and **Strikethrough**.
- **Caps** — As typed, All caps, or Small caps. Caps changes only what is painted; the stored text
  keeps its own case, so it can be turned back off without retyping.
- **Type styles** — a collapsible disclosure; see below.
- **Developer handoff** — a collapsible disclosure, in Pro only; see below.

Two behaviors are easy to trip over and are worth stating plainly:

- Setting **Weight** to 600 or more turns the **Bold** toggle on; setting it below 600 turns
  it off. Toggling **Bold** by hand sets weight 700 or 400 respectively.
- **Width %** is stored for CSS/SVG handoff. The current renderer's percentage assignment does
  not change canvas pixels.

The thirteen numeric fields keep local drafts; under the **Layer Defaults** heading one short line
reads *Enter applies · Esc cancels*, and each field's accessible description carries the full rule.
Bare **Enter** or ordinary blur settles one changed
value as an **Edit text** History step; **Escape** discards it. Enter and Escape keep focus in the
field. Arrow stepping changes the draft until settlement. Blank, incomplete, composing and
normalized unchanged values create no edit. Entering an unchanged effective Box dimension does
not convert point text into boxed text. A change to the document, target or editing context retires
the draft; refocus the field to start from its current value. Content settlement must finish before
a numeric edit can begin. Other changed text controls retain their native Edit text commands.

The lock is enforced on the canvas too, and it says so. A Text-tool click or a double-click inside a
locked text layer refuses instead of editing, and names the layer: *“Poster title” is locked*, with an
**Unlock** button. The click is consumed, so it will not drop a new text layer on top of the
locked one; unlock the layer to edit its text in place. A click outside the locked layer's text box
still creates a new text layer as usual, and where a locked text layer overlaps an unlocked one the
unlocked layer's editor still opens. Text inside a locked group is locked in the same way: unlock the group.

---

## Formatting selected words

Select a word on the canvas, or in the Adjust panel content field, and the font, size, letter spacing,
weight, color, bold and italic controls change only that word. The panel's heading reads **Selected
Text** with the words beside it; **Style Whole Text** goes back to all of the text. A choice made for
all of the text replaces what single words had for that setting. Underline, strikethrough and caps are
always for the whole text. The line stays where it is when part of it gets its own style; text
that clips to a box moves down slightly.

To change several settings in one History step, select the words in the content field and choose
**Format Selected Text…**.
Finish any content edit or composition first. The review shows the captured phrase and layer,
including mixed formatting where the selection crosses style ranges.

Choose only the fields you want to change: font, size, weight, italic or tracking. Width is
stored for CSS/SVG handoff and does not change the canvas rendering.
**Leave unchanged** preserves each character's existing value. **Use Layer Defaults** removes
those character overrides while preserving color and decoration. Applying the review creates
one History step; Undo restores the previous formatting.

The other controls describe the whole layer and text-box layout. The review refuses stale selections, incomplete characters
and changes that would exceed 256 style ranges. Browsers without genuine grapheme segmentation
cannot author selected-text formatting. An unconfirmed result asks you to inspect the text
and History before another edit. Formatting controls load on first use; a cold offline open may
need a connection.

## The font browser

The Adjust panel's **Font** control is the full font browser. It opens a popover with a search
field, a row for loading installed fonts, and a grouped, keyboard-navigable list.

The Text tool options bar and the **Add Text Layer…** dialog open the same font browser.

### The built-in list

Fifteen curated entries always exist, and each one's value is a complete CSS fallback stack,
so a missing first choice never makes text disappear. They are grouped as:

- **Recommended** — Sans (Inter), System UI
- **Sans serif** — Arial, Helvetica Neue, Verdana, Trebuchet MS
- **Serif** — Serif (the Georgia stack), Times New Roman, Palatino, Garamond
- **Monospace** — Mono (the JetBrains Mono stack), System Monospace, Courier New
- **Display** — Display (the Impact stack), Arial Black, Condensed (the Arial Narrow stack)
- **Handwriting** — Handwriting (the Bradley Hand stack)

Five rows are labeled for their role rather than their family: **Serif**, **Mono**, **Display**,
**Condensed** and **Handwriting**.

More groups appear when they have something in them:

- **Favorites** — fonts whose star you pressed. **Recent** — the last five you chose. Both stay on this
  device, and their fonts stay in their own group as well.
- **Brand kits** — when a [brand kit](project-hub.md#brand-kits) on this device has fonts.
  Each row says the kit and whether it is the heading or body font, and is not repeated further down.
- **Current document** — the selected layer's font when it is not one of the entries above.
- **More installed fonts**, **Other scripts** and **Symbols** — installed fonts are sorted into these and the
  groups above by their names.

Each name is drawn in its own font; a symbol font shows a sample beside its name. Rest the pointer on a
font, or move to it with the arrow keys, to see it on your text. This leaves nothing in History, and moving
away puts the text back.

When the text asks for a font this device does not have, the control shows a warning mark. The list then says
which font draws the text instead, and offers the nearest one that is there.

### Loading installed fonts

Installed fonts are not read until you ask. The status row starts with:

> Fonts on this device show only when you ask.

Press **Load Installed Fonts** and the browser's own permission prompt appears; the row shows
*Waiting for permission to list installed fonts…* while it waits. On success
the row goes away and the fonts are in the list.

The failure states are explicit, and each one leaves the curated list fully usable:

| Situation | Message | Retry offered |
| --- | --- | --- |
| Browser has no Local Font Access API | *This browser cannot list installed fonts. Built-in fonts are still available.* | no |
| Page is not a secure context | *Installed fonts can only be listed from a secure page or localhost.* | no |
| Permission refused | *Access to installed fonts was not granted. Built-in fonts are still available.* | **Try Again** |
| Anything else failed | *Installed fonts could not be loaded. Built-in fonts are still available.* | **Try Again** |

Permission is per-browser and per-origin; GIMPshop Web stores no font list of its own.

### Searching and keyboard use

The search box is labeled *Search font families* with the placeholder *Search fonts,
styles, or groups…*, and a counter shows `visible/total`. Matching is diacritic-insensitive
and every whitespace-separated token must match somewhere in the family name, label, group
id, group label, source, style names, PostScript/full-name aliases, or the words `installed`,
`system`, `local`. So `local mono`, `serif`, and `italic` are all useful queries.

With no matches the list shows **No matching fonts**, *Try a family, style, or group such as
serif or installed.*, and a **Clear Search** button.

The list is an ARIA listbox with roving focus. **Arrow Down** / **Arrow Up** move through the
flattened option list and wrap at both ends, crossing group boundaries; **Home** and **End**
jump to the first and last option. Choosing a row applies the font and closes the popover.

---

## Type Styles

A Type Style is a saved typography patch: alignment, bold, color, font family, font size,
optional weight, optional width, italic, tracking, and line height. It does **not** carry
content or position.

Ten styles are ready-made: Hero, Headline and Line, Poster, Editorial, Before / After, Size and Measure, Caption,
Annotation, Handwritten Note and Mono Label. They are shown as pictures of your own words on your
own photo, and they fit that photo:

- the size follows the photo's shorter side, and words too wide for the photo get smaller;
- the letters are light on a dark photo and dark on a light one;
- where letters would not stand out, a soft shadow comes with them, as weak as it can be (see
  [Readable](#readable-on-any-photo));
- Headline and Line sets every line after the first smaller and lighter.

On a [badge](#badges) a style changes the lettering only: the words keep their color and their place in the shape.

**On a label**, after the last style, opens the badges with your own words in them. Pills, blocks and price tags are
as long as the words need. The badge takes the place of the text, in one History step labeled `Put on a label`.

A style you saved is applied exactly as you saved it, except that the words stay where they are.

### Applying one

- **To the selected text layer**: open **Type styles** in the Adjust panel and click the style.
  This is one History step labeled `Apply <style> text style`.
- **From the Text tool's options bar**: open **Style**. It dresses the text you are typing or the selected text
  layer, or sets the style of the next text. With letters selected, only those letters change.
  Rest the pointer on a picture to see the style on the photo.
- **From Search Commands** (Cmd+K / Ctrl+K): the **Type Style Presets** group has a
  command for every style, such as *Apply Hero Type Style*.

### Readable on any photo

**Readable** in the Adjust panel, and the same switch in the Text tool's options bar, puts a soft shadow round the
words: dark round light letters, light round dark ones. It starts with as much as the
words need where they stand, which is 0 % where they already stand out, and **Strength** changes that. It works while
you type as well. The shadow is stored as ordinary layer styles, follows the size and color of the letters, and goes when you
turn the switch off.

### Saving your own

With a text layer selected, open **Type styles** and press **+ Save Type**. The **Save Type
Style** dialog proposes `<layer name> Type` (or `Type Style` when the layer has no name) and
saves the reviewed definition on **Save**. The review shows ten captured typography fields,
including the full font stack, numeric weight and width. Text content, position and rich-text
overrides are excluded. Finish a retained text edit or composition before capture. Changed settings require **Refresh**, which preserves the name. A saved result stays visible, with **Show in Presets** to reveal its exact chip without applying it.

Duplicate names are disambiguated automatically: saving a second `Headline Type` produces
`Headline Type 2`, then `Headline Type 3`, and so on. The dialog requires a non-empty name.
**Retry Save** preserves the original pending save’s identity and name. If a result is unconfirmed,
refreshing starts a new save and warns that the earlier save may already exist.

A custom style has an `×` delete button on its picture. Deleting asks for
confirmation:

> Delete “<name>”? Applied document settings stay.

**Custom Type Styles are stored in this browser's local storage on this device.** They are
not part of a document, are not written into `.gimpshop` projects, do not sync, and are lost
if you clear site data. Save and Delete keep storage refusals or uncertain outcomes visible.
A missing deletion target is reported as unavailable. Inspect the current list before repeating
an uncertain deletion; applied document typography stays unchanged.

### Searching styles

The Adjust panel's Type Styles disclosure has a search field (*Search Type Styles*,
placeholder *Search type styles…*) with a `visible/total` counter. It matches style id,
label, font label and raw stack, alignment, weight wording, color (either case), and phrases
such as `size 72`, `line 1.08`, `track -1`, `tracking -1`, `type style`, and `typography`.

With no matches:

> **No matching Type Styles** — No Type Styles match “<query>”. Clear Search to show every
> Type Style.

---

## Positioning, fitting, and centering text

These commands change the text's own geometry rather than the layer transform, so the type
stays editable afterwards. All of them require an unlocked text layer, and each is one
History step.

Under **Layer ▸ Specialist Tools ▸ Text** (Pro menu; Search Commands in Essentials):

- **Center Text in Canvas**, **Center Text Horizontally**, **Center Text Vertically**
- **Fit Text to Canvas** — scales the font size so the rendered type fits the document, then
  centers it
- **Fit Text to Selection** — the same, against the active selection's bounds
- **Fit Text to Canvas Width**, **Fit Text to Selection Width**

The Layers panel row context menu carries *Center text in canvas*, *Fit text to canvas
width*, and *Fit text to canvas*. The Adjust panel's quick-action row carries the canvas
variants.

Fitting works by measuring the rendered glyph coverage, choosing a font size within the
6–2000 range, then re-centering; it never introduces a scale on the layer. Layer-level
commands such as **Fit Layer to Canvas** deliberately leave editable type alone and point you
at these commands instead — the Layers panel says *Use Fit text to canvas for editable text*.

---

## Turning text into a selection

**Layer ▸ Specialist Tools ▸ Text ▸ Text to Selection** (Pro menu; Search Commands in Essentials) converts the rendered glyph alpha into a live
selection. **Add Text to Selection**, **Subtract Text from Selection**, and **Intersect Text
with Selection** combine it with the current selection; the subtract and intersect variants
require an existing selection.

The same four entries are on the text-layer context menu in the Layers panel, and *Text to
selection* is one of the Adjust panel quick actions. Unlike the other text commands, **this one
works on a locked layer** — it reads pixels rather than changing them.

If the text renders nothing at all (empty content, or type scrolled fully off-canvas), the
command produces no selection and no History entry.

---

## Developer handoff: copying type as code

In Pro, the Adjust panel's **Developer handoff** disclosure previews and copies the selected text layer
in five formats. Its summary line shows what you are about to get: the literal string
`literal content` for Text, or the generated CSS selector for the others.

| Format | What you get |
| --- | --- |
| **Text** | the layer's content, verbatim |
| **CSS** | one absolutely positioned rule with left/top, color, font-family, font-size, line-height, letter-spacing, font-weight, font-stretch, font-style, text-align, and `white-space: pre-wrap` |
| **HTML** | a single `<div class="…">` with the escaped content |
| **HTML+CSS** | the `<style>` block followed by the `<div>` |
| **SVG** | an `<svg>` sized to the layer with one `<text>` element and one `<tspan>` per line |

The class name is derived from the layer name: lowercased, non-alphanumeric runs collapsed to
`-`, trimmed, falling back to `gimpshop-text`. A layer named `Hero Headline` gives
`.hero-headline`.

The same five formats are available as **Copy Text Content**, **Copy Text CSS**, **Copy Text
HTML**, **Copy Text HTML and CSS**, and **Copy Text SVG** under **Layer ▸ Specialist Tools ▸ Copy as Code** (Pro menu; Search Commands in Essentials — below the
**Copy Layer Position …** entries), in Search Commands, and on the text-layer context menu
in the Layers panel. Success toasts read
`Copied text content`, `Copied text CSS`, `Copied text HTML`, `Copied text HTML and CSS`,
`Copied text SVG`; failures read `Could not copy text …`.

The **Try Sample: Text as Code** row (Pro File menu; Essentials: **Search Commands (Cmd+K) → Try Sample: Text as Code**; registered as **Try Sample: Handoff**) opens the layered sample with the Adjust panel focused on
exactly this workflow.

---

## Rasterizing text

**Layer ▸ Specialist Tools ▸ Text ▸ Rasterize Text Layer** (Pro menu; Search Commands in Essentials — also *Rasterize Text Layer* on the Layers panel context
menu, and the last Adjust quick action) drops the text sidecar and keeps the pixels. The
layer keeps its id, its type, and everything else about it.

- It refuses a locked layer (*Unlock the active text layer first*) and any layer with no text.
- It is one History step labeled **Rasterize text layer**. Undo restores the editable text
  exactly; Redo removes it again.
- It is classified **destructive** in the semantic command catalog, so automation must obtain
  confirmation before running it.

---

## Drawing shapes

1. Press **Shift+P** (or pick **Shape**).
2. Choose **Rect**, **Ellipse**, **Line**, **Polygon**, or **Star** in the options bar.
   Polygon adds a **Sides** slider and Star a **Points** slider, both 3–12, default 5. Rect
   adds a **Radius** slider, 0–500 px, default 0.
3. Press **Fill** and **Stroke** on or off, and a **Width** (1–128) when
   stroke is on. A **Line** is always a stroke, so it shows only **Width**.
4. Drag on the canvas.

Modifiers during the drag: **Shift** constrains to a square or circle, **Alt** (**Option** on a Mac) draws from the
center — the same as the Marquee. Hold **Space** to move the shape while you draw it. **Esc**
during the drag abandons it.

While you drag, the shape shows its fill and stroke, and a readout shows the size in pixels, or a
line's length and angle. Edges land on whole pixels, and snap to guides (when guides are shown and
snapping is on) and to the edges and middles of other layers, with a line where they meet.

The new layer is named after its kind: **Rectangle 1**, **Ellipse 1**, **Line 1**.

Colors are captured once, at creation: **fill takes the foreground swatch, stroke takes the
background swatch.** A line or an arrow has only a stroke, and that takes the foreground swatch. The options bar shows the two colors in its colors chip beside the **Fill** and **Stroke** buttons. After creation the layer owns its colors and you edit them in the
Adjust panel, not here.

Defaults are fill-on, stroke-off, width 4, kind Rect. The tool's status hint reads: *Drag to
draw; Shift constrains, Alt draws from the center, Space moves it, Esc cancels.*

Three guards apply on release:

- A click with no drag creates nothing — a zero-area layer is refused rather than added
  invisibly.
- With both fill and stroke off, the options bar reads **Needs Fill or Stroke**, and
  the gesture is refused with the toast **Turn on Fill or Stroke, then draw the shape again.**
- A **Line** is an open subpath and so has no interior to fill. It is always drawn with a
  stroke (width at least 1), whatever Fill and Stroke were set to for other shapes.

A successful drag adds one History step, **Add shape layer**, and the toast `Shape layer
added`.

Geometry notes: an ellipse is four cubic quarter-arcs using the standard bezier circle
constant, accurate to about 0.03 % of the radius. A polygon's first vertex sits at the top
and the rest walk clockwise around the ellipse inscribed in the drag rect, so a non-square
drag gives a stretched polygon. A **star** is the same walk with `2n` alternating vertices,
the inner ones at half the radius. A **rounded rect** is eight anchors — four straight edges
and four quarter-arcs sharing the ellipse's circle constant — and the radius is clamped to
half the drag's short edge, so an over-large value gives a stadium rather than a broken path.
A line runs from the drag start to the drag end, so its direction is preserved where the
other kinds normalize a backwards drag.

---

## Drawing paths

1. Press **P** (or pick **Pen**).
2. Click to drop a corner anchor. Click **and drag** to pull symmetric handles through the
   anchor and make it smooth — releasing without moving leaves it a corner.
   Press the anchor you just placed to reshape it: a click makes it a corner, a drag gives it
   new handles.
   Hold **Shift** to keep the next segment, or the handles you are pulling, on a multiple of 45°.
3. Click the first anchor again, within about 7 screen pixels, to close the subpath and
   commit it. The anchor grows and reads **Click to close** when the pointer is on it.

Keys while a path is in progress:

| Key | Effect |
| --- | --- |
| **Enter** | commits the path as it stands |
| **Backspace** / **Delete** | removes the last anchor; at the last remaining anchor, abandons the path |
| **Cmd+Z** / **Ctrl+Z** | the same: removes the last anchor |
| **Shift+Cmd+Z** / **Ctrl+Shift+Z** / **Ctrl+Y** | puts back the anchor just removed, until you place or reshape another |
| **Esc** | abandons the whole path |

While a path is unfinished, **Edit ▸ Undo** and **Redo** read *Undo Pen anchor* and *Redo Pen anchor* and do
the same as the keys. An edit you made after the last anchor goes first, and the path stays. Once the last
anchor is gone the path is over, and the next Undo is the document's.

The tool hint reads: *Click for corners, drag for curves, Shift for 45°; Enter commits,
Backspace undoes one, Esc cancels.*

Fill and stroke work exactly as for the Shape tool. An open path is filled up to a straight line
between its two ends. If the path would paint nothing, the stroke is turned on (width at least 1)
instead: that happens for a straight line drawn with only **Fill** on, which then has the fill's color
and which a message explains, and when neither is on, where Tool Options already shows **Stroke** pressed. A path needs at least two
anchors to commit, and closing requires three.

A commit adds one History step, **Add path layer**, and the toast `Path layer added`.

You can use another tool in the middle of a path. The path stays in view under Hand and Zoom. Any other
tool puts it away, and it comes back when you choose the Pen again on the same photo: click to go on, or
use Undo and Redo point by point as before. **Esc** is what throws it away. A path never shows on
another photo, and it is not saved with the document, so finish it with **Enter** before you close.
If you crop, resize, turn or flip the photo meanwhile, the path moves with the picture, and Undo of that
step moves it back.

With the Pen selected, a committed vector layer *selected as the active layer*, and no path in
progress, that layer's outline and anchors are drawn on the canvas in blue. The overlay
follows the active layer, not the pointer — hovering another vector layer shows nothing. With
the Pen this overlay is orientation only; to revise the committed anchors, switch to
**Direct Selection (A)**.

---

## Editing committed anchors — Direct Selection (A)

Press **A** (or pick **Direct Selection** — Pro: on the toolbar next to Pen; Essentials: under
**More tools**). Click a shape or path on the photo to make its layer active. The same blue overlay
appears, and its anchors become live:

- **Click** an anchor or a handle dot to select it (about a 7-screen-pixel grab radius;
  handles win a near-tie because they are drawn on top). Clicking empty canvas clears the
  selection, and the selected anchor fills blue.
- **Drag an anchor** to move it. Its handles travel with it, so both adjacent curve segments
  keep their shape, and a readout shows its position on the photo.
- **Drag a round grip** inside a rectangle's corner to round all four corners; a readout shows the
  radius. The Adjust panel's **Corners** field sets the same number. Both go away once an anchor has
  been moved on its own, because the path is then no longer a rectangle.
- **Drag a handle** to reshape the curve. The opposite handle mirrors the dragged direction
  and keeps its own length — the standard smooth-point behavior.
- **Alt while dragging a handle breaks the tangent** (**Option** on a Mac): only the grabbed handle moves for the
  rest of that drag, leaving a corner that still has curvature on each side.
- **Arrow keys nudge** the selected anchor 1 px in document space, **Shift+Arrows** 10 px, even
  on scaled or rotated layers. A run
  of presses coalesces into a single *Nudge anchor* History entry.
- **Esc** during a drag abandons it with **no** History entry; otherwise it clears the selected
  anchor.

**Tool Options** states the precondition and the live selection, so a refusal is never silent.
With no shape or path layer active the guide pill reads `Edit anchors · Select a shape or path
layer first`, and the Status Bar hint reads *Click a shape or path to edit its anchors.* With one active it names the layer kind,
the layer and the anchor selection — `Edit anchors · Shape layer · Background · 4 anchors · none
selected` before you click, and `Edit anchors · Shape layer · Background · Anchor 3 of 4 · corner`
after. A locked layer reads `Edit anchors · Unlock the active vector layer first`. Every fragment is
worded the way the Adjust panel's vector section words it.

Each committed gesture is one named History step — *Move anchor*, *Move handle*, *Edit
corner radius*, *Nudge anchor* — and the layer re-rasterizes exactly as every other vector edit does. Edits go
through the same validated commit door as the fill/stroke controls, so a locked layer
refuses them all, and Undo restores the exact prior geometry. The selection clears when you
switch layer, document, or tool.

For exact positions, select an anchor and choose **Edit Anchor…** in Tool Options. The dialog
names its shape, subpath and anchor, and uses positions in layer pixels, measured before the
layer's scale, rotation and perspective. Choose the anchor or one of its incoming/outgoing
handles, then enter X/Y values; fractions and negative values are allowed, from −1,000,000 to
1,000,000 px. A handle the anchor does not have yet cannot be edited here; use the Adjust panel's
**Make smooth** button to create it first.

Moving an anchor carries its handles. Moving a handle can keep the opposite handle aligned while
keeping its length, or leave it independent. Typing, clicking away, switching point, **Reset Draft**
and **Done** do not change the document. Each confirmed **Apply** adds its own Undo step and keeps
the dialog open for the next change; applying an unchanged point adds nothing.

The dialog cannot be used while another edit or preview is open. If the anchor changes while it is
open, close it and select the anchor again.
If an Apply cannot be confirmed, check the layer and History before trying again.
The dialog does not retry or undo an unconfirmed change by itself.

The Adjust panel's vector section reflects the selection (for example `Anchor 2 of 9 · smooth`)
and provides an anchor navigator as well as two anchor commands. The navigator follows the ordered
live anchor list, which scrolls to the anchor you pick on the canvas. Select an anchor there, then
use its four 1 px nudge controls or the canvas arrow keys. It uses the existing Direct Selection state, so the canvas and Adjust stay on the same
anchor. Its smooth/corner and Delete controls remain available without a canvas pointer hit.

- **Make smooth** / **Make corner** — corner → smooth derives handles from the neighboring anchors (one
  third of each adjacent segment, the conventional choice); smooth → corner drops both
  handles. One History step, *Convert anchor*.
- **Delete anchor** — one History step, *Delete anchor*. The delete refuses rather than leave
  geometry that cannot render — an open subpath keeps at least 2 anchors and a closed one at
  least 3 — and the disabled button's tooltip states that reason.

Not available yet: inserting a new anchor on a segment, and multi-anchor selection.

---

## Editing a vector layer

Select a shape or path layer and the Adjust panel shows a **Shape layer** or **Path layer**
section, headed by a summary such as `2 shapes · 9 anchors`.

Controls:

- **Fill** and **Stroke** switches. A straight line has nothing to fill, so it shows only **Stroke**.
- **Fill color** and **Stroke color** swatches, showing the hex value.
- **Gradient** on/off while the fill is on. Turning it on adds a **Gradient kind** menu (Linear
  or Radial), **Gradient start** and **Gradient end** swatches, and an **Angle** field (0–359,
  linear only).

With the stroke on:

- **Stroke width** — a slider, 0–512 pixels.
- **Placement** (Center, Inside, Outside) for a shape with an inside, **Corners** (Round, Miter,
  Bevel) for one with corners, and **Ends** (Round, Butt, Square) for an open path or a dashed
  stroke. Each is a small drawing of what it does; only what changes the chosen shape is shown.
- **Stroke dash** — 0 for a solid stroke, or a dash length in pixels. The gap you see is as long as the
  dash; round and square ends get their room on top of it.

Always:

- **To Selection** and **Rasterize** buttons.

Turning **Gradient** on seeds a two-stop ramp from the fill color fading to black; both ends
are then editable. The **Fill color** swatch stays meaningful while a gradient is on — it is
the declared solid fallback, used if the gradient cannot be built, and turning the gradient
back off restores it untouched.

**Stroke align** changes real geometry, not just appearance. An inside-aligned stroke of
width *w* is exactly a centered stroke of width *2w* clipped to the shape's interior, and an
outside-aligned one is that same double-width stroke with the interior removed — both exact
rather than approximated. A path with no interior (a line, an open pen path) has nothing to
be aligned against, so it is measured and drawn centered at its authored width instead of
silently painting nothing or twice the weight.

The model carries an arbitrary 1–16 entry dash pattern; the panel's single **Dash** field
reads the first entry and writes one on/off pair, the gap longer by the stroke's width for round
and square ends. A richer pattern that arrived through
interchange survives untouched until you edit that field, and the panel says so.

Colors you pick are normalized to `#rrggbb` before they reach the document. This matters:
the store validates vector content all-or-nothing and silently does nothing on a value it
cannot parse, so normalization is what keeps an edit from disappearing without feedback.

Each change is its own History step with a descriptive label — *Enable vector fill*,
*Disable vector stroke*, *Edit vector fill color*, *Edit vector stroke color*, *Edit vector
stroke width*, *Enable vector gradient*, *Edit vector gradient start*, *Edit vector stroke
align*, *Edit vector stroke dash*, and so on.

For a layer with several shapes, choose an **Appearance shape** by its ordinal or Previous/Next.
**Use Selected Anchor’s Shape** explicitly adopts the shape of the selected anchor. Moving an anchor
selection alone keeps the appearance target unchanged, so unfinished fill and stroke entries stay
with the chosen shape. Each edit preserves the other shapes; an edit that would normalize untouched
authored fields is refused. After an undo or an edit elsewhere, choose a shape again; a layer with
one shape keeps it chosen.

- **To Selection and Rasterize apply to the whole layer**, regardless of the appearance target.
- Every fill/stroke control — and **Rasterize** — is disabled on a locked layer,
  with the tooltip *Unlock the vector layer to edit its fill and stroke* (the rasterize button
  says *Unlock the active vector layer first*). **To Selection** stays available,
  because it only reads.

### Vector path to selection

**Layer ▸ Specialist Tools ▸ Vector ▸ Vector Path to Selection** (Pro menu; Search Commands in Essentials) turns the layer's geometry into a live,
antialiased selection. It is available on a locked layer, like Text to Selection, and it is
one History step.

**Only closed subpaths contribute.** A path layer whose subpaths are all open — the ordinary
Pen result when you press Enter instead of closing — produces no coverage, so the command
does nothing and adds no History entry. If you need a selection from an open path, close the
path or use the Shape tool.

### Rasterize vector layer

**Layer ▸ Specialist Tools ▸ Vector ▸ Rasterize Vector Layer** (Pro menu; Search Commands in Essentials) detaches the geometry and keeps the pixels. The
pixels on the texture already *are* the rasterization of that geometry, so nothing is
re-rendered and nothing changes visually.

It is classified **reversible-edit**, not destructive, precisely because Undo restores the
sidecar. It refuses a locked layer (*Unlock the active vector layer first*) and any layer
with no geometry (*Select a shape or path layer first*).

Both vector commands also appear on the Layers panel row context menu as *Rasterize vector
layer* and *Vector path to selection*, and in the Adjust panel's vector section.

---

## What stays editable

| Path | Editable text | Editable vector geometry |
| --- | --- | --- |
| `.gimpshop` project save/open | preserved | preserved |
| PSD import | approximated — see below | not imported as editable paths |
| PSD export | bounded plain point text — see below | **not** written; raster only |
| OpenRaster export | not preserved | not preserved |
| PNG/JPEG/WebP/TIFF export | rendered pixels only | rendered pixels only |

`.gimpshop` is the only round-trip that keeps both sidecars. Both are parsed defensively on
open: malformed vector content is **dropped whole rather than repaired**, so the layer keeps
its persisted pixels and simply stops being live-editable. Nothing is half-understood into
geometry the author never drew.

**PSD import** reconstructs supported character runs as editable text, including
family, size, color, weight, italic, stretch, and tracking. Positioning and font
substitution remain approximate, and the imported raster preview remains the
visual reference until the text changes.

Original text with unsupported active styling or geometry—including underline,
strikethrough, warp, vertical orientation, unsupported transforms, paragraph
layout, or differing per-run leading—is retained only as its rendered raster
layer. The warning names the affected category. This prevents an untouched save
from replacing the original appearance with misleading plain editable type.
If such a text layer has no raster preview, opening the PSD is rejected with an
explanation to re-save it with a rendered preview. The source file is not changed.

Photoshop vector masks remain non-editable paths; an available raster user mask
is preserved with a compatibility warning.

**PSD export** preserves editable single-line point text using Arial, Helvetica,
Times New Roman, or Courier New at regular or bold weight, including italic, without tracking
or decorations. The layer retains its raster preview, and the export warns that font substitution or
redraw in another application may change its layout. Rich character/paragraph
runs, text boxes, transformed text, and unsupported typography stay raster-only
with an explicit warning. Use `.gimpshop` for the complete native text model.

Editable vector shapes still export only their raster source; PSD path metadata
is omitted.

Per the capability matrix, PSD and OpenRaster are interchange paths with documented
compatibility warnings, not a promise of native round-trip.

### Text layers versus canvas annotations

Canvas annotations are notes pinned to document coordinates. They are review metadata: they
never become pixels and are never exported into an image. A text layer is the opposite — it
is real, composited, exportable pixels. If you want a comment for a colleague, use an
annotation; if you want words in the picture, use a text layer.

---

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Text tool | **T** |
| Pen tool | **P** |
| Direct Selection tool | **A** |
| Shape tool | **Shift+P** |
| Keep an inline canvas text edit | **Esc**, or **Cmd+Enter** / **Ctrl+Enter** |
| Commit pen path | **Enter** |
| Remove last pen anchor | **Backspace** / **Delete**, or **Cmd+Z** / **Ctrl+Z** |
| Put a removed pen anchor back | **Shift+Cmd+Z** / **Ctrl+Shift+Z** |
| Cancel pen path or shape drag | **Esc** |
| Constrain shape to square/circle | hold **Shift** while dragging |
| Draw shape from center | hold **Alt** (**Option** on a Mac) while dragging |
| Search Commands | **Cmd+K** / **Ctrl+K** |
| Keyboard shortcut reference | **?** |

All four tool keys appear in the shortcut reference under **Tools**.

---

## Search Commands entries

Open the palette with **Cmd+K** (**Ctrl+K**). In the Pro workspace a **Text** chip
pre-fills the query `text`; in Essentials an **Add text** chip pre-fills `add headline`.

Useful searches, with the terms that actually match:

| Search for | Finds |
| --- | --- |
| `add headline`, `create text`, `type`, `caption`, `label`, `overlay` | **Add Text Layer** |
| `text` | the whole **Layer ▸ Specialist Tools ▸ Text** family plus the Text tool |
| `handoff`, `css`, `html`, `svg`, `clipboard` | the five **Copy Text …** commands |
| `pen`, `bezier`, `anchor`, `curve` | the **Pen** tool |
| `shape`, `rectangle`, `ellipse`, `polygon`, `star`, `square`, `circle` | the **Shape** tool |
| `vector path to selection`, `marching ants`, `outline alpha` | **Vector Path to Selection** |
| `rasterize vector layer`, `flatten`, `bake`, `detach` | **Rasterize Vector Layer** |
| `type style`, `typography`, or a trait such as `italic`, `center`, `size 72` | the six **Apply … Type Style** commands |

When a text or vector command is unavailable the palette and menus explain why rather than
hiding it — for example *Select an editable text layer first*, *Unlock the active text layer
first*, *Make a selection first*, or *Select a shape or path layer first*.

---

## What can go wrong

**"Turn on Fill or Stroke, then draw the shape again."**
Both fill and stroke are off in the Shape options bar. The gesture is refused outright rather
than adding an invisible layer. Turn one on and drag again.

**A shape click adds nothing.**
A click with no drag has zero area. This is deliberate — a zero-area layer would be
invisible and unfindable. Drag instead.

**A drawn line has no fill even though Fill is on.**
A line is an open subpath and has no interior. It is always drawn with its stroke, in the
foreground color.

**Vector Path to Selection does nothing.**
Only closed subpaths produce coverage. An all-open path layer yields nothing, so no
selection and no History entry are created. Close the path, or use a Shape.

**Text to Selection does nothing.**
The rendered type has no coverage — usually empty content, or the layer positioned entirely
outside the canvas.

**"Access to installed fonts was not granted."**
You declined the browser permission prompt. Press **Try Again** to ask again. The fifteen curated
CSS stacks stay available either way, and they are complete fallback stacks, so text keeps
rendering.

**"This browser cannot list installed fonts."**
The browser does not implement the Local Font Access API. There is no workaround inside the
app; use the curated stacks, or type a family name into a document that will be handed off as
CSS.

**"Installed fonts can only be listed from a secure page or localhost."**
The page is not a secure context. Load the app over HTTPS or from localhost.

**A color edit in the vector section appears to do nothing.**
Vector content is validated all-or-nothing, and an unparseable color makes the whole edit a
no-op. The Adjust panel normalizes swatch values to `#rrggbb` to prevent this; if you are
driving the store from automation, normalize the color yourself.

**A Type Style you saved is gone after a reload.**
Custom Type Styles live in this browser's local storage. Clearing site data removes them, and
storage refusals are reported in the Save dialog. They are never stored in the
document, so they do not travel with a `.gimpshop` file.

**A `.gimpshop` project opens with a shape that is no longer editable.**
Its stored geometry failed validation and was dropped whole rather than repaired. The layer
keeps its saved pixels; the vector section simply does not appear.

**PSD-imported text does not look identical.**
Supported text uses approximate positioning and CSS fonts; its retained raster
preview remains the visual reference until an edit causes native redraw. Text
whose original styling or geometry cannot be represented is instead retained as
a raster layer, with an explicit warning. Unsupported text without a raster
preview prevents import rather than becoming an empty or misleading text layer.

**Rasterize removed editability you still wanted.**
Undo restores it. **Rasterize Text Layer** and **Rasterize Vector Layer** are each one
History step, and Undo puts the sidecar back exactly.

**Rasterize is disabled.**
The layer is locked. The tooltip says *Unlock the active text layer first* or *Unlock the
active vector layer first*.

**The Pen shows anchors but they will not move.**
With the Pen selected, committed anchors are drawn for orientation only. To move them, switch to
**Direct Selection (A)** — see *Editing committed anchors* above — and drag the anchor or handle.

**An unfinished pen path vanished.**
Another tool puts it away. Choose the Pen again on the same photo and it is back. If you pressed
**Esc**, or closed the photo, the path is gone; nothing was written to the document.

**Text runs off the canvas.**
Point text has no fixed box. Insert newlines, reduce the font size, use **Fit text to canvas** /
**Fit text to canvas width**, or set **Box width** and **Box height** and choose **Clip** or **Auto-fit**.

**Width % has no visible effect.**
The value is stored and exported, but rendering depends on the browser's 2D canvas supporting
`fontStretch`, and on the font actually having a width axis.
