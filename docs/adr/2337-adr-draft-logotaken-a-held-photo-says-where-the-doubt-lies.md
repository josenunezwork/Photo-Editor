# ADR 2337 — ADR draft (logotaken) — A held photo says where the doubt lies, and a flat shape over the edge holds it

Status — draft, decided 2027-01-01 by the lead under the owner's order “Fix the false ‘looks like a logo’ hold on saved looks. Real logos must still be caught.”
Amends [ADR 2326](2326-adr-draft-logohold-the-finder-also-sees-labels-and-names.md) and [ADR 2162](2162-a-photo-is-asked-for-a-logo-when-its-folder-shares-none.md).

## Decision

**True words.** Of 83 clean photos that are held, 13 are rightly held and wrongly named: a scrap beside the product, or a wrong
outline. No rule can tell a scrap from a faint logo by its strokes. So the finder now says where the first thing lies and how near
(`logoPlace` on the receipt), and [logoPlaceWords.ts](../../src/lib/automation/generalImage/logoPlaceWords.ts) says what it may
be, in the same words in the window, a folder run and a release. The finder stops at the first sign, which is what keeps it quick.
That can be a shadow with a logo on the other side, as in 12 of 104 drawn photos, so every sentence also asks for a look at the rest.

**A flat shape of any form.** The app's own cutter takes most marks at the edge into its outline: 183 of 225 drawn ones in one run and
156 of 192 in another. The finder looked for labels and letters there. It now also holds a photo for a patch of one color, with the grain of
a photo, that stands partly on the ground and partly on the product and has a hard edge nearly all around
([methodLocalLogoSigns.ts](../../src/lib/automation/generalImage/methodLocalLogoSigns.ts)).

## Measured

The rule was made on the first run and then left as it was for the second: other kinds of marks, other photos.

| photos cut by the app's own cutter | held before | held now |
|---|---|---|
| 225 with a drawn mark, which the rule was made on | 103 | 154 |
| 192 with a drawn mark of other kinds | 106 | 126 |
| 363 and 65 clean ones | 83 and 12 | 83 and 12 |

No photo that was held before is let go. The finder takes no longer than before, as the photo is smoothed once and not twice.

Two conditions came after the second run, and both only narrow the rule. They cost none of these catches:

- The patch has a hard edge to the ground too. Without that, a corner of ground that the outline took in passed for a mark.
- It is not nearly black and not burned-out white. Such feet, knobs and caps look flat by themselves.

## What was tried and is not here

- **A drawn line over the edge**, as of a ring or a scribble: 7 more of the 192. It also takes the wire handle of a bucket for a drawn line, so it stays out.
- **A second outline from a stronger cutter.** It left 56 of the 156 marks out that the usual one took in. But in 19 of 192
  photos it cut out the mark and dropped most of the product, and in 15 more it kept less than the usual outline holds, which may
  also be a better outline. The difference between both is no sign of a mark by itself.

## Known limits

- Marks with a fall of color, a soft rim, a strong grain or a picture in them still go unseen when the outline took them in.
- A flat knob or button in a color of its own can hold a clean photo. None did among the 428, which show 77 different things.
- How many shop photos carry a mark at the edge is not known.
