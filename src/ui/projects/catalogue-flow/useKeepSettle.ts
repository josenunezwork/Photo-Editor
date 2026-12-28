import { useEffect, useReducer, useRef } from 'react';
import { askProjectStandingKey } from '@/ui/projects/askProjectStanding';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

/** The page's inputs must hold still this long after a Keep before the band and Ask draw from them again. */
export const KEEP_SETTLE_QUIET_MS = 200;
/** Never held longer than this: a source that does not settle (a Keep that refused some drafts) is drawn as it is. */
export const KEEP_SETTLE_MAX_MS = 1500;

/**
 * When a Keep ends, the page's two sources catch up at different times: the photo states (kept heads, read back from
 * storage) and the jobs' waiting items (their ledgers, read again). Drawn as they come, the band and Ask showed states
 * that were never true, "38 ready · Keep 38" over photos just kept and "38 ready, 40 need you" in Ask. This holds the
 * Keep's last band, its Stop held, until the inputs have stayed the same for a short quiet spell and no photo the Keep
 * took still reads ready (`pending`), or the cap passes. The band and Ask are both drawn from what it returns, so they
 * move together from the Keep to the settled state. A band without a Keep passes through untouched.
 */
export function useKeepSettle(live: CatalogueStageInputs, pending: boolean): CatalogueStageInputs {
  const keeping = useRef<CatalogueStageInputs | null>(null);
  const hold = useRef<{ inputs: CatalogueStageInputs; since: number; key: string; keyAt: number } | null>(null);
  const [, recheck] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  if (live.keeping) {
    keeping.current = live;
    hold.current = null;
  } else if (keeping.current) {
    const last = keeping.current;
    hold.current = { inputs: { ...last, keeping: { ...last.keeping!, settling: true } }, since: now, key: '', keyAt: now };
    keeping.current = null;
  }
  const held = hold.current;
  if (held) {
    const key = askProjectStandingKey(live, catalogueStage(live));
    if (key !== held.key) { held.key = key; held.keyAt = now; }
    // Photos whose Keep was undone read ready for good: nothing to wait for but the quiet.
    if (((!pending || held.inputs.keeping?.undoing) && now - held.keyAt >= KEEP_SETTLE_QUIET_MS) || now - held.since >= KEEP_SETTLE_MAX_MS) hold.current = null;
  }
  const holding = hold.current !== null;
  useEffect(() => {
    if (!holding) return undefined;
    const timer = window.setTimeout(recheck, KEEP_SETTLE_QUIET_MS / 2);
    return () => { window.clearTimeout(timer); };
  });
  return hold.current?.inputs ?? live;
}
