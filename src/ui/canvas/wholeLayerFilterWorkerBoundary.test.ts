import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

async function canvasSource(): Promise<string> {
  return readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8');
}

/** The body of `runWholeLayerPixelOp`, from its declaration to its dependency array. */
function runWholeLayerPixelOpBody(source: string): string {
  const start = source.indexOf('const runWholeLayerPixelOp = useCallback(');
  expect(start, 'runWholeLayerPixelOp must exist').toBeGreaterThan(-1);
  const end = source.indexOf('const wholeLayerFilterActions = useMemo(', start);
  expect(end, 'the action map must follow the runner').toBeGreaterThan(start);
  return source.slice(start, end);
}

/**
 * GR1 Lane H's fences, guarded at the source level.
 *
 * `runWholeLayerPixelOp` lives in a 10k-line component with no unit harness, and the properties
 * below are *orderings* — which check happens before which await — that no runtime assertion in
 * this repo can observe. The regional-Gaussian-blur boundary spec next door establishes the
 * pattern for exactly this situation.
 *
 * Every expectation here corresponds to a way the migration could be quietly undone by a later
 * edit that still typechecks, still passes every other test, and still ships green byte fences.
 */
describe('the whole-layer filter worker boundary in CanvasView', () => {
  it('never reaches the CPU kernels from the main thread', async () => {
    const canvas = await canvasSource();
    // Not even as a type: the registry's `WholeLayerFilterSpec` used to be imported here, and the
    // one-character edit from `import type` to `import` is what would put ~13 kB gzip of pixel
    // math back into every cold boot. The main thread's view is the catalogue.
    expect(canvas).not.toMatch(/from\s+'\.\/pixelOps\/wholeLayerFilterRegistry'/);
    expect(canvas).not.toMatch(/from\s+'\.\/pixelOps\/wholeLayerFilterRun'/);
    expect(canvas).toMatch(/import type \{[^}]*WholeLayerFilterCatalogEntry[^}]*\} from '\.\/pixelOps\/wholeLayerFilterCatalog'/);
  });

  it('constructs the worker only through an awaited first-use import', async () => {
    const canvas = await canvasSource();
    expect(canvas).not.toMatch(/^import .*from '\.\/pixelOps\/wholeLayerFilterWorkerFactory'/m);
    expect(canvas).toContain("await import('./pixelOps/wholeLayerFilterWorkerFactory')");
    // The host type may be imported, but only as a type — a value import would drag the host and
    // the protocol onto the boot path with it.
    expect(canvas).toMatch(/import type \{ WholeLayerFilterWorkerHost \} from '\.\/pixelOps\/wholeLayerFilterWorkerHost'/);
  });

  it('holds the live-raster fence at both fences, not just the first', async () => {
    // A paint, clone or liquify gesture writes GPU coverage on every pointer event and publishes
    // to history only when the gesture ends, so the document revision can be unchanged while the
    // layer's pixels are not. A document/revision check alone would let a worker result computed
    // from the pre-stroke layer overwrite the stroke.
    const body = runWholeLayerPixelOpBody(await canvasSource());
    expect(body).toContain('const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId');
    expect(body).toContain('cloneRef.current?.layerId === layerId');
    expect(body).toContain('liquifyRef.current?.layerId === layerId');
    // Exactly two CALL sites — once before the readback, once immediately before the upload. The
    // declaration above is `= (layerId: string) =>`, so it does not match this pattern.
    expect(body.match(/hasActiveRasterEditSession\(/g) ?? []).toHaveLength(2);
  });

  it('compares the document by object identity at the publication fence', async () => {
    // The store's resource-only commit explicitly cannot use its exact-predecessor check after the
    // GPU has been mutated, so a stale result is NOT rejected downstream. An A→B→A switch produces
    // a document equal on every scalar; only `!==` on the retained object catches it.
    const body = runWholeLayerPixelOpBody(await canvasSource());
    expect(body).toContain('|| mutationDocument !== currentDocument');
    expect(body).toContain('|| mutationDocument.revision !== currentDocument.revision');
    expect(body).toContain('if (workerHost.generation !== identity.generation) {');
    expect(body).toContain('|| compositor.isContextLost()');
  });

  it('admits no yield between the publication fence and the checked transaction', async () => {
    // This is the property the whole design rests on. `commitWholeLayerPixelOpTransaction`'s
    // contract is that nothing interleaves between the fence, the upload, the checked snapshots
    // and the history witness; one `await` slipped in here would reopen exactly the window the
    // fence exists to close.
    const body = runWholeLayerPixelOpBody(await canvasSource());
    const fence = body.indexOf('const mutationState = useEditorStore.getState();');
    const transaction = body.indexOf('commitWitness = commitWholeLayerPixelOpTransaction({');
    expect(fence, 'the publication fence must exist').toBeGreaterThan(-1);
    expect(transaction, 'the transaction must follow it').toBeGreaterThan(fence);
    expect(body.slice(fence, transaction)).not.toMatch(/\bawait\b/);
  });

  it('keeps the readback on this thread and transfers only a dedicated copy', async () => {
    // The original readback is the rollback oracle the transaction verifies against. Transferring
    // its buffer would detach it, and the rollback check would then compare against nothing.
    const body = runWholeLayerPixelOpBody(await canvasSource());
    expect(body).toContain('staged.original = sourcePixels;');
    expect(body).toContain('staged.copy = new Uint8ClampedArray(sourcePixels.data.buffer.slice(0));');
    expect(body).toContain('pixels: copy,');
    expect(body).toContain('original: sourcePixels,');
  });

  it('aborts an in-flight job the moment its document stops being current', async () => {
    // The publication fence would refuse the result anyway; this is what stops a worker burning a
    // core for a second on a result that can never be applied, and it is what bumps the generation
    // so an A→B→A switch back to a structurally identical document cannot revive the old reply.
    const canvas = await canvasSource();
    const effect = canvas.indexOf("if (host?.busy) host.cancel('The active document changed, so the filter was cancelled.');");
    expect(effect, 'the document-invalidation abort must exist').toBeGreaterThan(-1);
    expect(canvas.slice(effect, effect + 200)).toContain('}, [document]);');
  });

  it('disposes the worker when the view closes, and re-arms on remount', async () => {
    // React 18 StrictMode mounts, unmounts and mounts again in development. A closed flag that is
    // only ever set would stay set for the life of the second tree and refuse every filter.
    const canvas = await canvasSource();
    const effect = canvas.slice(canvas.indexOf('wholeLayerWorkerClosedRef.current = false;'));
    expect(effect.slice(0, 2000)).toContain('wholeLayerWorkerClosedRef.current = true;');
    expect(effect.slice(0, 2000)).toContain('wholeLayerWorkerHostRef.current?.dispose();');
  });
});
