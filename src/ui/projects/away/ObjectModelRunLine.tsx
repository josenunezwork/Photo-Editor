import { useMemo, useSyncExternalStore } from 'react';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { ObjectModelNeedLine } from './ObjectModelNeedLine';
import { objectModelNotNow, ranWithoutObjectModel, setObjectModelNotNow, subscribeObjectModelNotNow } from './objectModelNotNow';

type HeldRow = { readonly failure?: Pick<NonNullable<ProjectMethodResultRow['failure']>, 'failures'> | null };

/**
 * Whether a held photo's stored reason says that it asked for the look model. A `smooth-backdrop` hold is not counted:
 * that route replaces the model's reason with its own, but it also answers photos that never ask for the model (a busy
 * reading), and nothing stored tells the two apart. The line may count too few photos, never one the model cannot help.
 */
export function heldWithoutObjectModel({ failure }: HeldRow): boolean {
  return failure?.failures.some(reason => reason.split('; ').includes('local-object-model-unavailable')) ?? false;
}

/**
 * Under the results of a run the person started after Not Now: how many photos wait because the look model is not here,
 * with `Download…` as the way back to the question. `held` is the run's photos that still need a check.
 */
export function ObjectModelRunLine({ projectId, jobId, held }: {
  readonly projectId: string;
  readonly jobId: string;
  readonly held: readonly HeldRow[];
}) {
  const ran = useSyncExternalStore(subscribeObjectModelNotNow, () => ranWithoutObjectModel(projectId, jobId), () => false);
  const skipped = useSyncExternalStore(subscribeObjectModelNotNow, () => objectModelNotNow(projectId), () => false);
  const photos = ran ? held.filter(heldWithoutObjectModel).length : 0;
  const need = useMemo(() => ({
    photos, skipped,
    // Download… forgets the Not Now, so Apply asks again too; Not Now on the question remembers it again.
    setSkipped: (next: boolean) => setObjectModelNotNow(projectId, next),
    // The photos stay held after the download. The line hides itself while the model is here, and comes back on Cancel.
    clear: () => undefined,
  }), [photos, projectId, skipped]);
  return <ObjectModelNeedLine need={need} />;
}
