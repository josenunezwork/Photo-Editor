# ADR 2043 — Draft ADR: adjustments in a row keep the range the editor keeps

Date: 2026-12-22

Status: Draft

Decided by: lane mb-op-chain, on the orchestrator's brief. The orchestrator decided the patch rule under Decision.

## Context

[ADR 2042](2042-draft-adr-a-batch-run-draws-the-adjustment-the-editor-showed.md) made each batch adjustment match the
editor and left one difference: several in a row. The editor holds half floats between adjustment layers, masks and
opacities, past black and white, and makes bytes only at export. Batch rounded to bytes after each step, so brightening
and then darkening lost the highlights. Of 155 chains recorded from the editor's own export, 65 were off by more than one
level, the worst by 234.

## Decision

- A drawn adjustment keeps the editor's half floats behind its bytes, and the next adjustment reads those. This holds in Ask
  drafts, recorded automations, project methods and Keep.
- A pixel that a patch wrote is read from its bytes, because in the editor a patch is an 8-bit layer on top. The patch
  names every pixel it wrote, also where the byte did not change, and Keep puts all of them in the layer it makes.
- A cached layer is keyed by the values behind its bytes, so a cached run gives the same picture as a cold one. A competition
  for a later layer runs from the photo with the earlier layers, not from their bytes.
- What a finished run drew counts as its bytes when it is used as a photo again, as after a save and reopen.

## Consequences

- 151 of the 155 chains are within one level (two for a wide blur). The other four differ at 7 pixels in all, by 2 to 54
  levels, where a step multiplies the last bit of the one before. They are named in the parity test.
- On four shop photos of 1 to 12 MP and ten chains each, no pixel is more than one level from the editor's export. Before, the
  worst was 225.
- **A visible effect we accept.** Brighten into clipping, patch, then darken: the patch comes out flat (white becomes 188
  after +1 and -1 stops) inside surroundings that return to their own values (230). The editor does the same with its 8-bit
  layer, so draft, batch, Keep and editor agree. The built-in catalogue programs cannot reach it: they have one tone step, after
  the backdrop fill. A person's own automation or an Ask plan can. With a white backdrop fill between the two steps on three
  shop photos, +0.5 then -0.3 stops leaves the fill at 233 and 3 to 14% of the other pixels up to 22 levels brighter than batch
  drew them before; +1 then -1 leaves it at 188, with 14 to 44% up to 67 levels brighter.
- **Not covered:** a frame, crop or straighten between two adjustments still resamples bytes, so values past white are lost
  there in drafts and batch.
- Outputs of saved automations and project methods with several adjustments change. A photo checked but not exported is drawn
  again at export and skipped if it moved. The saved-Look identity moves once; a Look has at most one adjustment, which can
  move by one level.
- Time on 12 MP, best of several noisy runs, old to new: three channel-table steps 80 to 146 ms (1.8 times, over the 1.3
  we aimed for; the added time is filling a second, larger buffer), exposure, vibrance and vignette 451 to 559 ms (1.24 times), chains
  with sharpen or Clarity about the same to 1.15 times. On 48 MP three table steps take 1.4 times as long, a whole
  three-step run 1.26 times and its Keep 1.45 times.
- Memory on 48 MP: a whole run peaks at 2.55 GB instead of 2.36. Three table steps alone peak at 1.54 GB instead of 0.78.
- A draft's cached adjustment takes 12 bytes a pixel instead of 4. It counts as three of the cache's 32 places, so the cache
  holds no more memory than before and fewer adjustment layers: about ten.
  Known limit: a program of 11 to 16 tone steps no longer fits, so a repeat run draws all of them again, and an
  alternative draft that can only be shown from the cache is then not offered. More room would mean more memory.
