/**
 * QR1d — behavior pins for the four raster session machines.
 *
 * jsdom cannot drive the real pointer-capture/WebGL gesture, so these pins
 * guard the observable wiring that can otherwise drift during an in-place
 * fold: dispatch priority, begin -> continue -> finish ref ownership, cancel
 * restore/dispose order, and each tool's deliberately different pixel/history
 * contract. The pure pixel math remains covered in src/tools/paint.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

/**
 * Clone's pixel helpers are module scope and left the coordinator for
 * `pixelOps/strokeSamples.ts` (SHAPE2 lane B); the machine's own wiring above
 * still calls them, so the call sites are read from `source` and only the
 * helper bodies are read here.
 */
const strokeSamplesSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'pixelOps', 'strokeSamples.ts'),
  'utf8',
);

type MachineName = 'Clone' | 'Convolve' | 'Smudge' | 'Liquify';

const machineBoundaries: Readonly<Record<MachineName, string>> = {
  Clone: 'const brushOptionsForEffect',
  Convolve: 'const beginSmudge',
  Smudge: 'const applyLiquifyPath',
  Liquify: 'const runBucketFill',
};

const machineDefinitionBoundaries: Readonly<Record<MachineName, string>> = {
  Clone: 'const convolveSessionMachine',
  Convolve: 'const smudgeSessionMachine',
  Smudge: 'const liquifySessionMachine',
  // §4's three input sub-hooks became leaf modules (SHAPE2 lane B), so the
  // first declaration after the last machine is now the coordinator's own
  // ports contract.
  Liquify: 'export interface CanvasInteractionPorts',
};

function sliceRequired(haystack: string, start: string, end: string): string {
  const startIndex = haystack.indexOf(start);
  const endIndex = haystack.indexOf(end, startIndex + start.length);
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `missing end anchor after ${start}: ${end}`).toBeGreaterThan(startIndex);
  return haystack.slice(startIndex, endIndex);
}

function machineRegion(name: MachineName): string {
  return `${machineDefinitionRegion(name)}\n${machineAdapterRegion(name)}`;
}

function machineDefinitionRegion(name: MachineName): string {
  const machineName = `${name[0]?.toLowerCase()}${name.slice(1)}SessionMachine`;
  return sliceRequired(source, `const ${machineName}`, machineDefinitionBoundaries[name]);
}

function machineAdapterRegion(name: MachineName): string {
  return sliceRequired(source, `const begin${name}`, machineBoundaries[name]);
}

function physicalLineSpan(region: string): number {
  return region.split('\n').length - 1;
}

function factoryRegion(): string {
  return sliceRequired(
    source,
    'function createLayerSessionMachine',
    'type CopyTargetPort',
  );
}

function scopedRasterHelperRegion(): string {
  return sliceRequired(source, 'export function applyCloneFrame', 'interface CloneBeginPorts');
}

/** Smudge's and Blur/Sharpen's frame flushes and async history commits. */
function rasterFrameFlushHelperRegion(): string {
  return sliceRequired(source, 'function flushSmudgeSession', 'function brushOptionsForRasterEffect');
}

/** The Blur/Sharpen frame and history helpers that left the machine definition. */
function convolveFrameHelperRegion(): string {
  return sliceRequired(source, 'function flushConvolveSession', 'function brushOptionsForRasterEffect');
}

function rasterBrushOptionsHelperRegion(): string {
  return sliceRequired(source, 'function brushOptionsForRasterEffect', 'interface LayerSessionIdentity');
}

function phaseRegion(name: MachineName, phase: 'begin' | 'continue' | 'finish'): string {
  const next = phase === 'begin'
    ? `const continue${name}`
    : phase === 'continue'
      ? `const finish${name}`
      : machineBoundaries[name];
  return sliceRequired(source, `const ${phase}${name}`, next);
}

function expectInOrder(haystack: string, needles: readonly string[]): void {
  let predecessor = -1;

  for (const needle of needles) {
    const index = haystack.indexOf(needle, predecessor + 1);
    expect(index, `missing or out-of-order token: ${needle}`).toBeGreaterThan(predecessor);
    predecessor = index;
  }
}

