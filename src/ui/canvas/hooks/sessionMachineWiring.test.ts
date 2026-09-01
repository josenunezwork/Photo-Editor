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

type MachineName = 'Clone' | 'Convolve' | 'Smudge' | 'Liquify';

const machineBoundaries: Readonly<Record<MachineName, string>> = {
  Clone: 'const brushOptionsForEffect',
  Convolve: 'const beginSmudge',
  Smudge: 'const applyLiquifyPath',
  Liquify: 'const runBucketFill',
};

function sliceRequired(haystack: string, start: string, end: string): string {
  const startIndex = haystack.indexOf(start);
  const endIndex = haystack.indexOf(end, startIndex + start.length);
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `missing end anchor after ${start}: ${end}`).toBeGreaterThan(startIndex);
  return haystack.slice(startIndex, endIndex);
}

function machineRegion(name: MachineName): string {
  return sliceRequired(source, `const begin${name}`, machineBoundaries[name]);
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
    const region = machineRegion(name);
    const factory = source.includes('function createLayerSessionMachine')
      ? sliceRequired(source, 'function createLayerSessionMachine', 'export interface CanvasKeyboardInteractionPorts')
      : '';
    const factoryWiring = region.includes(`sessionRef: ${refName}`)
      && factory.includes('parameters.sessionRef.current = result')
      && factory.includes('const session = parameters.sessionRef.current');
    const beginsDirectly = new RegExp(`${refName}\\.current\\s*=\\s*(?!null)`).test(begin);
    const continuesDirectly = continuation.includes(`const session = ${refName}.current`);
    const finishesDirectly = finish.includes(`${refName}.current = null`);

    expect(beginsDirectly || factoryWiring).toBe(true);
    expect(continuesDirectly || factoryWiring).toBe(true);
    expect(finishesDirectly || (factoryWiring && finish.includes('clearSession()'))).toBe(true);
    expect(source.indexOf(`const begin${name}`)).toBeLessThan(source.indexOf(`const continue${name}`));
    expect(source.indexOf(`const continue${name}`)).toBeLessThan(source.indexOf(`const finish${name}`));
  });

  it('preserves Clone source choice, backup restoration, footprint, and labels', () => {
    const clone = machineRegion('Clone');

    for (const token of [
      "mode === 'heal'",
      'applyBoundedSpotHeal',
      'readCompositePixelsSrgb',
      'readLayerPixelsSrgb',
      "createId('clone-backup')",
      'restoreTarget(target, session.backupId)',
      'clonePixelsFromStroke',
      "'Healing brush' : 'Clone stamp'",
      'filterTileRectsByCoverage',
      "createId('clone-final')",
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(clone).toContain(token);
    }
  });

  it('preserves Convolve scoped replacement, fallback accounting, and dynamic label', () => {
    const convolve = machineRegion('Convolve');

    for (const token of [
      'readLayerPixelsSrgb',
      "createId('convolve-backup')",
      'applyImageReplaceScoped',
      'session.wholeDrawableRewrite = true',
      "'Blur stroke' : 'Sharpen stroke'",
      'filterTileRectsByCoverage',
      "createId('convolve-final')",
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(convolve).toContain(token);
    }
  });

  it('preserves Smudge pickup updates, dirty footprint, and fixed label', () => {
    const smudge = machineRegion('Smudge');

    for (const token of [
      'readLayerPixelsSrgb',
      "createId('smudge-backup')",
      'beginSmudgeStroke',
      'extendSmudgeStroke',
      'applyImageReplaceScoped',
      'session.wholeDrawableRewrite = true',
      'regionTileRects',
      "'Smudge stroke'",
      "createId('smudge-final')",
      '{ consumesFreshCanvas: true }',
    ]) {
      expect(smudge).toContain(token);
    }
    expect(smudge).not.toContain('filterTileRectsByCoverage');
  });

  it('preserves Liquify stale-backup cleanup, dimensional fence, warp, and full history', () => {
    const liquify = machineRegion('Liquify');

    for (const token of [
      'liquifyRef.current?.backupId',
      'bridge.disposeBackup(liquifyRef.current.backupId)',
      'createLiquifyField',
      "createId('liquify-backup')",
      'bridge.copyLayer',
      'applyDisplacementWarp',
      'target.width !== session.width',
      'target.height !== session.height',
      "createId('liquify-final')",
      "'Liquify'",
      'fullLayerHistoryBytes',
    ]) {
      expect(liquify).toContain(token);
    }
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
      'if (cancelled) {\n      const bridge = useEditorStore.getState().resourceBridge;',
      '// A cancelled quick-mask stroke needs no bridge work',
    );
    const cleanupOrder = [
      'if (clone)',
      'if (convolve)',
      'if (smudge)',
      'if (liquify)',
    ];

    expectInOrder(touchCancel, cleanupOrder);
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
