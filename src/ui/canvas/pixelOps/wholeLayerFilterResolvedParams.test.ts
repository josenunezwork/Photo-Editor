import { describe, expect, it } from 'vitest';

import type { CarveImage } from '@/lib/seamCarving';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import { createWholeLayerFilterActions } from './wholeLayerFilterActions';
import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import {
  booleanParam as readBoolean,
  enumParam as readEnum,
  numberParam as readNumber,
} from './wholeLayerFilterParamReaders';
import { booleanParam, enumParam, numberParam, resolveWholeLayerFilterParams } from './wholeLayerFilterResolvedParams';

const METHODS = Object.keys(WHOLE_LAYER_FILTER_PARAMS);

function fixture(): CarveImage {
  const width = 12;
  const height = 8;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = (x * 17) % 256;
      data[i + 1] = (y * 29) % 256;
      data[i + 2] = ((x + y) * 11) % 256;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * GR1 Lane H moved the descriptor fallback out of the kernels and onto the boundary, so that the
 * Worker bundle need not carry a second copy of the descriptor table. That is only safe if two
 * things hold, and this file is where they are held.
 */
describe('resolveWholeLayerFilterParams', () => {
  it.each(METHODS)('%s: resolving nothing yields exactly the shipped defaults', (method) => {
    // The property IMP32 bought and this lane must not spend: running a filter with no parameters
    // is running it at the values the registry closed over before parameters existed.
    expect(resolveWholeLayerFilterParams(method, {})).toEqual(WHOLE_LAYER_FILTER_PARAMS[method].defaults);
  });

  it.each(METHODS)('%s: keeps a caller value and repairs a bad one, per descriptor', (method) => {
    const table = WHOLE_LAYER_FILTER_PARAMS[method];
    for (const spec of table.params) {
      const junk = resolveWholeLayerFilterParams(method, { [spec.name]: Number.NaN });
      expect(junk[spec.name], `${method}.${spec.name} from NaN`).toEqual(table.defaults[spec.name]);

      if (spec.kind === 'number') {
        const kept = resolveWholeLayerFilterParams(method, { [spec.name]: spec.min });
        expect(kept[spec.name], `${method}.${spec.name} kept`).toBe(spec.min);
      }
    }
  });

  it.each(METHODS)('%s: drops any name the descriptor does not declare', (method) => {
    const resolved = resolveWholeLayerFilterParams(method, { notAParameter: 'smuggled', tiles: 3 });
    expect(Object.keys(resolved).sort())
      .toEqual(WHOLE_LAYER_FILTER_PARAMS[method].params.map((spec) => spec.name).sort());
  });

  it.each(METHODS)('%s: every resolved value is a cloneable scalar', (method) => {
    for (const value of Object.values(resolveWholeLayerFilterParams(method, {}))) {
      expect(['boolean', 'number', 'string']).toContain(typeof value);
    }
  });

  it('returns an empty record for a method the descriptor table does not know', () => {
    expect(resolveWholeLayerFilterParams('notAFilter', { radius: 4 })).toEqual({});
  });
});

describe('the worker readers agree with the authoritative readers on a resolved record', () => {
  // The worker's readers dropped their table. Over a resolved record they must still return what
  // the descriptor-backed originals would, for every declared parameter of every filter.
  it.each(METHODS)('%s', (method) => {
    const table = WHOLE_LAYER_FILTER_PARAMS[method];
    for (const raw of [{}, { ...table.defaults }, { unrelated: 1 }]) {
      const resolved = resolveWholeLayerFilterParams(method, raw);
      for (const spec of table.params) {
        expect(readNumber(resolved, spec.name), `${method}.${spec.name} number`)
          .toBe(numberParam(method, raw, spec.name));
        expect(readBoolean(resolved, spec.name), `${method}.${spec.name} boolean`)
          .toBe(booleanParam(method, raw, spec.name));
        expect(readEnum(resolved, spec.name), `${method}.${spec.name} enum`)
          .toBe(enumParam(method, raw, spec.name));
      }
    }
  });
});

describe('a saved recipe keeps its kernel', () => {
  it('passes savedKernel only with the value the table holds, and only for a filter that has one', () => {
    expect(resolveWholeLayerFilterParams('denoiseImage', { h: 32, savedKernel: 1 }).savedKernel).toBe(1);
    expect(resolveWholeLayerFilterParams('denoiseImage', { h: 32, savedKernel: 7 })).not.toHaveProperty('savedKernel');
    expect(resolveWholeLayerFilterParams('denoiseImage', { h: 32 })).not.toHaveProperty('savedKernel');
    expect(resolveWholeLayerFilterParams('medianDenoise', { savedKernel: 1 })).not.toHaveProperty('savedKernel');
  });

  it('gives a command that names its settings the kernel they were written for, and the window the newer one', async () => {
    const kernels: unknown[] = [];
    const actions = createWholeLayerFilterActions(async (_entry, method, params) => {
      kernels.push(resolveWholeLayerFilterParams(method, params).savedKernel);
      return { documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' };
    });
    for (const method of ['dehazeImage', 'lowPolyImage', 'retinexImage', 'stippleImage'] as const) {
      const { defaults } = WHOLE_LAYER_FILTER_PARAMS[method]!;
      kernels.length = 0;
      await actions[method]();
      await actions[method](undefined, defaults, 'whole');
      await actions[method](undefined, defaults, 'selection');
      expect(kernels, method).toEqual([1, 1, undefined]);
    }
    // Headless Dehaze with a negative omega (adding haze) runs the newer kernel because the saved kernel clamps at 0.
    kernels.length = 0;
    await actions.dehazeImage(undefined, { patchRadius: 7, omega: -0.35, smoothRadius: 12 }, 'whole');
    expect(kernels).toEqual([undefined]);
  });
});

describe('no kernel reads a parameter its descriptor does not declare', () => {
  /**
   * The guarantee the previous arrangement did not have.
   *
   * When each kernel carried `numberParam('denoiseImage', p, 'h')`, a typo'd name fell back to the
   * table default for a key that did not exist, i.e. to `0`, silently. Now that resolution happens
   * at the boundary, an undeclared name reads `0` just as silently — so the read set is asserted
   * directly, by handing the kernel a recording proxy and comparing what it asked for against what
   * the descriptor declares.
   */
  it.each(METHODS)('%s', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method as keyof typeof WHOLE_LAYER_FILTERS];
    const resolved = resolveWholeLayerFilterParams(method, {});
    const read = new Set<string>();
    const recorder = new Proxy({ ...resolved }, {
      get(target, property, receiver) {
        if (typeof property === 'string') read.add(property);
        return Reflect.get(target, property, receiver) as unknown;
      },
    });

    // A kernel may legitimately throw on this tiny fixture; the read set is recorded either way.
    try { spec.process(fixture(), recorder); } catch { /* the read set is what is under test */ }

    const declared = new Set(WHOLE_LAYER_FILTER_PARAMS[method].params.map((param) => param.name));
    expect([...read].filter((name) => !declared.has(name)), `${method} reads undeclared names`).toEqual([]);
    // And every declared parameter is actually consumed — a descriptor nothing reads is a slider
    // that does nothing.
    expect([...declared].filter((name) => !read.has(name)), `${method} ignores declared names`).toEqual([]);
  });
});
