import { useEffect, useMemo, useRef, useState } from 'react';
import type { FirstRowPlanV1 } from '@/lib/automation/project/record/firstRowPolicy';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { FIRST_ROW_COPY } from './firstRowCopy';

export type FirstRowMode = 'row' | 'button' | 'none';

export interface FirstRowView<T> {
  readonly mode: FirstRowMode;
  /** Ready results in the row, in walk order; at most FIRST_ROW_TILES. Empty unless mode is 'row'. */
  readonly row: readonly T[];
  readonly rowIds: ReadonlySet<string>;
  /** Caption per photo id in the row. */
  readonly captions: ReadonlyMap<string, string>;
  /** The run's ready results, whether or not the page shows them all. */
  readonly ready: number;
  /**
   * Ready results the page can show that are not in the row: the N of "the other N". It is `ready` less the row
   * unless a search or filter hides some, and then it still matches the tiles drawn under the divider.
   */
  readonly others: number;
  /** Spot checks in this run (the N of "Look Through the N"). */
  readonly spotChecks: number;
  /** The plan, for the walk: null until it is computed or when there is none. */
  readonly plan: FirstRowPlanV1 | null;
}

export interface FirstRowInput<T> {
  readonly jobId: string | null;
  /** False while the run works, or while an Ask set owns the grid. */
  readonly defined: boolean;
  /** The run's photos by ordinal (`plan.projectMethod.targets[i].documentRefId`). */
  readonly targetIds: readonly string[];
  /** The photo the page shows for an id; undefined when a search or filter hides it. Its identity may change every render. */
  readonly photoOf: (id: string) => T | undefined;
  readonly states: ReadonlyMap<string, string>;
  readonly evidence: readonly ResultEvidenceV1[];
  /** Results of the run already spot-checked, by result id; undefined until the record has been read. */
  readonly checkedResultIds: ReadonlySet<string> | undefined;
}

/** One run's plan with the policy's own thresholds, so the page copies none of them. */
interface Planned {
  readonly key: string;
  readonly jobId: string;
  readonly plan: FirstRowPlanV1;
  readonly walkMinReady: number;
  readonly rowMinReady: number;
  readonly tiles: number;
}

/**
 * A result stays in the sample whatever the person does with it, so these three states count: ready, kept, and
 * `held` (set aside, or failed a later measurement; both had a result).
 */
const HAS_RESULT: ReadonlySet<string> = new Set(['ready', 'held', 'kept']);
const NO_IDS: ReadonlySet<string> = new Set();
const NO_CAPTIONS: ReadonlyMap<string, string> = new Map();

function sameView<T>(a: FirstRowView<T>, b: FirstRowView<T>): boolean {
  return a.mode === b.mode && a.ready === b.ready && a.others === b.others && a.spotChecks === b.spotChecks && a.plan === b.plan
    && a.row.length === b.row.length && a.row.every((photo, index) => photo === b.row[index])
    && a.captions.size === b.captions.size && [...a.captions].every(([id, caption]) => b.captions.get(id) === caption);
}

/**
 * Which ready results stand in the first row after a look run, or that only "Look Through the N" is offered, or
 * nothing. It decides nothing itself: the record's first-row policy picks and orders, and this maps the plan onto the
 * photos that are still ready. The policy is loaded with `import()`, because the record code is an on-demand chunk;
 * until its plan is in the mode is 'none', so the grid rearranges once, not twice. The view keeps its identity while
 * its content is the same: the page windows its grid from `rowIds`, and a new set every render would rebuild it.
 */
