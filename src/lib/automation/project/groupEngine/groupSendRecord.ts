/**
 * Writes the `sent` and `spent` record rows for a group sent to the image engine, and reads them back for the board's
 * one line (ADR draft-ps-m6-record). The writer takes a narrow port rather than `ProjectRecordDb`: its `appendEvent`
 * accepts these two types only once they join `RecordEventV1`, and then it satisfies this port as it is.
 *
 * The rows never leave the device and are never put into text for a model; nothing here may feed a count that claims
 * how good the engine's results are.
 */
import type { SentPayloadV1, SpentPayloadV1 } from '@/lib/automation/project/record/engineSendEvents';
import { ENGINE_SEND_EVENT_RULES } from '@/lib/automation/project/record/engineSendEvents';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';

export type NewSentEvent = ProjectKeyV1 & { readonly actor: 'person'; readonly refId: string; readonly jobId: string; readonly type: 'sent' } & SentPayloadV1;
export type NewSpentEvent = ProjectKeyV1 & { readonly actor: 'person'; readonly refId: null; readonly jobId: string; readonly type: 'spent' } & SpentPayloadV1;

export interface GroupSendRecordPort { appendEvent(event: NewSentEvent | NewSpentEvent): Promise<{ readonly ok: boolean }> }

interface SentInput {
  readonly projectId: string; readonly refId: string; readonly jobId: string; readonly approvalDigest: string;
  readonly sentTo: string; readonly whole: boolean; readonly first: boolean;
}
interface SpentInput {
  readonly projectId: string; readonly jobId: string; readonly approvalDigest: string; readonly settledMicros: number;
  readonly limitMicros: number; readonly photos: number; readonly ended: 'done' | 'stopped';
}

/**
 * Matches the driver's `GroupEngineSendSink` by shape. Every write is fire-and-forget: a refused or thrown write is
 * swallowed, so a row that could not be written never blocks, delays or fails a send. An input for another project
 * writes nothing.
 */
export function groupEngineSendSink(port: () => Promise<GroupSendRecordPort>, project: ProjectKeyV1): {
  sent(input: SentInput): void;
  spent(input: SpentInput): void;
} {
  const write = (event: NewSentEvent | NewSpentEvent): void => {
    void (async () => {
      try {
        await (await port()).appendEvent(event);
      } catch { /* Fire-and-forget: the send has already happened and is not undone by a lost row. */ }
    })();
  };
  const key = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt };
  return {
    sent(input) {
      if (input.projectId !== project.projectId) return;
      write({
        ...key, actor: 'person', refId: input.refId, jobId: input.jobId, type: 'sent',
        approvalDigest: input.approvalDigest, sentTo: input.sentTo, whole: input.whole, first: input.first,
      });
    },
    spent(input) {
      if (input.projectId !== project.projectId) return;
      write({
        ...key, actor: 'person', refId: null, jobId: input.jobId, type: 'spent', approvalDigest: input.approvalDigest,
        settledMicros: input.settledMicros, limitMicros: input.limitMicros, photos: input.photos, ended: input.ended,
      });
    },
  };
}

export interface LastGroupSend { readonly count: number; readonly at: number; readonly spentMicros: number | null }

interface StoredRow { readonly seq: number; readonly at: number; readonly jobId: string; readonly approvalDigest: string }

/** A decoded row's base fields plus the rule check, so a row the decoder would refuse is ignored here too. */
function readRow(value: unknown, type: 'sent' | 'spent'): (StoredRow & Readonly<Record<string, unknown>>) | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Readonly<Record<string, unknown>>;
  const rule = ENGINE_SEND_EVENT_RULES[type];
  if (r.type !== type || r.actor !== 'person' || typeof r.jobId !== 'string' || !Number.isSafeInteger(r.seq)
    || !Number.isSafeInteger(r.at) || (rule.refId === 'set' ? typeof r.refId !== 'string' : r.refId !== null)) return null;
  for (const key of rule.keys) if (!Object.prototype.hasOwnProperty.call(r, key)) return null;
  return rule.valid(r) ? r as StoredRow & Readonly<Record<string, unknown>> : null;
}

/**
 * The newest approval's sends for this run: how many photos its `sent` rows name, when the last was written, and its
 * `spent` row if there is one. The newest approval is the one with the highest-`seq` `sent` row of the run.
 */
export function lastGroupSend(sent: readonly unknown[], spent: readonly unknown[], jobId: string): LastGroupSend | null {
  const rows = sent.map(value => readRow(value, 'sent')).filter((r): r is NonNullable<typeof r> => r !== null && r.jobId === jobId);
  if (rows.length === 0) return null;
  const newest = rows.reduce((a, b) => (b.seq > a.seq ? b : a));
  const mine = rows.filter(r => r.approvalDigest === newest.approvalDigest);
  const spentRows = spent.map(value => readRow(value, 'spent'))
    .filter((r): r is NonNullable<typeof r> => r !== null && r.jobId === jobId && r.approvalDigest === newest.approvalDigest);
  const spentRow = spentRows.length ? spentRows.reduce((a, b) => (b.seq > a.seq ? b : a)) : null;
  return {
    // Photos, not rows: a row written twice for one photo (two tabs) still says one photo went.
    count: new Set(mine.map(r => r.refId)).size,
    at: Math.max(...mine.map(r => r.at)),
    spentMicros: spentRow ? spentRow.settledMicros as number : null,
  };
}
