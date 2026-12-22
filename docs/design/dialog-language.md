# Dialog and control visual language

Status: target for every `Dialog`, `ConfirmDialog`, sheet and form control (2026-12). It extends
[DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md). Tokens marked **new** do not exist yet and are added once, in
`src/theme/tokens.css` and `tailwind.config.js`; everything else already exists there or in
`src/ui/primitives/dialogLayout.tsx`.

A dialog is a small, focused tool, not a form. Someone should understand it from its picture, its title
and one button, before reading a sentence. A control should feel made for a photo editor, never like the
browser's default.

## The six tests

Each dialog is scored 1 (fine) to 5 (bad) on each; a dialog that scores 4+ on any one is redone:

1. **Wall of text.** More than one sentence before the first control; paragraphs that explain instead of show.
2. **No colour or icon.** Grey surface, grey text, no glyph saying what kind of dialog this is.
3. **Weak hierarchy.** Title, section labels and helper text all at 12–13 px in one weight.
4. **Too many equal buttons.** More than one filled button, or 3+ same-looking bordered buttons.
5. **No visual of what will happen.** Words describe a result the dialog could show (thumbnail, swatch,
   before/after, count chip).
6. **Bland look.** Flat grey panel, a grey title bar, black recessed wells with 1 px grey borders,
   browser-default controls.

## Surfaces and elevation

Today a dialog is a `bg-panel` box with a lighter `bg-panel-raised` title bar and `bg-input` black wells
inside: three greys, separated by near-invisible `--border` lines. That reads as an old desktop form.
The target is one lifted surface, lit from above, with content sitting *on* it rather than sunk *into* it.

| Role | Token | Dark | Light |
|---|---|---|---|
| Dialog surface | `--bg-elevated` **new** | `#262628` | `#ffffff` |
| Footer band | `--bg-dialog-footer` **new** | `#202022` | `#f7f7f8` |
| Hairline (dividers, card edges) | `--hairline` **new** | `rgba(255,255,255,.09)` | `rgba(0,0,0,.08)` |
| Field / card fill | `--control-fill` **new** | `rgba(255,255,255,.06)` | `rgba(0,0,0,.045)` |
| Field hover | `--control-fill-hover` **new** | `rgba(255,255,255,.09)` | `rgba(0,0,0,.07)` |
| Dialog shadow | `--shadow-dialog` **new** | 1 px dark ring + `0 24px 64px -12px rgba(0,0,0,.7)` + 1 px top highlight `inset 0 1px 0 rgba(255,255,255,.06)` | 1 px `rgba(0,0,0,.08)` ring + `0 24px 48px -12px rgba(16,24,40,.22)` |
| Scrim | `--scrim` (`bg-scrim`) with `backdrop-blur-[2px]` | `rgba(0,0,0,.52)` | `rgba(0,0,0,.34)` |

Rules:
- **Shadows lift, borders divide.** The surface has no border; its edge is the shadow ring. Inside, use
  `--hairline` only between header/body/footer and around cards. `--border-strong` currently equals
  `--border`; do not rely on it for separation.
- **No grey title bar.** The header sits on `--bg-elevated` like the body (retire `bg-panel-raised` in
  `DIALOG_HEADER_CLASS`). The footer is the one tinted band (`--bg-dialog-footer`).
- **Fields are filled, not recessed.** `--control-fill` with no border at rest, `--control-fill-hover`
  on hover, a 2 px `accent` ring on focus. No black wells (`bg-input` + `border-control`) inside dialogs.
- **Radius scale:** dialog 14 px (`--radius-dialog` **new**), cards and wells 10 px (`--radius-floating`),
  fields and buttons 8 px (`--radius`), chips 999 px. Nothing else.

## Type, spacing and icons

- **Type scale (px):** 11 caption / section label · 12 secondary · 13 body and controls · 15 dialog title
  · 20 stat numbers. Weights 400 / 500 / 600 only. Section labels: `text-[11px] font-semibold uppercase
  tracking-wide text-muted`. Numbers: `tabular-nums`.
- **Spacing rhythm:** 4 px grid. Body padding 16 px; 16 px between groups; 8 px inside a group; header
  12 / 16 px; footer 12 / 16 px.
- **Icons:** one family (DESIGN_SYSTEM.md, Icons), 16 px in tiles and buttons, 14 px in rows, 1.5 px weight. No emoji, no mixed sets.

## Colour

- **One accent per dialog.** Blue (`accent`, `action`) for manual tools; coral (`ask`) only for
  model-driven work; `danger` only for destructive outcomes. The header tile sets it; the primary button,
  the selected card and progress fills follow it.
