import type { Document } from '@/model/Document';
import {
  combineSelectionsOwned,
  createSelectionFromNormalizedMask,
  type Selection,
  type SelectionBounds,
} from '@/model/Selection';
import {
  attachCombinedSelectionBlockSummary,
  attachSelectionBlockSummary,
  createReducedPreviewSelection,
} from '@/model/selectionBlockSummary';
import type { CachedSelectionSource } from '@/tools/select/selectionSourceCache';

import type { QuickSelectEnvelope, QuickSelectPoint, QuickSelectReply, QuickSelectRequest, QuickSelectTarget } from './quickSelectProtocol';

/** One press of the brush. The canvas adds to `points` and calls `wake`; the controller reads them as fast as it can. */
export interface QuickSelectGesture {
  readonly pointerId: number;
  readonly documentId: string;
  /** Document pixels. */
  readonly points: QuickSelectPoint[];
  readonly radius: number;
  readonly subtract: boolean;
  /** A press that has not moved, and means the whole thing under it: with nothing selected yet, or with Shift. */
  click?: boolean;
  released: boolean;
  cancelled: boolean;
  wake: () => void;
}

export interface QuickSelectSource {
  readonly target: QuickSelectTarget;
  readonly toSource: (point: QuickSelectPoint) => QuickSelectPoint;
  /** Source pixels per document pixel. */
  readonly scale: number;
  readonly read: () => Promise<CachedSelectionSource | null>;
}

export interface QuickSelectPorts {
  readonly document: () => Document | null;
  /** What the brush samples now, or null when there is nothing it can read. */
  readonly source: (document: Document) => QuickSelectSource | null;
  readonly preview: (selection: Selection | null) => void;
  /** For a click, null says that no patch could be claimed there. */
  readonly commit: (selection: Selection | null, gesture: QuickSelectGesture) => void;
  readonly failed: () => void;
}

export interface QuickSelectController {
  /** Reads the photo ahead of the press, so the first stroke does not wait for it. */
  warm: () => Promise<void>;
  run: (gesture: QuickSelectGesture) => Promise<void>;
  /** Resolves once every stroke so far has landed or been dropped. */
  settled: () => Promise<void>;
  dispose: () => void;
}

type Ask = (request: QuickSelectRequest, transfer?: Transferable[]) => Promise<QuickSelectReply>;

