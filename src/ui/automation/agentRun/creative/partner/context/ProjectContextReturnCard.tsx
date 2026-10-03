import { useId, type ReactNode } from 'react';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY as COPY } from './contextCopy';

export interface ProjectContextReturnCardProps {
  readonly projectName: string;
  readonly objective: string | null;
  readonly manifest: ProjectContextManifestV1 | null;
  /** Only deliberately saved context belongs here; never reconstructed chat. */
  readonly savedContext: ReactNode;
  readonly availability: CreativeAssignmentActionAvailabilityV1;
  readonly activeAssignment: boolean;
  readonly onPreview: (manifest: ProjectContextManifestV1) => void;
  readonly onEditContext: () => void;
  readonly onStartFresh: () => void;
  readonly onReturnToActive: () => void;
  readonly onQueue?: (manifest: ProjectContextManifestV1) => void;
  readonly onPreparePreview?: () => void;
  readonly canPreparePreview?: boolean;
  readonly onQueueProject?: () => void;
  readonly navigationAvailable?: boolean;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  readonly readStatus?: string;
  readonly actionStatus?: string | null;
  readonly handoffAvailable?: boolean;
}

/** Opening/rendering is inert; the host alone owns queue, source capture and preview. */
export function ProjectContextReturnCard({ projectName, objective, manifest, savedContext, availability, activeAssignment,
  onPreview, onEditContext, onStartFresh, onReturnToActive, onQueue, onPreparePreview, canPreparePreview = false, onQueueProject, navigationAvailable = true,
  onRefresh, refreshing = false, readStatus, actionStatus, handoffAvailable = true }: ProjectContextReturnCardProps) {
  const statusId = useId();
  const descriptionId = readStatus || actionStatus ? statusId : undefined;
  const canPreview = navigationAvailable && availability.enabled && manifest !== null && !activeAssignment;
  return <section aria-label={COPY.returnTitle} className="space-y-3 rounded border border-border bg-panel p-3" data-testid="project-context-return">
    <div><h2 className="text-[13px] font-medium text-primary">{COPY.returnTitle}</h2><p className="text-[12px] text-secondary">{projectName}</p></div>
    {objective && <p className="whitespace-pre-wrap break-words text-[12px] text-primary">{objective}</p>}
    {savedContext}
    {(readStatus || actionStatus) && <div id={statusId} role="status" aria-live="polite" className="space-y-1 text-[12px] text-secondary">
      {readStatus && <p>{readStatus}</p>}{actionStatus && <p>{actionStatus}</p>}
    </div>}
    <p className="text-[12px] text-secondary">{activeAssignment ? COPY.returnBusy : COPY.returnMeaning}</p>
    {!readStatus && !availability.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p>}
    {!readStatus && manifest === null && !canPreparePreview && <p className="text-[12px] text-secondary">{COPY.unavailable}</p>}
    {onRefresh && <button type="button" className={ASK_CONTROL_CLASS} disabled={refreshing}
      aria-describedby={descriptionId} onClick={onRefresh}>{COPY.refresh}</button>}
    <div className="flex flex-wrap gap-2">
      {activeAssignment ? <>
        <button type="button" className={ASK_PRIMARY_CLASS} disabled={!navigationAvailable} onClick={onReturnToActive}>{COPY.returnActive}</button>
        {onQueue && <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={descriptionId} disabled={!navigationAvailable || !availability.enabled || !manifest}
          onClick={() => { if (availability.enabled && manifest) onQueue(manifest); }}>{COPY.queue}</button>}
        {!onQueue && onQueueProject && <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={descriptionId} disabled={!navigationAvailable || !availability.enabled}
          onClick={() => { if (availability.enabled) onQueueProject(); }}>{COPY.queue}</button>}
      </> : <>
        <button type="button" className={ASK_PRIMARY_CLASS} aria-describedby={descriptionId} disabled={!navigationAvailable || (!canPreview && !(availability.enabled && canPreparePreview && onPreparePreview))}
          onClick={() => { if (canPreview && manifest) onPreview(manifest); else if (availability.enabled && canPreparePreview) onPreparePreview?.(); }}>{COPY.preview}</button>
        <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={descriptionId} disabled={!navigationAvailable || !handoffAvailable || (!availability.enabled && availability.reason === 'busy')} onClick={onStartFresh}>{COPY.fresh}</button>
      </>}
      <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={descriptionId} disabled={!navigationAvailable || !handoffAvailable} onClick={onEditContext}>{COPY.editBrief}</button>
    </div>
  </section>;
}
