import { useRef, useState } from 'react';

import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

import {
  AGENT_RUN_COMPARISON_CAVEAT_COPY,
  AGENT_RUN_COMPARISON_REASON_COPY,
  AGENT_RUN_COMPARISON_REFUSAL_COPY,
  AGENT_RUN_COMPARISON_VERDICT_COPY,
  type AgentRunComparisonAxisRowV1,
  type AgentRunComparisonAxisUnit,
  type AgentRunComparisonInspectionV1,
  type AgentRunComparisonJournalRowKind,
  type AgentRunComparisonJournalV1,
  type AgentRunComparisonResultV1,
  type AgentRunComparisonVerdict,
} from '@/lib/automation/agent/run/agentRunComparison';
import { humanizeAgentCode } from './agentProposalHumanization';
// IMP30 R0-P4 — one copy of the run-duration formatter, shared with the history
// panel. The insights panel's `formatMs` is a different formatter on purpose;
// see the note in `runDurationFormat.ts`.
import { formatDurationMs } from '@/ui/automation/runWorkspace/run/runDurationFormat';
import { Dialog } from '@/ui/primitives/Dialog';

/**
 * A/B view of two stored Agent Runs.
 *
 * Every string rendered here is either local enum-driven copy from
 * `agentRunComparison.ts`, a validated status/tool code from a stored receipt,
 * or a bounded number. Nothing in this dialog starts a run, grants consent,
 * mutates a document, or leaves the device, and it never renders provider
 * narration. The comparison itself is computed by the pure module; this file is
 * a renderer over its frozen view-model.
 *
 * The dialog deliberately does **not** show either run's goal text. The caller
 * owns that decision, and the pure model never reads it.
 */

export interface AgentRunCompareDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The pure module's result, including its coded `not-comparable` refusals. */
  readonly result: AgentRunComparisonResultV1;
  /** Local column heading for the left run. */
  readonly leftTitle?: string;
  /** Local column heading for the right run. */
  readonly rightTitle?: string;
}

const DEFAULT_LEFT_TITLE = 'Earlier run';
const DEFAULT_RIGHT_TITLE = 'Later run';

/**
 * Verdict chip classes. Colour is a reinforcement; the label carries the meaning.
 *
 * IMP30 R0-P4 considered folding this into `runWorkspace/run/runHistoryTone.ts` and
 * deliberately did not: that module maps *one run's terminal status* to a tone,
 * while these keys are a *pairwise comparison direction* over two runs. There is
 * no key correspondence between the two enums, so sharing a map would be a
 * coincidence of colour rather than a shared meaning.
 *
 * IMP30 lane E fixes what R0-P4 recorded here: the two directional verdicts
 * used to carry an identical class string, so the chip's colour said "a
 * direction exists" without saying which. They are now separated by which EDGE
 * the accent sits on — left rule for the earlier run, right rule for the later
 * one — which mirrors the column the chip is pointing at. Side, not hue: the
 * two verdicts are not better and worse, they are two directions, and a
 * red/green pair would assert a valence the model never claims. The label still
 * carries the whole meaning on its own.
 */
const VERDICT_CLASSES: Readonly<Record<AgentRunComparisonVerdict, string>> =
  Object.freeze({
    // A full accent ring is reserved for "waiting on the operator", so the
    // accent appears here only as the directional edge.
    'left-better':
      'border-border border-l-4 border-l-accent bg-accent-muted text-primary',
    'right-better':
      'border-border border-r-4 border-r-accent bg-accent-muted text-primary',
    equal: 'border-border bg-input text-secondary',
    'not-comparable': 'border-border bg-input text-muted',
  });

/** Journal row copy. Enum-driven; one entry per closed row kind. */
const JOURNAL_ROW_COPY: Readonly<
  Record<AgentRunComparisonJournalRowKind, string>
> = Object.freeze({
  same: 'Same',
  changed: 'Changed',
  'only-left': 'Only in the earlier run',
  'only-right': 'Only in the later run',
});