- **Tint, don't grey.** State lives on tinted surfaces: `bg-accent-surface`, `bg-danger-surface`,
  `bg-success-surface`, `bg-warn-surface` (all existing). Never `bg-accent/10` (compiles to nothing).
- Body text is never accent-coloured. Accent marks state (selected, current, done), not decoration.

## Motion

- Open: the existing `animate-dialog-in` (scale `--motion-scale` 0.96, `--motion-base` 180 ms, `ease-pro`).
- Hover: background/colour transitions `duration-150 ease-pro` (`duration-150` is the `--motion-fast` hover token).
  Press: the one shared `mo-press` class on buttons, not a per-button `active:scale-*`.
- Choice-card selection: the check badge fades/scales in with `animate-pop-in`.
- All of it collapses under `prefers-reduced-motion`, where the `--motion-*` tokens are already ~0.

## Dialog anatomy

```
┌──────────────────────────────────────────────┐
│ [tile]  Title                            [×] │  header, on the surface
│         One-line subtitle (what, on what)    │
│                                              │
│  preview strip / choice cards / checklist    │  body: one lead pattern, then fields
│  fields (only what must be decided)          │
│  ▸ Details                                   │  disclosure for the rest
├──────────────────────────────────────────────┤
│ secondary link        Cancel   [ Primary ]   │  footer band
└──────────────────────────────────────────────┘
```

### Header

- **Icon tile**: 32 × 32, 8 px radius, lucide icon 16 px, in `titleLeading`. Tone by intent:

  | Tone | Classes | Use for |
  |---|---|---|
  | `tool` | `bg-accent-surface text-accent` | settings, export, sizes, layers, selections |
  | `ask` | `bg-ask-muted text-ask` | anything a model drafts or decides |
  | `danger` | `bg-danger-surface text-danger` | delete, remove, clear, discard |
  | `success` | `bg-success-surface text-success` | receipts, finished results |
  | `warn` | `bg-warn-surface text-warn` | partial results, skips, limits reached |

- **Title**: `text-[15px] font-semibold`, verb + object, Title Case ("Export 6 Photos").
- **Subtitle**: one line, `text-[12px] text-secondary`, *what* and *on what* ("scene · 1600 × 1067").
- **Close**: a quiet 28 px icon button. Never a bordered "Close" button in the header.

### Body patterns (one lead pattern per dialog)

1. **Choice cards**: instead of radios or a `<select>` with 2–4 outcome-changing options. Card:
   `--radius-floating`, `--control-fill`, hairline ring, 28 px icon or mini-thumbnail, 13 px medium label,
   one 11 px line. Selected: `bg-accent-surface` + 1.5 px `accent` ring + check badge. A `radiogroup`
   with arrow keys.
2. **Preview strip**: what will happen. 48–72 px thumbnails (8 px radius, checkerboard `bg-inset` for
   transparency) with a "+N" chip, or a before → after pair. Uses the photos the dialog acts on.
3. **Checklist with glyphs**: instead of consequence paragraphs. One row per fact: 14 px glyph by meaning
   (`text-success` kept, `text-warn` changes, `text-danger` lost, `text-muted` unaffected), a short phrase,
   a right-aligned `tabular-nums` value. Up to 5 rows on a `--control-fill` card; the rest in Details.
4. **Empty-state illustration**: a 64 px circle of `bg-accent-surface` with a 28 px `text-accent` glyph,
   one 13 px line, one action. Never a sentence inside a black well.
5. **Stat row**: 2–4 numbers at 20 px semibold with 11 px labels, for receipts and results.

### Copy

- One subtitle, then controls. Helper text is one line, `text-[11px] text-muted`, under its field.
- Everything else (why, edge cases, formats, limits) goes behind **Details** or a `?`
  `TooltipIconButton`. Consent lines, counts and error reasons are never dropped: they stay visible, or
  sit in a disclosure *and* in `sr-only` text tied to the control with `aria-describedby`.
- No internal identifiers (document IDs, revision numbers) in a dialog body.

### Footer

- Exactly **one** filled primary, right-most (`accent`, or `danger` when destructive), its label carrying
  the count ("Download 6 photos"). Primary has a 1 px top-inner highlight and a 1–2 px drop shadow.
- Cancel is a quiet text button (no border). A third action is a text link on the far left, or moves into
  a `…` menu. Never three bordered buttons in a row.
- A footer setting (ZIP / folder) is a compact segmented control left of Cancel.

## Controls

