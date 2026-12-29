import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { beginCatalogueKeepAll, endCatalogueKeepAll, reportCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import type { WalkKeepPorts } from './walkKeeps';

/**
 * The look-through's background Keeps on the page's own paths: Keep All Ready for exactly the named results, and
 * Review's Undo. The status band shows them once the look-through is closed, and the window asks before it goes while
 * one is still being saved.
 */
export function createWalkKeepPorts({ jobId, latest, onNotKept, onStillKept }: {
  readonly jobId: string;
  readonly latest: () => { readonly actions: CanvasActions; readonly project: LibraryProject };
  readonly onNotKept: (ordinal: number, reason: string) => void;
  readonly onStillKept: (ordinal: number) => void;
}): WalkKeepPorts {
  const reasons = new Map<number, string>();
  let release: (() => void) | undefined;
  return {
    async keep(ordinals) {
      const { actions, project } = latest();
      const [{ keepAllReadyOnPage }, { PROJECT_METHODS_COPY }] = await Promise.all([
        import('@/ui/projects/catalogue-flow/catalogueKeepAllReady'), import('@/ui/projects/project-methods-lazy/projectMethodsCopy')]);
      const words: Readonly<Record<string, string | undefined>> = PROJECT_METHODS_COPY.keepOutcome;
      const kept = new Set<number>();
      for (const ordinal of ordinals) reasons.set(ordinal, PROJECT_METHODS_COPY.keepOutcome['not-kept']);
      const signal = beginCatalogueKeepAll(project.id, ordinals.length);
      try {
        await keepAllReadyOnPage(actions, project, jobId, { onlyOrdinals: new Set(ordinals), againToo: true, signal: signal ?? undefined,
          onProgress: (done, total) => { if (signal) reportCatalogueKeepAll(project.id, done, total); },
          onOutcome: (ordinal, outcome) => {
            if (outcome === 'kept' || outcome === 'already-kept') kept.add(ordinal);
            else reasons.set(ordinal, words[outcome] ?? PROJECT_METHODS_COPY.keepOutcome['not-kept']);
          } });
      } catch { /* What was not reported kept is named to the person below. */ } finally { if (signal) endCatalogueKeepAll(project.id); }
      return ordinals.filter(ordinal => !kept.has(ordinal));
    },
    async undo(ordinal) {
      const [{ undoProjectMethodResult }, { projectMethodKeepPorts }, { useAutomationJobsStore }] = await Promise.all([
        import('@/lib/automation/project/jobs/projectMethodKeep'), import('@/ui/projects/project-methods-lazy/projectMethodKeepHost'), import('@/state/automationJobsStore')]);
      const outcome = await undoProjectMethodResult(jobId, ordinal, projectMethodKeepPorts(latest().actions));
      void import('@/ui/projects/catalogue-flow/keepUndoStep').then(({ retireUndoneKeeps }) => retireUndoneKeeps(jobId)).catch(() => undefined);
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      return outcome === 'undone';
    },
    onNotKept(ordinals) { for (const ordinal of ordinals) onNotKept(ordinal, reasons.get(ordinal) ?? ''); },
    onStillKept,
    onWorking(working) {
      release?.();
      release = working ? registerUnloadGuard(() => true) : undefined;
    },
  };
}