const JOURNAL_ROW_CLASSES: Readonly<
  Record<AgentRunComparisonJournalRowKind, string>
> = Object.freeze({
  same: 'border-border bg-panel text-secondary',
  changed: 'border-accent bg-accent-muted text-primary',
  'only-left': 'border-border border-dashed bg-input text-secondary',
  'only-right': 'border-border border-dashed bg-input text-secondary',
});

const JOURNAL_REFUSAL_COPY = Object.freeze({
  'alignment-cell-cap-exceeded':
    'These journals are longer than this comparison aligns, so their steps are not paired.',
});

const INSPECTION_REFUSAL_COPY: Readonly<
  Record<
    Extract<AgentRunComparisonInspectionV1, { status: 'unavailable' }>['reason'],
    string
  >
> = Object.freeze({
  'no-whole-image-inspection':
    'At least one of these runs never took a whole-image reading, so there is no metric to compare.',
  'metric-key-cap-exceeded':
    'One of these readings carries more metrics than this comparison admits.',
  'no-shared-metrics':
    'These two readings have no metric key in common, so nothing is compared. One-sided metrics are skipped, never estimated.',
});

function formatAxisValue(
  unit: AgentRunComparisonAxisUnit,
  value: number | null,
  code: string | null,
): string {
  if (unit === 'status-code') return code === null ? '—' : humanizeAgentCode(code);
  if (value === null) return '—';
  return unit === 'milliseconds' ? formatDurationMs(value) : String(value);
}

function formatDelta(unit: AgentRunComparisonAxisUnit, delta: number | null): string {
  if (delta === null) return '—';
  if (delta === 0) return 'no change';
  const sign = delta > 0 ? '+' : '−';
  const magnitude = Math.abs(delta);
  return unit === 'milliseconds'
    ? `${sign}${formatDurationMs(magnitude)}`
    : `${sign}${magnitude}`;
}

