// Kept free of imports so `--help` answers before the heavy import graph loads.
export const RELEASE_USAGE = `npm run catalogue:release -- --in DIR --out DIR [--look FILE] [--concurrency N] [--jobs N] [--dry-run]
Runs Prepare, then Method on the held originals, entirely on device.
Input is a flat PNG/JPEG folder. Default: 2000 × 2000, white, 7.5% margin, keep shadow.
An optional local Look must remove logos; its size, background, margin and shadow also configure Prepare.
--concurrency N  Prepare photos at a time (1-8). --jobs N  Method workers (1-32). Defaults follow this
  machine's cores and memory, capped at 8. Neither is part of the saved run, so a resume may change them.
--dry-run  Validates the input, Look and output folder, prints the plan as JSON, writes nothing to --out.
--help  Print this text from anywhere on the command line.
Rerun the same command to verify and resume. Keep sources and Look unchanged.
Writes report.json with released paths, grouped holds and unsafe logo-removal advisories.
Exit 0: all released; 2: completed with holds; 1: invalid or incomplete run.`;
