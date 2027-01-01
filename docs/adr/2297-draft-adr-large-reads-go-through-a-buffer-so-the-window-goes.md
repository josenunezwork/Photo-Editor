# ADR 2297 — Large reads from the graphics card go through a buffer, so the window goes on

Draft. Built 28 and 29 December 2026, read and brought up to date 31 December.

**What was wrong.** Many commands held the window still for more than half a second. Most of that time was `gl.readPixels` straight into memory,
which Chrome on a Mac does many times slower than the same read through a buffer on the card.

**What changed.**
- Large reads go through `src/engine/gl/readPixelsThroughBuffer.ts`. Small, refused or oddly laid out ones are read the plain way. Same bytes.
- A turned or mirrored layer carries the box of its visible pixels along instead of measuring it again. The revision of a removed layer goes on
  counting, so an old box never passes for a present one.

**Left out.** Turning and mirroring do not wait for the card between strips. While the page went on, the photo had to stay locked: a second press
was lost, and a fence that never signalled held the lock. A turn holds the page as it did before.

**What must hold.** An error of the graphics card belongs to the read that caused it, whoever asks first. A read that waits for a fence notes
`glErrorsSeen` before it sends anything and counts as failed if anybody has found an error since; nothing drains errors with a bare
`gl.getError()`. A lost card is still reported to the caller's next `glBatchClean`.

**What it costs.** A large read holds its bytes twice for a moment. An unrelated error now also fails a read that was waiting.

**Not done.** Some commands still stand for more than 0.2 s: five filters that commit in one go, and selection and mask work.
The worker that writes a Photoshop file (`src/lib/project/photoshopWriteApart.ts`) is in the tree and nothing calls it yet.

**Map.** `scripts/standstillMap/map.mjs` runs every command and notes how long the window stood.
