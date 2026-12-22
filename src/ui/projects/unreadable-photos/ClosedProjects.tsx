import { FileQuestion } from 'lucide-react';
import type { ClosedLibraryProject } from '@/lib/library/types';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { CLOSED_PROJECTS_COPY as COPY } from './unreadablePhotosCopy';

/** Projects whose own record this build cannot read: named in the Projects list, never opened or changed. */
export function ClosedProjects({ projects }: { readonly projects: readonly ClosedLibraryProject[] }) {
  return <section aria-label={COPY.title} data-closed-projects={projects.length}>
    <h2 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.title}</h2>
    <p className="mb-2 mt-1 max-w-[80ch] text-[12px] text-secondary">{COPY.meaning}</p>
    <ul className="grid gap-x-5 gap-y-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(184px, 1fr))' }}>
      {projects.map(project => <li className="flex min-w-0 flex-col" data-closed-project={project.id} key={project.id}>
        <div className="grid aspect-[4/3] w-full place-items-center rounded-floating bg-inset text-muted">
          <FileQuestion aria-hidden="true" className="h-8 w-8" />
        </div>
        <div className="min-w-0 px-1 pb-2 pt-2">
          <p className="truncate text-[13px] font-medium text-primary" title={project.name}>{project.name ?? COPY.untitled}</p>
          <p className="text-[12px] text-secondary">{COPY.card}</p>
          <p className="numeric text-[11px] text-secondary">{COPY.meta(project)}</p>
        </div>
      </li>)}
    </ul>
  </section>;
}