export async function createQuickSelectController(ports: QuickSelectPorts, spawn: (() => Worker) | null): Promise<QuickSelectController> {
  const worker = startWorker(spawn);
  const ask = worker?.ask ?? await inPage();
  let sent: { readonly key: string; readonly ready: Promise<boolean> } | null = null;
  let strokes = 0;
  let closed = false;

  const upload = (source: CachedSelectionSource): Promise<boolean> => {
    if (sent?.key === source.sourceKey) return sent.ready;
    const { width, height, data } = source.pixels;
    const pixels = new Uint8Array(data).buffer;
    const ready = ask({ kind: 'source', key: source.sourceKey, width, height, pixels }, [pixels]).then((reply) => reply.kind === 'ready');
    sent = { key: source.sourceKey, ready };
    return ready;
  };
  /** `over` says the read came too late to be of use: a map of an earlier photo would only hold up the next one. */
  const load = async (source: QuickSelectSource, over: () => boolean): Promise<string | null> => {
    const read = await source.read();
    return read && !over() && await upload(read) ? read.sourceKey : null;
  };

  const run = async (gesture: QuickSelectGesture): Promise<void> => {
    const document = ports.document();
    const over = () => closed || gesture.cancelled || ports.document() !== document;
    if (document?.id !== gesture.documentId || over()) return;
    const source = ports.source(document);
    const key = source && await load(source, over);
    if (over()) return;
    if (!source || key === null) { ports.failed(); return; }
    const { target } = source;
    const stroke = strokes += 1;
    const current = document.selection?.bounds ? document.selection : null;
    const mode = current ? gesture.subtract ? 'subtract' : 'add' : 'replace';
    let sampled: Float32Array | null = null;
    let taken = 0;
    try {
      for (;;) {
        if (taken === gesture.points.length) {
          if (gesture.released) break;
          await new Promise<void>((resolve) => { gesture.wake = resolve; });
          if (over()) return;
          continue;
        }
        const points = gesture.points.slice(taken).map(source.toSource);
        taken = gesture.points.length;
        const reply = await ask({ kind: 'grow', key, stroke, target, points, radius: gesture.radius * source.scale });
        if (over()) return;
        if (reply.kind !== 'preview') { ports.failed(); return; }
        const grown = new Float32Array(reply.mask);
        if (current) sampled ??= sampleSelection(current, reply.width, reply.height);
        const bounds = combineInto(grown, sampled, gesture.subtract, reply.width);
        ports.preview(createReducedPreviewSelection(document.width, document.height, { gridWidth: reply.width, gridHeight: reply.height, data: grown, bounds }));
      }
      const reply = await ask({ kind: 'finish', key, stroke, target });
      if (over()) return;
      if (reply.kind !== 'mask') { ports.failed(); return; }
      // Painted beside the photo, or only where nothing could be claimed. A click still means the thing there, however small the leaf it hit.
      if (!reply.bounds) { if (gesture.click) ports.commit(null, gesture); return; }
      const { width, height } = document;
      const painted = createSelectionFromNormalizedMask(width, height, new Float32Array(reply.mask), 0, reply.bounds);
      attachSelectionBlockSummary(painted, { width, height, cols: reply.blocks.cols, rows: reply.blocks.rows, states: new Uint8Array(reply.blocks.states) });
      const combined = combineSelectionsOwned(current, painted, mode, width, height);
      attachCombinedSelectionBlockSummary(current, painted, combined, mode);
      ports.commit(combined?.bounds ? combined : null, gesture);
    } finally {
      ports.preview(null);
    }
  };

  let queue: Promise<void> = Promise.resolve();
  return {
    warm: async () => {
      const document = ports.document();
      const source = document && ports.source(document);
      if (source) await load(source, () => closed || ports.document() !== document);
    },
    run: (gesture) => {
      // A stroke begun while the last one is still settling adds to its result.
      queue = queue.then(() => run(gesture)).catch(() => { if (!closed) ports.failed(); });
      return queue;
    },
    settled: () => queue,
    dispose: () => {
      closed = true;
      worker?.terminate();
    },
  };
}

function startWorker(spawn: (() => Worker) | null): { readonly ask: Ask; readonly terminate: () => void } | null {
  let worker: Worker;
  try {
    if (!spawn) return null;
    worker = spawn();
  } catch {
    return null;
  }
  const waiting = new Map<number, (reply: QuickSelectReply) => void>();
  let asked = 0;
  const settleAll = () => {
    for (const settle of waiting.values()) settle({ kind: 'failed' });
    waiting.clear();
  };
  worker.addEventListener('message', ({ data }: MessageEvent<QuickSelectEnvelope<QuickSelectReply>>) => {
    waiting.get(data.id)?.(data.body);
    waiting.delete(data.id);
  });
  worker.addEventListener('error', settleAll);
  worker.addEventListener('messageerror', settleAll);
  return {
    ask: (body, transfer = []) => new Promise((resolve) => {
      const id = asked += 1;
      waiting.set(id, resolve);
      const message: QuickSelectEnvelope<QuickSelectRequest> = { id, body };
      worker.postMessage(message, transfer);
    }),
    terminate: () => { worker.terminate(); settleAll(); },
  };
}

/** Without a worker the same work runs in the page. */
async function inPage(): Promise<Ask> {
  const { createQuickSelectSession } = await import('./quickSelectSession');
  const answer = createQuickSelectSession();
  return (request) => Promise.resolve(answer(request).reply);
}

function sampleSelection(selection: Selection, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / height)) * selection.width;
    for (let x = 0; x < width; x += 1) {
      out[y * width + x] = selection.data[row + Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / width))]!;
    }
  }
  return out;
}

/** Turns the painted mask into what the selection would become, and returns its bounds. */
function combineInto(painted: Float32Array, current: Float32Array | null, subtract: boolean, width: number): SelectionBounds | null {
  let left = width, top = Infinity, right = -1, bottom = -1;
  for (let at = 0; at < painted.length; at += 1) {
    const value = !current ? painted[at]! : subtract ? Math.min(current[at]!, 1 - painted[at]!) : Math.max(current[at]!, painted[at]!);
    painted[at] = value;
    if (value <= 0) continue;
    const x = at % width, y = (at - x) / width;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}
