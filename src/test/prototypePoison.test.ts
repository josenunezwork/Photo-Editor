import { describe, expect, it, vi } from 'vitest';

import { installPrototypePoison } from './prototypePoison';

const stringifyFromProductFrame = Function(
  'value',
  'return JSON.stringify(value);\n//# sourceURL=/workspace/src/lib/prototypePoisonMutationProbe.ts',
) as (value: unknown) => string;

const readThenFromProductFrame = Function(
  'value',
  'return value.then;\n//# sourceURL=/workspace/src/lib/prototypePoisonMutationProbe.ts',
) as (value: object) => unknown;

const stringifyFromNodeInternalFrame = Function(
  'value',
  'return JSON.stringify(value);\n//# sourceURL=node:internal/prototype-poison-probe',
) as (value: unknown) => string;

const readThenFromNodeInternalFrame = Function(
  'value',
  'return value.then;\n//# sourceURL=node:internal/prototype-poison-probe',
) as (value: object) => unknown;

describe('installPrototypePoison', () => {
  it('passes through runner calls while reporting product-frame JSON calls and then reads', async () => {
    const previousThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const previousToJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    const value = { ok: true };
    const poison = installPrototypePoison();

    try {
      expect(JSON.stringify(value)).toBe('{"ok":true}');
      expect(await value).toBe(value);
      expect(stringifyFromNodeInternalFrame(value)).toBe('{"ok":true}');
      expect(readThenFromNodeInternalFrame(value)).toBeUndefined();
      expect(poison.productToJsonCalls()).toHaveLength(0);
      expect(poison.productThenReads()).toHaveLength(0);

      expect(stringifyFromProductFrame(value)).toBe('{"ok":true}');
      expect(readThenFromProductFrame(value)).toBeUndefined();
      expect(poison.productToJsonCalls()).toHaveLength(1);
      expect(poison.productThenReads()).toHaveLength(1);
      expect(poison.productThenReads()[0]?.receiver).toBe(value);
    } finally {
      poison.restore();
    }

    expect(Object.getOwnPropertyDescriptor(Object.prototype, 'then')).toEqual(previousThen);
    expect(Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')).toEqual(previousToJson);
  });

  it('rolls back the JSON hook when the then hook cannot be installed', () => {
    const previousToJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    const defineProperty = Object.defineProperty;
    const spy = vi.spyOn(Object, 'defineProperty').mockImplementation((target, key, descriptor) => {
      if (target === Object.prototype && key === 'then') throw new TypeError('then is not configurable');
      return defineProperty(target, key, descriptor);
    });

    try {
      expect(() => installPrototypePoison()).toThrow('then is not configurable');
    } finally {
      spy.mockRestore();
    }

    expect(Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')).toEqual(previousToJson);
  });
});
