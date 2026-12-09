import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';

/**
 * Test-only helper for marked-area fixtures whose plan sends the whole photo: when Start stops at the whole-photo
 * re-ask (the marked-area line showed less than that call holds), simulates the person choosing "Send the whole
 * photo" on the re-ask's own paid control. Preserves the controller reference and never weakens the production
 * guard: without the answer nothing is sent.
 */
export function withSimulatedWholePhotoHoldYes(controller: GeneralImageTaskController): GeneralImageTaskController {
  const start = controller.start.bind(controller);
  (controller as { start: GeneralImageTaskController['start'] }).start = async input => {
    await start(input);
    const view = controller.getSnapshot();
    if (view.phase === 'needs-input' && view.question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline) {
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
    }
  };
  return controller;
}
