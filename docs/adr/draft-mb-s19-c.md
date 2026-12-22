# ADR — Draft — A 16-bit photo stays 16-bit in the project file, a duplicate and a recovery copy

## Status

Proposed by lane mb-s19-c, asked for by the owner's fleet lead on 2026-12-22, who gave this lane leave to change what Save
writes and a separate reviewer to check it. It gives the V8 deep raster assets their first writer.

## Context

The project file has been able to carry a layer's 16-bit values since 2026-12-17, and the editor's layers are half-float on
the GPU, but nothing connected them. A 16-bit PNG or TIFF was reduced to 8 bits as it opened (and the person was told).
Save, Duplicate and recovery then read every layer back as 8 bits, so what edits had made between the 8-bit codes was
rounded too, and nobody was told that.

## Decision

- **The document says so.** `Document.bitDepth` is `16` when the photo came in with 16 bits, and absent otherwise. It
  travels with History, tabs and recovery. The project file needs no new manifest field: a file with a deep layer opens as 16-bit.
- **Open keeps them** for a 16-bit PNG that declares no color transform and a 16-bit whole-number TIFF, at full size, on a
  device with float textures, up to the size one project file entry can hold (about 67 megapixels).
- **Save and Duplicate** add `layers/<id>.deep.bin` (format `rgba16f-half`: the layer's own GPU values) for each raster layer
  that holds a value no 8-bit code gives. The 8-bit PNG of every layer stays. Such a file is version 8.
- **An 8-bit document is written as before**, in the same version, with no added entry. Its half-float edits are still
  rounded to 8 bits when saved; a deep copy would make every ordinary photo's file about five times larger.
- **A recovery copy** gains `deepSource` beside `source` for each raster layer of a 16-bit document: the same bytes, stored as
  an RGBA8 grid twice as wide, so tiles, hashes and dirty-rectangle reuse are the ones already in use. `source` is unchanged. The record's `resourceIds` and
  `resourceHashes` do not list the 16-bit resources: every reader refuses a record that lists more than it asks for. Cleanup
  keeps them through the reference itself.
- **Depth gives way to the photo.** A file over the reader's limits (512 MB) drops its largest deep layers, not the save. A recovery
  copy that does not fit, or cannot be read, falls back to its 8-bit pixels.
  At most one file's worth of 16-bit values is held while saving, and a layer too large for an entry is not read.
- **The 8-bit pixels are the reference.** A layer whose 16-bit values are not finite, or do not show the same picture as
  its 8-bit PNG to within a rounding step, opens from the PNG with a notice. Malformed framing refuses the file.
- **Said once.** On opening, the notice names what works in 8 bits. A save, duplicate or restore that had to use 8 bits says so,
  and so does a photo's first save to a project.

## Consequences

- Builds from before the V8 reader (2026-12-17) refuse such a file with their usual message about a newer version. Builds with
  that reader open it, in 8 bits. Older builds ignore `deepSource` and restore the 8-bit pixels; one
  that saves in another window may delete the 16-bit resources, and that copy then restores in 8 bits.
- The stored values are half-float: about 11 bits near white and finer in the shadows, not the source's 16-bit integers.
  A file round trip changes none of them.
- A project's own versions stay 8-bit and open as 8-bit documents.

## Evidence

`documentDepth.browser.test.ts` runs a 16-bit PNG and TIFF on WebGL2 through open, an edit, Save, Duplicate, a display reset
and a recovery copy, and compares every half value and the exported 16-bit TIFF. `sessionRecovery.depth.test.ts` covers tiles after a
stroke, no room, and a damaged 16-bit part. `deepRasterArchive` tests cover the size limits.
