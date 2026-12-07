# ADR draft — Buttons on panels lift; fields stay inset

- Status: Draft, decided under the owner's delegation (art-director review of the project screens, build card W1-3)
- Date: 2026-12-06
- Amends: ADR 0112, "Second pass — filled controls and continuous surfaces" ("Secondary actions use the same quiet fill")

## Context

The second pass gave every neutral control on a dark panel the inset field fill (`--bg-input`, `#151517` on
`#2c2c2e`). On dialogs with many actions (Make These Consistent, Review, Export) the secondary buttons read as rows
of black holes, outweigh the photos and look the same as the text fields next to them.

## Decision

- Fields keep the inset on panels: `input`, `textarea`, `select`, `[role=combobox]` (Select triggers),
  `.control-field` and `.control-track` (segmented controls) are unchanged.
- Plain buttons whose nearest panel host is `.bg-panel` take a lifted fill,
  `--control-button-fill-on-panel` (`#404043`, 1.35:1 on the panel, above the 1.30:1 floor), and
  `--control-button-hover-on-panel` (`#48484a`, 1.53:1) on hover.
- Quiet labels (`text-secondary`, `text-muted`) brighten to `text-primary` on that hover, because secondary text
  measures 4.13:1 on `#48484a`. At rest every text token clears 4.5:1 on `#404043`.
- Buttons on raised hosts (`.bg-panel-raised`), on inset cards (`.bg-input`), in the top bar and inside segmented
  tracks keep their existing fills. On a raised panel (`#3a3a3c`) no fill clears 1.30:1 while keeping secondary
  labels at 4.5:1 and danger/accent glyphs at 3:1 (`#505053` gives 1.41:1 but 3.63:1 secondary and 2.36:1 danger),
  so the inset stays there. Cards that hold buttons on a raised tone are a layout matter for the cards that restyle
  them (Review pairs, saved-look rows), not a token one.
- The rule is not scoped to `[role=dialog]`: the editor's Layers and Adjustments panels were checked at 1440×900
  and no control became a pale slab (their dense controls are icon, combobox or raised-host controls).

Unchanged: `prefers-contrast: more` outlines, the light theme (the rule is dark-only; light mirrors the tokens to
its own field values), pressed, selected and open states, primary and danger fills, focus rings.

## Consequences

`tokens.contrast.test.ts` measures the lifted pair against the panel and its labels, and checks that only panel
buttons read the lift. The design system mirrors the tokens and the measured pairs.
