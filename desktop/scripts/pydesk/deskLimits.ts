/** What bounds a run at the desk, each with its reason. No other file of the runner holds such a number. */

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
