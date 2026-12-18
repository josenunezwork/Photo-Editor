import { lazy, Suspense } from 'react';
import type { GeneralImageConnectionStatusProps } from '@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus';

// Guard the import itself so the standalone project boot never acquires the engine status chunk.
const Status = __AGENTIC_PROVIDERS__ ? lazy(() => import('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus')
  .then(({ GeneralImageConnectionStatus }) => ({ default: GeneralImageConnectionStatus }))) : null;

export function ProjectEngineStatusLazy({ header, ...props }: Omit<GeneralImageConnectionStatusProps, 'variant'> & { readonly header?: boolean; readonly inline?: boolean }) {
  // A project toolbar never wears an engine badge; the engine is named only at the step that needs it.
  if (header) return null;
  return Status ? <Suspense fallback={null}><Status {...props} variant="project" /></Suspense> : null;
}
