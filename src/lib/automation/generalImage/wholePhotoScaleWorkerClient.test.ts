import { afterEach, describe, expect, it, vi } from 'vitest';
import { compositeWorkerCap, downsampleWholePhotoStripsAsync, wholePhotoScaleWorkerScope, type WorkerPortScope } from './wholePhotoScaleWorkerClient';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

class InlineWorker {
  static instances: InlineWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly terminate = vi.fn();
  private readonly scope: WorkerPortScope;
  constructor() {
    InlineWorker.instances.push(this);
    this.scope = { onmessage: null, postMessage: data => queueMicrotask(() => this.onmessage?.({ data })) };
    wholePhotoScaleWorkerScope(this.scope);
  }
  postMessage(data: unknown) { queueMicrotask(() => this.scope.onmessage?.({ data })); }
}
afterEach(() => { vi.unstubAllGlobals(); InlineWorker.instances = []; });
describe('parallel target capture downsampling', () => {
  it('reads each strip once, overlaps only bounded work, and preserves exact area-box bytes for both targets', async () => {
    vi.stubGlobal('Worker', InlineWorker);
    const width = 24, height = 17;
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index * 73 % 256);
    const targets = [{ width: 9, height: 7 }, { width: 4, height: 3 }];
    const read = vi.fn(async (y: number, rows: number) => bytes.slice(y * width * 4, (y + rows) * width * 4));
    const result = await downsampleWholePhotoStripsAsync({ srcWidth: width, srcHeight: height, targets, readStrip: read, stripRows: 4, signal: new AbortController().signal });
    expect(read.mock.calls).toEqual([[0, 4], [4, 4], [8, 4], [12, 4], [16, 1]]);
    expect(result).toEqual(targets.map(target => downsampleWholePhotoRgba(bytes, width, height, target.width, target.height)));
    expect(InlineWorker.instances).toHaveLength(2);
    for (const worker of InlineWorker.instances) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe('composite worker cap', () => {
  it('scales with cores (cores - 2, ceiling 16) and never drops below the old rule', () => {
    expect([4, 8, 16, 30].map(compositeWorkerCap)).toEqual([3, 6, 14, 16]); // before: 3, 6, 6, 6
    expect(compositeWorkerCap(1)).toBe(2);
  });
});
