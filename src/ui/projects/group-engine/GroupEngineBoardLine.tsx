import type { ReactElement } from 'react';
import { openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import { openHubProjectAskEntry } from '@/lib/shell/askEntryRouting';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { AskMark } from '@/ui/primitives/AskMark';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import { useGroupEngineBoard, type GroupEngineBoardPublication } from './groupEngineBoard';
import { GROUP_ENGINE_BOARD_COPY as COPY, groupEngineSendDate } from './groupEngineBoardCopy';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

export interface GroupEngineBoardLineProps {
  readonly projectId: string;
  readonly jobId: string;
  readonly onOpenAsk?: () => boolean;
  /** What the record says was last sent for this run; drawn only when no group run is live. */
  readonly lastSend?: { readonly count: number; readonly at: number; readonly spentMicros: number | null } | null;
}

function liveSentence(live: GroupEngineBoardPublication, leftToKeep: number, kept: number, notKept: number): string {
  switch (live.phase) {
    case 'offered': return COPY.waiting(live.count);
    case 'first-sending': return COPY.firstWorking(live.count, live.sent);
    case 'rest-sending': return COPY.restWorking(live.sent, live.count, live.cameBack);
    case 'first-shown': return COPY.firstBack(live.count);
    case 'done': return COPY.made(leftToKeep, kept, notKept);
    case 'stopped': return COPY.stopped(live.cameBack, live.count);
  }
}

/**
 * Open Ask the way the hub's Ask chip does while the hub shows this project's page: seated beside it. Plain
 * `openAgentWorkspace` there changes nothing on screen (an Ask already open in the editor stays un-seated behind the
 * hub), so the line's Open Ask did nothing.
 */
function openAskForProject(projectId: string): boolean {
  const library = useLibraryStore.getState();
  if (useEditorStore.getState().hubOpen && library.hubSection === 'projects' && library.hubProjectId === projectId) {
    return openHubProjectAskEntry(__AGENT_RUNS__, projectId);
  }
  return openAgentWorkspace();
}

/**
 * The project page's one line about a group sent to the image engine, under the run's "need you" row. It points:
 * its buttons open Ask, or the first result that is already back, and stop a run that is sending. The approval and
 * every send stay on the card in Ask, so there is one place that can start a send.
 */
export function GroupEngineBoardLine({ projectId, jobId, onOpenAsk, lastSend }: GroupEngineBoardLineProps): ReactElement | null {
  const live = useGroupEngineBoard(projectId, jobId);
  if (live === null && !lastSend) return null;
  const openAsk = onOpenAsk ?? (() => openAskForProject(projectId));
  const kept = live?.kept ?? 0;
  const leftToKeep = live ? (live.leftToKeep ?? Math.max(0, live.cameBack - kept)) : 0;
  const notKept = live ? (live.notKept ?? Math.max(0, live.cameBack - kept - leftToKeep)) : 0;
  const doneFinished = live?.phase === 'done' && leftToKeep === 0;
  const openNext = live?.phase === 'done' && leftToKeep > 0 ? live.onOpenFirst : undefined;
  // The mark breathes only in the two phases where photos are with the image engine; waiting on the person, done,
  // stopped and the record of an earlier send keep the still mark.
  const working = live?.phase === 'first-sending' || live?.phase === 'rest-sending';
  return <div className="mo-reveal mt-1.5 flex min-w-0 flex-wrap items-center gap-2 px-0.5 text-[12px] leading-4" data-group-engine-board={live?.phase ?? 'last-send'}>
    <div className="numeric inline-flex min-w-0 items-center gap-1.5 text-secondary">
      {working ? <AskMark size={14} live={{ working: true }} /> : <AskMark size={14} />}
      <ProgressStatus as="span" className="min-w-0" phase={working ? live.phase : null} done={working ? live.cameBack : undefined} total={live?.count}
        text={live ? liveSentence(live, leftToKeep, kept, notKept) : lastSend ? COPY.lastSend(lastSend.count, groupEngineSendDate(lastSend.at), lastSend.spentMicros) : ''} />
    </div>
    {live === null || doneFinished ? null : openNext
      // The result opens in Ask, so Ask is opened first: it may be closed while its group is still published.
      ? <button type="button" className={GHOST} onClick={() => { openAsk(); openNext(); }}>{COPY.openNext}</button>
      : <button type="button" className={GHOST} onClick={() => { openAsk(); }}>{COPY.openAsk}</button>}
    {/* While photos are with the image engine the run is stopped from here too, so a Stop is in reach on this page. */}
    {working && live.onStop ? <button type="button" className={GHOST} onClick={() => {
      live.onStop?.(live.phase === 'first-sending' ? 'person' : 'not-right');
    }}>{live.phase === 'first-sending' ? COPY.stop : COPY.stopRest}</button> : null}
  </div>;
}