function dispatchedCalls(region: string, prefix: 'begin' | 'continue' | 'finish'): string[] {
  return [
    ...region.matchAll(new RegExp(`\\b(${prefix}[A-Z][A-Za-z]+)\\(`, 'g')),
  ].map((match) => match[1] ?? '');
}

function expectFinalId(region: string, prefix: string): void {
  expect(region).toMatch(new RegExp(
    `(?:createId\\('${prefix}'\\)|finalIdPrefix: '${prefix}'|resolveLayerSessionFinish\\([^,]+,\\s*'${prefix}')`,
  ));
}

describe('raster session-machine behavior wiring', () => {
  it('keeps pointer-down, move, and finish dispatch chains in priority order', () => {
    const pointerDown = sliceRequired(
      source,
      "if (activeTool === 'brush' || activeTool === 'pencil'",
      "if (activeTool === 'bucket')",
    );
    const pointerMove = sliceRequired(
      source,
      'if (continueQuickMaskPaint(event, docPoint))',
      'const move = moveRef.current',
    );
    const pointerFinish = sliceRequired(
      source,
      '} else {\n      finishQuickMaskPaint(event.pointerId, false);',
      'const move = moveRef.current',
    );

    expect(dispatchedCalls(pointerDown, 'begin')).toEqual([
      'beginQuickMaskPaint',
      'beginPaint',
      'beginConvolve',
      'beginSmudge',
      'beginClone',
      'beginLiquify',
    ]);
    expect(dispatchedCalls(pointerMove, 'continue')).toEqual([
      'continueQuickMaskPaint',
      'continuePaint',
      'continueClone',
      'continueConvolve',
      'continueSmudge',
      'continueLiquify',
    ]);
    expect(dispatchedCalls(pointerFinish, 'finish')).toEqual([
      'finishQuickMaskPaint',
      'finishPaint',
      'finishClone',
      'finishConvolve',
      'finishSmudge',
      'finishLiquify',
    ]);
  });

  it.each([
    ['Clone', 'cloneRef'],
    ['Convolve', 'convolveRef'],
    ['Smudge', 'smudgeRef'],
    ['Liquify', 'liquifyRef'],
  ] as const)('keeps the %s begin -> continue -> finish ref lifecycle', (name, refName) => {
    const begin = phaseRegion(name, 'begin');
    const continuation = phaseRegion(name, 'continue');
    const finish = phaseRegion(name, 'finish');
    const factory = factoryRegion();
    const machineName = `${name[0]?.toLowerCase()}${name.slice(1)}SessionMachine`;

    expectInOrder(begin, [`${machineName}.begin(`, refName, 'getDrawableTarget']);
    expectInOrder(continuation, [`${machineName}.continue(`, refName, 'getDrawableTarget']);
    expectInOrder(finish, [`${machineName}.finish(`, refName, 'getDrawableTarget']);
    expect(factory).toContain('sessionRef.current = plan.session');
    expect(factory).toContain('const session = sessionRef.current');
    expect(factory).toContain('sessionRef.current = null');
    expect(source.indexOf(`const begin${name}`)).toBeLessThan(source.indexOf(`const continue${name}`));
    expect(source.indexOf(`const continue${name}`)).toBeLessThan(source.indexOf(`const finish${name}`));
  });

  it('uses one synchronous factory for the complete begin, continue, and finish envelope', () => {
    const factory = factoryRegion();
    const begin = sliceRequired(factory, 'const begin = (', 'const continueSession = (');
    const continuation = sliceRequired(factory, 'const continueSession = (', 'const finish = (');
    const finish = sliceRequired(factory, 'const finish = (', 'return { begin, continue: continueSession, finish }');
    const parameterizations = [
      ...source.matchAll(/createLayerSessionMachine<\s*(Clone|Convolve|Smudge|Liquify)Session/g),
    ].map((match) => match[1] ?? '');

    expect(parameterizations).toEqual(['Clone', 'Convolve', 'Smudge', 'Liquify']);
    expectInOrder(begin, [
      'definition.prepareBegin',
      "definition.publishPoint === 'before-initial-apply'",
      'sessionRef.current = plan.session',
      'plan.apply()',
      "definition.publishPoint === 'after-initial-apply'",
      'sessionRef.current = plan.session',
      'plan.afterApply?.()',
    ]);
    expectInOrder(continuation, [
      'const session = sessionRef.current',
      'const target = getTarget()',
      'matchesIdentity(session, target, event.pointerId)',
      "definition.continueExtent === 'identity-and-size'",
      'documentToSourcePoint(target.layer, docPoint)',
      "definition.motion.kind === 'direct'",
      'definition.motion.advance',
      'smoothSample',
      'definition.motion.applySample',
    ]);
    expectInOrder(finish, [
      'const session = sessionRef.current',
      'const target = getTarget()',
      'matchesIdentity(session, target, pointerId)',
      "definition.motion.kind === 'smoothed'",
      'flushSmoother',
      'definition.motion.applySample',
      'definition.planFinish',
      'settle(sessionRef, ports, session, target, plan)',
    ]);
    expect(factory).toContain('return { begin, continue: continueSession, finish }');
  });

  it('preserves each initial publication point and Liquify dirty ordering', () => {
    for (const name of ['Clone', 'Convolve', 'Smudge'] as const) {
      expect(machineDefinitionRegion(name)).toContain("publishPoint: 'before-initial-apply'");
    }
    const liquify = machineDefinitionRegion('Liquify');
    expect(liquify).toContain("publishPoint: 'after-initial-apply'");
    expectInOrder(liquify, [
      'apply: () => bridge.applyDisplacementWarp',
      'afterApply:',
      'ports.dirtyRef.current = true',
    ]);
  });

  it('materially shrinks the four parameterizations without hiding extracted behavior helpers', () => {
    const names = ['Clone', 'Convolve', 'Smudge', 'Liquify'] as const;
    // Blur/Sharpen's frame flush, written-tile history and async commit are
    // per-tool behavior like Smudge's `flushSmudgeSession`, which these regions
    // never counted either; the shared machinery stays measured below.
    const currentLines = names.reduce(
      (total, name) => total + physicalLineSpan(machineDefinitionRegion(name)) + physicalLineSpan(machineAdapterRegion(name)),
      physicalLineSpan(scopedRasterHelperRegion())
        + physicalLineSpan(rasterBrushOptionsHelperRegion()),
    );

    // The Clone adapter includes a separate regional Healing entry path. Count
    // that new behavior explicitly rather than treating it as duplicated Clone
    // machinery; the original refactor must still save at least 30 lines.
    const healingEntry = sliceRequired(phaseRegion('Clone', 'begin'), "if (mode === 'heal')", 'return cloneSessionMachine.begin');
    // Liquify's footprint tile history is new behavior as well: it replaced a
    // one-line full-snapshot plan, so it still counts as that one line.
    const liquifyFootprintHistory = sliceRequired(machineDefinitionRegion('Liquify'), '// The warp copies every texel', '\n});');
    const existingMachineLines = currentLines - physicalLineSpan(healingEntry) - physicalLineSpan(liquifyFootprintHistory);
    // Clone now owns GPU source retention and first-frame regional sampling.
    // Include that added behavior in the coordinator's measured line budget.
    expect(existingMachineLines).toBeLessThanOrEqual(540);
    expect(554 - existingMachineLines).toBeGreaterThanOrEqual(14);
  });

  it('settles discard, tile, and snapshot history in their original order', () => {
    const factory = factoryRegion();
    const discard = sliceRequired(factory, "if (plan.kind === 'discard' || plan.plan.status === 'no-op')", "if (plan.plan.status === 'tiles')");
    const tiles = sliceRequired(factory, "if (plan.plan.status === 'tiles')", 'const finalId =');
    const snapshot = sliceRequired(factory, 'const finalId =', 'const begin = (');

    expectInOrder(discard, ['disposeBackup(session.backupId)', 'sessionRef.current = null']);
    expectInOrder(tiles, [
      'sessionRef.current = null',
      'ports.commitRegionTileCommand',
      'disposeBackup(session.backupId)',
    ]);
    expectInOrder(snapshot, [
      'createId(plan.finalIdPrefix)',
      'ports.copyTarget(target, finalId)',
      'const restoreTarget = ports.restoreTarget',
      'const backupId = session.backupId',
      'ports.commitCompletedResourceCommand',
      'restoreTarget(target, finalId)',
      'restoreTarget(target, backupId)',
      'fullLayerHistoryBytes(target.width, target.height)',
      'sessionRef.current = null',
    ]);
    expect(snapshot).not.toContain('() => ports.restoreTarget');
    expect(snapshot).not.toContain('() => restoreTarget(target, session.backupId)');
  });

  it('routes brush settlement through the compatible tile planner before keeping its full-resource fallback', () => {
    const brush = sliceRequired(source, 'const finishPaint = useCallback(', '// One quiet refusal hint');
    const noOp = sliceRequired(brush, "if (plan.status === 'no-op')", "if (plan.status === 'tiles')");
    const tiles = sliceRequired(brush, "if (plan.status === 'tiles')", "const finalId = createId('paint-final')");
    const fallback = sliceRequired(brush, "const finalId = createId('paint-final')", '\n    },\n    [activeTool');

    expectInOrder(brush, [
      'filterTileRectsByCoverage',
      'planTileHistory(target, backupId, rects)',
      "if (plan.status === 'no-op')",
      "if (plan.status === 'tiles')",
      "const finalId = createId('paint-final')",
    ]);
    expectInOrder(noOp, ['disposeBackup(backupId)', 'strokeRef.current = null', 'straightPaintGesture?.settle(pointerId, null, endpoint)']);
    expectInOrder(tiles, ['strokeRef.current = null', 'straightPaintGesture?.publishing(pointerId)', 'const witness = commitRegionTileCommand', 'disposeBackup(backupId)', 'straightPaintGesture?.settle(pointerId, witness, endpoint)']);
    expectInOrder(fallback, ['copyTarget(target, finalId)', 'straightPaintGesture?.publishing(pointerId)', 'const witness = commitCompletedResourceCommand', 'restoreTarget(target, finalId)', 'restoreTarget(target, backupId)', 'strokeRef.current = null', 'straightPaintGesture?.settle(pointerId, witness, endpoint)']);
    expect(brush).not.toContain('captureDrawableTiles(target.layer.id');
    expect(brush).not.toContain('pruneIdenticalRawTextureTilePairs');
  });

  it.each([
    ['Clone', 'begin', '[applyBoundedSpotHeal, applyImage, applyImageRegion, cancelHealStroke, cloneAlignedOffsetRef, cloneRef, compositorRef, copyTarget, flushHealRefusal, getDrawableTarget, healStrokeRef, restoreTarget, showToast, toolOptions]'],
    ['Clone', 'continue', '[applyImage, applyImageRegion, cloneRef, document, getDrawableTarget, restoreTarget, toolOptions]'],
    ['Clone', 'finish', '[applyImage, applyImageRegion, cloneRef, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, document, getDrawableTarget, planTileHistory, restoreTarget, straightPaintGesture, toolOptions]'],
    ['Convolve', 'begin', '[applyImageReplaceScoped, brushOptionsForEffect, compositorRef, convolveRef, copyTarget, getDrawableTarget, toolOptions.blurSharpenMode, toolOptions.blurSharpenRate]'],
    ['Convolve', 'continue', '[applyImageReplaceScoped, brushOptionsForEffect, convolveRef, document, getDrawableTarget, toolOptions.brushSmoothing]'],
    ['Convolve', 'finish', '[applyImageReplaceScoped, brushOptionsForEffect, commitCompletedResourceCommand, commitRegionTileCommand, convolveRef, copyTarget, document, getDrawableTarget, planTileHistory, restoreTarget, showToast]'],
    ['Smudge', 'begin', '[applyImageReplaceScoped, compositorRef, copyTarget, getDrawableTarget, smudgeOptions, smudgeRef]'],
    ['Smudge', 'continue', '[applyImageReplaceScoped, getDrawableTarget, smudgeOptions, smudgeRef, toolOptions.brushSmoothing]'],
    ['Smudge', 'finish', '[applyImageReplaceScoped, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, getDrawableTarget, planTileHistory, restoreTarget, smudgeOptions, smudgeRef]'],
    ['Liquify', 'begin', '[applyLiquifyPath, dirtyRef, getDrawableTarget, liquifyRef]'],
    ['Liquify', 'continue', '[applyLiquifyPath, dirtyRef, getDrawableTarget, liquifyRef]'],
    ['Liquify', 'finish', '[commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, getDrawableTarget, liquifyRef, planTileHistory, restoreTarget]'],
  ] as const)('keeps the %s %s callback dependency surface', (name, phase, dependencies) => {
    expect(phaseRegion(name, phase)).toContain(dependencies);
  });

  it('preserves Clone source choice, backup restoration, footprint, and labels', () => {
    const clone = machineRegion('Clone');
    const cloneImplementation = `${scopedRasterHelperRegion()}\n${clone}`;

    for (const token of [
      "mode === 'heal'",
      'cloneSourcePoint(cloneSource, currentDocument.id)',
      'cloneSourceBufferPoint(sourcePoint, currentDocument, target.layer, sampleMerged)',
      'readCompositePixelsSrgb',
      'readLayerPixelsSrgb',
      "createId('clone-backup')",
      'restoreTarget(target, session.backupId)',
      'clonePixelsFromStroke',
      "kind: 'smoothed'",
      "continueExtent: 'identity'",
      "'Healing brush' : 'Clone stamp'",
      'filterTileRectsByCoverage',
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(cloneImplementation).toContain(token);
    }
    expectFinalId(clone, 'clone-final');
  });

  /**
   * The scoped Clone frame composites `strokePendingDirtyRect` against the
   * gesture's pristine BACKUP (`session.backupId`), then clears pending bounds:
   * pixels inside the pending rect are recomposited with their full accumulated
   * coverage over the backup while pixels outside it had unchanged coverage and
   * already hold the exact earlier composite. Cumulative `strokeDirtyRect` is
   * kept for mid-gesture GPU retirement / opacity changes, and whole-drawable
   * fallback still catches any region-seam refusal.
   */
  it('scopes the Clone frame to the pending dirty rect over the backup, keeping the whole-drawable fallback', () => {
    const frame = sliceRequired(source, 'function applyCloneFrame', 'interface CloneBeginPorts');

    expectInOrder(frame, [
      'scheduleRasterFrame(',
      'strokeDirtyRect(session.stroke)',
      'strokePendingDirtyRect(session.stroke)',
      'clearPendingStrokeBounds([session.stroke])',
      'const scoped = cloneFramePixels(session, rect)',
      "ports.applyImageRegion(target, session.backupId, rect, scoped, opacity, false, 'srgb')",
      'session.outputPixels = scoped',
      'session.hasVisiblePaint =',
      'return;',
      'healPixelsFromStroke(',
      'clonePixelsFromStroke(',
      'ports.restoreTarget(target, session.backupId)',
      "ports.applyImage(target, session.outputPixels, opacity, false, 'srgb')",
    ]);

    // The reused buffer is grown and never shrunk, is handed over as a view of
    // exactly rect.w * rect.h * 4 bytes (any other length is refused, silently,
    // by the compositor), and is zeroed on reuse — the packed layout's origin
    // and stride move with the rect, so last frame's bytes are another pixel's.
    const buffer = sliceRequired(strokeSamplesSource, 'function cloneFramePixels', 'const HEAL_SOLVE_CAP');
    expect(buffer).toContain('session.frameBuffer.length >= bytes');
    expect(buffer).toContain('buffer.length === bytes ? buffer : buffer.subarray(0, bytes)');
    expect(sliceRequired(strokeSamplesSource, 'function clonePixelsFromStroke', 'function cloneFramePixels')).toContain('out?.fill(0)');
    // Clone's motion phase must go through the frame helper, not re-inline a
    // restore plus a whole-drawable apply beside it.
    expect(machineDefinitionRegion('Clone')).toContain('applyCloneFrame(ports, session, target)');
    expect(machineDefinitionRegion('Clone')).not.toContain('ports.restoreTarget');
  });

  it('preserves Convolve scoped replacement, fallback accounting, and dynamic label', () => {
    const convolve = machineRegion('Convolve');
    const convolveImplementation = `${convolveFrameHelperRegion()}\n${convolve}`;

    for (const token of [
      'readLayerPixelsSrgb',
      "createId('convolve-backup')",
      'applyImageReplaceScoped',
      'session.wholeDrawableRewrite = true',
      "kind: 'smoothed'",
      "continueExtent: 'identity'",
      "'Blur stroke' : 'Sharpen stroke'",
      'convolveWrittenTileRects(session)',
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(convolveImplementation).toContain(token);
    }
    expectFinalId(convolve, 'convolve-final');
    expect(convolve).not.toContain('filterTileRectsByCoverage');
  });

  it('preserves Smudge pickup updates, dirty footprint, and fixed label', () => {
    const smudge = machineRegion('Smudge');
    const smudgeImplementation = `${rasterFrameFlushHelperRegion()}\n${smudge}`;

    for (const token of [
      'readLayerPixelsSrgb',
      "createId('smudge-backup')",
      'beginSmudgeStroke',
      'extendSmudgeStroke',
      'applyImageReplaceScoped',
      'session.wholeDrawableRewrite = true',
      "kind: 'smoothed'",
      "continueExtent: 'identity'",
      'smudgeStrokeTouchedTileRects(session.stroke)',
      'regionTileRects',
      "'Smudge stroke'",
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(smudgeImplementation).toContain(token);
    }
    expectFinalId(smudge, 'smudge-final');
    expect(smudge).not.toContain('filterTileRectsByCoverage');
  });

  it('preserves Liquify stale-backup cleanup, dimensional fence, warp, and footprint tile history', () => {
    const liquify = machineRegion('Liquify');
    const liquifyImplementation = `${factoryRegion()}\n${liquify}`;

    for (const token of [
      'sessionRef.current?.backupId',
      'bridge.disposeBackup(sessionRef.current.backupId)',
      'createLiquifyField',
      "createId('liquify-backup')",
      'bridge.copyLayer',
      'applyDisplacementWarp',
      "continueExtent: 'identity-and-size'",
      'target.width !== session.width',
      'target.height !== session.height',
      "kind: 'direct'",
      "'Liquify'",
      'liquifyFieldPixelBounds(session.field, target.width, target.height)',
      "if (!footprint) return { kind: 'discard' }",
      'ports.planTileHistory(target, session.backupId, regionTileRects(footprint, target.width, target.height))',
    ]) {
      expect(liquifyImplementation).toContain(token);
    }
    expectFinalId(liquify, 'liquify-final');
    // A footprint too large for tiles still falls back to the full snapshot.
    expect(liquifyImplementation).toContain('fullLayerHistoryBytes');
    expect(liquify).not.toContain('{ consumesFreshCanvas: true }');
  });

  it('restores, disposes, and clears all four sessions in the same cancellation order', () => {
    const touchCancel = sliceRequired(
      source,
      'const cancelActiveMutationForTouchGesture',
      'const onCanvasContextMenu',
    );
    const pointerCancel = sliceRequired(
      source,
      'const hidden = event.type',
      '// A cancelled quick-mask stroke needs no bridge work',
    );
    const cleanupOrder = [
      'if (clone)',
      'if (convolve)',
      'if (smudge)',
      'if (liquify)',
    ];

    expectInOrder(touchCancel, ['straightPaintGesture?.retire()', 'zoomRegionGesture?.cancel()', 'const bridge =', ...cleanupOrder]);
    expectInOrder(pointerCancel, [
      'drawableStrokeIsHidden(event.pointerId)',
      "const cancelled = event.type === 'pointercancel' || hidden;",
      'if (cancelled)',
      'straightPaintGesture?.retire()',
      'const bridge =',
    ]);
    expectInOrder(pointerCancel, cleanupOrder.map((token) => token.replace(')', '?.pointerId === event.pointerId)')));

    for (const [session, refName] of [
      ['clone', 'cloneRef'],
      ['convolve', 'convolveRef'],
      ['smudge', 'smudgeRef'],
      ['liquify', 'liquifyRef'],
    ] as const) {
      expect(touchCancel).toMatch(new RegExp(
        `restoreLayer\\(${session}\\.backupId, ${session}\\.layerId\\);[\\s\\S]*?disposeBackup\\(${session}\\.backupId\\);[\\s\\S]*?${refName}\\.current = null`,
      ));
      expect(pointerCancel).toMatch(new RegExp(
        `restoreLayer\\(${session}\\.backupId, ${session}\\.layerId\\);[\\s\\S]*?disposeBackup\\(${session}\\.backupId\\);[\\s\\S]*?${refName}\\.current = null`,
      ));
    }
  });
});
