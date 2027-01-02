/** What bounds a run at the desk in time, memory, size and number, each with its reason. No other file of the runner holds such a number; how long a text or a message between two processes may be stands beside what reads it. */
import type { RunningDesk } from './tryMemory';

const MB = 2 ** 20;

/** Of one cell or stage: cut-outs and cleared places on 12 megapixels take most of a minute, and a loop that never ends is to cost no more than that. */
export const PROGRAM_MS = 180_000;
/** Of one cell where nobody says otherwise. Six GB let through a printed page of 300 dpi with its layers, and leave room for the app on a Mac with 16. */
export const CELL_MS = 60_000, CELL_MB = 6000;
/**
 * A photo of more pixels is large: its programs could come near the memory of a cell, so their Python gives every large block back at once. That costs time, about 1.4 times the reckoning at
 * 48 megapixels and twice at 12, so the photos that a camera usually makes, of 12 and 24 megapixels, go without it. They take up to 3.2 GB, one of 48 took 6.2 and takes 3.7.
 * A layered page counts like a photo of its size: one of 24 megapixels took 3.3 GB, one of 48 took 6.4 and takes 4.0.
 */
export const LARGE_PIXELS = 36e6;
/** What our own code measures, shows or lays side by side takes seconds; on a busy Mac and a large set, a minute. */
export const MEASURE_MS = 120_000;
/** A tool of the app that does not come back would hold its cell for good. It counts as work (workTime.ts), for one that waits behind other programs is not late: by the clock it is never more than twice as long. */
export const TOOL_MS = 300_000;
/** On a busy Mac a cell that runs again to bring back the memory may need so many times as long as it may have had. */
export const AGAIN = 3;
/** A Python is there after 1 to 3 seconds, and back at an earlier stage at once. One that takes so long does not come. */
export const START_MS = 60_000, BACK_MS = 30_000;
/** How often the memory and the disk are read while a cell runs: a program can take a GB in less than a second. */
export const LOOK_MS = 250;
/** As long as a stage's picture is made for the person's screen: LARGE in desktop/python/stages.py. */
export const SCREEN_EDGE = 1600;
/** In MB of the disk. Below the first macOS itself has no room left to work, and what the person has open may be lost; only a program that took more than the second is stopped for it. */
export const LEAST_ROOM = 2000, MOST_TAKEN = 1000;

/** How often a program may stop in one run to have something looked at. Each time costs an answer. */
export const MOST_LOOKS = 6;

/** How many QUESTIONS the writer is asked for a mend in one run, after crashes and after doubts. Each counts, whatever its form and whether its answer could be used: so a run ends whatever a writer says. */
export interface MendQuestions { readonly crash: number; readonly redo: number }
/** What was not mended by then hardly ever was later. */
export const MOST_MEND_QUESTIONS: MendQuestions = { crash: 3, redo: 2 };
/** Where a larger model can take over: one for the changes and one for the whole where those do not fit. A doubt is for the larger one. */
export const MEND_QUESTIONS_BELOW_TOP: MendQuestions = { crash: 2, redo: 0 };

/**
 * Questions to Claude for one wish without an amount that ends it: over the sign-in of the person's own command. Decided on 31 December 2026. One program with all its looks, crashes, mends and the looks at its end asks some 25
 * times at most, and nearly all ask fewer than ten times. Where it comes to `long`, the person reads that it takes long and may stop it. Past `most` nothing more is asked, whatever in the runner wants to go on, and the best result so far stands.
 */
export const QUESTIONS_A_WISH = { long: 30, most: 40 };

/** Each of two tries has the time that one alone has, so that neither is worth less for the other. */
export const TRY_MS = 20 * 60_000;
/** Laying two results side by side and looking at them. It takes 8 to 30 seconds; a result that is there waits for no more than this. */
export const COMPARE_MS = 5 * 60_000;
/** One try counts as 8 GB. Its Pythons held up to 7.4 GB at once, on a printed page of 300 dpi with a layered file: its program may take 6,000 MB (the desk's own limit), and the rest is for the desk that measures and shows its result. */
export const PROGRAM_BYTES = 6000 * MB, MEASURER: RunningDesk = { budgetBytes: 2192 * MB, heldBytes: 0, isWish: true };
/** How often the memory of this Mac is read while two tries run. Pressure rises within seconds. */
export const READ_MEMORY_MS = 2000;

/** How many files of a program go to the person. One in a loop could save without end, and each is written anew. It lets through 300 photos in five sizes, a film of a minute as single pictures, and a catalog of 1,800 cards. */
export const MOST_FILES = 2000;
/**
 * In bytes, by kind. All of a file is in the memory of the app while it is made anew, and without an end one of them could take all there is. They let through a poster of 64 megapixels as PNG (200 MB), a layered page of
 * 24 megapixels with ten full layers (900 MB), and a list of a million products (60 MB).
 */
export const MOST_HANDED = { picture: 400 * MB, layered: 1500 * MB, words: 100 * MB };
/** In bytes of a layered file that a person gives: so much cg.layered takes (python/cg/layered.py). */
export const MOST_GIVEN_LAYERED = 480 * MB;
/** Of a picture that is written anew, and of a layered file that is given, whose finished picture is measured like one: the limit of the app's own decoder. */
export const MOST_PIXELS = 64_000_000;
/** In bytes of a given file that is read only to know it again. An empty file can say that it has 100 TB, and a day goes by while that is read. Two GB let through every photo, a layered file of 24 megapixels with twenty full layers, and a list of ten million products; of a larger one its size and the time of its last change have to do. */
export const MOST_READ = 2048 * MB;
