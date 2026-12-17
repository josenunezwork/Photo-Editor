import { describe, expect, it } from 'vitest';
import {
  parseGeneralImageLayerProgramContext,
  parseLayerProgram,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { steerProgramParam } from './layerProgramSteering';

// Review round 1: Ask steering writes the editor's optional `space` (levels) and `overlap` (hue-saturation) onto
// compiled adjust nodes; the steered program must still parse on the next turn.
describe('steered workhorse adjust nodes', () => {
  it('re-parses a program after Ask steers levels TRC or hue-saturation overlap', () => {
    const wireScene: LayerProgramWireScene = {
      native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
      subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: null, corners: [], logoReference: false, upscale: false,
      parts: [{ pick: 1, id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }],
    };
    const program = parseLayerProgram({
      programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
      pre: [
        { id: 'a-levels', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'levels', params: { whitePoint: 0.85 } } },
        { id: 'a-hs', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'hue-saturation', params: { range: 'yellows', saturation: -0.5 } } },
      ],
    })!;
    const steeredLevels = steerProgramParam(program, { kind: 'adjust-param', layerId: 'a-levels', paramName: 'space', value: 'linear' })!;
    const steeredHs = steerProgramParam(program, { kind: 'adjust-param', layerId: 'a-hs', paramName: 'overlap', value: 0.25 })!;

    const nodeParams = (p: ReturnType<typeof parseLayerProgram>, id: string) => {
      const layer = p?.pre.find(l => l.id === id);
      return layer?.kind === 'adjust' ? layer.node.params : null;
    };
    expect(nodeParams(steeredLevels, 'a-levels')?.space).toBe('linear');
    expect(nodeParams(steeredHs, 'a-hs')?.overlap).toBe(0.25);
    const levelsAgain = parseLayerProgram(JSON.parse(JSON.stringify(steeredLevels)));
    const hsAgain = parseLayerProgram(JSON.parse(JSON.stringify(steeredHs)));
    expect(levelsAgain).toEqual(steeredLevels);
    expect(hsAgain).toEqual(steeredHs);
    // The next Ask turn sends the steered program back as currentProgram.
    const diffTurn = (currentProgram: unknown) => parseGeneralImageLayerProgramContext({
      mode: 'diff', scene: wireScene, refusedRungs: [], currentProgram, steer: { direction: 'A little warmer.', steerEpoch: 1 },
    });
    expect(diffTurn(JSON.parse(JSON.stringify(program)))).not.toBeNull();
    expect(diffTurn(JSON.parse(JSON.stringify(steeredLevels)))).not.toBeNull();
    expect(diffTurn(JSON.parse(JSON.stringify(steeredHs)))).not.toBeNull();
    // Out-of-range steered values are still refused.
    const badLevels = JSON.parse(JSON.stringify(steeredLevels));
    badLevels.pre[0].node.params.space = 'log';
    expect(parseLayerProgram(badLevels)).toBeNull();
    const badHs = JSON.parse(JSON.stringify(steeredHs));
    badHs.pre[1].node.params.overlap = 2;
    expect(parseLayerProgram(badHs)).toBeNull();
  });
});
