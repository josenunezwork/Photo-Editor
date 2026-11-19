import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';

/**
 * Test-only helper for unmasked controller test fixtures: when a fixture pauses at the
 * structural edit-scope gate (`question.canAuthorizeWholePhoto`), simulates the person clicking
 * "Let the image model change the whole photo" via `controller.authorizeWholePhoto()`.
 * Preserves the exact controller reference so WeakMap-attached helpers (such as followups)
 * continue to resolve, and never weakens the production guard.
 */
export function withSimulatedWholePhotoClick(controller: GeneralImageTaskController): GeneralImageTaskController {
  const clickIfScopePaused = async () => {
    for (let guard = 0; guard < 16; guard += 1) {
      const snap = controller.getSnapshot();
      if (snap.phase !== 'needs-input' || !snap.question?.canAuthorizeWholePhoto) break;
      await controller.authorizeWholePhoto?.();
    }
  };
  const origStart = controller.start.bind(controller);
  const origAnswer = controller.answer.bind(controller);
  const origCorrect = controller.correct.bind(controller);
  const origResume = controller.resume.bind(controller);
  const origProceed = controller.proceed.bind(controller);
  const origContinue = controller.continueAssignment.bind(controller);
  const origTryThreeMore = controller.tryThreeMore?.bind(controller);
  const origRetryFailed = controller.retryFailedOption?.bind(controller);
  const origSteer = controller.steer.bind(controller);

  const mutable = controller as {
    -readonly [K in keyof GeneralImageTaskController]: GeneralImageTaskController[K];
  };
  mutable.start = async input => {
    await origStart(input);
    await clickIfScopePaused();
  };
  mutable.answer = async (answer, references) => {
    await origAnswer(answer, references);
    await clickIfScopePaused();
  };
  mutable.correct = async text => {
    await origCorrect(text);
    await clickIfScopePaused();
  };
  mutable.resume = async direction => {
    await origResume(direction);
    await clickIfScopePaused();
  };
  mutable.proceed = async () => {
    await origProceed();
    await clickIfScopePaused();
  };
  mutable.continueAssignment = async direction => {
    await origContinue(direction);
    await clickIfScopePaused();
  };
  if (origTryThreeMore) {
    mutable.tryThreeMore = async () => {
      await origTryThreeMore();
      await clickIfScopePaused();
    };
  }
  if (origRetryFailed) {
    mutable.retryFailedOption = async option => {
      await origRetryFailed(option);
      await clickIfScopePaused();
    };
  }
  mutable.steer = text => {
    const outcome = origSteer(text);
    if (outcome === 'started') {
      const unsub = controller.subscribe(() => {
        const view = controller.getSnapshot();
        if (view.phase === 'needs-input' && view.question?.canAuthorizeWholePhoto) {
          unsub();
          queueMicrotask(() => { void controller.authorizeWholePhoto?.(); });
        } else if (['ready', 'partial', 'failed', 'stopped', 'expired', 'published'].includes(view.phase)) {
          unsub();
        }
      });
    }
    return outcome;
  };
  return controller;
}
