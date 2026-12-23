# ADR 2028 — Draft ADR — A brand kit's look is optional

Status: draft (lane cx/mb-tour-fixes), 2026-12-22. Decided by the lane on the coordinator's word. Amends ADR 0212 and
the last consequence of ADR 0329 ("a kit still needs a saved look").

## Decision

Only a name is needed to save a brand kit. The look joins the logo and fonts as a part that is absent when unset.

1. **The entry stays `gimpshop-brand-kit-v1`, with no migration.** `lookName` and `lookText` are both present or both
   absent; one without the other is refused as damage. A kit with a look loads and saves back byte for byte.
2. **An editor from before this change** takes an entry only with both keys, so it counts a kit without a look as "from a
   newer version": kept untouched on every write, not shown, and counted toward the 24 kits. Because it cannot read the
   entry, it also leaves every unused logo in place, so that kit's logo is safe.
3. **`.brand-kit.json` follows the same rule.** A file with a look is the same file as before. An older editor refuses a
   file without one, and changes nothing.
4. **A kit without a look is never offered as something to start from.** Looks, project templates and a project made from
   a template offer only kits that have one. A template whose kit lost its look says so.
5. **Nothing new leaves the device.** Kits are still not in project backups, cloud backup or Ask's context.

Cancel in the kit form asks once when something entered would be lost.

## Why

The form let a person enter a logo, colors and fonts, and then could not be saved until a look had been made in some
project. The colors and fonts are useful alone: they lead every color picker and the Text tool's font list.
