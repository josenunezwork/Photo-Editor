/**
 * Forget a remembered choice, and on request put back what it changed (ADR draft-ps-m4-forget). Only the order lives
 * here; the Undo and the Holds list arrive as ports, so this file imports nothing outside `record/`.
 *
 * Put back means: a kept photo goes back through Review's own Undo, then every photo that went back gets a Hold so it
 * sits under "need you" (a Hold is the only way to take a draft out of the ready set; no draft is deleted). The choice
 * is turned off last: `forgotten` is final and its event carries the count, so the count written is the one that
 * really went back, and a failure half-way leaves a choice the person can still see and forget again.
 *
 * Nothing here takes an actor. The only caller is the person's Forget button; do not add a `by` parameter.
 */
import { lookResultId } from './lookEvidenceAdapter';
import type { ProjectRecordDb } from './projectRecordDb';
import type { ProjectKeyV1 } from './recordPrimitives';

/** One result a remembered choice made, as it is now. A subset of the ledger's touch; extra fields are ignored. */
export interface ForgetTouch { readonly jobId: string; readonly ordinal: number; readonly refId: string; readonly now: 'draft' | 'kept' }
export interface ForgetPlan {
  readonly fixId: string;
  readonly drafts: readonly ForgetTouch[];
  readonly kept: readonly ForgetTouch[];
  /** Kept ones whose kept version was exported, by ref id. */
  readonly exportedRefIds: readonly string[];
}

export type PutBackRefusal = 'edited' | 'editor-open' | 'not-saved';
export interface ForgetUndoResult {
  readonly ordinal: number;
  readonly undone: boolean;
  /** Why it did not go back. Read only when `undone` is false; null there counts as `not-saved`. */
  readonly refusal: PutBackRefusal | null;
  /** The Keep operation the Undo reversed, read before the Undo. Null when the item had none. */
  readonly operationId: string | null;
}
export interface ForgetPorts {
  readonly db: Pick<ProjectRecordDb, 'moveRememberedFix' | 'appendEvent' | 'readEventsOfPhoto'>;
  /** Review's Undo for these ordinals of one run. One entry per ordinal tried. */
  readonly undoKept: (jobId: string, ordinals: readonly number[], onProgress: (done: number) => void) => Promise<readonly ForgetUndoResult[]>;
  /**
   * Holds a draft on this device. False when the Holds list could not be saved, or when saving it would push out
   * another run's Holds: Put Back never drops a Hold, the person's own included.
   */
  readonly hold: (jobId: string, ordinal: number, refId: string) => boolean;
  /** Whether a Hold for this run can be saved without pushing out another run's. Asked before that run's Undo. */
  readonly holdRoom: (jobId: string) => boolean;
  /**
   * This choice's drafts as the record holds them now, read again just before the choice is turned off: drafts the
   * remembered-choice applier finished after the dialog opened are put back too. Empty when they cannot be read.
   */
  readonly draftsNow: (fixId: string) => Promise<readonly ForgetTouch[]>;
}
export interface ForgetOutcome {
  readonly forgotten: boolean;
  /** Photos that now sit under "need you": kept ones whose Undo happened and drafts, each with its Hold saved. */
  readonly putBack: number;
  /** `now` is what the photo is after this: a refused Undo leaves it `kept`; an Undo whose Hold failed leaves a `draft`. */
  readonly notPutBack: readonly { readonly refId: string; readonly why: PutBackRefusal; readonly now: 'draft' | 'kept' }[];
}

/** The touches of this one choice, split by what they are now. One entry per run result; other choices' are dropped. */
export function planForget(fixId: string, touches: readonly (ForgetTouch & { readonly fixId: string })[], exported: ReadonlySet<string>): ForgetPlan {
  const seen = new Set<string>();
  const drafts: ForgetTouch[] = [];
  const kept: ForgetTouch[] = [];
  for (const touch of touches) {
    const key = `${touch.jobId}\n${touch.ordinal}`;
    if (touch.fixId !== fixId || seen.has(key)) continue;
    seen.add(key);
    const row: ForgetTouch = { jobId: touch.jobId, ordinal: touch.ordinal, refId: touch.refId, now: touch.now };
    (row.now === 'kept' ? kept : drafts).push(row);
  }
  // A draft was never exported as this choice's result: only a kept version can be the one in an exported file.
  const exportedRefIds = [...new Set(kept.filter(touch => exported.has(touch.refId)).map(touch => touch.refId))];
  return { fixId, drafts, kept, exportedRefIds };
}

