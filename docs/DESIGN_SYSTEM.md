# How the app looks, moves and speaks

For whoever changes something a person sees or reads. This page says which color, part or word to take, and why. The
exact numbers are in the code, so they cannot go out of date here:

| What | Where |
| --- | --- |
| Colors, sizes, times | `src/theme/tokens.css`: Dark first, Light below it |
| The class names for them | `tailwind.config.js`: `bg-panel`, `text-secondary`, `rounded-dialog` |
| Buttons, fields, menus, dialogs | `src/ui/primitives` |
| Dialogs in detail | [design/dialog-language.md](design/dialog-language.md) |

- [In short](#in-short) · [Tokens](#tokens) · [Color and text](#color-and-text) · [Keyboard focus](#keyboard-focus)
- [Buttons](#buttons) · [Form controls](#form-controls) · [Surfaces and chrome](#surfaces-and-chrome) ·
  [Layers](#layers) · [Icons](#icons) · [Motion](#motion)
- [Waiting](#waiting) · [What deserves a notice](#what-deserves-a-notice) ·
  [Empty, first-run and result moments](#empty-first-run-and-result-moments) ·
  [The logo in small](#the-logo-in-small)
- [Ask's living details](#asks-living-details) · [Canvas cursors and marks](#canvas-cursors-and-marks) ·
  [Copy conventions](#copy-conventions)

## In short

1. **The photo is the colorful thing.** The app around it is grey. Coral means Ask, and the logo's small door says what is
   new, not saved yet or at work.
2. **Take a token and a shared part.** A screen adds layout (width, margin), never a color, an edge, a shadow or a
   disabled look of its own.
3. **One filled button in a place.** Everything else is quiet.
4. **Color never says it alone.** A word, a shape or an icon says the same.
5. **Nothing jumps and nobody waits for a motion.** A row keeps its size when a value changes.
6. **Say it as a person would,** in few words.

Look at what you built in Light and in Dark, use it with the keyboard only, and turn on more contrast and reduced motion
once. Then run `npm run ui:contract:check` (classes that draw nothing, wrong spellings, buttons that lose the focus) and
the tests in `src/theme` (contrast of every pair of colors, the order of layers).

## Tokens

Every token of `src/theme/tokens.css` and what it is for. `npm run docs:check` fails when one is missing here.

```text
Surfaces, from back to front
--bg-canvas:                    around the photo; a light grey in Light, darker than the panels, so a white photo still shows its edge
--bg-app:                       the window, menu bar and options row
--bg-panel:                     a panel
--bg-panel-raised:              a card on a panel, a menu
--bg-elevated:                  a dialog
--bg-dialog-footer:             the band with a dialog's buttons
--bg-floating:                  glass over the photo (.floating-material)
--bg-inset:                     a recess in a panel: curves, gradients, small editors
--bg-inset-on-raised:           the same on a dialog, menu or raised card
--bg-input:                     older fields; new ones take --field-fill
--bg-hover:  --bg-active:       a row under the pointer, a pressed or chosen row
--scrim:                        dims the page behind a dialog

Text
--text-primary:                 what a person reads or presses
--text-secondary:               second in importance
--text-muted:                   section labels, placeholders, help
--text-on-canvas:               words straight on the surround of the photo
--mark-on-canvas:  --mark-on-canvas-soft:                  lines straight on it
--ruler-ink:                    numbers on the rulers

Lines
--hairline:                     dividers and card edges
--hairline-fine:                the same where a line is half a CSS pixel
--border:  --border-strong:     the edge of a panel; older dividers
--border-control:               outlines that come back with more contrast
--control-edge:                 a control with no words in it: an empty box, a switch that is off

Ink: chosen, checked, active tool, focus ring
--accent:  --accent-hover:  --accent-muted:  --on-accent:
--accent-surface:  --accent-surface-hover:                                               a chosen row or card
--accent-surface-strong:  --accent-surface-strong-hover:  --accent-surface-strong-pressed:   a button that stays on
--accent-veil:                  see-through ink over a control or picture

Actions
--action:  --action-hover:  --action-border:  --on-action:                               the one filled button
--button-fill:  --button-fill-hover:  --button-fill-pressed:                             a quiet button on any surface
--button-edge:  --button-lit-edge:  --button-base-edge:                                  its fine light and shade
--button-solid-lit:  --button-solid-base:  --button-solid-sheen:  --button-well:         the same on a filled one, pressed
--button-disabled-fill:  --button-disabled-text:
--dim-opacity:                  how far an unavailable row fades (class opacity-dim)

Fields and small controls
--field-fill:  --control-fill-hover:                       a field or choice card (classes bg-control-fill, -hover)
--segment-thumb:  --segment-thumb-hover:  --segment-thumb-pressed:                       the chosen one of a few
--control-track:                progress bars, placeholders
--slider-track:                 the empty part of a slider
--thumb-shadow:                 under a slider's thumb
--control-fill:  --control-track-fill:  --control-hover:  --control-hairline:            older controls
--control-button-fill-on-panel:  --control-button-hover-on-panel:                        older buttons on a panel

Ask, and Ask at work
--ask:  --ask-hover:  --ask-muted:                         frames and marks, focus, quiet tint
--ask-action:  --ask-action-hover:  --on-ask-action:       Send and Keep
--door:                         the logo's small door: new, not saved yet, the photo at work
--ask-glow:                     the halo of the box while it has the focus
--energy-a:  --energy-b:        the colors of the light; the photo's own may replace them
--energy-key:  --energy-track:  --energy-veil:             the line, the empty part and the shade under the light
--energy-photo-line:  --energy-photo-head:                  the same round a whole photo, on the ground
--energy-width:  --energy-bloom:  --energy-reach:          how thick the light is and how far it shines
--energy-turn:  --energy-step:  --energy-settle:  --energy-reveal:  --energy-drain:      its times
--ai-working:  --ai-ready:  --ai-advisory:  --ai-advisory-surface:  --ai-error:          one name for each state
--ai-error-raised:              the red for words

States
--danger:  --danger-surface:  --danger-surface-strong:     icon or edge, and the wash behind it
--danger-action:  --danger-action-hover:                   a filled Delete
--success:  --success-surface:  --success-border:
--warn:  --warn-surface:  --warn-border:                  a notice: gray, no hue, with the "!" sign; never coral or red

On the photo and in graphs
--canvas-ink:  --canvas-ink-casing:                        white marks on the photo (handles, frames, guides) and the dark edge under them
--mark-casing:                  under a line in the color of the controls
--brush-ground-light:  --brush-ground-dark:  --reference-ground:      behind a dark and a light brush picture, behind an attached logo
--canvas-checker-dark:  --canvas-checker-light:             the canvas's own transparent squares
--checker-tint:  --checker-sm-base:  --checker-sm-cell:   the squares that mean transparent
--tile-edge:                    keeps a picture apart from the panel
--graph-guide:  --graph-neutral:  --graph-red:  --graph-green:  --graph-blue:            curves and histograms

Corners
--radius-mark:  --radius-inner:  --radius:  --radius-floating:  --radius-panel:  --radius-dialog:

Depth
--elevation-raised:             a label or grip on the photo (class shadow-raised)
--elevation-floating:           what opens over the page (class shadow-floating)
--shadow-dialog:                what takes the page over (class shadow-dialog)
--shadow-raised:  --shadow-floating:  --shadow-modal:      inks for a small shadow of its own, as under a button
--material-blur:  --material-saturate:  --material-highlight:                            the glass
--scroll-thumb:  --scroll-thumb-hover:  --scroll-edge:     scrollbars, and the shade where a list goes on
--skeleton-band:                the light that passes over a placeholder

Layers, lowest first (see Layers)
--z-page:  --z-cover:  --z-notice:  --z-dialog:  --z-over-dialog:  --z-over-studio:  --z-safety:  --z-safety-confirm:

Fixed parts of the window
--topbar-h:  --optionsbar-h:  --statusbar-h:  --toolbar-w:  --panel-w:

Motion (see Motion)
--motion-fast:  --motion-base:  --motion-slow:             hover and leaving, moving, arriving
--motion-glide:                 a mark that slides to its neighbor
--motion-glow:                  a light going out
--motion-ai-enter:  --motion-ai-reveal:  --motion-ai-region:                             slower, for what Ask brings
--motion-distance:  --motion-scale:                        how far, and from what size
--ease-out:  --ease-in:  --ease-ai:  --ease-ai-settle:     arriving, leaving, and the two for Ask
```

A color needs a value in Light as well; sizes and corners are shared. View ▸ Appearance offers System, Light and Dark.

## Color and text

- **Sentences take the text tokens.** On an ink wash or on the fill of a button, use primary text: the others are too
  faint there. For red words take `text-ai-error-raised`, never `text-danger`.
- **States** color an icon, an edge or a wash, and the words beside it say what happened.
- **No opacity on a token.** `bg-danger/10` compiles to nothing. Take the wash with a name (`bg-danger-surface`).
- **No fixed palette color** such as `text-amber-400`: it can only be right in one of the two appearances.
- **Limits:** 4.5:1 for words, 3:1 for edges and marks that carry a meaning, 1.3:1 between a quiet fill and its surface.
- **Type:** the system font. 20 px for a page title or a big number, 15 px for a dialog title, 13 px for a group title,
  12 px for text and labels, 11 px for help. A section label is 11 px, semibold, uppercase and muted. Figures are
  tabular (class `numeric`).

## Keyboard focus

One ring everywhere. Put `focus-ring` on the control, `focus-ring-within` on the frame of a field, `focus-ring-has` on a
card around a hidden radio button or checkbox, `focus-ring-peer` on the drawing beside a hidden input. A control that
names none of them still gets the ring. Never write `outline-none` on something Tab reaches without one of these. A text
field shows a thin line instead, because its caret already says where the keys go.

## Buttons

Take a recipe from `src/ui/primitives/buttonStyles.ts`. `.btn` in `src/index.css` gives it its pressed, disabled, busy
and high-contrast looks, so no screen writes them.

| Use | Recipe |
| --- | --- |
| The one forward action of a view or dialog | `BUTTON_PRIMARY` |
| Ask's own action: Send, Keep | `BUTTON_ASK` |
| Any other named action | `BUTTON_SECONDARY` |
| Cancel, Back, Close, toolbars, the lesser actions of a row | `BUTTON_GHOST` |
| Delete, when that is what the dialog is for | `BUTTON_DANGER` |
| Delete among other actions | `BUTTON_DANGER_GHOST` |
| Opens a list and shows the choice | `Select`, or `BUTTON_SELECT` |
| Only an icon: 28, 24 or 20 px | `BUTTON_ICON`, `BUTTON_ICON_SMALL`, `BUTTON_ICON_MINI` |
| Stays on | `BUTTON_TOGGLE`, `BUTTON_ICON_TOGGLE`, with `aria-pressed` |
| One of a few, side by side | `ToggleGroup`, or `BUTTON_SEGMENT` in `SEGMENT_TRACK` |
| A suggestion, a filter, a small action in running text | `BUTTON_CHIP`, `BUTTON_CHIP_GHOST`, `BUTTON_CHIP_TOGGLE` |
| The way into Ask | `BUTTON_ASK_ENTRY` |

- **Size.** 28 px in a row, a toolbar or a card. The `_LARGE` recipes (32 px) are for the foot of a dialog and for a
  main action that stands alone. The `_WRAPPING` ones may break into two lines, for a narrow column. All of them grow to
  44 px for a finger.
- **Labels** are in Title Case. An icon stands before the label; a chevron or a count after it. A button with only an
  icon has a name and a tooltip.
- **Every state answers in the fill,** never in the size or the weight of the letters.
- **Not available** is flat and grey, whatever the kind. Say why in a tooltip. A tooltip cannot open over a button with
  `disabled`, so use `aria-disabled` and refuse the press (`busyRefusal`).
- **Busy** keeps its fill and its place in the Tab order. `SteadyLabel` keeps the width when "Save" becomes "Saving…".
- **Rows, cards, tiles, tabs and swatches** are not buttons in this sense. They keep the ring and their own look.

## Form controls

Take them from `src/ui/primitives`: `TextField`, `NumberInput`, `DraftNumberInput`, `SearchInput`, `Select`, `Slider`,
`Checkbox`, `Switch`, `RadioGroup`, `ToggleGroup`, `Stepper`, `ColorSwatch`.

- **Fields** are filled, without an edge: 28 px in panels, 32 px in dialogs. A value that is refused gets a red edge and
  a sentence that says why.
- **Numbers** stand right-aligned with the unit inside the field. A person can type a sum ("120+15"), or drag the name
  or the figure. A number outside the limits is moved to the nearest one, and `ClampNotice` says so. Several different
  values read "Mixed".
- **Sliders** say what they measure: `kind` draws size, opacity, softness or a color scale as the track, and `origin`
  fills from the middle. A tick marks where the value started, and a double-click goes back to it. The value stands on
  the line of the name; a plate repeats it during a drag.
- **An amount of an effect** is always a `ScalarSliderControl`, which shows a share as a percentage. A small whole
  number becomes notches. Only an angle, a point, a pair, a threshold, a seed or a matrix gets a control of its own.
- **Choice cards** (`choiceCard.ts`) have no edge until one is chosen: a row of outlined cards looks as if several were.
- **The options row of a tool** starts with its name, then the values that matter most, then the mode, then the rest.
  What few people touch rests in **More** until it is changed. The row holds no sentences; those are in tooltips.

## Surfaces and chrome

- **Four depths.** The app itself is flat. A label or grip on the photo is `shadow-raised`. A menu, a tooltip, a notice
  or a bar over the photo is `shadow-floating`. A dialog or drawer is `shadow-dialog`. There is no fifth.
- **Corners follow the size:** `rounded-sm` a swatch or key cap, `rounded-inner` a row in a menu, `rounded` a control or
  card, `rounded-floating` what floats, `rounded-panel` a panel, `rounded-dialog` a dialog, `rounded-full` a pill.
- **Lines** are one pixel of the screen: `border-hairline`, `divide-hairline`, or `bg-hairline` on a line of 1 px. A
  line that says something, such as a refused value, stays a full pixel or more.
- **Space** goes in steps of 4 px, or 2 px inside dense rows.
- **Dialogs** come from `Dialog` or `ConfirmDialog`. One lifted surface with a tinted foot, the main action last on the
  right, and the close button at the top right. The page behind is dimmed, never blurred, and a person can drag the
  dialog aside by its header.
- **A dialog that changes the photo does not cover it.** It stands at the side, and the result shows on the photo itself
  (`photoSheet.ts`).
- **Menus** (`menuStyles.ts`) are not glass, or the photo would color the words. One gutter for icons and ticks, key
  caps on the right, and the reason under a row that is off. With more than twelve rows a person can type to filter.
- **Glass** (`.floating-material`) is only for what floats over the photo. In Light, and with reduced transparency, it
  is solid.

## Layers

What lies over what in the whole app. Use the class, never a number from 30 up. A number below 30 is local to one
component.

| Class | Level | What sits there |
|---|---|---|
| `z-page` | 30 | the project screens over the editor, readouts across the canvas |
| `z-cover` | 40 | what covers a page completely: Cull, a full review, the drop target, the busy cover |
| `z-notice` | 45 | notices, over a page and its cover |
| `z-dialog` | 50 | dialogs, menus, popovers, tooltips |
| `z-over-dialog` | 60 | what opens from a dialog: its menus and tooltips, a second dialog |
| `z-over-studio` | 70 | what opens over a full-screen studio |
| `z-safety` | 100 | a safety question, over everything the app draws |
| `z-safety-confirm` | 110 | the confirmation a safety question opens |

Two things on one level are ordered by where they are in the page, and that can go wrong. If both can show at once, give
them two levels. To lift a dialog, add the higher class to its own.

## Icons

Outline icons with round ends, in the color of the text beside them.

- **Source:** `lucide-react`. Where its drawing closes up at 14 px or looks like another one, draw it in `src/ui/icons/`
  with `createIcon` and keep the library's name.
- **Size:** 14 px in rows, buttons and panels, 16 px in the tool rail, 12 px only beside 11 px text. `src/index.css`
  sets the weight of the line for each size, so `strokeWidth` has no effect.
- **The outline tells the tool.** Solid ink marks the part that acts, such as the tip of a brush.
- **One drawing for one meaning,** and pairs differ in one stroke: `Eye` and `EyeOff`, `Lock` and `LockOpen`.
- **Start-up:** of our own drawings, a file that loads at the start may only name those in `startupIcons.ts`. The others
  come with their screen.

## Motion

Motion says where a thing came from, where it went, or that a press landed. Everything else stands still. Nothing a
person waits for takes longer than 240 ms, bounces, or holds up the keys or the pointer.

| Use | Time |
|---|---|
| Press | `--mo-press` |
| Hover, and everything that leaves | `--motion-fast` = `--mo-exit` |
| One thing replaces another in place, a new row | `--mo-swap` |
| Something moves: a fold, a new order, progress, a switch | `--motion-base` = `--mo-move` |
| Something arrives: a dialog, a menu, a notice | `--motion-slow` = `--mo-enter` |
| A light goes out where something landed | `--motion-glow` = `--mo-glow` |
| What Ask brings, and parts of a page that appear one after another (`mo-reveal`) | `--motion-ai-*`, `--mo-arrive` |

The `--mo-*` names are in `src/theme/motion.css`. A script takes the same numbers from `MOTION_MS` in
`src/ui/primitives/motion.ts` and asks `motionStill()` first, because reduced motion does not reach it by itself.

- **Dialogs** grow from what was pressed. **Menus** slide out of the edge they hang from, and are there at once when
  opened with a key.
- **Folds, lists and tabs** have their parts: `FoldMotion`, `ListMotion`, `useGlidingMark`, `ProgressFill`.
- **A light** (`.mo-glow` on a control, `overlayPulse` on the photo) moves nothing and blocks nothing.
- **Numbers** change in place, without any motion.
- Animate opacity and transform. Height only in a fold. Width, left and top never.

## Waiting

Most waits are short, so for the first 300 ms show nothing. Then show grey shapes where the content will be, and after
three seconds a sentence that says what is happening. `Waiting.tsx` has all three, and `BusyMark` is for a button. Beside
a line of words that says what is running stands the logo's small moon, `EnergyMark`. A share is shown only when it is
measured, never guessed from a clock.

## What deserves a notice

1. **Nothing,** when the screen already shows it: a new row, a changed color.
2. **A quiet entry** (`quietNotificationPolicy`), when it shows but may be looked up later, such as a file that opened.
   It is read aloud and kept in the list, without a card.
3. **A card** for what the screen cannot show: a file that left the page, a refusal, a failure, or an Undo worth
   offering now. One sentence, at most one button.
4. **"Failed" means that something was tried.** "Do this first" is `refused`, which leaves by itself; only `error` stays
   until it is dismissed.
5. **One place, two cards at most.** In the editor they stand at the top over the photo, on the project screens at the
   foot. A notice never moves the page and never covers the search box, a page button or Ask.

## Empty, first-run and result moments

"Nothing here yet", "no results" and "all done" have one shape: a drawing, one short line, one action. Use
`HubEmptyState` on a page, `DialogEmptyState` in a dialog, `DockPanelEmpty` in a panel. They take the name of a drawing
(`Spot`), and the drawings are in `src/ui/primitives/spots-lazy/spotArt.tsx`.

- A drawing shows the thing itself: photos becoming a set, a photo landing in a folder. If it explains nothing, leave it
  out.
- Line art in one color. A frame with a hill is a photo, dashed means not there yet, and the one tinted shape is what
  changes.
- It moves once, when it appears.
- The start screen and an empty project show the logo instead (`StartMoon`), as the door that photos go in through: its
  arches light up while files are held over the window, and on the start screen the door grows when they are let go.
- A warning keeps its icon. An empty part inside a busy panel is one quiet sentence.

## The logo in small

The logo is a moon of small arches, open to the right, with one coral door in the opening. Parts of it stand in four
places and nowhere else: not in panels, not on tools, not behind text. A photo editor stays quiet beside a photo.

1. **The moon photos go in through** (`StartMoon`): the start screen and an empty project.
2. **The waiting sign** (`EnergyMark`): beside words that say what is running. The arches light up one after another, from
   the upper tip round to the lower one, and then the door. With a measured share they fill in that order.
3. **The small door** (`DoorMark`) has one meaning: something here is new, or not saved yet. On a photo it is larger and
   has a dark edge. It is grey where nothing can be lost yet, on a photo that was only opened. An error, a recording and
   a color keep their dot.
4. **One arch for each photo** (`PhotoArches`): in a run over several photos, beside the numbers. Done ones have the
   color of the text, the one at work is coral, the rest are dim. A failed one is mid-gray and stands taller. With more
   than forty photos an arch stands for several.

At rest the arches are grey and only the door is bright. The motion is opacity alone, in CSS, so it goes on while the page
computes; it stands still in a hidden tab and with reduced motion. The drawing comes from `src/lib/brandDrawing.ts`, and
the door's coral is `--door`. Ask's spark has the same coral, so a door beside it stands clear of it.

## Ask's living details

- **Coral is Ask.** Its frame, its focus, its marks and its one filled action. While a draft shows, that is **Keep** on
  the photo. Discard, Before, Export and everything done by hand stay neutral.
- **The light means work in progress.** `EnergyEdge` lies around a photo, an area or the box, `EnergyMark` beside a line
  of words. They are the only things that go on moving, and only while work runs. With `ask={false}` they show other
  work without lighting the Ask button.
- **A mark tells a fact.** The spark is where Ask acts, a ring is a state, a tick is settled, a bar across the ring is
  refused or discarded, a dashed ring is not there yet. The small door beside the spark is a draft that waits. Take the
  shapes from `askSpark.ts`; do not draw them again.
- **Steps** are an `AskStepTrack`. It follows the work and never a clock.
- **The tools step back while a draft shows.** In Dark the rail and the options row fade a little; they come back under
  the pointer.

## Canvas cursors and marks

Whatever lies on the photo must be seen on white, on black and on a busy picture. So every line is two lines: the ink,
and the opposite tone around it.

- **Marks** come from `src/ui/canvas/overlay/markPainters.ts` and use white `--canvas-ink` in a dark
  `--canvas-ink-casing` in both appearances. Guides, snap lines and distances are dashed, to read apart from a layer's
  solid edge, and the dark edge goes round every dash. An area marked in a window is the coral `AREA_TINT`, see-through.
- **Handles** are white with a thin dark edge. A square resizes, a diamond on a side stretches, a circle turns or bends.
  Under the pointer a handle grows with a bolder dark edge; held or chosen it fills dark with a white edge.
- **The crop frame** stands apart by its corner and side grips and the outside shade, marking the edge of the picture.
- **Measurements** (size, angle, position) stand on one dark plate in both appearances, and it keeps its width while the
  digits run: `drawReadout`, or `PhotoPlate` for an element.
- **Cursors** are light shapes in a dark rim (`src/ui/canvas/cursors/canvasCursors.ts`). The point that counts is where
  the press lands. A small sign at the lower right says what a held key changes, such as + for add.

## Copy conventions

For every word a person reads: menus, dialogs, tooltips, notices. Sentences live in a copy module (`…Copy.ts`) beside
the part that shows them, and tests import them from there.

- **Plain words.** Name a thing as the screen names it (Adjust, Look, Bookmark, Filter), and one thing by one name. No
  words from the inside of the app, such as worker, digest or an error number.
- **Title Case** for menus, buttons and the titles of dialogs. **Sentence case** for tooltips, placeholders, and what
  stands on the card that asks before something is sent.
- **Full stop** after a sentence in a notice, none after a tooltip.
- **…** at the end means that more questions follow. One character, not three dots.
- **Delete** destroys. **Remove** only takes something out of here.
- **Something is missing:** "Open or create a document before …" in a notice, "Open or create a document to …" on the
  control itself.
- **Quotes** are curly, around names and around what somebody typed.
- **The app's name** comes from `src/lib/brand.ts`; `npm run brand` carries it everywhere else.
- **Numbers and signs** come from `src/lib/shell/copyFormat.ts`: `dimensionText` for "1920 × 1080 px", `countNoun` for
  "1 layer" and "2 layers", `arrowText` for "File → Export", `percentText`, and `shortenName` for a long name.
