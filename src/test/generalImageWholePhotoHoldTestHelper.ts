import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';

/** Test-only: when the task stands at the whole-photo question, the person chooses "Send the whole photo". */
export async function chooseWholePhotoIfAsked(controller: GeneralImageTaskController): Promise<void> {
  const view = controller.getSnapshot();
  if (view.phase === 'needs-input' && view.question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline) {
    await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
  }
}

/**
 * Test-only helper for marked-area fixtures whose plan sends the whole photo: when Start, Continue, a correction or an answer stops
 * at the whole-photo question, simulates the person choosing "Send the whole photo" on that question's own paid
 * control. Preserves the controller reference and never weakens the production guard: without the answer nothing is sent.
 */
export function withSimulatedWholePhotoHoldYes(controller: GeneralImageTaskController): GeneralImageTaskController {
  const thenYes = <Args extends unknown[]>(run: (...args: Args) => Promise<void>) => async (...args: Args): Promise<void> => {
    await run(...args);
    await chooseWholePhotoIfAsked(controller);
  };
  const patched = controller as { -readonly [Key in 'start' | 'answer' | 'correct' | 'continueAssignment']: GeneralImageTaskController[Key] };
  patched.start = thenYes(controller.start.bind(controller));
  patched.answer = thenYes(controller.answer.bind(controller));
  patched.correct = thenYes(controller.correct.bind(controller));
  patched.continueAssignment = thenYes(controller.continueAssignment.bind(controller));
  return controller;
}
