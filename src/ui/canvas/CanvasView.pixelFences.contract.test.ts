import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Source-level guards for the pixel edits in CanvasView that wait before they write a whole layer.
 *
 * Each case is an ordering whose loss would silently overwrite a stroke, or write a result onto another document, with
 * a success message and a clean History entry. CanvasView has no unit harness, so no runtime test can observe it.
 */
const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

const contentAwareScale = readFileSync(new URL('./hooks/useContentAwareScale.ts', import.meta.url), 'utf8');

function sliceBetween(start: string, end: string, text = source): string {
  const from = text.indexOf(start);
  expect(from, `${start} must exist`).toBeGreaterThan(-1);
  const to = text.indexOf(end, from);
  expect(to, `${end} must follow ${start}`).toBeGreaterThan(from);
  return text.slice(from, to);
}

/** The body of `runSelectionFill`, from its declaration to the first command that wraps it. */
function runSelectionFillBody(): string {
  return sliceBetween('const runSelectionFill = useCallback(', 'const contentAwareFill = useCallback(');
}

/** The body of `contentAwareScale`, from its declaration to the hook's return. */
function contentAwareScaleBody(): string {
  return sliceBetween('const contentAwareScale = useCallback(', 'return contentAwareScale;', contentAwareScale);
}

/**
 * The body of `runWholeLayerPixelOp`, from its declaration to the action map that follows it, continued by the admitted
 * part it hands to the lazily loaded `wholeLayerPixelOpRun.ts`: the order a run executes them in.
 */
