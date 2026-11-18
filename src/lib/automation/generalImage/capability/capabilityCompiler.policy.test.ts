import { describe, expect, it } from 'vitest';

import {
  CapabilityCompileError,
  compileCapabilityFunction,
} from './capabilityCompiler';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
} from './capabilityTestFixtures';

describe('capabilityCompiler accept table', () => {
  it('compiles both full catalogue capabilities and injects fuel + index wrappers', () => {
    const compiledCornerReduce = compileCapabilityFunction(CORNER_LOGO_CAPABILITY.setReducerSource!, 'reduceSet');
    const compiledCornerRun = compileCapabilityFunction(CORNER_LOGO_CAPABILITY.source, 'run');
    const compiledRedRun = compileCapabilityFunction(RED_OVERLAY_CAPABILITY.source, 'run');

    for (const compiled of [compiledCornerReduce, compiledCornerRun, compiledRedRun]) {
      expect(compiled).toContain('if ((--_cap_fuel) <= 0) _cap_exhaust();');
      expect(compiled).toContain('[_cap_idx(');
    }
  });

  it.each([
    [
      'for, while, do-while, if/else-if/else, ternary, hex, scientific floats, and helper functions',
      `
      function helper(v, lo, hi) {
        if (v < lo) {
          return lo;
        } else if (v > hi) {
          return hi;
        } else {
          return v;
        }
      }
      function run(photo, std, summary) {
        const n = photo.width * photo.height;
        const out = std.u8(n);
        let acc = 0xff, step = 1.5e2;
        for (let i = 0; i < n; i++) {
          acc = (acc + helper(photo.rgba[i * 4], 0, 255)) | 0;
        }
        let countdown = 3;
        while (countdown > 0) {
          countdown--;
        }
        do {
          countdown++;
        } while (countdown < 2);
        const flag = true ? 1 : (false ? 0 : 2);
        if (acc >= 0 && step > 0 && flag === 1) {
          out[0] = 0;
        }
        return out;
      }
      `,
    ],
  ])('accepts valid capability-js-v1: %s', (_label, source) => {
    const compiled = compileCapabilityFunction(source, 'run');
    expect(compiled).toContain('function run(photo,std,summary)');
  });
});