The control primitives are good where they are used; the problem is that most of the app does not use
them. Raw browser controls in `src/**/*.tsx` today: `type="checkbox"` 78 uses in 59 files, `<select>` 58
in 46, `type="radio"` 34 in 23, `type="range"` 21 in 17, `type="number"` 19 in 16, `type="color"` 14 in
12. There is no Checkbox, Radio or Switch primitive.

| Control | Rest | Hover | Focus | Disabled |
|---|---|---|---|---|
| **Slider** | 4 px track `--control-track` **new** (dark `rgba(255,255,255,.14)`, light `rgba(0,0,0,.12)`), no border; `accent` fill; 14 px white thumb with `--thumb-shadow` **new** | thumb 16 px + 6 px `accent-veil` halo | 2 px `accent` ring on the thumb | 40 % opacity, track only |
| **Checkbox** | 16 px, 4 px radius, `--control-fill` + 1.5 px inset `--control-edge` ring (3:1) | fill `--control-fill-hover` | 2 px `accent` ring, 1 px offset | 40 % |
| checked | `bg-accent`, white `Check` 11 px, `animate-pop-in` | `accent-hover` | same | 40 % |
| **Switch** (booleans that apply at once, e.g. Preferences) | 30 × 18 track, `--control-edge` off (3:1) / `accent` on, 14 px white knob with `--thumb-shadow` | knob grows 1 px | ring on track | 40 % |
| **Radio** | 16 px circle like the checkbox; checked = `accent` fill with a 6 px white dot. For 2–4 visual options use choice cards or a segmented control instead | | | |
| **Segmented** (`ToggleGroup`) | `--control-fill` track, 2 px inset; selected segment on `--segment-thumb` with a 1 px shadow. One look everywhere: a group `ToggleGroup` cannot draw takes its track and segment classes (`SEGMENT_TRACK`, `BUTTON_SEGMENT`) from `primitives/buttonStyles.ts` | segment text → primary | ring around the group | 40 % |
| **Select** | the `Select` primitive (Radix), filled field, lucide `ChevronDown` 14 px; never the OS popup | `--control-fill-hover` | `accent` ring | 40 % |
| **Number / text field** | filled (`--control-fill`), no border, 8 px radius, 32 px tall (28 in panels), right-aligned numbers | `--control-fill-hover` | 2 px `accent` ring, fill unchanged | 40 % |
| **Colour** | 22 px swatch with a 1 px `--control-edge` ring and a 3 px surface gap, opening the app's own picker popover; never the OS colour well | ring → `--border-control` | `accent` ring | 40 % |
| Tooltip, menu | keep the current `Tooltip` and `Dropdown` primitives | | | |

### Adjustment sliders

- **One value.** The value sits on the label row, right-aligned, `tabular-nums`, with its unit ("+0.35 EV").
  Click it to type; Enter commits, Esc reverts. Drop the second number box beside the track.
- **Centre-zero parameters** (exposure, temperature, tint, hue, saturation, brightness, contrast) fill from
  the centre outwards with a 1 px tick at zero and a small detent (snap within ±1 % of the span).
- **Sensitivity.** A full-width drag covers a *useful* range, not the whole legal range: Exposure maps
  ±4 EV across the track (legal range stays ±8, reachable by typing or Option-drag); Shift-drag is ¼ speed.
  The legal range of an operation never changes for this; only the UI mapping does.
- **Reset:** double-click the label or the thumb resets to the default; the reset is one Undo step.
- **Scrub:** dragging the label left/right scrubs the value (the existing `ScrubValue`), cursor `ew-resize`.

## Shared parts

| Part | Purpose |
|---|---|
| `DialogIconTile({ icon, tone })` | The 32 px tile for `titleLeading`. |
| `Dialog` `subtitle`, `icon`, `tone` props | Header with tile, title and one-line subtitle. |
| `DialogChoiceCards` | Radiogroup of cards. |
| `DialogPreviewStrip` | Thumbnails with a "+N" chip, or a before → after pair. |
| `DialogChecklist` | Glyph + phrase + value rows with tones; overflow into Details. |
| `DialogEmptyState` | Icon circle, one line, one action. |
| `DialogStatRow` | Big numbers for receipts. |
| `DialogDetails` | The disclosure for everything not needed to decide. |
| `ConfirmDialog` `tone`, `icon`, `facts` props | Confirmations get the tile and a checklist instead of a paragraph. |
| `Checkbox`, `Switch`, `RadioGroup`, `ColorSwatch` | New control primitives; `Slider`, `Select`, `NumberInput`, `ToggleGroup` restyled to the table above. |
