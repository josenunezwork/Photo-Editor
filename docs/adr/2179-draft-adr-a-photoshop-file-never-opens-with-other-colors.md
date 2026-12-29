# ADR 2179 — Draft ADR: A Photoshop file never opens with other colors than its own finished picture

Status: draft (lane u5-cmykflat, 2026-12-29), decided by the lane under the owner's delegation.

## Context

A Photoshop file holds its layers and the finished picture they made. CMYK files mix each ink by itself and we mix RGB, so
layers in Overlay or Screen came out in other colors, and the message spoke only of the missing color profile. Each such fault
had a rule of its own, and nobody could say which ones were still unknown.

## Decision

- **Every opening in a tab compares.** The layers go to the graphics card and are drawn at 256 pixels before the tab shows them.
  They are held against the finished picture with the measure OpenRaster files use: more than 1 % of the 4 by 4 blocks more than
  12 of 255 apart is different.
- **If they differ, the file opens as its finished picture.** One message says so and offers **Open with Layers**.
  This also applies to RGB files with an adjustment that cannot be taken over. They opened with layers and a warning before.
- **Not compared** are files that say they hold no finished picture, or whose picture is one color throughout, and layered
  TIFFs, which are compared more strictly while they are read.
- **Work that saves a photo nobody has seen** leaves such a file alone, as it does one with a part missing.
- **Adding photos to a project draws nothing**, so a copy made there of a CMYK, Lab or Duotone file is its finished picture.
- **A file that ends too early** is refused when it has no layers. When its layers are whole, it opens with them and says so.
- **A saved selection or a spot ink is no transparency.** Only the channel the file names as such makes the picture see-through.

## Consequences

- On 91 made files, all 21 that look wrong open as their picture, and so does 1 of the 70 right ones (Posterize).
- A difference on less than 1 % of the picture, or a faint one, is not noticed.
- A copy in a project of an RGB file with a wrong layer is still made from its layers.
- The Mac app does the same, so a file looks the same in both.
