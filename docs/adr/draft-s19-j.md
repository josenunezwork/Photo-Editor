# ADR draft — A brand kit holds a logo and two fonts

Status: draft (lane s19-j), 2026-12-22. Extends ADR 0212, which left a kit-held logo as a follow-up.

## Decision

A kit may also hold a logo, a logo for dark backgrounds, a heading font and a body font.

1. **The kit entry stays `gimpshop-brand-kit-v1`.** `logo`, `logoDark` and `fonts` are optional and absent when
   unset. There is no migration: a kit saved before this loads and saves back byte for byte. An editor from
   before this change counts a kit that has them as "from a newer version", keeps it and does not show it.
2. **The pixels live in IndexedDB, not in the kit.** Kits share 1.5 MB of `localStorage`; one logo may be 2 MB.
   Database `gimpshop-brand-kits`, store `logos`, one row per logo under an id that is never reused. The kit
   holds the id, width, height and byte count, and a row that does not match them reads as missing.
3. **Every logo is stored as a plain PNG** of at most 2048 pixels and 2 MB, made on this device from a PNG, JPEG,
   WebP or SVG. The file's name and metadata are not kept. An SVG is drawn once through an image element, which
   runs no script and loads nothing the drawing links to.
   Its size is fixed first, and a drawing that expands without limit (nested `<use>` or entities) is refused.
4. **Order of writes.** The logo is written before the kit that points at it, and a replaced or deleted logo is
   removed after. A step that fails can only leave a row no kit uses; opening Brand Kits removes such rows once
   they are an hour old, unless an entry is unreadable, since that entry may own one,
   or no kit list was found.
5. **The logo never leaves the device on its own.** Kits are not in project backups, cloud backup or Ask's
   context, and still are not. `.brand-kit.json` files carry fonts as they carry colors, and leave the logo out;
   the dialog says so after saving one. Erasing this device's data deletes the logo database.

## Consequences

- A `.brand-kit.json` with fonts is refused by an editor from before this change; one without fonts is the same
  file as before.
- Placing a logo makes an ordinary layer. From then on it is part of that photo and goes where the photo goes.
- A kit still needs a saved look, so a shop with only a logo and colors cannot make one yet.
