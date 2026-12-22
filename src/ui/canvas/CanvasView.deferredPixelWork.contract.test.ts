import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { contentAwareScaleBusyLabel, contentAwareScaleDocumentChangedMessage, contentAwareScalePublicationFailedMessage, contentAwareScaleSuccessMessage } from './contentAwareScaleCopy';
/**
 * Source-level contracts for the two `deferHeavyWork` callers that read pixels.
 *
 * Both properties below are *orderings* — which read happens on which side of a yield, and which
 * inputs a plan is derived from. `CanvasView.tsx` is a 10k-line component with no unit harness, so
 * no runtime assertion in this repo can observe either one; `wholeLayerFilterWorkerBoundary` and
 * `regionalGaussianBlurBoundary` next door establish the pattern for exactly this situation.
 *
 * Each expectation corresponds to a way the property could be quietly undone by a later edit that
 * still typechecks and still passes every other test in the corpus.
 */
const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

function sliceBetween(start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from, `${start} must exist`).toBeGreaterThan(-1);
  const to = source.indexOf(end, from);
  expect(to, `${end} must follow ${start}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

/** The body of `runSelectionFill`, from its declaration to the first command that wraps it. */
function runSelectionFillBody(): string {
  return sliceBetween('const runSelectionFill = useCallback(', 'const contentAwareFill = useCallback(');
}

/** The body of `contentAwareScale`, from its declaration to the callback that follows it. */
function contentAwareScaleBody(): string {
  return sliceBetween('const contentAwareScale = useCallback(', 'const extractImagePalette = useCallback(');
}

describe('the selection-fill heavy-work boundary in CanvasView', () => {
  it('refuses hidden targets before deferring the fill or reading the layer', () => {
    const body = runSelectionFillBody();
    const start = body.indexOf('if (!layerHasVisibleAncestry(currentDocument, layer)) {');
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(body.indexOf('await deferHeavyWork('));
    const block = body.slice(start, body.indexOf('\n      }\n', start));
    expect(block).toContain("showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');");
    expect(block).toContain('return canvasActionNoOp(HIDDEN_DRAWABLE_EDIT_NOTICE, revisionBefore);');
  });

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

  it('reads the layer pixels only after the post-yield fence, never before the yield', () => {
    // Two things break when the readback sits above `deferHeavyWork`: the synchronous GPU→CPU
    // stall lands on the frame the busy overlay needs in order to paint, and the snapshot is up
    // to ~250 ms old by the time `prepareSelectionFill` consumes it (`deferHeavyWork`'s timeout
    // fallback on a backgrounded tab). The second is the data-loss half.
    const body = runSelectionFillBody();
    expect(body.match(/const sourcePixels = /g) ?? []).toHaveLength(1);

    const defer = body.indexOf('await deferHeavyWork(');
    const fence = body.indexOf('if (live.document !== currentDocument');
    const readback = body.indexOf('const sourcePixels = (rect: RectShape) => compositor.readLayerRegionPixelsSrgb(liveLayer, rect)');
    expect(fence, 'the identity fence must be inside the deferred callback').toBeGreaterThan(defer);
    expect(readback, 'the readback must follow the identity fence').toBeGreaterThan(fence);
    // Every read of the layer, region or whole, comes after the fence.
    for (const read of body.matchAll(/readLayer(?:Region)?PixelsSrgb\(/g)) expect(read.index).toBeGreaterThan(fence);
    // The fill consumes the layer the fence just proved live, so a retained pre-yield capture
    // cannot be smuggled back in by re-pointing the readback at it.
    expect(body).toContain('prepareSelectionFill(liveLayer, sourcePixels, selection, kind)');
  });

  it('refuses a fill that would overwrite a live gesture, as info rather than error', () => {
    // An unfinished stroke is a "not yet", not a failure — the same call the honoured-Cancel path
    // in `runWholeLayerPixelOp` makes. It must still be a real no-op outcome, not a silent return,
    // so an automation caller sees the refusal instead of an unexplained unchanged revision.
    const body = runSelectionFillBody();
    const start = body.indexOf('if (hasActiveRasterEditSession(layer.id)) {');
    expect(start, 'the pre-admission refusal must exist').toBeGreaterThan(-1);
    // Bounded by the refusal's own closing brace (six-space indent), not by the yield: an
    // unrelated statement between the two must not be able to satisfy or break this.
    const block = body.slice(start, body.indexOf('\n      }\n', start));
    expect(block).toContain("showToast(reason, 'info');");
    expect(block, 'a live gesture is not an error').not.toMatch(/showToast\([^)]*'error'\)/);
    expect(block).toContain('return canvasActionNoOp(reason, revisionBefore);');
  });
});

describe('red-eye removal admission in CanvasView', () => {
  it('refuses hidden targets before planning or reading the retouch', () => {
    const body = sliceBetween('const redEyeRemoval = useCallback(', 'const runWholeLayerPixelOp = useCallback(');
    const start = body.indexOf('if (!layerHasVisibleAncestry(document, layer)) {');
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(body.indexOf('redEyeSelectionRegion('));
    const block = body.slice(start, body.indexOf('\n    }\n', start));
    expect(block).toContain("showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');");
    expect(block).toContain('return canvasActionNoOp(HIDDEN_DRAWABLE_EDIT_NOTICE, document.revision);');
  });
});

describe('the content-aware scale working-resolution plan in CanvasView', () => {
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
    expect(contentAwareScaleDocumentChangedMessage).toBeTruthy();
    expect(body).toContain("showToast(contentAwareScaleDocumentChangedMessage, 'info')");
  });

  it('preallocates redo history, publishes only after the final synchronous fence, and does not retain an unpublished layer', () => {
    const body = contentAwareScaleBody();
    const commit = body.indexOf('const witness = commitCompletedDocumentResourceCommand(');
    const noWitness = body.indexOf('if (!witness) {');
    const retire = body.indexOf('compositor.disposeLayerResource(layer.id);');
    const success = body.indexOf('showDocumentEditSuccess(showToast, contentAwareScaleSuccessMessage');

    expect(commit, 'the store publication must be observed').toBeGreaterThan(-1);
    expect(noWitness, 'a missing publication witness must be handled').toBeGreaterThan(commit);
    expect(retire, 'the provisional uploaded resource must be retired').toBeGreaterThan(noWitness);
    expect(success, 'the success toast must remain after publication handling').toBeGreaterThan(noWitness);
    expect(body).toContain('additionalCommandHistoryBytes: finalOutputBytes');
    expect(body).toContain('pixels.byteLength,');
    const finalFence = body.lastIndexOf('assertDocumentMutationAuthority();');
    expect(body.match(/assertDocumentMutationAuthority\(\);/g) ?? []).toHaveLength(2);
    expect(finalFence, 'the final mutation authority fence must exist').toBeGreaterThan(-1);
    expect(body.indexOf('compositor.uploadPixelsToLayer(layer.id', finalFence)).toBeGreaterThan(finalFence);
    expect(contentAwareScalePublicationFailedMessage).toBeTruthy();
    expect(body).toContain("showToast(contentAwareScalePublicationFailedMessage, 'error')");
  });

  it('routes the source through the cooperative iterator and retains owner-checked cancellation cleanup', () => {
    const body = contentAwareScaleBody();
    expect(body).toContain('contentAwareScaleWorkSteps(source, safeWidth, safeHeight)');
    expect(body).toContain('drainCooperatively(');
    expect(body).toContain('cancel: () => cancelContentAwareScale(controller)');
    expect(body).toContain('contentAwareScaleOperationRef.current === controller');
    expect(body).toContain('current?.owner === controller ? null : current');
    expect(body).toContain('const witnessedCommand = commandPublishedForWitness(publishedWitness);');
    expect(body).toContain('state.history.undoStack.includes(witnessedCommand)');
    expect(body).toContain('state.history.redoStack.includes(witnessedCommand)');
    expect(body).toContain('state.document?.layers.some((entry) => entry.id === layer.id) === true');
    expect(body).toContain('const witnessedCommand = commandPublishedForWitness(witness);');
    expect(body).toContain('compositor.disposeLayerResource(layer.id);');
    expect(body).not.toContain('seamCarve(');
    expect(body).not.toContain('resampleBilinear(');
    expect(contentAwareScaleBusyLabel).toBeTruthy();
    expect(contentAwareScaleSuccessMessage(4, 5)).toBe('Content-Aware Scale resized the image to 4 × 5 px.');
  });

  it('keeps the full cooperative interval busy, tears it down on document lifecycle changes, and blocks reciprocal filter overlap', () => {
    const body = contentAwareScaleBody();
    const controller = body.indexOf('const controller = new AbortController();');
    const outerBusy = body.indexOf('deferHeavyWorkRef.current.add(busyEntry);');
    const iterator = body.indexOf('await drainCooperatively(');
    const cleanup = body.indexOf('deferHeavyWorkRef.current.delete(busyEntry);');

    expect(outerBusy, 'an outer busy entry must cover the cooperative interval').toBeGreaterThan(controller);
    expect(iterator, 'the iterator must run while the outer busy entry is retained').toBeGreaterThan(outerBusy);
    expect(cleanup, 'the outer busy entry must retire only in owner cleanup').toBeGreaterThan(iterator);
    expect(source).toContain('contentAwareScaleOperationRef.current?.abort();');
    expect(source).toContain('if (contentAwareScaleOperationRef.current) {');
    expect(body).toContain('deferHeavyWorkRef.current.size > 0');
    expect(source).toContain('contentAwareScaleCancelLabel');
    expect(source).toContain('pointer-events-auto h-8 rounded');
  });
});

describe('the whole-layer filter readback in CanvasView', () => {
  it.each([
    ['runWholeLayerPixelOp', 'const runWholeLayerPixelOp = useCallback(', 'const wholeLayerFilterActions = useMemo(', 'wholeLayerPixelOpRun.ts'],
    ['matchColorToBelow', 'const matchColorToBelow = useCallback(', 'const pasteImageFromClipboard = useCallback(', 'matchColorRun.ts'],
  ])('%s hands the readback to the worker without duplicating the layer on the main thread', (_name, start, end, run) => {
    // A `buffer.slice(0)` here is a synchronous copy of the whole layer (192 MB at 48 MP) before the
    // worker starts, kept alive until the filter ends. The duplicate was never read: both callers
    // pass `verifyRollback`, so the transaction proves rollback on the GPU against the backup.
    const body = sliceBetween(start, end) + readFileSync(new URL(`./pixelOps/${run}`, import.meta.url), 'utf8');
    expect(body).not.toMatch(/\.buffer\.slice\(/);
    expect(body).toContain('stageWholeLayerReadbackForWorker(');
    // The transferred readback is detached, so it must not be offered as the CPU rollback oracle…
    expect(body).toContain('original: null,');
    // …which is only sound while the GPU rollback check is supplied.
    expect(body).toContain('verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),');
    // And the reply's size is checked against the recorded length, not the emptied view.
    expect(body).not.toMatch(/Pixels\.data\.byteLength/);
  });
});

describe('drawing a layer while its box is dragged in CanvasView', () => {
  it('draws the plain way only while a resize is in flight, and once more the good way when it ends', () => {
    const body = sliceBetween('const renderFrame = (nowMs: number) => {', 'renderNowRef.current = renderFrame;');
    expect(body).toContain("transforming.mode !== 'rotate' && transforming.mode !== 'quad-move'");
    expect(body).toContain('if (resizingLayerId === null && resizingLayerDrawn) dirtyRef.current = true;');
    expect(body.indexOf('resizingLayerDrawn) dirtyRef.current = true;')).toBeLessThan(body.indexOf('if (compositor && dirtyRef.current'));
    expect(body).toContain('compositor.render(renderDocument, latest.viewport, latest.canvasSize, resizingLayerId);');
    expect(body).toContain('resizingLayerDrawn = resizingLayerId !== null;');
  });
});

describe('the open photo\'s renderer for Keep in CanvasView', () => {
  it('can also draw the photo the way it was drawn before small layers were averaged', () => {
    // Without it, Keep calls a photo changed when its result was prepared on the earlier drawing.
    const body = sliceBetween('projectMethodRenderer: () => {', 'applyAskSetFullSize: async');
    expect(body).toContain('readEarlierCompositePixelsSrgb: document => renderer.readEarlierCompositePixelsSrgb(document)');
  });
});
