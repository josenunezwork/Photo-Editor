import type { Document } from '@/model/Document';

interface TakenSave {
  readonly run: () => Promise<boolean>;
  /** A later save of the same photo took this one's place before it started. */
  readonly replaced: () => void;
}

interface QueuedSave {
  document: Document;
  taken: TakenSave;
  started: boolean;
  done: Promise<boolean>;
}

const queue: QueuedSave[] = [];
const latestSaveOf = (documentId: string) => queue.filter((save) => save.document.id === documentId).at(-1);

/**
 * Saves run one at a time, in the order they were asked for, so the last state saved is the one that stays. `take` runs
 * at once and takes the photo as it is now. A photo keeps at most one save waiting: the newest.
 */
export function queuePhotoSave(document: Document, take: () => TakenSave): Promise<boolean> {
  const latest = latestSaveOf(document.id);
  if (latest?.document === document) return latest.done;
  if (latest && !latest.started) {
    const { replaced } = latest.taken;
    latest.taken = take();
    latest.document = document;
    replaced();
    return latest.done;
  }
  const before = queue.at(-1)?.done;
  const save: QueuedSave = { document, taken: take(), started: false, done: Promise.resolve(false) };
  const run = async (): Promise<boolean> => {
    if (before) await before.catch(() => undefined);
    save.started = true;
    try { return await save.taken.run(); }
    finally { queue.splice(queue.indexOf(save), 1); }
  };
  queue.push(save);
  save.done = run();
  return save.done;
}

/** The newest save of this photo that has not ended, for whoever must not go on before it has. */
export function pendingPhotoSave(documentId: string): Promise<boolean> | undefined {
  return latestSaveOf(documentId)?.done;
}
