import { isGeneralImageWholePhotoFlag, type GeneralImageEditScope, type GeneralImageWholePhotoFlag } from '@/lib/automation/generalImage/editScope';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageTaskView, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

interface WholePhotoScopePorts {
  readonly worker: Pick<GeneralImageWorkerPort, 'authorizeWholePhoto'>;
  readonly view: () => GeneralImageTaskView;
  readonly hasInput: () => boolean;
  readonly blocked: () => boolean;
  readonly expired: () => boolean;
  readonly expire: (taskId: string) => void;
  readonly signal: () => AbortSignal | undefined;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly onAuthorized: () => void;
  readonly begin: () => Promise<void>;
}

export function createGeneralImageClickScope(ports: WholePhotoScopePorts) {
  // A scope grant is bound to the task and turn that the person confirmed.
  let wholePhotoFlag: GeneralImageWholePhotoFlag | null = null;

  const currentWholePhotoScope = (): Extract<GeneralImageEditScope, { kind: 'whole-photo' }> | null => {
    const view = ports.view();
    return wholePhotoFlag !== null
      && view.taskId !== null
    && wholePhotoFlag.taskId === view.taskId
    && wholePhotoFlag.turnId === view.intentRevision
      && isGeneralImageWholePhotoFlag(wholePhotoFlag)
      ? Object.freeze({
          kind: 'whole-photo' as const,
          taskId: wholePhotoFlag.taskId,
          turnId: wholePhotoFlag.turnId,
          grantedBy: wholePhotoFlag.grantedBy,
        })
      : null;
  };

  async function authorizeWholePhoto() {
    if (ports.blocked()) return;
    const view = ports.view();
    if (view.phase !== 'needs-input' || !view.question?.canAuthorizeWholePhoto || view.taskId === null || !ports.hasInput()) return;
    if (ports.expired()) {
      ports.expire(view.taskId);
      return;
    }
    const authorizedTaskId = view.taskId;
    const authorizedTurnId = view.intentRevision;
    const grantSignal = ports.signal() ?? new AbortController().signal;
    if (ports.worker.authorizeWholePhoto) {
      try {
        const recorded = await ports.worker.authorizeWholePhoto(
          {
            version: GENERAL_IMAGE_PROTOCOL,
            taskId: authorizedTaskId,
            turnId: authorizedTurnId,
          },
          grantSignal,
        );
        if (recorded.taskId !== authorizedTaskId || recorded.turnId !== authorizedTurnId || recorded.grantedBy !== 'user-click') {
          return;
        }
      } catch {
        return;
      }
      if (
        ports.blocked()
        || ports.view().taskId !== authorizedTaskId
        || ports.view().intentRevision !== authorizedTurnId
      ) {
        return;
      }
    }
    const flag: GeneralImageWholePhotoFlag = Object.freeze({
      taskId: authorizedTaskId,
      turnId: authorizedTurnId,
      grantedBy: 'user-click',
    });
    wholePhotoFlag = flag;
    ports.set({ wholePhotoAuthorized: flag, question: null });
    ports.onAuthorized();
    await ports.begin();
  }

  return {
    currentWholePhotoScope,
    authorizeWholePhoto,
    clear() { wholePhotoFlag = null; },
  };
}
