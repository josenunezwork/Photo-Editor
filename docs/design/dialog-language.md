# Dialogs and controls in detail

For whoever builds or changes a dialog, a sheet or a control. [DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md) has the colors,
buttons, icons and wording; this page adds what is special about dialogs.

A dialog is a small tool, not a form. A person understands it from its picture, its title and one button, before reading
a sentence.

## Before you show it

Take a picture of the dialog and ask:

1. **Text.** Is there more than one sentence before the first control?
2. **Kind.** Can you tell without reading whether it makes something, asks a model, or deletes?
3. **Order.** Does the eye find the title, then the choice, then the button?
4. **Buttons.** Is there exactly one filled button?
5. **Result.** Does it show what will happen (a thumbnail, a before and after, a number), where it could?

## The parts of a dialog

```
┌──────────────────────────────────────────────┐
│ [tile]  Title                            [×] │  header: drag it to move the dialog
│         One line: what, and on what          │
│                                              │
│  what will happen, or the choice             │  body: one leading part,
│  the few fields that must be decided         │  then the fields
│  ▸ Details                                   │  everything else
├──────────────────────────────────────────────┤
│ Reset                  Cancel   [ Primary ]  │  foot: always in view
└──────────────────────────────────────────────┘
```

`Dialog` and `ConfirmDialog` (`src/ui/primitives`) draw all of this, move the focus in and back out, and keep the dialog
inside the window. `dialogLayout.tsx` holds the classes, for the rare surface that cannot use them.

### Header

- **Title:** a verb and its object, in Title Case: "Export 6 Photos".
- **`subtitle`:** one line, what and on what: "scene · 1600 × 1067".
- **`icon` and `tone`** draw the tile. The tone says what kind of dialog it is:

| Tone | For |
| --- | --- |
| `tool` | settings, export, sizes, layers, selections |
| `ask` | anything a model drafts or decides |
| `danger` | delete, remove, clear, discard |
| `success` | a finished result |
| `warn` | a result with gaps, a limit that was reached |

### Width

420 px is the default. `DIALOG_WIDTH_MD`, `_LG` and `_XL` are 560, 720 and 960 px. Take the next larger step instead of
a width of your own.

### Body patterns

One of these leads; do not stack them.

| Part | For |
| --- | --- |
| `DialogChoiceCards` | two to four options that change the result, instead of radios or a list |
| `DialogPreviewStrip` | the photos the dialog acts on, with "+N" for the rest, or a before and an after |
| `DialogChecklist` | what is kept, changed or lost, one line each, instead of a paragraph |
| `DialogEmptyState` | nothing here yet: a drawing, one line, one action |

### Stat row

`DialogStatRow` shows two to four large numbers with small names, for a receipt or a result.

### Details

`DialogDetails` folds away what nobody needs in order to decide: why, formats, limits, rare cases. What a person agrees
to, how many photos are meant, and the reason for an error are never folded away.

### Confirmations

`ConfirmDialog` asks before something is lost. The focus starts on Cancel, and Escape cancels. `body` is the sentence
that says what will happen. With `facts` a checklist takes its place on the screen, and the sentence stays for screen
readers. If the action fails, the dialog stays open and says so.

### Footer

- One filled button, the last on the right. Its label carries the number: "Download 6 Photos".
- Cancel is a quiet text button beside it. A third action, such as Reset, is a quiet one at the far left.
- `DialogButtons` draws this pair. Give it `disabledReason` when the main action is off: the button stays reachable and
  says why.
- Pass the foot as `footer`, not in the body, so that it never scrolls away.

## Controls

Take the control from `src/ui/primitives`. A plain `<input type="checkbox">`, radio, range, color or `<select>` gets the
same look from `src/index.css`, so an old one does not stand out. It lacks the label, the reason and the keyboard help
of the shared one.

| Control | Take it for | What to know |
| --- | --- | --- |
| `Checkbox` | a choice that counts when the person presses the main button | the whole row can be clicked |
| `Switch` | something that is on or off at once, as in Preferences | never in a form that is applied later |
| `RadioGroup` | a few options in words | for options that change the result: choice cards |
| `ToggleGroup` | two to five short modes side by side | one Tab stop; the arrow keys choose |
| `Select` | a longer list | the app's own menu, never the system's |
| `TextField`, `NumberInput` | words and numbers | filled, without an edge; numbers stand on the right |
| `ColorSwatch` | a color | opens the app's own picker; Escape puts the old color back |

All of these except the two fields take a `disabledReason`, in a group each option its own: the control stays reachable
with the keyboard and says why it is off.

### Adjustment sliders

- **One value.** It stands on the line of the name, with its unit. Click it to type; Enter keeps it, Escape puts the old
  one back.
- **From the middle.** A value that can be above or below zero fills from zero, with a light catch there. Option (Alt)
  lets go of the catch.
- **The track covers the useful range.** Exposure goes from −4 to +4 stops on the track, and further when it is typed.
  That only changes the track, never what an effect accepts or what is saved.
- **Lengths.** A line's width and a corner's radius (`eased="length"`) move in tenths up to 10 px, a pixel of the track
  for each, and in whole pixels from there. Option with an arrow steps a tenth.
- **Fine.** With `fineDrag`, Shift makes a drag on the slider four times slower.
- **Back.** A double-click on the name or the slider goes back to the start, as one step of Undo.
- **Without the slider:** drag the name left or right. Option makes that ten times finer, Shift ten times coarser.
