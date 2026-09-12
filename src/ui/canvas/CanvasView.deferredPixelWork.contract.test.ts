import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { contentAwareScaleDocumentChangedMessage, contentAwareScalePublicationFailedMessage } from './contentAwareScaleCopy';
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
    // to ~250 ms old by the time `fillSelectionRegion` consumes it (`deferHeavyWork`'s timeout
    // fallback on a backgrounded tab). The second is the data-loss half.
    const body = runSelectionFillBody();
    expect(body.match(/readLayerPixelsSrgb\(/g) ?? []).toHaveLength(1);
    expect(body.match(/const sourcePixels = /g) ?? []).toHaveLength(1);

    const defer = body.indexOf('await deferHeavyWork(');
    const fence = body.indexOf('if (live.document !== currentDocument');
    const readback = body.indexOf('const sourcePixels = compositor.readLayerPixelsSrgb(liveLayer);');
    expect(fence, 'the identity fence must be inside the deferred callback').toBeGreaterThan(defer);
    expect(readback, 'the readback must follow the identity fence').toBeGreaterThan(fence);
    // The fill consumes the layer the fence just proved live, so a retained pre-yield capture
    // cannot be smuggled back in by re-pointing the readback at it.
    expect(body).toContain('fillSelectionRegion(liveLayer, sourcePixels, selection, config, fill)');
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

describe('the content-aware scale working-resolution plan in CanvasView', () => {
  it('re-establishes its exact document and raster-gesture fence after the busy yield', () => {
    // The scale dialog captures its document before `deferHeavyWork` gives the
    // browser two frames to paint. A layer stroke can begin in that interval
    // without changing the document revision, and a document command can
    // replace the object outright. Either one makes the captured composite an
    // unsafe predecessor for a flattening operation.
    const body = contentAwareScaleBody();
    const defer = body.indexOf("deferHeavyWork('Content-aware scale'");
    const fence = body.indexOf('contentAwareScaleWorkIsCurrent(');
    const readback = body.indexOf('readCompositePixelsSrgb(');

    expect(fence, 'the deferred callback must fence its captured document').toBeGreaterThan(defer);
    expect(readback, 'the composite readback must follow that fence').toBeGreaterThan(fence);
    expect(body).toContain('rasterEditActive: sourceDocumentEditIsActive()');
    expect(contentAwareScaleDocumentChangedMessage).toBeTruthy();
    expect(body).toContain("showToast(contentAwareScaleDocumentChangedMessage, 'error')");
  });

  it('does not report success or retain an uploaded layer when publication has no witness', () => {
    const body = contentAwareScaleBody();
    const commit = body.indexOf('const witness = commitCompletedDocumentResourceCommand(');
    const noWitness = body.indexOf('if (!witness) {');
    const retire = body.indexOf('compositor.disposeLayerResource(layer.id);');
    const success = body.indexOf('showToast(`Content-aware scaled');

    expect(commit, 'the store publication must be observed').toBeGreaterThan(-1);
    expect(noWitness, 'a missing publication witness must be handled').toBeGreaterThan(commit);
    expect(retire, 'the provisional uploaded resource must be retired').toBeGreaterThan(noWitness);
    expect(success, 'the success toast must remain after publication handling').toBeGreaterThan(noWitness);
    expect(contentAwareScalePublicationFailedMessage).toBeTruthy();
    expect(body).toContain("showToast(contentAwareScalePublicationFailedMessage, 'error')");
  });

  it('derives the carve plan from the target as well as the source', () => {
    // F2. `planCarveWorking` is unit-tested in `src/lib/seamCarving.test.ts`, but nothing pinned
    // that this caller actually reaches it: reverting these three lines to the old inline cap
    // left every test in the corpus green. Both ends must flow into the plan, and both the
    // working source and the carve target must come back out of it — scaling only one end just
    // relocates the blow-up.
    const body = contentAwareScaleBody();
    expect(body).toContain('const plan = planCarveWorking(source.width, source.height, safeWidth, safeHeight);');
    expect(body).toContain('resampleBilinear(source, Math.round(source.width * plan.scale), Math.round(source.height * plan.scale))');
    expect(body).toContain('const carved = seamCarve(working, plan.width, plan.height);');
    expect(source).toMatch(/import \{[^}]*\bplanCarveWorking\b[^}]*\} from '@\/lib\/seamCarving'/);
  });

  it('keeps no source-only cap of its own', () => {
    // The pre-F2 shape, verbatim: a local 1000px constant, the SOURCE long edge, and a scale
    // derived from that edge alone. A 1000x1000 source grown to 4096x1000 sat under it and
    // carved at the full 4096px target — ~2.9e9 pixel visits, ~40 s inside one synchronous,
    // uncancellable `deferHeavyWork` callback.
    const body = contentAwareScaleBody();
    expect(body).not.toContain('Math.max(source.width, source.height)');
    expect(body).not.toMatch(/CARVE_CAP/);
    expect(body).not.toMatch(/workingScale/);
    // `seamCarve` is reached only through the plan; a target the caller scaled by hand is the
    // old shape wearing a new variable name.
    expect(body).not.toMatch(/seamCarve\(\s*working,\s*Math\./);
  });
});
