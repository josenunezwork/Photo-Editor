import { useMemo, useSyncExternalStore } from 'react';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { ObjectModelNeedLine } from './ObjectModelNeedLine';
import { objectModelNotNow, ranWithoutObjectModel, setObjectModelNotNow, subscribeObjectModelNotNow } from './objectModelNotNow';

type HeldRow = { readonly failure?: Pick<NonNullable<ProjectMethodResultRow['failure']>, 'failures' | 'subjectRoute'> | null };

/**
 * Whether a photo held by a run without the look model was held for want of an outline the model may give. Read only
 * for such a run. The last on-device route (`smooth-backdrop`) puts its own "no outline" reason in place of the
 * model's, so a pale product on a pale backdrop is known by that route and reason, not by the model's name.
 */
export function heldWithoutObjectModel({ failure }: HeldRow): boolean {
  const tokens = failure?.failures.flatMap(reason => reason.split('; ')) ?? [];
  return tokens.includes('local-object-model-unavailable')
    || (failure?.subjectRoute === 'smooth-backdrop' && (tokens.includes('low-contrast') || tokens.includes('not-separated')));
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
