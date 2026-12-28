import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';

// Kept free of heavy imports so `--help` answers before the import graph loads.
const CHOICE = QUALITY_CHOICE_ON;
export const RELEASE_USAGE = `npm run catalogue:release -- --in DIR --out DIR [--look FILE] [--baseline FRACTION] [--concurrency N] [--jobs N] [--dry-run] [--recursive] [--no-smaller]
    [--brand-marks FILE | --save-brand-marks FILE] [--paid-outline --spend-cap USD [--paid-outline-max N]]${CHOICE ? ' [--quality ask|mac]' : ''}
Runs Prepare, then Method on the held originals, entirely on device unless --paid-outline is given${CHOICE ? ' or a person\n  chose Best quality for this folder' : ''}.
Which photos are blurred, crooked, dark, cut off or no photo is not looked at here: npm run photos:check -- --in DIR says it.
Input is a flat folder of PNG, JPEG, WebP, HEIC or DNG originals. --recursive also reads subfolders: each folder that holds
  originals is released into the same relative folder under --out (with its own report.json), all with one canvas
  size, and release-tree.json sums them up. --recursive cannot be combined with --paid-outline. Without --look the fallback Look is a white square, 7.5% margin, keep shadow,
  sized from the folder: the largest of 1000, 1200, 1600 or 2000 px that is no longer than the 25th-percentile long
  edge of the originals (originals under 800 px count only when none reach it). It stays 2000 px only when that
  edge is 2000 or more, or when no original's size can be read from its header (unreadable ones are left out of
  the count). \`audit-set\` shows the same size.
Other files are not processed but are listed under "skipped" in the plan and report: TIFF, AVIF and other
  photo formats, and subfolders without --recursive, count as not released (exit 2); dotfiles are ignored.
The fallback Look enlarges a product by at most 1.5x to fill the frame. One that needs more is finished within that
  limit, on a smaller frame of the same shape (shorter edge at least 1000 px) or with a wider margin; report.json says
  so on the row, and the summary counts those to review for size. If only Prepare's larger picture could be made, it is
  released and marked for review.
--no-smaller  Never change the size: a product past the limit is released at full size and marked for review when
  Prepare finished it, and held as source-too-small otherwise.
--baseline FRACTION  Align product ground lines at this fraction of output height (greater than 0, at most 1)
  in both Prepare and Method. Bound to the saved run on resume. Prepare does not limit enlargement here; a product
  enlarged past the limit, or shown well under the usual size, is marked for review.
A photo with a person or a hand in it is held as a lifestyle photo (room-scene:lifestyle-source), whichever stage
  made it; a person-model mask on the product is set aside only when SAM 3.1 confidently sees no person or animal.
A photo held because its product could not be outlined can get a second try from another model on this device, if you
  set one up (docs/OUTLINE_LOCAL_SETUP.md). Its picture is a draft to look at: the photo stays held until you accept it.
Any other photo held for its outline or as a room, with no person in it, gets a draft of the likeliest product in it, made
  on this device. It is a guess and never released by itself: accept it with catalogue:review, or show another thing there.
An optional local Look must remove logos; its size, background, margin and shadow also configure Prepare.
Method learns shared marks and captions from every original in the folder; release sets that itself.
--brand-marks FILE  Reuse a saved brand-mark file (created with --save-brand-marks) instead of learning marks
  per folder. Useful for 1-2 photo subfolders under --recursive. Bound to the saved run on resume.
--save-brand-marks FILE  Save marks learned by Method from a flat folder to a new file (never overwritten);
  cannot be combined with --brand-marks or --recursive.
--concurrency N  Prepare photos at a time (1-8). --jobs N  Method workers (1-32), and person-check workers up
  to 4 where memory allows. Defaults follow this machine's cores and memory, capped at 8. Neither is part of the saved
  run, so a resume may change them.
--dry-run  Validates the input, Look and output folder, prints the plan as JSON, writes nothing to --out.
--paid-outline --spend-cap USD  Off by default. For photos Method holds because no on-device outline separates the
  product, sends one 1K copy of the photo to Google (gemini-nano-banana-3) and uses only the outline of the reply;
  the picture's pixels still come from your original. That picture is a draft: nothing can tell that such an outline holds
  the whole product, so the photo stays held until you accept it with catalogue:review. Before the first call it
  prints how many photos would be sent and the most they can cost. The price of a call is reserved before it starts,
  the real cost is read from the reply, and no call starts that could pass the cap. The cap is in US dollars, has no
  default, and counts every earlier run of the same --out. --paid-outline-max N also limits how many photos one
  run sends (a call usually costs less than its reservation, so the dollar cap alone is not a photo count). Answers are saved, so a rerun sends nothing twice,
  and a rerun without --paid-outline sends nothing and still shows the drafts they made. A cost that cannot be read from a
  reply is counted in full and ends the sending for that run.
${CHOICE ? `  Type it only when the person asked for it in this session. Where they saved a choice for the folder, --spend-cap can lower
  their limit and cannot raise it, and "On this Mac only" refuses it. Photos that may show a person are never sent.
--quality ask|mac  The first run in a terminal asks a person how photos in --in should be finished: Best quality sends the
  photos this device could not finish to Google within a limit for each --out, or nothing is ever sent. The answer is
  saved for that folder on this computer, and also covers the crops of catalogue:fix --class-cascade. ask: choose again.
  mac: send nothing in this run. A run without a person at a terminal (a script, a schedule, a coding agent) never asks. It
  uses a saved Best quality as it is, sends one photo at a time and only photos that never left before, and its report says
  so. Without a saved answer, and with --recursive, nothing is sent. An agent must not answer the question for the person.
  --dry-run says what was chosen.
` : ''}--help, -h  Print this text from anywhere on the command line.
Rerun the same command to verify and resume; a finished release with nothing changed only checks its files. Replace, add
  or remove photos in --in and rerun: only those are made again, and answers about a replaced photo no longer count.
  A changed Look or setting needs a fresh --out. When this tool itself changed, every photo is made again.
Writes report.json with released paths, grouped holds, and an advisory for a logo that was kept or a product the photo cuts off.
Exit 0: all released; 2: completed with holds or skipped photos; 1: invalid or incomplete run.`;
