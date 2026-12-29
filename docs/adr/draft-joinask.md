# One shared place for the program box

Status: draft. Decided by the owner on 29 December 2026, carried out by lane joinask.
Amends the platform seam (`src/lib/platform/host/platformSeam.contract.test.ts`).

## What was wrong
The rule is that `desktop/` reads nothing of `src/` but the bridge contract. The program box broke it in 26 files: its contract,
its words and the engine's resampler lay in the app, its kit in `desktop/`, and each side reached across. Through one function the
closed box's bundle depended on several hundred files, the store and the screens among them.

## What holds now
- **`src/lib/automation/programBox/` is the one place both sides read**: the contract, the runner, the frame of the box's page,
  the kit and its page for the writer. `desktop/` may import it and the bridge contract, and nothing else.
- **It is pure**: no window, no page, no store, no screen, no platform, and no package but `ag-psd` and `jpeg-js`. `place.test.ts` follows every import
  that runs, however far, with a parser, and names each free word that is not plain JavaScript.
- **Two scripts' folders are a second exception, by name**: `desktop/scripts/askHarness/` and `desktop/scripts/codeBoxAttacks/`. They
  run the app's own loop from a developer's shell. They are in no build, and nothing that ships may import them.
- Whether this app has a box (`programBoxPort.ts`) asks the platform, so it stays outside.

## Two copies, on purpose
The frame's bridge and the resampler exist elsewhere, in files sealed by their own digest or belonging to approved methods.
Splitting those files would have changed what was approved. The place holds a copy of each, and `place.test.ts` fails when a copy
and its original differ.

## Not chosen
A list of 26 names: it would have grown with every file. Switching the rule off for `desktop/src/codeBox`: the bundle would have
gone on growing unseen.

## Also decided here
- A question to the person's own model carries eight pictures and 24,576 letters. So of a large folder 200 photos are shown,
  forty on a sheet, and the rest are named to the writer as not seen. The runner that measures has the same limit.
- What our own code still finds odd after the one mend is shown to the person before the word “Done”. What the writer was asked
  about and stands by is not shown: in six of six measured wishes the result was right.
- When only Photoshop can draw new words, the writer is told, on its page and beside the result.
- When nothing of the new layers can be seen on the open photo, that is a sign like the others: it goes back once, and what still
  stands is shown before “Done”. Before, the app passed on “moved” while the photo looked as it did.

## Decided after another model had read the joined code
- **Finished pictures leave the box in lots**, as soon as more than 256 MB of them wait and before the program gets its next
  file. The app holds the first 512 MB as pixels and the others as the files they will be saved as. The limit of 2 GB counts
  what is held at one time, so it is no longer a limit for a folder of photos.
- **More than a thousand files are refused when they are chosen**, not after three of them were tried and paid for.
- **Files of one name get names apart** (“photo (2).jpg”), and the window says so.
- **On the open photo new layers can only be laid on top.** They keep their opacity, mask and blend mode. If the photo with them
  would not look like what the program drew, nothing is handed over and its writer is told why.
- **What is told of a file must be what is sent.** The card and the box take it from the same two functions, and a test compares them.
- **“Done” is said only of work that is there**: not of a refusal, nor of layers that could not be put on the photo, nor of a
  result its writer looked at and did not keep. A result nobody could compare says so.
- **A text that is too long is shortened in a fixed order**: what programs printed, the older programs, what is told of the files,
  the newest program. The wish and the signs always stay.
