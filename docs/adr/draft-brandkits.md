# ADR draft — Device-local brand kits that start a project from a saved look

Status — Draft. Decided in lane cx/brandkits under the owner's delegation; the integrator numbers it.

## Decision

A **brand kit** is a name, up to eight brand colours and one saved look, kept on this device outside
any project. The hub's **Brand Kits…** button opens a dialog to make a kit from any saved look in any
project, edit it, save it to a `.brand-kit.json` file, open such a file, and delete a kit (after a
confirmation). In Make a Consistent Set, the Choose Samples step shows **Start from a brand kit** with
one button per kit; one click fills the look's settings exactly as opening a look file does.

The look travels as the same portable `general-image-method-v6` text that **Save Look to File…**
writes, so it carries no thumbnails, file names, paths, sample witnesses or project names, and a
corner-logo replacement mark rides inside the look as it already does. Starting from a kit grants no
authority: the look must still be tried and accepted on this project's own samples before it can be
saved or run, as with a look from another project.

**Storage:** `localStorage` key `gimpshop.brandKits.v1`, a versioned envelope (`revision` rises on
every write) holding at most 24 kits, names up to 60 characters, looks within the look-file budget,
and 1.5 MB in all. Every kit is validated with exact fields; anything outside the schema (a path, a
key, an uppercase or duplicate colour, an unreadable look) is refused, never repaired. Entries this
version cannot read are kept untouched on write, and an unreadable envelope is never overwritten.
Never synced or uploaded (kept rule 2); hosted sync code does not read the key. Like other
`gimpshop.` preferences, the account-level local erase removes it; saved projects keep their looks.

## Why

Owners who run several storefronts restyle each new catalogue to the same house look. Until now that
meant finding the old project and using **Use a Look from Another Project…**, which fresh projects do
not show when no other project has a look, or keeping look files by hand. A kit names the house look
once and puts it one click from a fresh project's first screen.

## Not decided here

Separate kit defaults that override a look (margin, alignment, export recipes), a kit-held logo PNG
offered inside the logo control, and **Save as Brand Kit…** from a proven look are follow-ups.
