import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Suspense, useEffect, useState } from 'react';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { GENERAL_IMAGE_INSPECTOR_COPY as COPY } from './generalImageInspectorCopy';

const InspectorDialog = retryableSurface(async () => ({ default: (await import('./GeneralImageInspectorDialog')).GeneralImageInspectorDialog }), 'Candidate Inspector', 'inline');

export interface GeneralImageCandidateInspectorProps {
  readonly taskId: string | null;
  readonly intentRevision: number;
  readonly source: GeneralImagePixels;
  readonly candidate: GeneralImagePixels;
  readonly candidateId: string;
  readonly candidateLabel: string;
}

/** Inspection is bound to the exact retained pair; changed selection closes before rendering replacement pixels. */
export function GeneralImageCandidateInspector(props: Readonly<GeneralImageCandidateInspectorProps>) {
  const { taskId, intentRevision, source, candidate, candidateId } = props;
  const [opened, setOpened] = useState<GeneralImageCandidateInspectorProps | null>(null);
  const current = opened !== null && opened.taskId === taskId && opened.intentRevision === intentRevision
    && opened.source === source && opened.candidate === candidate && opened.candidateId === candidateId;
  useEffect(() => { setOpened(null); }, [taskId, intentRevision, source, candidate, candidateId]);
  return <>
    <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} aria-haspopup="dialog" onClick={event => {
      rememberDialogOpener(event.currentTarget);
      setOpened(props);
    }}>{COPY.open}</button>
    {current ? <Suspense fallback={<p role="status" className="wait-quiet text-[12px] text-secondary">{COPY.loading}</p>}>
      <InspectorDialog {...props} onClose={() => setOpened(null)} />
    </Suspense> : null}
  </>;
}