export function useFirstRow<T extends { readonly id: string }>(input: FirstRowInput<T>): FirstRowView<T> {
  const { jobId, defined, targetIds, photoOf, states, checkedResultIds } = input;
  // The page's rows are one run's; a row of another run (the frame after the run changes) gives no fact here.
  const evidence = useMemo(() => input.evidence.filter(row => row.jobId === jobId), [input.evidence, jobId]);
  const { ready, resultOrdinals } = useMemo(() => {
    let count = 0;
    const ordinals: number[] = [];
    targetIds.forEach((id, ordinal) => {
      const state = states.get(id);
      if (state === undefined || !HAS_RESULT.has(state)) return;
      ordinals.push(ordinal);
      if (state === 'ready') count += 1;
    });
    return { ready: count, resultOrdinals: ordinals };
  }, [targetIds, states]);

  // Results a taught step changed that no look can count for any more (kept or set aside unseen): the plan picks others.
  const passedOver = useMemo(() => new Set(evidence.flatMap(({ ordinal, actedSteps }) => (ordinal !== null && actedSteps.length > 0
    && states.get(targetIds[ordinal] ?? '') !== 'ready' && !checkedResultIds?.has(`method:${jobId}:${ordinal}`) ? [ordinal] : []))),
  [evidence, states, targetIds, checkedResultIds, jobId]);

  const wanted = defined && jobId !== null && ready > 0;
  const key = wanted ? `${jobId}\n${resultOrdinals.join(',')}\n${evidence.length}\n${[...passedOver].join(',')}` : null;
  const [planned, setPlanned] = useState<Planned | null>(null);
  const facts = useRef({ resultOrdinals, evidence, passedOver });
  facts.current = { resultOrdinals, evidence, passedOver };
  /** The key of the plan held, so handing the grid to Ask and back plans nothing again. */
  const plannedKey = useRef<string | null>(null);
  useEffect(() => {
    if (key === null || jobId === null || plannedKey.current === key) return undefined;
    let cancelled = false;
    void (async () => {
      const policy = await import('@/lib/automation/project/record/firstRowPolicy');
      const { resultOrdinals: withResult, evidence: rows, passedOver: gone } = facts.current;
      const plan = await policy.firstRowPlan({ jobId, resultOrdinals: withResult, facts: policy.firstRowFactsOf(rows),
        taught: policy.taughtStepResultsOf(rows).map(ordinals => ordinals.filter(ordinal => !gone.has(ordinal))) });
      // An older answer never replaces a newer one: each run of the effect drops its own on cleanup.
      if (!cancelled) {
        plannedKey.current = key;
        setPlanned({ key, jobId, plan, walkMinReady: policy.WALK_MIN_READY, rowMinReady: policy.FIRST_ROW_MIN_READY, tiles: policy.FIRST_ROW_TILES });
      }
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [key, jobId]);

  // A newer evidence row re-plans; the run's last plan stays on screen meanwhile. Another run's plan never does.
  const current = wanted && planned?.jobId === jobId ? planned : null;
  const next = ((): FirstRowView<T> => {
    const none: FirstRowView<T> = { mode: 'none', row: [], rowIds: NO_IDS, captions: NO_CAPTIONS, ready, others: 0, spotChecks: 0, plan: null };
    if (!current || ready < current.walkMinReady) return none;
    const { plan } = current;
    if (ready < current.rowMinReady) return { ...none, mode: 'button', spotChecks: plan.sampleSize, plan };
    const row: T[] = [];
    const captions = new Map<string, string>();
    for (const entry of plan.walk) {
      if (row.length >= current.tiles) break;
      const id = targetIds[entry.ordinal];
      if (id === undefined || states.get(id) !== 'ready' || captions.has(id)) continue;
      const photo = photoOf(id);
      if (!photo) continue;
      row.push(photo);
      captions.set(id, FIRST_ROW_COPY.captions[entry.reason ?? 'spot-check']);
    }
    // Every row photo is hidden by a search or filter: no heading over an empty line.
    if (row.length === 0) return none;
    let shown = 0;
    for (const id of targetIds) if (states.get(id) === 'ready' && photoOf(id)) shown += 1;
    return { mode: 'row', row, rowIds: new Set(captions.keys()), captions, ready, others: shown - row.length, spotChecks: plan.sampleSize, plan };
  })();
  const view = useRef(next);
  if (!sameView(view.current, next)) view.current = next;
  return view.current;
}
