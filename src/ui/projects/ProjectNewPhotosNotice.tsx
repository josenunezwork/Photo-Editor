import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { sha256Text } from '@/lib/automation/core/digest';
import { projectHasImageMethodRows } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import type { ProjectMethodNewPhotoScope } from './projectMethodsRequest';
import { PROJECT_NEW_PHOTOS_COPY as COPY } from './projectNewPhotosCopy';
import { useProjectMethodCoverage } from './useProjectMethodCoverage';

interface NoticeProps {
  readonly project: LibraryProject;
  readonly importing: boolean;
  readonly onApply: (scope: ProjectMethodNewPhotoScope) => void;
  readonly onDismiss: () => void;
}

export function ProjectNewPhotosNotice({ importing, ...props }: NoticeProps) {
  return importing ? null : <NewPhotosNotice key={props.project.id} {...props} />;
}

function NewPhotosNotice({ project, onApply, onDismiss }: Omit<NoticeProps, 'importing'>) {
  const [methods, setMethods] = useState<readonly SavedProjectMethod[] | null>(null);
  const coverage = useProjectMethodCoverage(project, methods, true);
  const [signature, setSignature] = useState<{ input: string; digest: string } | null>(null);
  const [dismissed, setDismissed] = useState(() => readProjectGridView(project.id).dismissedNewLookPhotos);
  useEffect(() => {
    let current = true;
    void projectHasImageMethodRows(project.id).then(async hasRows => {
      if (!hasRows || !current) return;
      const { readSavedProjectMethods } = await import('@/ui/projects/project-methods-lazy/projectMethodSavedLooks');
      const result = await readSavedProjectMethods(project.id);
      if (current) setMethods(result?.methods ?? null);
    }).catch(() => { if (current) setMethods(null); });
    return () => { current = false; };
  }, [project.id, project.createdAt]);

  const fresh = coverage && new Set([...coverage.values()][0]?.newPhotoIds);
  if (fresh && coverage) {
    for (const { newPhotoIds } of coverage.values()) {
      const ids = new Set(newPhotoIds);
      for (const id of fresh) if (!ids.has(id)) fresh.delete(id);
    }
  }
  const photoIds = fresh ? [...fresh] : [];
  const signatureInput = photoIds.length ? JSON.stringify([project.createdAt, [...photoIds].sort()]) : null;
  useEffect(() => {
    if (!signatureInput) return;
    let current = true;
    void sha256Text(signatureInput).then(digest => {
      if (current) setSignature({ input: signatureInput, digest });
    }).catch(() => { if (current) setSignature(null); });
    return () => { current = false; };
  }, [signatureInput]);
  if (!methods?.length || !photoIds.length || signature?.input !== signatureInput || signature.digest === dismissed) return null;
  const method = methods.length === 1 ? methods[0] : undefined;
  return <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-secondary" data-project-new-photos>
    <p role="status">{COPY.newPhotosNotice(photoIds.length, method?.name)}</p>
    <button className="focus-ring min-h-8 rounded px-2 font-medium text-accent hover:bg-accent-surface" type="button"
      onClick={() => onApply({ ...(method ? { methodId: method.methodId } : {}), photoIds })}>{COPY.applyToPhotos(photoIds.length)}</button>
    <button aria-label={COPY.dismissNewPhotos} className="focus-ring grid size-8 place-items-center rounded hover:bg-hover hover:text-primary"
      onClick={() => {
        onDismiss();
        setDismissed(signature.digest);
        writeProjectGridView(project.id, { dismissedNewLookPhotos: signature.digest });
      }} type="button">
      <X aria-hidden="true" className="size-3.5" />
    </button>
  </div>;
}
