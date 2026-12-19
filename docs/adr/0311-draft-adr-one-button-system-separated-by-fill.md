# ADR 0311 — Draft ADR: one button system, separated by fill

Status: draft (lane mb-buttons, 2026-12-18). Decided by the lane under the owner's delegation of product and design
choices; the integrator numbers it. Amends ADR 0112 (second pass) and ADR 0215.

## Context

The owner said the buttons looked outdated. The audit found 1,969 `<button>` call sites in 440 files built from at
least five unrelated sources: the project recipe (`projectButtonStyles.ts`), Ask's control classes (`askCopy.ts`), the
dialog footer classes (`dialogLayout.tsx`), about 150 file-local class constants, and raw class strings. In light
appearance most of them drew a white or panel-toned box with a 1 px outline on every side; rows of equal outlined
boxes gave no order; the solid actions used three unrelated fills; a disabled button was the same button at half
opacity, so a refused coral action still looked pressable.

## Decision

1. One set of variants (primary ink, Ask coral, secondary quiet fill, ghost, destructive, select-trigger, icon), two
   heights (28 and 32 px), one radius (8 px) and one label weight (500), in `src/ui/primitives/buttonStyles.ts`. The
   project recipe, Ask's control classes and the `Select` trigger now draw from it.
2. A button separates from its surface by fill. `--button-fill` is one translucent token per theme, so the quiet fill
   clears the existing 1.30:1 fill floor on every surface without a per-surface table. ADR 0215's lifted-on-panel
   button fill is no longer needed by the recipe (`SECONDARY_LIFTED` is `SECONDARY`).
3. Light appearance follows dark for buttons: the outline is gone at rest. Light fields keep their outline.
4. `.btn` in `src/index.css` owns pressed, disabled and busy. Disabled is a flat grey fill with dim words, whatever
   the variant, with `cursor: default`.
5. Coral is edged with `--ask`, which gives the light coral fill a 3:1 boundary it did not have.

## What does not change

Labels, order, handlers, `data-*` hooks, aria attributes, focus rings and the 44 px coarse-pointer floor. Text on a
fill stays at 4.5:1. `prefers-contrast: more` still restores `--border-control` outlines, now also on the new quiet
and disabled buttons and on light plain buttons. Dialog footers keep their own classes and gain only the shared
states. Document, History, consent, spending and provider behaviour are untouched.

## Consequences

The quiet fill against its surface is 1.31 to 1.37:1, not 3:1; the label identifies the control. The numbers, and
the three pairs that sit under 3:1, are in docs/DESIGN_SYSTEM.md (Buttons). About 1,100 call sites that bypass the
shared recipes are converted by follow-up sweeps; until then a raw `border-control` or `bg-input` button gets the
fill from the stylesheet, and a raw `border-border bg-panel` button keeps its hairline.
