/** What bounds a run at the desk, each with its reason. No other file of the runner holds such a number. */
import type { RunningDesk } from './tryMemory';

const MB = 2 ** 20;

/** Of one cell or stage: cut-outs and cleared places on 12 megapixels take most of a minute, and a loop that never ends is to cost no more than that. */
export const PROGRAM_MS = 180_000;
/** How often a program may stop in one run to have something looked at. Each time costs an answer. */
export const MOST_LOOKS = 6;

/** How many QUESTIONS the writer is asked for a mend in one run, after crashes and after doubts. Each counts, whatever its form and whether its answer could be used: so a run ends whatever a writer says. */
export interface MendQuestions { readonly crash: number; readonly redo: number }
/** What was not mended by then hardly ever was later. */
export const MOST_MEND_QUESTIONS: MendQuestions = { crash: 3, redo: 2 };
/** Where a larger model can take over: one for the changes and one for the whole where those do not fit. A doubt is for the larger one. */
export const MEND_QUESTIONS_BELOW_TOP: MendQuestions = { crash: 2, redo: 0 };

/** Each of two tries has the time that one alone has, so that neither is worth less for the other. */
export const TRY_MS = 20 * 60_000;
/** Laying two results side by side and looking at them. It takes 8 to 30 seconds; a result that is there waits for no more than this. */
export const COMPARE_MS = 5 * 60_000;
/** One try counts as 8 GB. Its Pythons held up to 7.4 GB at once, on a printed page of 300 dpi with a layered file: its program may take 6,000 MB (the desk's own limit), and the rest is for the desk that measures and shows its result. */
export const PROGRAM_BYTES = 6000 * MB, MEASURER: RunningDesk = { budgetBytes: 2192 * MB, heldBytes: 0, isWish: true };
/** How often the memory of this Mac is read while two tries run. Pressure rises within seconds. */
export const READ_MEMORY_MS = 2000;
