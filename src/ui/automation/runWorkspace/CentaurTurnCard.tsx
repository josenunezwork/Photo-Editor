import { useId } from 'react';

export type CentaurTurnCardStateV1 =
  | 'centaur-turn-offered'
  | 'centaur-turn-open'
  | 'centaur-turn-recorded'
  | 'centaur-turn-no-change';

interface CentaurTurnStateCopyV1 {
  readonly title: string;
  readonly body: string;
  readonly intentLabel?: string;
  readonly warning?: string;
  readonly missingIntent?: string;
  readonly cancelNote?: string;
  readonly primaryAction?: string;
  readonly secondaryAction?: string;
  readonly continuation?: string;
}

/** Closed, local copy for ADR 0066's four review-card states. */
export const CENTAUR_TURN_COPY: Readonly<
  Record<CentaurTurnCardStateV1, Readonly<CentaurTurnStateCopyV1>>
> = Object.freeze({
  'centaur-turn-offered': Object.freeze({
    title: 'Manual Step Needed',
    body:
      'Agent Run reached a step it cannot perform. You can make that change in the editor and then continue this run.',
    intentLabel: 'Agent’s Request',
    warning:
      'Starting a manual step ends this run’s ability to undo itself. Rollback and step rewind will be unavailable for the rest of this run. Your change and the run’s changes will stay in History, where you can undo them one at a time.',
    missingIntent:
      'The agent did not provide a usable request. End this run instead of guessing what to change.',
    primaryAction: 'Start Manual Edit',
    secondaryAction: 'End the Run',
  }),
  'centaur-turn-open': Object.freeze({
    title: 'Manual Edit in Progress',
    body:
      'The run is paused. Keep this document open, make the change in the editor, then return here and choose Done.',
    warning:
      'Rollback and step rewind are no longer available for this run. Changes already made remain in History.',
    cancelNote:
      'Cancel closes this manual step; it does not undo changes already made.',
    primaryAction: 'Done',
    secondaryAction: 'Cancel Manual Step',
  }),
  'centaur-turn-recorded': Object.freeze({
    title: 'Manual Step Recorded',
    body:
      'This run recorded only that the document changed; it did not record what you changed. Rollback and step rewind are no longer available, but every change remains in History.',
    continuation:
      'Prepare a fresh exact preview, review it, and approve the next turn to continue.',
  }),
  'centaur-turn-no-change': Object.freeze({
    title: 'No Manual Change Detected',
    body: 'The document did not change, so no human step was recorded.',
    continuation:
      'Prepare a fresh exact preview, review it, and approve the next turn to continue.',
  }),
});

export type CentaurTurnCardPropsV1 =
  | Readonly<{
      state: 'centaur-turn-offered';
      intent: string | null;
      onStartManualEdit: () => void;
      onEndRun: () => void;
    }>
  | Readonly<{
      state: 'centaur-turn-open';
      onDone: () => void;
      onCancel: () => void;
    }>
  | Readonly<{
      state: 'centaur-turn-recorded' | 'centaur-turn-no-change';
    }>;

/**
 * Presentation-only ADR 0066 handoff. It has no run, document, consent,
 * journal, or execution authority; every transition remains an explicit
 * callback owned by a future workspace integration.
 */
export function CentaurTurnCard(props: CentaurTurnCardPropsV1) {
  const titleId = useId();
  const warningId = useId();
  const copy = CENTAUR_TURN_COPY[props.state];
  const outcome =
    props.state === 'centaur-turn-recorded' ||
    props.state === 'centaur-turn-no-change';
  const hasActionableIntent =
    props.state !== 'centaur-turn-offered' ||
    (props.intent !== null && props.intent.trim().length > 0);
  const surfaceClass =
    props.state === 'centaur-turn-recorded'
      ? 'border-success bg-success-surface'
      : props.state === 'centaur-turn-no-change'
        ? 'border-warn-border bg-warn-surface'
        : 'border-accent bg-panel-raised';

  return (
    <section
      aria-labelledby={titleId}
      className={`rounded border p-3 ${surfaceClass}`}
      role={outcome ? 'status' : undefined}
    >
      <h3 className="text-[13px] font-medium text-primary" id={titleId}>
        {copy.title}
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">{copy.body}</p>

      {props.state === 'centaur-turn-offered' && hasActionableIntent ? (
        <div className="mt-3 rounded border border-border bg-panel p-2">
          <p className="text-[11px] font-medium text-secondary">
            {copy.intentLabel}
          </p>
          <p className="mt-1 break-words text-[12px] leading-5 text-primary">
            “{props.intent}”
          </p>
        </div>
      ) : null}

      {props.state === 'centaur-turn-offered' && !hasActionableIntent ? (
        <p className="mt-3 rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {copy.missingIntent}
        </p>
      ) : null}

      {copy.warning ? (
        <p
          className="mt-3 rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary"
          id={warningId}
        >
          {copy.warning}
        </p>
      ) : null}

      {copy.cancelNote ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary">
          {copy.cancelNote}
        </p>
      ) : null}

      {copy.continuation ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary">
          {copy.continuation}
        </p>
      ) : null}

      {props.state === 'centaur-turn-offered' ? (
        <div className="mt-3 grid gap-2">
          {hasActionableIntent ? (
            <button
              aria-describedby={warningId}
              className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
              onClick={props.onStartManualEdit}
              type="button"
            >
              {copy.primaryAction}
            </button>
          ) : null}
          <button
            className="focus-ring min-h-11 rounded border border-border-control bg-panel px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
            onClick={props.onEndRun}
            type="button"
          >
            {copy.secondaryAction}
          </button>
        </div>
      ) : null}

      {props.state === 'centaur-turn-open' ? (
        <div className="mt-3 grid gap-2">
          <button
            className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
            onClick={props.onDone}
            type="button"
          >
            {copy.primaryAction}
          </button>
          <button
            className="focus-ring min-h-11 rounded border border-border-control bg-panel px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
            onClick={props.onCancel}
            type="button"
          >
            {copy.secondaryAction}
          </button>
        </div>
      ) : null}
    </section>
  );
}
