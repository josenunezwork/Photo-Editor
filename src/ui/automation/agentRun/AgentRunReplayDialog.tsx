import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AGENT_RUN_REPLAY_REFUSAL_COPY,
  agentRunReplayTurnBoundaryIndex,
  buildAgentRunReplayFilmV1,
  type AgentRunReplayFilmV1,
  type AgentRunReplayFrameV1,
  type AgentRunReplayOutcomeV1,
} from '@/lib/automation/agent/run/agentRunReplay';
import { humanizeAgentCode } from './agentProposalHumanization';
import { Dialog } from '@/ui/primitives/Dialog';
import { Slider } from '@/ui/primitives/Slider';

/**
 * Step-through viewer for one stored Agent Run.
 *
 * This is a thin renderer over the frozen film that `agentRunReplay.ts` builds:
 * every caption, phase marker, and revision delta is read from the film, never
 * recomputed here. The dialog reads stored local data only — it starts nothing,
 * re-executes nothing, approves nothing, and sends nothing anywhere. Receipts
 * carry no pixels, so this walks the run's events and numbers, not its images.
 */
export const AGENT_RUN_REPLAY_AUTO_ADVANCE_MS = 1_400;

/**
 * Settle delay before the live region announces a frame. Scrubbing produces a
 * burst of index changes; announcing each one would make the region unusable,
 * so only the frame the user lands on is spoken.
 */
export const AGENT_RUN_REPLAY_ANNOUNCE_MS = 400;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface AgentRunReplayDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The stored receipt, treated as opaque data and revalidated by the builder. */
  readonly receipt: unknown;
  /** Optional stored telemetry summary; an invalid one makes the film unreadable. */
  readonly telemetry?: unknown;
  /**
   * Overrides the live `prefers-reduced-motion` query. Supplied by tests and by
   * callers that already track the preference; omitted in normal use.
   */
  readonly reducedMotion?: boolean;
  /** Auto-advance cadence in milliseconds. Injectable for deterministic tests. */
  readonly autoAdvanceMs?: number;
  /** Live-region settle delay in milliseconds. Injectable for deterministic tests. */
  readonly announceDelayMs?: number;
}

/** Outcome badge tones, mirroring the history panel's existing color coding. */
const OUTCOME_BADGE_CLASSES: Readonly<Record<AgentRunReplayOutcomeV1, string>> =
  Object.freeze({
    ok: 'border-border bg-panel text-secondary',
    rejected: 'border-warn-border bg-warn-surface text-primary',
    failed: 'border-danger bg-danger-surface text-primary',
    skipped: 'border-border bg-input text-muted',
  });

/**
 * Keys are ignored while focus sits in a text entry, and while it sits on the
 * position slider — Radix already owns arrow/Home/End/Page semantics there, so
 * handling them again would double-step the film.
 */
export function agentRunReplayIgnoresKeyTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || Boolean(target.closest?.('[role="slider"]'));
}

/**
 * Local, enum-free announcement text for the settled frame.
 *
 * "This step changed the image" is the one fact a person opens the replay to
 * find, so it rides in the words rather than only in the filmstrip's mark.
 */
export function agentRunReplayFrameAnnouncement(
  frame: AgentRunReplayFrameV1,
  frameCount: number,
): string {
  const mutation = frame.consumesMutationAuthority ? ' Changed the image.' : '';
  return `Step ${frame.index + 1} of ${frameCount}. Turn ${frame.turn}. ${frame.headline}.${mutation}`;
}

/**
 * The filmstrip's mutation glyph. A second, non-hue channel for the same fact
 * the fill colour carries, so the mark survives a colour deficiency, a forced
 * palette, and the accent fill that overrides it on the current frame.
 */
export const AGENT_RUN_REPLAY_MUTATION_GLYPH = '◆';

/** The plain-step glyph. Present so every mark has the same optical weight. */
export const AGENT_RUN_REPLAY_STEP_GLYPH = '·';