function runWholeLayerPixelOpBody(): string {
  const caller = sliceBetween('const runWholeLayerPixelOp = useCallback(', 'const wholeLayerFilterActions = useMemo(');
  expect(caller.match(/return await runModule\.executeWholeLayerPixelOp\(/g) ?? [], 'the runner must hand over exactly once').toHaveLength(1);
  const run = readFileSync(new URL('./pixelOps/wholeLayerPixelOpRun.ts', import.meta.url), 'utf8');
  const admitted = run.indexOf('export async function executeWholeLayerPixelOp(');
  expect(admitted, 'the admitted part must exist').toBeGreaterThan(-1);
  return caller + run.slice(admitted);
}

describe('selection fill in CanvasView', () => {
  it('holds the live-raster fence before admission and again after the yield', () => {
    // A paint, clone or liquify gesture writes GPU coverage on every pointer event and publishes
    // to history only when the gesture ends, so `document.revision` can be unchanged while the
    // layer's pixels are not. The document/revision/bridge/lock checks this fill already had
    // therefore do NOT see a live stroke, and the full-layer fallback below rewrites every texel
    // of the layer — so a stroke painted during the yield would be discarded silently, under a
    // success toast and a clean history entry. Same predicate, same reason, as
    // `runWholeLayerPixelOp` and the reviewed Content-Aware Fill / Regional Blur paths.
    const body = runSelectionFillBody();
    expect(body).toContain('const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId');
    expect(body).toContain('cloneRef.current?.layerId === layerId');
    expect(body).toContain('liquifyRef.current?.layerId === layerId');
    // Exactly two CALL sites — once before the yield is paid for, once inside the post-yield
    // fence. The declaration above is `= (layerId: string): boolean =>`, so it does not match.
    expect(body.match(/hasActiveRasterEditSession\(/g) ?? []).toHaveLength(2);

    const preAdmission = body.indexOf('if (hasActiveRasterEditSession(layer.id)) {');
    const defer = body.indexOf('await deferHeavyWork(');
    const postYield = body.indexOf('hasActiveRasterEditSession(liveLayer.id)');
    expect(preAdmission, 'the pre-admission refusal must exist').toBeGreaterThan(-1);
    expect(defer, 'the yield must follow the pre-admission refusal').toBeGreaterThan(preAdmission);
    expect(postYield, 'the fence inside the callback must re-check it').toBeGreaterThan(defer);
  });

  it('reads the layer pixels asynchronously only after the post-yield fence, waits after staging backup, and writes without yielding', () => {
    const body = runSelectionFillBody();
    expect(body.match(/const sourcePixels = /g) ?? []).toHaveLength(1);

    const defer = body.indexOf('await deferHeavyWork(');
    const fence = body.indexOf('if (live.document !== currentDocument');
    const readback = body.indexOf('readLayerRegionPixelsSrgbAsync(liveLayer, rect)');
    expect(fence, 'the identity fence must be inside the deferred callback').toBeGreaterThan(defer);
    expect(readback, 'the async readback must follow the identity fence').toBeGreaterThan(fence);
    // The fill asks the async region reader (never sync readLayerRegionPixelsSrgb).
    expect(body).not.toContain('readLayerRegionPixelsSrgb(');
    for (const read of body.matchAll(/readLayer(?:Region)?PixelsSrgb(?:Async)?\(/g)) expect(read.index).toBeGreaterThan(fence);
    expect(body).toContain('prepareSelectionFillAsync(liveLayer, sourcePixels, selection, kind, signal, isLive)');
    expect(body).toContain('stageSelectionFillBackup(resourceBridge, layer.id)');
    expect(body).toContain('graphicsCaughtUp(compositor, signal)');
    expect(body).toContain('disposeBackup: (id) => resourceBridge.disposeBackup(id)');
    const writeStart = body.indexOf('const { result, backupId } = ready;');
    const historyCall = body.indexOf('await engine.settleSelectionFillHistory(', writeStart);
    expect(writeStart, 'post-fence write block must exist').toBeGreaterThan(fence);
    expect(historyCall, 'async history settlement must follow the synchronous layer write').toBeGreaterThan(writeStart);
    expect(body.slice(writeStart, historyCall)).not.toMatch(/\bawait\b/);
  });
});

describe('Content-Aware Scale in CanvasView', () => {
  it('reserves cancellation before the busy yield and re-establishes its exact document, epoch, resource, and raster fence', () => {
    // The scale dialog captures its document before `deferHeavyWork` gives the
    // browser two frames to paint. A layer stroke can begin in that interval
    // without changing the document revision, and a document command can
    // replace the object outright. Either one makes the captured composite an
    // unsafe predecessor for a flattening operation.
    const body = contentAwareScaleBody();
    const controller = body.indexOf('const controller = new AbortController();');
    const reserve = body.indexOf('contentAwareScaleOperationRef.current = controller;');
    const defer = body.indexOf('await deferHeavyWork(contentAwareScaleBusyLabel');
    const fence = body.indexOf('if (controller.signal.aborted || !workIsCurrent())');
    const readback = body.indexOf('readCompositePixelsSrgb(');

    expect(controller, 'the operation controller must be minted').toBeGreaterThan(-1);
    expect(reserve, 'the operation token must be reserved before work').toBeGreaterThan(controller);
    expect(defer, 'the busy yield must exist').toBeGreaterThan(reserve);
    expect(fence, 'the deferred callback must fence its captured document').toBeGreaterThan(defer);
    expect(readback, 'the composite readback must follow that fence').toBeGreaterThan(fence);
    expect(body).toContain('rasterEditActive: sourceDocumentEditIsActive()');
    expect(body).toContain('documentReplacementEpoch: live.documentReplacementEpoch');
    expect(body).toContain('resourceBridge: live.resourceBridge');
    expect(body).toContain('compositorHealthy: !compositor.isContextLost()');
    expect(body).toContain('compositor.captureDocumentResourceWitness(currentDocument)');
    expect(body).toContain('compositor.documentResourceWitnessMatches(sourceResourceWitness');
  });
});

describe('whole-layer filters in CanvasView', () => {
  it('holds the live-raster fence at both fences, not just the first', () => {
    // A paint, clone or liquify gesture writes GPU coverage on every pointer event and publishes
    // to history only when the gesture ends, so the document revision can be unchanged while the
    // layer's pixels are not. A document/revision check alone would let a worker result computed
    // from the pre-stroke layer overwrite the stroke.
    const body = runWholeLayerPixelOpBody();
    expect(body).toContain('const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId');
    expect(body).toContain('cloneRef.current?.layerId === layerId');
    expect(body).toContain('liquifyRef.current?.layerId === layerId');
    // Exactly two CALL sites — once before the readback, once immediately before the upload. The
    // declaration above is `= (layerId: string) =>`, so it does not match this pattern.
    expect(body.match(/hasActiveRasterEditSession\(/g) ?? []).toHaveLength(2);
  });

  it('compares the document by object identity at the publication fence', () => {
    // The store's resource-only commit explicitly cannot use its exact-predecessor check after the
    // GPU has been mutated, so a stale result is NOT rejected downstream. An A→B→A switch produces
    // a document equal on every scalar; only `!==` on the retained object catches it.
    const body = runWholeLayerPixelOpBody();
    expect(body).toContain('|| mutationDocument !== currentDocument');
    expect(body).toContain('|| mutationDocument.revision !== currentDocument.revision');
    expect(body).toContain('if (workerHost.generation !== identity.generation) {');
    expect(body).toContain('|| compositor.isContextLost()');
  });

  it('admits no yield between the publication fence and the checked transaction', () => {
    // This is the property the whole design rests on. `commitWholeLayerPixelOpTransaction`'s
    // contract is that nothing interleaves between the fence, the upload, the checked snapshots
    // and the history witness; one `await` slipped in here would reopen exactly the window the
    // fence exists to close.
    const body = runWholeLayerPixelOpBody();
    const fence = body.indexOf('const mutationState = useEditorStore.getState();');
    const transaction = body.indexOf('commitWitness = commitWholeLayerPixelOpTransaction({');
    expect(fence, 'the publication fence must exist').toBeGreaterThan(-1);
    expect(transaction, 'the transaction must follow it').toBeGreaterThan(fence);
    expect(body.slice(fence, transaction)).not.toMatch(/\bawait\b/);
  });

  it('aborts an in-flight job the moment its document stops being current', () => {
    // The publication fence would refuse the result anyway; this is what stops a worker burning a
    // core for a second on a result that can never be applied, and it is what bumps the generation
    // so an A→B→A switch back to a structurally identical document cannot revive the old reply.
    const canvas = source;
    const effect = canvas.indexOf("if (host?.busy) host.cancel('The active document changed, so the filter was canceled.');");
    expect(effect, 'the document-invalidation abort must exist').toBeGreaterThan(-1);
    expect(canvas.slice(effect, effect + 200)).toContain('}, [document]);');
  });
});