function byRun(touches: readonly ForgetTouch[]): Map<string, ForgetTouch[]> {
  const runs = new Map<string, ForgetTouch[]>();
  for (const touch of touches) {
    const list = runs.get(touch.jobId);
    if (list) list.push(touch);
    else runs.set(touch.jobId, [touch]);
  }
  return runs;
}

/**
 * The record's catch-up writes the same Undo with cause `undo` unless an event with this `operationId` exists; this
 * checks the same way, so whichever writes first wins and the photo gets one `result-undone` either way.
 */
async function noteUndone(db: ForgetPorts['db'], project: ProjectKeyV1, touch: ForgetTouch, operationId: string): Promise<void> {
  try {
    const events = await db.readEventsOfPhoto(project, touch.refId);
    if (events.rows.some(event => event.type === 'result-undone' && event.operationId === operationId)) return;
    await db.appendEvent({
      projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person', refId: touch.refId, jobId: touch.jobId,
      type: 'result-undone', resultId: lookResultId(touch.jobId, touch.ordinal), operationId, cause: 'forget-put-back',
    });
  } catch { /* A refused append is ignored: the photo went back, and the catch-up records the Undo itself. */ }
}

export async function forgetRememberedFix(input: {
  readonly project: ProjectKeyV1; readonly plan: ForgetPlan; readonly putBack: boolean;
  readonly onProgress?: (done: number, total: number) => void;
}, ports: ForgetPorts): Promise<ForgetOutcome> {
  const { project, plan } = input;
  const forget = async (putBack: number): Promise<boolean> => {
    try {
      return (await ports.db.moveRememberedFix({ project, id: plan.fixId, to: 'forgotten', by: 'person', putBack })).ok;
    } catch { return false; }
  };
  if (!input.putBack) return { forgotten: await forget(0), putBack: 0, notPutBack: [] };

  const total = plan.kept.length + plan.drafts.length;
  let done = 0;
  const tell = () => { try { input.onProgress?.(done, total); } catch { /* Progress is advisory. */ } };
  let putBack = 0;
  const notPutBack: { refId: string; why: PutBackRefusal; now: 'draft' | 'kept' }[] = [];
  const hold = (touch: ForgetTouch) => {
    let saved = false;
    try { saved = ports.hold(touch.jobId, touch.ordinal, touch.refId); } catch { saved = false; }
    if (saved) putBack += 1;
    else notPutBack.push({ refId: touch.refId, why: 'not-saved', now: 'draft' });
  };
  tell();

  for (const [jobId, touches] of byRun(plan.kept)) {
    const before = done;
    let room = false;
    try { room = ports.holdRoom(jobId); } catch { room = false; }
    if (!room) {
      // An Undo whose Hold cannot be saved would leave a draft in the ready set: these stay kept, untouched.
      for (const touch of touches) notPutBack.push({ refId: touch.refId, why: 'not-saved', now: 'kept' });
      done = before + touches.length;
      tell();
      continue;
    }
    let results: readonly ForgetUndoResult[] = [];
    try {
      results = await ports.undoKept(jobId, touches.map(touch => touch.ordinal), tried => {
        done = before + Math.min(Math.max(tried, 0), touches.length);
        tell();
      });
    } catch { results = []; }
    done = before + touches.length;
    tell();
    const outcome = new Map(results.map(result => [result.ordinal, result]));
    for (const touch of touches) {
      const result = outcome.get(touch.ordinal);
      // A refused or missing Undo leaves the photo exactly as it is: still kept, and never held.
      if (!result?.undone) {
        notPutBack.push({ refId: touch.refId, why: result?.refusal ?? 'not-saved', now: 'kept' });
        continue;
      }
      if (result.operationId) await noteUndone(ports.db, project, touch, result.operationId);
      hold(touch);
    }
  }
  for (const touch of plan.drafts) {
    hold(touch);
    done += 1;
    tell();
  }
  // Drafts that arrived while this worked; the applier holds any that arrive after the choice is turned off.
  const planned = new Set([...plan.drafts, ...plan.kept].map(touch => `${touch.jobId}\n${touch.ordinal}`));
  let late: readonly ForgetTouch[] = [];
  try { late = await ports.draftsNow(plan.fixId); } catch { late = []; }
  for (const touch of late) {
    const key = `${touch.jobId}\n${touch.ordinal}`;
    if (touch.now !== 'draft' || planned.has(key)) continue;
    planned.add(key);
    hold(touch);
  }
  return { forgotten: await forget(putBack), putBack, notPutBack };
}