function formatDeltaBps(delta: number): string {
  if (delta === 0) return 'no change';
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta)} bp`;
}

function VerdictBadge({ verdict }: { readonly verdict: AgentRunComparisonVerdict }) {
  return (
    <span
      className={
        'inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] ' +
        VERDICT_CLASSES[verdict]
      }
      data-verdict={verdict}
    >
      {AGENT_RUN_COMPARISON_VERDICT_COPY[verdict]}
    </span>
  );
}

/**
 * The scalar axis table. Rows use a roving tabindex so the whole table is one
 * tab stop and arrow keys move between measures.
 */
function AxesTable({
  axes,
  leftTitle,
  rightTitle,
}: {
  readonly axes: readonly AgentRunComparisonAxisRowV1[];
  readonly leftTitle: string;
  readonly rightTitle: string;
}) {
  const [activeRow, setActiveRow] = useState(0);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const focusRow = (index: number) => {
    const clamped = Math.min(Math.max(index, 0), axes.length - 1);
    setActiveRow(clamped);
    rowRefs.current[clamped]?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key === 'ArrowDown') focusRow(activeRow + 1);
    else if (event.key === 'ArrowUp') focusRow(activeRow - 1);
    else if (event.key === 'Home') focusRow(0);
    else if (event.key === 'End') focusRow(axes.length - 1);
    else return;
    event.preventDefault();
  };

  return (
    <div className="mt-2 overflow-x-auto rounded border border-border">
      <table className="w-full min-w-[34rem] border-collapse text-left text-[12px]">
        <caption className="sr-only">
          Run comparison by measure. Use the arrow keys to move between rows.
        </caption>
        <thead>
          <tr className="bg-panel-raised text-[11px] text-secondary">
            <th className="sticky left-0 z-10 bg-panel-raised px-2 py-2" scope="col">
              Measure
            </th>
            <th className="px-2 py-2" scope="col">
              {leftTitle}
            </th>
            <th className="px-2 py-2" scope="col">
              {rightTitle}
            </th>
            <th className="px-2 py-2" scope="col">
              Difference
            </th>
            <th className="px-2 py-2" scope="col">
              Verdict
            </th>
          </tr>
        </thead>
        <tbody onKeyDown={onKeyDown}>
          {axes.map((row, index) => (
            <tr
              className="focus-ring border-t border-border align-top"
              data-axis={row.axis}
              data-verdict={row.verdict}
              key={row.axis}
              onFocus={() => setActiveRow(index)}
              ref={(node) => {
                rowRefs.current[index] = node;
              }}
              tabIndex={index === activeRow ? 0 : -1}
            >
              <th
                className="sticky left-0 z-10 bg-panel px-2 py-2 font-medium text-primary"
                scope="row"
              >
                {row.label}
                <span className="mt-1 block max-w-[16rem] text-[11px] font-normal text-muted">
                  {row.meaning}
                </span>
              </th>
              <td className="px-2 py-2 tabular-nums text-secondary">
                {formatAxisValue(row.unit, row.left, row.leftCode)}
              </td>
              <td className="px-2 py-2 tabular-nums text-secondary">
                {formatAxisValue(row.unit, row.right, row.rightCode)}
              </td>
              <td className="px-2 py-2 tabular-nums text-secondary">
                {formatDelta(row.unit, row.delta)}
              </td>
              <td className="px-2 py-2">
                <VerdictBadge verdict={row.verdict} />
                <span className="mt-1 block max-w-[13rem] text-[11px] text-muted">
                  {AGENT_RUN_COMPARISON_REASON_COPY[row.verdictReason]}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JournalAlignment({
  journal,
  leftTitle,
  rightTitle,
}: {
  readonly journal: AgentRunComparisonJournalV1;
  readonly leftTitle: string;
  readonly rightTitle: string;
}) {
  if (journal.status === 'not-comparable') {
    return (
      <p className="mt-2 rounded border border-dashed border-border p-3 text-[12px] text-secondary">
        {JOURNAL_REFUSAL_COPY[journal.reason]}
      </p>
    );
  }
  if (journal.rows.length === 0) {
    return (
      <p className="mt-2 rounded border border-dashed border-border p-3 text-[12px] text-secondary">
        Neither run recorded a journal step.
      </p>
    );
  }
  return (
    <>
      <p className="mt-2 text-[11px] text-muted">
        {journal.counts.same} identical · {journal.counts.changed} changed ·{' '}
        {journal.counts.onlyLeft} only in {leftTitle.toLowerCase()} ·{' '}
        {journal.counts.onlyRight} only in {rightTitle.toLowerCase()}
      </p>
      <ol
        aria-label="Aligned run journal"
        className="mt-2 space-y-2 text-[11px] text-muted"
      >
        {journal.rows.map((row, index) => (
          <li
            className={'rounded border px-2 py-2 ' + JOURNAL_ROW_CLASSES[row.kind]}
            data-journal-row={row.kind}
            key={`${row.key.turn}-${row.key.tool}-${row.key.sideEffect}-${index}`}
          >
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-medium text-primary">
                Turn {row.key.turn} · {row.key.tool} · {row.key.sideEffect}
              </span>
              <span className="shrink-0">{JOURNAL_ROW_COPY[row.kind]}</span>
            </span>
            <span className="mt-1 grid gap-1 sm:grid-cols-2">
              <span>
                {leftTitle}:{' '}
                {row.left
                  ? `${row.left.outcome} · ${row.left.summaryCode}${row.left.errorCode ? ` · ${row.left.errorCode}` : ''}`
                  : 'not present'}
              </span>
              <span>
                {rightTitle}:{' '}
                {row.right
                  ? `${row.right.outcome} · ${row.right.summaryCode}${row.right.errorCode ? ` · ${row.right.errorCode}` : ''}`
                  : 'not present'}
              </span>
            </span>
            {row.differences.length > 0 ? (
              <span className="mt-1 block">
                Differs by: {row.differences.join(', ')}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}

function InspectionDeltas({
  inspection,
  leftTitle,
  rightTitle,
}: {
  readonly inspection: AgentRunComparisonInspectionV1;
  readonly leftTitle: string;
  readonly rightTitle: string;
}) {
  if (inspection.status === 'unavailable') {
    return (
      <p className="mt-2 rounded border border-dashed border-border p-3 text-[12px] text-secondary">
        {INSPECTION_REFUSAL_COPY[inspection.reason]}
      </p>
    );
  }
  return (
    <>
      <p className="mt-2 text-[11px] text-muted">
        Whole-image readings over {inspection.leftSampleCount} and{' '}
        {inspection.rightSampleCount} samples. Deltas are basis points; a
        direction is deliberately not implied.
      </p>
      <ul
        aria-label="Whole-image metric deltas"
        className="mt-2 space-y-2 text-[11px] text-muted"
      >
        {inspection.metrics.map((metric) => (
          <li
            className="rounded border border-border bg-panel px-2 py-2 text-secondary"
            data-metric={metric.key}
            key={metric.key}
          >
            <span className="font-medium text-primary">{metric.key}</span>
            <span className="mt-1 block tabular-nums">
              {leftTitle} {metric.leftBps} bp · {rightTitle} {metric.rightBps} bp ·{' '}
              {formatDeltaBps(metric.deltaBps)}
            </span>
          </li>
        ))}
      </ul>
      {inspection.skippedKeys.length > 0 ? (
        <p className="mt-2 text-[11px] text-muted">
          Skipped (present in only one run): {inspection.skippedKeys.join(', ')}
        </p>
      ) : null}
    </>
  );
}

export function AgentRunCompareDialog({
  open,
  onOpenChange,
  result,
  leftTitle = DEFAULT_LEFT_TITLE,
  rightTitle = DEFAULT_RIGHT_TITLE,
}: AgentRunCompareDialogProps) {
  return (
    <Dialog
      description="Two stored runs, side by side. Everything below is local: stored receipts and on-device timings only."
      onOpenChange={onOpenChange}
      open={open}
      surfaceWidthClass="w-[min(52rem,calc(100vw-24px))]"
      title="Compare Two Agent Runs"
    >
      <div data-agent-run-compare>
        {result.status === 'not-comparable' ? (
          <div
            className="rounded border border-border bg-input p-3"
            data-compare-refusal={result.reason}
            role="status"
          >
            <p className="text-[13px] font-medium text-primary">
              These runs cannot be compared.
            </p>
            <p className="mt-2 text-[12px] text-secondary">
              {AGENT_RUN_COMPARISON_REFUSAL_COPY[result.reason]}
            </p>
          </div>
        ) : (
          <>
            <ul
              aria-label="Comparison caveats"
              className="space-y-2 text-[11px] text-muted"
            >
              {result.comparison.caveats.map((caveat) => (
                <li
                  className="rounded border border-dashed border-border px-2 py-2"
                  data-caveat={caveat}
                  key={caveat}
                >
                  {AGENT_RUN_COMPARISON_CAVEAT_COPY[caveat]}
                </li>
              ))}
            </ul>

            {/* The three sections are peers; the table used to be the only one
                without a visible heading, which made it read as preamble to
                the journal rather than as the comparison's spine. */}
            <h4 className="mt-3 text-[13px] font-medium text-primary">
              By measure
            </h4>
            <AxesTable
              axes={result.comparison.axes}
              leftTitle={leftTitle}
              rightTitle={rightTitle}
            />

            <h4 className="mt-3 text-[13px] font-medium text-primary">
              Aligned journal
            </h4>
            <JournalAlignment
              journal={result.comparison.journal}
              leftTitle={leftTitle}
              rightTitle={rightTitle}
            />

            <h4 className="mt-3 text-[13px] font-medium text-primary">
              Whole-image metric deltas
            </h4>
            <InspectionDeltas
              inspection={result.comparison.inspection}
              leftTitle={leftTitle}
              rightTitle={rightTitle}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
