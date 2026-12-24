import { lazy, Suspense } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';

// Guarded at the import, so a build without the engine, or with the choice switched off, never carries the chunk.
const Choice = __AGENTIC_PROVIDERS__ && QUALITY_CHOICE_ON ? lazy(() => import('./ProjectQualityChoice').then(({ ProjectQualityChoice }) => ({ default: ProjectQualityChoice }))) : null;

export function ProjectQualityChoiceLazy({ project }: { readonly project: LibraryProject }) {
  return Choice ? <Suspense fallback={null}><Choice project={project} /></Suspense> : null;
}
