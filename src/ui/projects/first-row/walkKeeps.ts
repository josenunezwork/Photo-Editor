/**
 * The keeps of one look-through, saved in the background so that the next result never waits for them. Each Keep and
 * each Undo names its own result, and they run one after another in the order they were pressed. Keeps that wait
 * together are kept together. An Undo that comes before its Keep has begun takes it out, and nothing is written.
 */
export interface WalkKeepPorts {
  /** Keeps exactly these results and answers with those that were not kept. */
  readonly keep: (ordinals: readonly number[]) => Promise<readonly number[]>;
  /** Takes a kept result back. False when it stays kept. */
  readonly undo: (ordinal: number) => Promise<boolean>;
  readonly onNotKept: (ordinals: readonly number[]) => void;
  readonly onStillKept: (ordinal: number) => void;
  /** True while something waits or is being saved. */
  readonly onWorking?: (working: boolean) => void;
}

export interface WalkKeeps {
  readonly keep: (ordinal: number) => void;
  readonly undo: (ordinal: number) => void;
}

interface Waiting { readonly kind: 'keep' | 'undo'; readonly ordinal: number }

export function createWalkKeeps(ports: WalkKeepPorts): WalkKeeps {
  let waiting: Waiting[] = [];
  let running = false;
  /** Undone before their Keep answered: a Keep that failed needs no Undo. */
  const notKept = new Set<number>();
  const run = async () => {
    if (running) return;
    running = true;
    ports.onWorking?.(true);
    try {
      while (waiting.length) {
        const [first] = waiting as [Waiting, ...Waiting[]];
        if (first.kind === 'undo') {
          waiting = waiting.slice(1);
          if (notKept.delete(first.ordinal)) continue;
          if (!await ports.undo(first.ordinal).catch(() => false)) ports.onStillKept(first.ordinal);
          continue;
        }
        const end = waiting.findIndex(item => item.kind === 'undo');
        const batch = (end === -1 ? waiting : waiting.slice(0, end)).map(item => item.ordinal);
        waiting = waiting.slice(batch.length);
        const failed = await ports.keep(batch).catch(() => batch);
        const undone = new Set(waiting.flatMap(item => item.kind === 'undo' ? [item.ordinal] : []));
        for (const ordinal of failed) if (undone.has(ordinal)) notKept.add(ordinal);
        // One the person already took back is no news.
        const news = failed.filter(ordinal => !undone.has(ordinal));
        if (news.length) ports.onNotKept(news);
      }
    } finally { running = false; ports.onWorking?.(false); }
  };
  const add = (kind: Waiting['kind'], ordinal: number) => {
    let at = -1;
    waiting.forEach((item, index) => { if (item.ordinal === ordinal) at = index; });
    // The opposite press for the same result, still waiting: neither is needed any more.
    if (at !== -1 && waiting[at]!.kind !== kind) { waiting = waiting.filter((_, index) => index !== at); return; }
    if (at !== -1) return;
    waiting = [...waiting, { kind, ordinal }];
    void run();
  };
  return { keep: ordinal => { add('keep', ordinal); }, undo: ordinal => { add('undo', ordinal); } };
}