describe('capabilityCompiler reject table with line numbers and plain reasons', () => {
  const rejectCases: ReadonlyArray<{
    readonly name: string;
    readonly source: string;
    readonly expectedLine: number;
    readonly reasonPattern: RegExp;
  }> = [
    {
      name: 'empty source',
      source: '   \n  ',
      expectedLine: 1,
      reasonPattern: /Empty capability source/,
    },
    {
      name: 'double-quoted string literal on line 3',
      source: 'function run(photo, std) {\n  const m = std.u8(1);\n  const s = "hello";\n  return m;\n}',
      expectedLine: 3,
      reasonPattern: /String and template literals are forbidden/,
    },
    {
      name: 'single-quoted string literal on line 2',
      source: "function run(photo, std) {\n  return 'x';\n}",
      expectedLine: 2,
      reasonPattern: /String and template literals are forbidden/,
    },
    {
      name: 'template literal on line 2',
      source: 'function run(photo, std) {\n  return `x`;\n}',
      expectedLine: 2,
      reasonPattern: /String and template literals are forbidden/,
    },
    {
      name: 'unicode escape obfuscation on line 2',
      source: 'function run(photo, std) {\n  const x = \\u0066etch;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Backslash escapes are forbidden/,
    },
    {
      name: 'regex literal on line 2',
      source: 'function run(photo, std) {\n  const r = /abc/;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Regular expression literals are forbidden/,
    },
    {
      name: 'BigInt literal on line 2',
      source: 'function run(photo, std) {\n  const b = 42n;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /BigInt literals are forbidden/,
    },
    {
      name: 'arrow function on line 2',
      source: 'function run(photo, std) {\n  const f = (x) => x;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Arrow functions are forbidden/,
    },
    {
      name: 'object literal on line 2',
      source: 'function run(photo, std) {\n  const o = { width: 1 };\n  return std.u8(o.width);\n}',
      expectedLine: 2,
      reasonPattern: /forbid|only allowed in ternary/i,
    },
    {
      name: 'empty object literal on line 2',
      source: 'function run(photo, std) {\n  const o = {};\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Object literals and bare blocks are forbidden/,
    },
    {
      name: 'array literal on line 2',
      source: 'function run(photo, std) {\n  const a = [1, 2, 3];\n  return std.u8(a.length);\n}',
      expectedLine: 2,
      reasonPattern: /Array literals are forbidden/,
    },
    {
      name: 'unbraced for loop on line 2',
      source: 'function run(photo, std) {\n  for (let i = 0; i < 4; i++) photo.rgba[i] = 0;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /explicit braces/,
    },
    {
      name: 'unbraced while loop inside unbraced if on line 2',
      source: 'function run(photo, std) {\n  if (photo.width > 0) while (true) {}\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /explicit braces/,
    },
    {
      name: 'unbraced do loop on line 2',
      source: 'function run(photo, std) {\n  let x = 0;\n  do x++; while (x < 2);\n  return std.u8(1);\n}',
      expectedLine: 3,
      reasonPattern: /explicit braces/,
    },
    {
      name: 'unbraced else on line 4',
      source: 'function run(photo, std) {\n  let x = 0;\n  if (photo.width > 0) { x = 1; }\n  else x = 2;\n  return std.u8(x);\n}',
      expectedLine: 4,
      reasonPattern: /explicit braces/,
    },
    {
      name: 'var declaration on line 2',
      source: 'function run(photo, std) {\n  var x = 1;\n  return std.u8(x);\n}',
      expectedLine: 2,
      reasonPattern: /Forbidden keyword 'var'/,
    },
    {
      name: 'disallowed dot property .constructor on line 2',
      source: 'function run(photo, std) {\n  const c = photo.rgba.constructor;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Disallowed property access '\.constructor'/,
    },
    {
      name: 'disallowed dot property .buffer on line 2',
      source: 'function run(photo, std) {\n  const b = photo.rgba.buffer;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Disallowed property access '\.buffer'/,
    },
    {
      name: 'mutating allowed dot property std.u8 = ... on line 2',
      source: 'function run(photo, std) {\n  std.u8 = std.i32;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Cannot assign to or mutate property '\.u8'/,
    },
    {
      name: 'prefix increment on allowed dot property ++photo.width on line 2',
      source: 'function run(photo, std) {\n  ++photo.width;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Cannot assign to or mutate property '\.width'/,
    },
    {
      name: 'forbidden global fetch on line 3',
      source: 'function run(photo, std) {\n  const m = std.u8(1);\n  fetch(0);\n  return m;\n}',
      expectedLine: 3,
      reasonPattern: /Forbidden identifier 'fetch'/,
    },
    {
      name: 'forbidden global eval on line 2',
      source: 'function run(photo, std) {\n  eval(0);\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Forbidden identifier 'eval'/,
    },
    {
      name: 'forbidden global WebAssembly on line 2',
      source: 'function run(photo, std) {\n  const w = WebAssembly;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Forbidden identifier 'WebAssembly'/,
    },
    {
      name: 'undeclared free identifier (future ambient global) on line 2',
      source: 'function run(photo, std) {\n  const t = FutureAmbientBrowserGlobal;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Undeclared identifier 'FutureAmbientBrowserGlobal'/,
    },
    {
      name: 'reserved _cap_ identifier on line 2',
      source: 'function run(photo, std) {\n  let _cap_fuel = 999999;\n  return std.u8(1);\n}',
      expectedLine: 2,
      reasonPattern: /Reserved compiler identifier '_cap_fuel'/,
    },
    {
      name: 'missing entry function run(...)',
      source: 'function helper(x) {\n  return x;\n}',
      expectedLine: 1,
      reasonPattern: /must declare 'function run\(\.\.\.\)'/,
    },
    {
      name: 'mismatched closing delimiter on line 4',
      source: 'function run(photo, std) {\n  const m = std.u8(1;\n  return m;\n}',
      expectedLine: 4,
      reasonPattern: /Mismatched delimiter|Unclosed delimiter/,
    },
  ];

  it.each(rejectCases)('rejects $name at line $expectedLine', ({ source, expectedLine, reasonPattern }) => {
    let caught: unknown;
    try {
      compileCapabilityFunction(source, 'run');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CapabilityCompileError);
    const ce = caught as CapabilityCompileError;
    expect(ce.line).toBe(expectedLine);
    expect(ce.reason).toMatch(reasonPattern);
  });
});
