import { describe, expect, it } from 'vitest';
import { createAdjustmentNode, OP_DEFINITIONS } from './registry';
import { OP_PRESETS } from './presets';
import { programsForNode, sharedPreviewPrograms } from './programPreparation';

describe('operation program recipes', () => {
  it('prepares every registered default without compiling, allocating textures or drawing', () => {
    for (const definition of OP_DEFINITIONS) {
      const node = createAdjustmentNode(definition.type);
      const programs = programsForNode(node, 384, 240);
      expect(programs.length, definition.type).toBeGreaterThan(0);
      for (const program of programs) expect(program.fragment).toContain('#version 300 es');
    }
  });

  it('includes pyramid programs for large blur radii and reuses static uniform-bound programs', () => {
    const node = createAdjustmentNode('gaussian-blur');
    expect(programsForNode(node, 384, 240).map(p => p.key)).toEqual(['gaussian-pass']);
    node.params = { stdDevX: 80, stdDevY: 80 };
    expect(programsForNode(node, 384, 240).map(p => p.key)).toEqual(['gaussian-downsample', 'gaussian-upsample', 'gaussian-pass']);
  });

  it('does not prepare inactive kernels and keeps pixelize keys parameter-invariant', () => {
    const blur = createAdjustmentNode('gaussian-blur'); blur.params = { stdDevX: 0, stdDevY: 0 };
    expect(programsForNode(blur, 384, 240)).toEqual([]);
    const motion = createAdjustmentNode('motion-blur'); motion.params.distance = 0;
    expect(programsForNode(motion, 384, 240)).toEqual([]);
    const pixel = createAdjustmentNode('pixelize'); pixel.params = { sizeX: -50, sizeY: 200 };
    expect(programsForNode(pixel, 384, 240).map(p => p.key)).toEqual(['pixelize-h', 'pixelize-v', 'pixelize-resolve']);
  });

  it('uses each Look’s actual parameters rather than only registry defaults', () => {
    const all = OP_PRESETS.flatMap(p => p.nodes).flatMap(entry => {
      const node = createAdjustmentNode(entry.type);
      node.params = { ...node.params, ...entry.params };
      return programsForNode(node, 4096, 4096).map(p => p.key);
    });
    expect(all).toContain('gaussian-downsample');
    expect(all).toContain('gaussian-upsample');
    expect(sharedPreviewPrograms.map(program => program.key)).toContain('effect-fade');
  });
});
