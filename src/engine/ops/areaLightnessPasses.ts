/** The passes of `areaLightness.ts`: how light the area round every pixel is. */
import type { Framebuffer } from '@/engine/gl/framebuffer';
import type { Program } from '@/engine/gl/program';
import type { Texture } from '@/engine/gl/texture';
import {
  AREA_TILES_ACROSS, AREA_TILES_DOWN, areaBlocksFragmentShader, areaBlurFragmentShader, areaLevelsFragmentShader, areaLuminanceFragmentShader,
} from '@/engine/shaders/ops/areaLightness';

import { AREA_CELL_BLOCKS, type AreaGrid, type AreaWindow } from './areaLightness';
import type { PassTools } from './guidedPasses';

/** Where a window of `height` rows lies in the whole picture, from its place as the graphics card counts it. */
export function areaWindow(
  frame: { readonly glOriginX: number; readonly glOriginY: number; readonly fullWidth: number; readonly fullHeight: number } | null,
  height: number,
): AreaWindow | null {
  return frame && { x: frame.glOriginX, y: frame.fullHeight - frame.glOriginY - height, fullWidth: frame.fullWidth, fullHeight: frame.fullHeight };
}

/** The luminance of the area round each pixel of `source`, in a picture of its size. */
export function areaLuminancePasses(toolsFor: (width: number, height: number) => PassTools, source: Texture, grid: AreaGrid): Framebuffer {
  const tile: [number, number] = [grid.columns, grid.rows];
  const onLevels = toolsFor(grid.columns * AREA_TILES_ACROSS, grid.rows * AREA_TILES_DOWN);
  const held: (() => void)[] = [];
  const pass = (tools: PassTools, name: string, shader: string, inputs: Readonly<Record<string, Texture>>, set: (program: Program) => void): Framebuffer =>
    tools.lease((target) => {
      const program = tools.program(name, shader);
      target.bind();
      program.use();
      Object.entries(inputs).forEach(([uniform, texture], unit) => {
        texture.bind(unit);
        program.setUniform(uniform, { kind: 'sampler2D', value: unit });
      });
      set(program);
      tools.draw(program);
    });
  const hold = (tools: PassTools, framebuffer: Framebuffer): Texture => {
    held.push(() => { tools.release(framebuffer); });
    return framebuffer.texture;
  };
  const average = (uBase: Texture, height: number, down: boolean): Texture => {
    const tools = toolsFor(grid.columns * AREA_CELL_BLOCKS, height);
    return hold(tools, pass(tools, 'area-blocks', areaBlocksFragmentShader, { uBase }, (program) => {
      program.setUniform('uDown', down ? 1 : 0);
      program.setUniform('uBlock', grid.block);
      program.setUniform('uFirst', (down ? grid.firstRow : grid.firstColumn) * AREA_CELL_BLOCKS);
      program.setUniform('uStart', down ? grid.y : grid.x);
    }));
  };
  try {
    const uBlocks = average(average(source, source.height, false), grid.rows * AREA_CELL_BLOCKS, true);
    let uLevels = hold(onLevels, pass(onLevels, 'area-levels', areaLevelsFragmentShader, { uBlocks }, (program) => {
      program.setUniform('uTile', tile);
    }));
    for (const direction of [[1, 0], [0, 1]] as [number, number][]) {
      uLevels = hold(onLevels, pass(onLevels, 'area-blur', areaBlurFragmentShader, { uLevels }, (program) => {
        program.setUniform('uTile', tile);
        program.setUniform('uDir', direction);
        program.setUniform('uSigmas', [grid.sigma, grid.nearSigma]);
      }));
    }
    return pass(toolsFor(source.width, source.height), 'area-luminance', areaLuminanceFragmentShader, { uBase: source, uLevels }, (program) => {
      program.setUniform('uTile', tile);
      program.setUniform('uFirst', [grid.firstColumn, grid.firstRow]);
      program.setUniform('uStart', [grid.x, grid.y]);
      program.setUniform('uCell', grid.cell);
    });
  } finally {
    for (const release of held) release();
  }
}
