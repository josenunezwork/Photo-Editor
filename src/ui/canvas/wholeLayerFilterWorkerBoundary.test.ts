import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

async function canvasSource(): Promise<string> {
  return readFile(resolve(root, 'src/ui/canvas/CanvasView.tsx'), 'utf8');
}

/**
 * The body of `runWholeLayerPixelOp`, from its declaration to its dependency array, continued by the admitted part it
 * hands to the lazily loaded `wholeLayerPixelOpRun.ts`: the order a run executes them in.
 */
async function runWholeLayerPixelOpBody(source: string): Promise<string> {
  const start = source.indexOf('const runWholeLayerPixelOp = useCallback(');
  expect(start, 'runWholeLayerPixelOp must exist').toBeGreaterThan(-1);
  const end = source.indexOf('const wholeLayerFilterActions = useMemo(', start);
  expect(end, 'the action map must follow the runner').toBeGreaterThan(start);
  const run = await readFile(resolve(root, 'src/ui/canvas/pixelOps/wholeLayerPixelOpRun.ts'), 'utf8');
  const admitted = run.indexOf('export async function executeWholeLayerPixelOp(');
  expect(admitted, 'the admitted part must exist').toBeGreaterThan(-1);
  const body = source.slice(start, end);
  expect(body.match(/return await runModule\.executeWholeLayerPixelOp\(/g) ?? []).toHaveLength(1);
  return body + run.slice(admitted);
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
    expect(canvas.match(/await Promise\.all\(\[\s*import\('\.\/pixelOps\/wholeLayerFilterWorkerFactory'\)/g) ?? []).toHaveLength(2);
    // The host type may be imported, but only as a type — a value import would drag the host and
    // the protocol onto the boot path with it.
    expect(canvas).toMatch(/import type \{ WholeLayerFilterWorkerHost \} from '\.\/pixelOps\/wholeLayerFilterWorkerHost'/);
  });

  it('holds the live-raster fence at both fences, not just the first', async () => {
    // A paint, clone or liquify gesture writes GPU coverage on every pointer event and publishes
    // to history only when the gesture ends, so the document revision can be unchanged while the
    // layer's pixels are not. A document/revision check alone would let a worker result computed
    // from the pre-stroke layer overwrite the stroke.
    const body = await runWholeLayerPixelOpBody(await canvasSource());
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
    const body = await runWholeLayerPixelOpBody(await canvasSource());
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
    const body = await runWholeLayerPixelOpBody(await canvasSource());
    const fence = body.indexOf('const mutationState = useEditorStore.getState();');
    const transaction = body.indexOf('commitWitness = commitWholeLayerPixelOpTransaction({');
    expect(fence, 'the publication fence must exist').toBeGreaterThan(-1);
    expect(transaction, 'the transaction must follow it').toBeGreaterThan(fence);
    expect(body.slice(fence, transaction)).not.toMatch(/\bawait\b/);
  });

  it('transfers the readback itself and proves rollback on the GPU, not from a CPU duplicate', async () => {
    // The transaction once verified rollback against the original CPU readback, so the worker got
    // a dedicated copy. Rollback is now proven bit-exact on the GPU against the backup snapshot
    // (`verifyRollback`), which made that duplicate a never-read copy of the whole layer on the
    // main thread. The readback's buffer is transferred, so it is detached here: offering it as
    // `original` would compare against nothing, and dropping `verifyRollback` would leave no proof.
    const body = await runWholeLayerPixelOpBody(await canvasSource());
    expect(body).toContain('staged.original = stageWholeLayerReadbackForWorker(sourcePixels);');
    expect(body).not.toMatch(/\.buffer\.slice\(/);
    expect(body).toContain('pixels: sourcePixels.pixels,');
    expect(body).toContain('original: null,');
    expect(body).toContain('verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),');
  });

  it('aborts an in-flight job the moment its document stops being current', async () => {
    // The publication fence would refuse the result anyway; this is what stops a worker burning a
    // core for a second on a result that can never be applied, and it is what bumps the generation
    // so an A→B→A switch back to a structurally identical document cannot revive the old reply.
    const canvas = await canvasSource();
    const effect = canvas.indexOf("if (host?.busy) host.cancel('The active document changed, so the filter was canceled.');");
    expect(effect, 'the document-invalidation abort must exist').toBeGreaterThan(-1);
    expect(canvas.slice(effect, effect + 200)).toContain('}, [document]);');
  });

  it('mints the job identity before the Cancel control is exposed', async () => {
    // PERF1/F7. `WholeLayerFilterWorkerHost.cancel()` on an IDLE host records nothing but a
    // generation bump — no flag, no pending promise to reject. So an identity minted after the
    // two-frame `deferHeavyWork` yield carries the already-bumped generation, `run`'s
    // `identity.generation !== this.#generation` refusal compares equal, and the job the operator
    // just cancelled is admitted anyway. Cancel is clickable a full frame before the deferred
    // callback runs (longer when the main thread is stalled — exactly the operator who reaches for
    // it), so the mint must happen while the pre-cancel generation is still current.
    //
    // It must nonetheless stay AFTER the awaited worker-factory import and the `workerHost.busy`
    // early return: above those it would either call a method on a host that does not exist yet or
    // burn a request id on a path that never runs.
    const body = await runWholeLayerPixelOpBody(await canvasSource());
    const busy = body.indexOf('if (workerHost.busy) {');
    const mint = body.indexOf('const identity = workerHost.nextIdentity(');
    const cancellable = body.indexOf('setCancellableBusyWork({');
    const defer = body.indexOf('await deferHeavyWork(');
    expect(busy, 'the busy early return must exist').toBeGreaterThan(-1);
    expect(mint, 'the identity must be minted after the busy early return').toBeGreaterThan(busy);
    expect(cancellable, 'Cancel must be exposed only after the identity is minted').toBeGreaterThan(mint);
    expect(defer, 'the yield must follow the Cancel registration').toBeGreaterThan(cancellable);
    // One mint only: a second call below the yield would re-stamp the post-cancel generation.
    expect(body.match(/workerHost\.nextIdentity\(/g) ?? []).toHaveLength(1);
  });

  it('refuses a job cancelled before admission, before paying for the readback', async () => {
    // Two arms of `workerHost.generation !== identity.generation` must survive: the pre-admission
    // one inside the deferred callback (which is what saves the full-layer GPU→CPU readback and the
    // full-layer copy) and the publication fence (which catches a cancel landing during the worker
    // round trip). Neither is redundant and neither may be deleted as such.
    const body = await runWholeLayerPixelOpBody(await canvasSource());
    expect(body.match(/workerHost\.generation !== identity\.generation/g) ?? []).toHaveLength(2);

    const defer = body.indexOf('await deferHeavyWork(');
    const stop = body.indexOf('assertDocumentMutationAuthority', defer);
    const preAdmission = body.indexOf('if (workerHost.generation !== identity.generation) {', defer);
    const readback = body.indexOf('compositor.readLayerPixelsSrgb(liveLayer)');
    expect(stop, 'Stop must be asserted first inside the deferred callback').toBeGreaterThan(defer);
    // Stop wins before identity checks; the identity check wins before the readback and the copy.
    expect(preAdmission, 'the pre-admission fence must follow the Stop assertions').toBeGreaterThan(stop);
    expect(readback, 'the readback must follow the pre-admission fence').toBeGreaterThan(preAdmission);
    expect(body.slice(preAdmission, readback)).toContain('cancelledBeforeAdmission = true;');

    // An honoured Cancel is not a failure. `noOpReason` is surfaced with `showToast(..., 'error')`,
    // so reusing it here would turn the operator's own Cancel into a red error toast; this path
    // reports 'info', matching the worker's own `kind: 'cancelled'` outcome.
    const flag = body.indexOf('let cancelledBeforeAdmission = false;');
    const honoured = body.indexOf('if (cancelledBeforeAdmission) {');
    const noOpBlock = body.indexOf('if (noOpReason || !sourcePixels) {');
    expect(flag, 'the pre-admission cancel flag must exist').toBeGreaterThan(-1);
    expect(honoured, 'the continuation must honour the flag').toBeGreaterThan(flag);
    expect(noOpBlock, 'it must be honoured before the read-failure branch').toBeGreaterThan(honoured);
    const honouredBlock = body.slice(honoured, noOpBlock);
    expect(honouredBlock).toContain("showToast(reason, 'info');");
    expect(honouredBlock, 'an honoured Cancel must never raise an error toast').not.toMatch(/showToast\([^)]*'error'\)/);
    expect(honouredBlock.match(/showToast\(/g) ?? []).toHaveLength(1);
    expect(honouredBlock).toContain('return canvasActionNoOp(reason, revisionBefore);');
  });

  it('fails fast on a non-overlapping selection before paying for the GPU readback', async () => {
    const body = await runWholeLayerPixelOpBody(await canvasSource());
    const defer = body.indexOf('await deferHeavyWork(');
    const identityFence = body.indexOf('noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;', defer);
    const coverageCheck = body.indexOf('const coverage = wholeLayerFilterCoverage(', defer);
    const readback = body.indexOf('compositor.readLayerPixelsSrgbAsync(liveLayer', defer);

    expect(identityFence, 'the identity fence must precede the coverage check').toBeGreaterThan(defer);
    expect(coverageCheck, 'wholeLayerFilterCoverage must be checked inside deferHeavyWork').toBeGreaterThan(identityFence);
    expect(readback, 'readLayerPixelsSrgbAsync must follow the coverage check').toBeGreaterThan(coverageCheck);
    expect(body.slice(coverageCheck, readback)).toContain("=== 'none'");
    expect(body.slice(coverageCheck, readback)).toContain("noOpReason = 'The selection does not overlap the active layer.';");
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
