import { useEffect, useMemo, useState } from 'react';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes, subscribeFixes } from '@/ui/projects/projectMethodFixes';
import { projectMethodFixGroups, type ProjectMethodFixGroup } from './projectMethodFixGroups';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { BUTTON } from './projectMethodsStyles';

/**
 * `Teach the Look from These Fixes…` in Review: one button per group of photos the person set aside for the same
 * check. It only opens Teach a Step with those photos preselected; Teach a Step keeps its own labels check, sharing
 * consent and spending limit, so nothing is read from the engine or sent until the person confirms there.
 */
export function ProjectMethodFixLearn({ project, jobId, rows, readyPhotoIds, busy, onTeach }: {
  readonly project: LibraryProject;
  readonly jobId: string;
  readonly rows: readonly ProjectMethodResultRow[];
  /** Ready photos Teach a Step may use as passing examples; photos the person fixed are removed from it here. */
  readonly readyPhotoIds: readonly string[];
  readonly busy?: boolean;
  readonly onTeach: (group: ProjectMethodFixGroup, readyPhotoIds: readonly string[], opener: HTMLButtonElement) => void;
}) {
  const { id, createdAt } = project;
  const [read, setRead] = useState(() => loadFixes({ id, createdAt }));
  useEffect(() => {
    setRead(loadFixes({ id, createdAt }));
    return subscribeFixes(() => setRead(loadFixes({ id, createdAt })));
  }, [id, createdAt]);
  const { groups, editedCount, fixedPhotoIds } = useMemo(
    () => read.ok ? projectMethodFixGroups({ jobId, rows, fixes: read.fixes, documents: project.documents })
      : { groups: [], editedCount: 0, fixedPhotoIds: new Set<string>() },
    [jobId, project.documents, read, rows],
  );
  // Teach a Step holds 3 photos back as an unseen test, as the Need-a-check entry requires.
  const enoughPhotos = useMemo(() => projectMethodPhotos(project).length >= 6, [project]);
  if (!groups.length) return null;
  return <section aria-labelledby="method-review-fix-learn" className="grid gap-1.5" data-project-method-fix-learn="true">
    <h4 className="text-[13px] font-semibold text-primary" id="method-review-fix-learn">{TEACH_COPY.fixesHeading}</h4>
    {groups.map(group => <div className="flex flex-wrap items-center gap-2" data-project-method-fix-group={group.groupKey} key={group.groupKey}>
      <span className="text-[12px] text-primary">{TEACH_COPY.fixesGroupSummary(group.rows.length, group.title)}</span>
      <button aria-disabled={!enoughPhotos || undefined} className={`${BUTTON}${!enoughPhotos ? ' cursor-not-allowed opacity-dim' : ''}`}
        data-project-method-group-action="teach-from-fixes" disabled={busy}
        onClick={event => { if (!busy && enoughPhotos) onTeach(group, readyPhotoIds.filter(photoId => !fixedPhotoIds.has(photoId)), event.currentTarget); }}
        title={enoughPhotos ? undefined : TEACH_COPY.teachStepNeedsPhotosHint} type="button">
        {TEACH_COPY.teachFromFixesAction}
      </button>
    </div>)}
    {editedCount ? <p className="text-[11px] text-secondary">{TEACH_COPY.fixesEditedNotUsed(editedCount)}</p> : null}
  </section>;
}
