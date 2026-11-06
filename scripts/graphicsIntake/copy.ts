export const HELP = `Prepare a Local Graphics Manifest
  npm run graphics:prepare -- folder /local/approved --size square=1080x1080 --size wide=1200x628 --out /local/new-intake --approved-srgb-white [--allow-held]
  npm run graphics:prepare -- batch /local/checked-run --size square=1080x1080 --out /local/new-intake --approved-srgb-white [--allow-held]
  npm run graphics:prepare -- catalog /local/catalog-run --size square=1080x1080 --out /local/new-intake --approved-srgb-white [--allow-held]

--approved-srgb-white asserts that every selected original is already visually
approved, represents sRGB, and may be fitted onto an opaque white canvas.
It is required every time. No automatic visual approval or colour conversion.
--allow-held retains ordinary fit and bounded PNG metadata refusals as predicted
withheld pairs, keeping every selected source and target in the pack manifest.
In batch mode it also selects audited completed rows from a finished run with holds.
Catalog mode verifies the complete run in process and selects all reconstructed
ready cards by row, SKU and exact card SHA, with approval and provenance in review.txt.
Upstream held rows require --allow-held again and stay separate from size holds.
Unfinished, tampered or orphaned batches always refuse. No receipt filename input.

Writes only manifest.json and review.txt in a fresh directory. Read review.txt,
then pass manifest.json to graphics:pack. Originals remain unchanged.
Folder selection is flat: PNG/JPEG only; other files and subfolders are listed
as skipped. Links, unsafe paths and case/Unicode collisions refuse the request.
Limits: 200 sources, 32 MiB/source, 512 MiB total, 4096 directory entries,
32 named sizes, 1000 planned outputs; graphics:pack limits also apply.
Exit 0: prepared with no predicted or upstream holds; 2: prepared with holds;
1: refused/error. Review planned, eligible and predicted withheld counts/reasons.
Local only: no cloud, model, provider calls or spending. Batch mode reuses the
upstream audit (and its local browser proof checks). See docs/BULK_GRAPHICS.md.
`;

export const ASSERTION = 'Operator explicitly asserts already visually approved sRGB originals and approves opaque white output canvases.';
export const TECHNICAL = 'Preparation checks identities, bounds and planned fit. It does not confer visual approval or verify final rendered output; graphics:pack performs delivery verification.';

export function catalogSummary(completed: number, held: number): string {
  return `Catalog rows: ${completed + held} total; ${completed} ready; ${held} upstream held; 0 unfinished.`;
}

export function summary(completed: number, held: number, unfinished: number): string {
  return `CSV rows: ${completed + held + unfinished} total; ${completed} completed; ${held} held; ${unfinished} unfinished.`;
}

export function plannedSummary(planned: number, eligible: number, withheld: number): string {
  return `Planned outputs: ${planned} total; ${eligible} eligible; ${withheld} predicted withheld.`;
}

export function withheldSummary(row: { source: string; target: string; output: string; reason: string }): string {
  return `${row.source} → ${row.target} → ${row.output}: predicted withheld (${row.reason})`;
}
