# ADR 2247 — One layered file is changed in one line, and nothing nobody named may differ

Status: proposed, lane layerset, 30 December 2026. It works only in the programs of the new Ask, which is off unless a person turns it on.

## What was decided
- **`layers('menu.psd').set({Title: 'Tomato soup', Photo: 'soup.jpg', Badge: null})` is a whole program.** All that stands in one line is one run.
  It is saved under a new name with the finished picture beside it, and says itself what was changed and what is worth a look.
- **One way to fill a design.** Fitting words and photos into their places is shared with `variants` (`kit/filledPattern.ts`, `kit/intoPlace.ts`).
- **A smart object keeps being one** (`kit/smartObject.ts`). The new photo goes inside, with the four corners and the warp of the old one. First the kit
  draws the old contents that way and compares: only where it meets the picture in the file does it go on. Smart filters, files outside
  and named warps are refused in words. Until now `variants` made a plain picture of a smart object without a word; now it keeps it or says no.
- **Every saved file is read back against the old one** (`kit/fileCheck.ts`): names, order, masks, effects, guides, smart objects and blocks this code does
  not know. If anything differs that nobody named, nothing is saved.
- **A check looks at what was changed**: words over the edge, small letters, contrast, fonts that are missing. `.check({colors, fonts, smallest, contrast})` looks at all of it.
- **A loose product of another shape takes the area of the old one**, not its box, where there is room beside it. That changed `variants`, too:
  a wide shoe in the place of a tall bag was a third too small.
- **Other formats are laid out after the change**, with the new photo in them. A design with several pictures side by side is refused there:
  the layout knows one main picture, and tore a menu apart in silence.
- **A file cut short in its finished picture is used and named**; one cut within its layers is refused. In CMYK, Lab or 16 bits layers can be hidden and shown, and nothing else.

## What is not proved
Photoshop is not on the machine where this was built. The files were read by a second reader that shares no code with the kit, and opened by macOS. Warps were
tried only on files made here.
