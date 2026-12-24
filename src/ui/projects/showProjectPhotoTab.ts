import type { OpenProjectPhotoTab } from './openProjectPhotoTab';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import type { ProjectDocumentOpenAttempt, useProjectDocumentOpenWorkflow } from './useProjectDocumentOpenWorkflow';

type OpenWorkflow = Pick<ReturnType<typeof useProjectDocumentOpenWorkflow>, 'opened' | 'report' | 'finish'>;

/**
 * Shows a project photo's open tab for a tile's Open, and says why when it cannot. `onReported` hears when the person
 * was told why it failed (a toast or the page's open status). Resolves whether the tab is now shown.
 */
export async function showProjectPhotoTabForOpen(openTab: OpenProjectPhotoTab, options: {
  readonly workflow: OpenWorkflow;
  readonly attempt: ProjectDocumentOpenAttempt;
  readonly keepHubOpen: boolean;
  readonly setWorking: (working: boolean) => void;
  readonly showToast: (message: string, kind: 'error') => void;
  readonly onReported?: () => void;
}): Promise<boolean> {
  const { workflow, attempt, keepHubOpen, setWorking, showToast, onReported } = options;
  setWorking(true);
  let shown = false;
  try {
    const result = await openTab.show();
    shown = result.shown;
    if (result.shown) {
      if (!keepHubOpen) workflow.opened(attempt);
    } else {
      const message = result.busy ? PROJECT_OPEN_SESSION_COPY.busy : PROJECT_OPEN_SESSION_COPY.refused;
      const currentView = workflow.report(attempt, 'refused', message);
      if (currentView && result.busy) showToast(message, 'error');
      if (currentView || !result.busy) onReported?.();
    }
  } catch {
    const message = PROJECT_OPEN_SESSION_COPY.refused;
    if (workflow.report(attempt, 'refused', message)) { showToast(message, 'error'); onReported?.(); }
  } finally {
    if (workflow.finish(attempt)) setWorking(false);
  }
  return shown;
}
