import {
  AGENT_TURN_STREAM_STAGES,
  type AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import { AgentSaysLiveStream } from '@/ui/automation/agentRun/workspace/AgentSaysLiveStream';
import { AgentRunWaitEstimate } from './AgentRunStreamPresentation';
import {
  localPlannerRefusalExplanation,
  statusMessage,
  streamStageMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import type { AgentRunWaitEstimateV1 } from './runWaitEstimate';
import type { AgentRunStage, TimelineOutcome } from '@/ui/automation/agentRun/workspace/types';

/**
 * What the run is doing, as a person reads it. This is a presentation grouping
 * over the existing stage union and nothing more: it gates no control, grants
 * nothing, and never disagrees with `stage`, which stays on the panel as
 * `data-agent-run-stage` exactly as before.
 *
 * The distinction that matters on this surface is `working` versus `waiting`.
 * A run that is thinking looks like a run that has stalled unless the surface
 * says which one it is, and a run that is blocked on the operator is a bug in
 * the operator's attention, not in the agent.
 */
export type AgentRunActivityV1 =
  | 'idle'
  | 'working'
  | 'waiting'
  | 'settled'
  | 'failed';

const STAGE_ACTIVITY: Readonly<Record<AgentRunStage, AgentRunActivityV1>> =
  Object.freeze({
    idle: 'idle',
    'preparing-preview': 'working',
    'awaiting-consent': 'waiting',
    requesting: 'working',
    executing: 'working',
    paused: 'waiting',
    finished: 'settled',
    stopped: 'settled',
  });

/**
 * One short state word per stage. Colour never carries the state on its own —
 * this label is always rendered, and it is what survives
 * `prefers-reduced-motion`, forced colours, and a monochrome display.
 */
const STAGE_LABEL: Readonly<Record<AgentRunStage, string>> = Object.freeze({
  idle: 'Idle',
  'preparing-preview': 'Working',
  'awaiting-consent': 'Waiting for you',
  requesting: 'Working',
  executing: 'Working',
  paused: 'Waiting for you',
  finished: 'Finished',
  stopped: 'Stopped',
});

const FAILED_LABEL = 'Failed';

/**
 * One treatment per activity, from the shared token set.
 *
 * `waiting` is the only accent border on this surface: an accent edge means
 * "this is blocked on you". `working` deliberately gets no accent border, so a
 * run in flight never competes for attention with a run that needs an answer.
 */
const ACTIVITY_FRAME: Readonly<Record<AgentRunActivityV1, string>> =
  Object.freeze({
    idle: 'border-border bg-panel',
    working: 'border-border bg-panel',
    waiting: 'border-accent bg-accent-surface',
    settled: 'border-border bg-panel',
    failed: 'border-border border-l-2 border-l-danger bg-panel',
  });

const ACTIVITY_LABEL_CLASS: Readonly<Record<AgentRunActivityV1, string>> =
  Object.freeze({
    idle: 'text-muted',
    working: 'text-secondary',
    waiting: 'text-accent-hover',
    settled: 'text-secondary',
    // The frame already carries the danger left border and the dot is
    // `bg-danger`; --danger is under the 4.5:1 text floor, so the word is not.
    failed: 'text-primary',
  });

/**
 * The surface's single in-flight indicator, and the only looping animation on
 * it. It animates `transform` alone; the global stylesheet stops looping
 * animations under `prefers-reduced-motion: reduce`, which leaves a static ring
 * beside the "Working" label — an indeterminate state reduced to a static
 * label, which is what the state actually is.
 *
 * It is deliberately indeterminate. A turn's wall-clock is unbounded, so any
 * percentage here would be invented; the honest quantities live next door in
 * the budget HUD (spend) and the elapsed meter (time).
 */
function ActivityIndicator({
  activity,
}: {
  readonly activity: AgentRunActivityV1;
}) {
  if (activity === 'working')
    return (
      <span
        aria-hidden="true"
        className="mt-0.5 h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-border border-t-accent"
        data-agent-run-inflight="true"
      />
    );
  const fill =
    activity === 'failed'
      ? 'bg-danger'
      : activity === 'waiting'
        ? 'bg-accent'
        : 'bg-border';
  return (
    <span
      aria-hidden="true"
      className={'mt-1 h-2 w-2 shrink-0 rounded-full ' + fill}
    />
  );
}

/**
 * The four ordered stages of one bounded turn, drawn as ticks.
 *
 * This is the one honest progress bar this surface can draw: the stream stage
 * union is closed and ordered on the wire, so "third of four" is a fact rather
 * than an estimate. It is decorative to assistive technology because the stage
 * sentence directly above already says the same thing in words.
 */
function StreamStageTicks({
  streamStage,
}: {
  readonly streamStage: AgentTurnStreamStageV1;
}) {
  const reached = AGENT_TURN_STREAM_STAGES.indexOf(streamStage);
  return (
    <div aria-hidden="true" className="mt-2 flex items-center gap-1">
      {AGENT_TURN_STREAM_STAGES.map((stage, index) => (
        <span
          className={
            'h-1 flex-1 rounded-full ' +
            (index < reached
              ? 'bg-accent-muted'
              : index === reached
                ? 'bg-accent'
                : 'bg-border')
          }
          key={stage}
        />
      ))}
    </div>
  );
}

type AgentRunStatusPanelProps = Readonly<{
  latestOutcome: TimelineOutcome | undefined;
  runSource: AgentRunSourceV1;
  spatialGoal: boolean;
  stage: AgentRunStage;
  statusCode: string;
  streamStage: AgentTurnStreamStageV1 | null;
  subscribeAgentSaysLive: (listener: (text: string | null) => void) => () => void;
  /**
   * AX12: the measured wait estimate for the request in flight, or null.
   * Rendered only inside the `streaming` branch — a figure about the current
   * request has no meaning anywhere else — and it never touches the
   * indeterminate ring, which stays indeterminate on purpose (see
   * `ActivityIndicator` above).
   */
  waitEstimate: AgentRunWaitEstimateV1 | null;
}>;

/** Live Agent Run state, excluding Local Region Review's separate local workflow. */
export function AgentRunStatusPanel({
  latestOutcome,
  runSource,
  spatialGoal,
  stage,
  statusCode,
  streamStage,
  subscribeAgentSaysLive,
  waitEstimate,
}: AgentRunStatusPanelProps) {
  if (
    spatialGoal ||
    (stage === 'idle' &&
      (statusCode === 'checking-companion' ||
        statusCode === 'companion-incompatible' ||
        statusCode === 'companion-unavailable' ||
        statusCode === 'companion-ready' ||
        localPlannerRefusalExplanation(statusCode) !== null))
  )
    return null;

  const streaming = streamStage !== null && stage === 'requesting';
  const stageActivity = STAGE_ACTIVITY[stage];
  // An active step or newly available review describes the current state;
  // the previous step's failure remains in the receipt timeline.
  const reviewReady = stage === 'paused' &&
    (statusCode === 'proposal-review-ready' || statusCode === 'plan-review-ready');
  const failed = latestOutcome === 'failed' && stageActivity !== 'working' && !reviewReady;
  const activity: AgentRunActivityV1 = failed ? 'failed' : stageActivity;
  const label = failed ? FAILED_LABEL : STAGE_LABEL[stage];

  return (
    <>
      <div
        {...(latestOutcome === 'failed' && !reviewReady
          ? { role: 'alert' as const }
          : { 'aria-live': 'polite', role: 'status' as const })}
        className={
          'mt-3 flex items-start gap-2 rounded border p-3 text-secondary ' +
          ACTIVITY_FRAME[activity]
        }
        data-agent-run-activity={activity}
        data-agent-run-stage={stage}
        data-agent-run-status-code={statusCode}
        data-agent-run-stream-stage={streaming ? streamStage : undefined}
      >
        <ActivityIndicator activity={activity} />
        <div className="min-w-0 flex-1">
          <span
            className={
              'block text-[11px] font-medium uppercase tracking-wide ' +
              ACTIVITY_LABEL_CLASS[activity]
            }
          >
            {label}
          </span>
          <p className="mt-1 break-words text-[12px] leading-5">
            {streaming && streamStage
              ? streamStageMessage(streamStage, { runSource })
              : statusMessage(statusCode, { runSource })}
          </p>
          {streaming && streamStage ? (
            <>
              <StreamStageTicks streamStage={streamStage} />
              <AgentRunWaitEstimate estimate={waitEstimate} />
            </>
          ) : null}
        </div>
      </div>
      {stage === 'requesting' ? (
        <AgentSaysLiveStream subscribe={subscribeAgentSaysLive} />
      ) : null}
    </>
  );
}
