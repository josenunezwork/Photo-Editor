# Client retouch requests

Use Node 24 to prepare the optional retouch edition:

```sh
npm run studio:proof -- prepare --retouch --input /work/photos --out /work/proof
npm run studio:proof -- verify --proof /work/proof --input /work/photos
npm run studio:proof -- collect --proof /work/proof --decisions /work/decisions.json --input /work/photos --out /work/selection
npm run studio:proof -- verify --proof /work/proof --input /work/photos --collection /work/selection
```

Send only `client/index.html`. The client chooses Needs changes, opens the larger proof,
chooses Mark a region and drags a rectangle, enters an instruction, then chooses Add region.
Alternatively, enter an instruction and use Add region to edit numbered coordinates. Choose Pan image
to scroll the preview by touch. The preview can fit the window or display at 100% of its own pixels. The
numbered controls edit and remove marks; a whole-image note is also available. Changing
the decision asks before removing regions. Download a checkpoint before closing and
use Load Decisions to restore it. A download is a request, not proof that the file was
saved or delivered.

Coordinates are integer thousandths of an intrinsic preview pixel, with top-left origin
and half-open left, top, right, bottom edges. Rectangles must intersect the image content
and remain inside the preview; any intrinsic padding is clipped when mapped. Collection
inverts the exact uniform fit transform, floors the left and top and ceils the right and
bottom, then clamps to the original raster. These are conservative native pixel bounds,
not evidence of edits. Up to four regions per photo and 128 per return are accepted;
each instruction must be nonempty and at most 500 UTF-16 units and 2,000 UTF-8 bytes.

The operator-only `retouch-worklist.html` groups Needs changes photos, literal requests,
numbered preview overlays, and native bounds. Verification regenerates it from the bound
return and checked proof previews. `approved/` contains only explicitly approved original
bytes. The worklist is a request list; no image has been retouched by this process.
The privacy, input, source-integrity, resource limits, and offline sharing terms in
[Client photo selections](CLIENT_SELECTS.md) also apply. Retouch proofs use schema 3
and returns schema 2; ordinary preparations continue to use the existing versions.
