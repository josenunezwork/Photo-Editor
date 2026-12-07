import { useState } from 'react';
import { Sparkles, X } from 'lucide-react';

import { PROJECT_METHODS_LAUNCH, requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { finishFirstRunHint, shouldShowFirstRunHint } from './hubFirstRun';

export interface HubFirstRunHintProps {
  projectId: string;
  photoCount: number;
}

/** One calm line above a first project: the next step, once. See `hubFirstRun.ts` for when it shows. */
export function HubFirstRunHint({ projectId, photoCount }: HubFirstRunHintProps) {
  const [closed, setClosed] = useState(false);
  if (closed || !shouldShowFirstRunHint(photoCount)) return null;
  const finish = () => {
    finishFirstRunHint();
    setClosed(true);
  };
  return (
    <div className="mx-4 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-border bg-panel-raised px-3 py-2 text-[12px]"
      data-hub-first-run-hint="true" role="note">
      <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-primary">{FIRST_RUN_COPY.nextStep}</span>{' '}
        <span className="text-secondary">{FIRST_RUN_COPY.nextStepDetail}</span>
      </p>
      <button className="focus-ring inline-flex h-7 items-center rounded bg-[var(--control-fill)] px-3 text-[12px] font-medium text-primary transition-colors hover:bg-[var(--control-hover)] [@media(pointer:coarse)]:h-11"
        onClick={() => { finish(); requestProjectMethods(projectId); }} type="button">
        {PROJECT_METHODS_LAUNCH}
      </button>
      <button aria-label={FIRST_RUN_COPY.dismiss} className="focus-ring grid h-7 w-7 place-items-center rounded text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        onClick={finish} title={FIRST_RUN_COPY.dismiss} type="button">
        <X aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
