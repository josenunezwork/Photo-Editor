# ADR 2295 — Large reads from the graphics card go through a buffer, so the window goes on

Draft. Built 28 and 29 December 2026, read and brought up to date 31 December.

**What was wrong.** Many commands held the window still for more than half a second. Most of that time was `gl.readPixels` straight into memory,
which Chrome on a Mac does many times slower than the same read through a buffer on the card.

**What changed.**
- Large reads go through `src/engine/gl/readPixelsThroughBuffer.ts`. Small, refused or oddly laid out ones are read the plain way. Same bytes.
- Turning and mirroring wait for the card between strips instead of holding the page. Every change to the photo stays locked meanwhile.
- A turned or mirrored layer carries the box of its visible pixels along instead of measuring it again.

**What must hold.** A lost graphics card is still reported to whoever checks for errors after a read. Such a check goes through
`glBatchClean`, not `gl.getError()`, which does not see what was read on the caller's behalf.

**What it costs.** A large read holds its bytes twice for a moment. A turn takes about as long as before.

**Not done.** Some commands still stand for more than 0.2 s: five filters that commit in one go, and selection and mask work.
The worker that writes a Photoshop file (`src/lib/project/photoshopWriteApart.ts`) is in the tree and nothing calls it yet.

**Map.** `scripts/standstillMap/map.mjs` runs every command and notes how long the window stood.