/** Signed revision delta as display text; `0` reads as "unchanged". */
export function agentRunReplayRevisionDeltaText(frame: AgentRunReplayFrameV1): string {
  if (frame.revisionDelta === 0) return 'Revision unchanged';
  const sign = frame.revisionDelta > 0 ? '+' : '';
  return `Revision ${frame.revisionBefore} → ${frame.revisionAfter} (${sign}${frame.revisionDelta})`;
}

function readReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

export function AgentRunReplayDialog({
  open,
  onOpenChange,
  receipt,
  telemetry,
  reducedMotion,
  autoAdvanceMs = AGENT_RUN_REPLAY_AUTO_ADVANCE_MS,
  announceDelayMs = AGENT_RUN_REPLAY_ANNOUNCE_MS,
}: AgentRunReplayDialogProps) {
  const result = useMemo(
    () =>
      telemetry === undefined
        ? buildAgentRunReplayFilmV1(receipt)
        : buildAgentRunReplayFilmV1(receipt, telemetry),
    [receipt, telemetry],
  );
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [systemReducedMotion, setSystemReducedMotion] = useState(readReducedMotion);
  const regionRef = useRef<HTMLDivElement>(null);
  const filmstripRef = useRef<HTMLOListElement>(null);
  const filmstripMarksRef = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setSystemReducedMotion(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const prefersReducedMotion = reducedMotion ?? systemReducedMotion;
  const film: AgentRunReplayFilmV1 | null = result.status === 'film' ? result : null;
  const frameCount = film?.frames.length ?? 0;
  const lastIndex = Math.max(frameCount - 1, 0);
  const current = film?.frames[Math.min(index, lastIndex)] ?? null;
  // Auto-advance is withheld entirely under reduced motion — not slowed down.
  const autoAdvanceAvailable = !prefersReducedMotion && frameCount > 1;

  // A closed dialog is a fresh viewing next time it opens.
  useEffect(() => {
    if (!open) {
      setIndex(0);
      setPlaying(false);
      setAnnouncement('');
    }
  }, [open]);

  useEffect(() => {
    if (!autoAdvanceAvailable) setPlaying(false);
  }, [autoAdvanceAvailable]);

  useEffect(() => {
    if (!open || !playing || !autoAdvanceAvailable) return;
    const timer = window.setInterval(() => {
      setIndex((value) => {
        if (value >= lastIndex) return lastIndex;
        return value + 1;
      });
    }, autoAdvanceMs);
    return () => window.clearInterval(timer);
  }, [open, playing, autoAdvanceAvailable, autoAdvanceMs, lastIndex]);

  // Stop at the last frame rather than looping.
  useEffect(() => {
    if (playing && index >= lastIndex) setPlaying(false);
  }, [playing, index, lastIndex]);

  useEffect(() => {
    if (!open || !current) return;
    const timer = window.setTimeout(() => {
      setAnnouncement(agentRunReplayFrameAnnouncement(current, frameCount));
    }, announceDelayMs);
    return () => window.clearTimeout(timer);
  }, [open, current, frameCount, announceDelayMs]);

  const moveTo = useCallback(
    (next: number) => {
      setIndex(Math.min(Math.max(next, 0), lastIndex));
    },
    [lastIndex],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!film || frameCount === 0) return;
      if (agentRunReplayIgnoresKeyTarget(event.target)) return;
      const fromFilmstrip =
        event.target instanceof Node &&
        filmstripRef.current?.contains(event.target);
      const step = (next: number) => {
        event.preventDefault();
        setPlaying(false);
        const selected = Math.min(Math.max(next, 0), lastIndex);
        moveTo(selected);
        if (fromFilmstrip) filmstripMarksRef.current[selected]?.focus();
      };
      if (event.key === 'ArrowLeft') return step(index - 1);
      if (event.key === 'ArrowRight') return step(index + 1);
      if (event.key === 'Home') return step(0);
      if (event.key === 'End') return step(lastIndex);
      if (event.key === 'PageUp')
        return step(agentRunReplayTurnBoundaryIndex(film, index, -1));
      if (event.key === 'PageDown')
        return step(agentRunReplayTurnBoundaryIndex(film, index, 1));
    },
    [film, frameCount, index, lastIndex, moveTo],
  );

  return (
    <Dialog
      description="Walk this stored run one step at a time. Receipts keep no pixels, so this replays what the run did and measured — not how the image looked."
      onOpenChange={onOpenChange}
      open={open}
      initialFocusRef={regionRef}
      surfaceWidthClass="w-[min(560px,calc(100vw-24px))]"
      title="Replay Stored Run"
    >
      <div
        aria-label="Run replay steps"
        className="focus:outline-none"
        data-agent-run-replay
        onKeyDown={handleKeyDown}
        ref={regionRef}
        role="group"
        tabIndex={-1}
      >
        {result.status === 'unreadable' ? (
          <p
            className="rounded border border-border bg-input p-3 text-[12px] text-secondary"
            data-replay-refusal={result.reason}
            role="status"
          >
            {AGENT_RUN_REPLAY_REFUSAL_COPY[result.reason]} Nothing about the
            stored run or your documents was changed.
          </p>
        ) : null}

        {film && frameCount === 0 ? (
          <p
            className="rounded border border-dashed border-border p-3 text-[12px] text-secondary"
            role="status"
          >
            This run recorded no journal entries, so there is nothing to step
            through.
          </p>
        ) : null}

        {film && current ? (
          <>
            <p className="numeric text-[11px] text-muted">
              Step {current.index + 1} of {frameCount} · turn {current.turn} of{' '}
              {film.summary.turnsCovered} · {film.summary.provenMutations} proven{' '}
              {film.summary.provenMutations === 1 ? 'edit' : 'edits'} ·{' '}
              {film.summary.terminalStageLabel}:{' '}
              {humanizeAgentCode(film.summary.terminalStatus)}
            </p>

            <div
              className={
                'mt-2 rounded border px-3 py-2 text-[11px] ' +
                OUTCOME_BADGE_CLASSES[current.outcome]
              }
              data-replay-outcome={current.outcome}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium text-primary">{current.headline}</span>
                <span className="shrink-0">{current.outcomeLabel}</span>
              </span>
              <span className="mt-1 block text-[12px]">{current.detail}</span>
              <span className="numeric mt-1 block">
                {current.kindLabel} · {current.toolLabel} ·{' '}
                {agentRunReplayRevisionDeltaText(current)}
              </span>
            </div>

            {current.inspection ? (
              <div className="mt-2 rounded border border-border bg-input p-3 text-[11px] text-secondary">
                <p className="text-muted">
                  Numeric inspection · {current.inspection.scopeLabel} ·{' '}
                  {current.inspection.sampleCount} samples · revision{' '}
                  {current.inspection.documentRevision}
                </p>
                <ul className="mt-2 space-y-1">
                  {current.inspection.metrics.map((metric) => (
                    <li className="flex justify-between gap-2" key={metric.label}>
                      <span className="break-words">{metric.label}</span>
                      <span className="shrink-0 tabular-nums text-primary">
                        {metric.value}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="mt-3">
              <Slider
                ariaLabel="Replay position"
                label="Replay position"
                max={lastIndex}
                min={0}
                onChange={(value) => {
                  setPlaying(false);
                  moveTo(Math.round(value));
                }}
                step={1}
                value={Math.min(index, lastIndex)}
                valueText={`Step ${current.index + 1} of ${frameCount}`}
              />
            </div>

            {/*
              Every mark is 24x24 with 4px between it and its neighbour: WCAG
              2.2 SC 2.5.8 wants 24x24 CSS px, and the strip used to be 24x12
              at 2px apart. Frames wrap rather than shrink, so the floor holds
              at any run length.
            */}
            <ol
              aria-label="Run replay filmstrip"
              className="mt-2 flex flex-wrap gap-1"
              ref={filmstripRef}
            >
              {film.frames.map((frame) => (
                <li key={frame.index}>
                  <button
                    aria-current={frame.index === current.index ? 'true' : undefined}
                    // Colour alone cannot carry the strip's mutation mark: the
                    // accessible label states the same fact in words.
                    aria-label={`Step ${frame.index + 1} of ${frameCount}: ${frame.headline}${
                      frame.consumesMutationAuthority
                        ? ' — consumed mutation authority'
                        : ''
                    }`}
                    className={
                      'focus-ring flex h-6 w-6 items-center justify-center rounded-sm border text-[11px] leading-none ' +
                      (frame.index === current.index
                        ? 'border-accent bg-accent-surface text-primary'
                        : frame.consumesMutationAuthority
                          ? 'border-warn bg-warn-surface text-warn'
                          : 'border-border bg-input text-muted')
                    }
                    data-replay-mark={frame.consumesMutationAuthority ? 'mutation' : 'step'}
                    onClick={() => {
                      setPlaying(false);
                      moveTo(frame.index);
                    }}
                    ref={(node) => {
                      filmstripMarksRef.current[frame.index] = node;
                    }}
                    tabIndex={frame.index === current.index ? 0 : -1}
                    type="button"
                  >
                    {/*
                      Decorative: the button's accessible name already carries
                      the step number and the mutation fact, so the glyph must
                      not be read a second time.
                    */}
                    <span aria-hidden="true">
                      {frame.consumesMutationAuthority
                        ? AGENT_RUN_REPLAY_MUTATION_GLYPH
                        : AGENT_RUN_REPLAY_STEP_GLYPH}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {film.summary.mutationIndices.length > 0 ? (
              <p className="numeric mt-1 text-[11px] text-secondary">
                <span aria-hidden="true" className="text-warn">
                  {AGENT_RUN_REPLAY_MUTATION_GLYPH}
                </span>{' '}
                marks a step that changed the image ·{' '}
                {film.summary.mutationIndices.length}{' '}
                {film.summary.mutationIndices.length === 1 ? 'step' : 'steps'}{' '}
                consumed mutation authority.
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={index <= 0}
                onClick={() => {
                  setPlaying(false);
                  moveTo(index - 1);
                }}
                type="button"
              >
                Previous Step
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={index >= lastIndex}
                onClick={() => {
                  setPlaying(false);
                  moveTo(index + 1);
                }}
                type="button"
              >
                Next Step
              </button>
              {autoAdvanceAvailable ? (
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                  disabled={!playing && index >= lastIndex}
                  onClick={() => setPlaying((value) => !value)}
                  type="button"
                >
                  {playing ? 'Pause Replay' : 'Play Replay'}
                </button>
              ) : null}
            </div>

            <p className="mt-3 text-[11px] text-muted">
              ← and → step one frame, Home and End jump to the ends, and Page Up
              and Page Down jump between turns.
              {prefersReducedMotion
                ? ' Automatic playback is off because this device requests reduced motion.'
                : ''}
            </p>

            {film.summary.telemetry ? (
              <p className="numeric mt-2 text-[11px] text-muted">
                Whole run: {film.summary.telemetry.elapsedMs} ms elapsed ·{' '}
                {film.summary.telemetry.providerRequestCount} provider{' '}
                {film.summary.telemetry.providerRequestCount === 1
                  ? 'request'
                  : 'requests'}{' '}
                · {film.summary.telemetry.maxLatencyMs} ms slowest request
              </p>
            ) : null}

            {film.summary.unattachedInspectionCount > 0 ? (
              <p className="mt-2 text-[11px] text-muted">
                {film.summary.unattachedInspectionCount} numeric{' '}
                {film.summary.unattachedInspectionCount === 1
                  ? 'inspection'
                  : 'inspections'}{' '}
                could not be matched to a single step and {' '}
                {film.summary.unattachedInspectionCount === 1 ? 'is' : 'are'} not
                shown against one.
              </p>
            ) : null}
          </>
        ) : null}

        <p aria-live="polite" className="sr-only" data-replay-announcement>
          {announcement}
        </p>
      </div>
    </Dialog>
  );
}
