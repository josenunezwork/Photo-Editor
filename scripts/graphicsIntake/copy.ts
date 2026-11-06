export const HELP = `Prepare a Local Graphics Manifest
  npm run graphics:prepare -- folder /local/approved --size square=1080x1080 --size wide=1200x628 --out /local/new-intake --approved-srgb-white
  npm run graphics:prepare -- batch /local/checked-run --size square=1080x1080 --out /local/new-intake --approved-srgb-white [--allow-held]

--approved-srgb-white asserts that every selected original is already visually
approved, represents sRGB, and may be fitted onto an opaque white canvas.
It is required every time. No automatic visual approval or colour conversion.
--allow-held selects only audited completed rows from a finished batch with holds.
Unfinished, tampered or orphaned batches always refuse. No receipt filename input.

Writes only manifest.json and review.txt in a fresh directory. Read review.txt,
then pass manifest.json to graphics:pack. Originals remain unchanged.
Folder selection is flat: PNG/JPEG only; other files and subfolders are listed
as skipped. Links, unsafe paths and case/Unicode collisions refuse the request.
Limits: 200 sources, 32 MiB/source, 512 MiB total, 4096 directory entries,
32 named sizes, 1000 planned outputs; graphics:pack limits also apply.
Exit 0: prepared; 2: prepared checked subset with held rows; 1: refused/error.
Local only: no cloud, model, provider calls or spending. Batch mode reuses the
upstream audit (and its local browser proof checks). See docs/BULK_GRAPHICS.md.
`;

export const ASSERTION = 'Operator explicitly asserts already visually approved sRGB originals and approves opaque white output canvases.';
export const TECHNICAL = 'Preparation checks identities, bounds and planned fit. It does not confer visual approval or verify final rendered output; graphics:pack performs delivery verification.';

export function summary(completed: number, held: number, unfinished: number): string {
  return `CSV rows: ${completed + held + unfinished} total; ${completed} completed; ${held} held; ${unfinished} unfinished.`;
}
