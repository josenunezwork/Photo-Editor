import { lazy, Suspense } from 'react';
import type { GeneralImageConnectionStatusProps } from '@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus';

// Guard the import itself so the standalone project boot never acquires the engine status chunk.
const Status = __AGENTIC_PROVIDERS__ ? lazy(() => import('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus')
  .then(({ GeneralImageConnectionStatus }) => ({ default: GeneralImageConnectionStatus }))) : null;

export function ProjectEngineStatusLazy({ header, inline, ...props }: Omit<GeneralImageConnectionStatusProps, 'variant'> & { readonly header?: boolean; readonly inline?: boolean }) {
  return Status ? <Suspense fallback={null}><Status {...props} variant={header ? 'header' : inline ? 'project' : 'badge'} /></Suspense> : null;
}
