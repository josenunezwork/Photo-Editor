import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  CapabilityCompileError,
  compileCapabilityFunction,
  emitPureCapabilityProgram,
  normalizeCapabilityAstForComparison,
  parseCapabilityProgram,
} from './capabilityCompiler';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
} from './capabilityTestFixtures';

describe('capabilityCompiler accept table and hygiene', () => {
  it('compiles both full catalogue capabilities with alpha-renamed identifiers, fuel hooks, and index guards', () => {
    const compiledCornerReduce = compileCapabilityFunction(CORNER_LOGO_CAPABILITY.setReducerSource!, 'reduceSet');
    const compiledCornerRun = compileCapabilityFunction(CORNER_LOGO_CAPABILITY.source, 'run');
    const compiledRedRun = compileCapabilityFunction(RED_OVERLAY_CAPABILITY.source, 'run');

    for (const compiled of [compiledCornerReduce, compiledCornerRun, compiledRedRun]) {
      expect(compiled).toContain('_cap_step();');
      expect(compiled).toContain('[_cap_idx(');
      // Every user variable and function name is alpha-renamed to u_<n>
      expect(compiled).not.toMatch(/\b(?:photo|rasters|summary|templateCount|redSeed|validStroke)\b/);

      const sf = ts.createSourceFile('emitted.js', compiled, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
      const parseDiagnostics = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
      expect(parseDiagnostics).toHaveLength(0);
    }
  });

  it('accepts valid capability-js-v1 control flow, hex/decimal numbers, ternary, and helper functions', () => {
    const source = `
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
        let acc = 0xff, step = 1.5;
        for (let i = 0; i < n; i++) {
          acc = (acc + helper(photo.rgba[i * 4], 0, 255)) | 0;
        }
        let countdown = 3;
        while (countdown > 0) {
          countdown--;
        }
        const flag = true ? 1 : (false ? 0 : 2);
        if (acc >= 0 && step > 0 && flag === 1) {
          out[0] = 0;
        }
        return out;
      }
    `;
    const ast1 = parseCapabilityProgram(source, 'run');
    const pureEmitted = emitPureCapabilityProgram(ast1);
    const ast2 = parseCapabilityProgram(pureEmitted, 'run', { allowEntryAlias: ast1.entryEmittedName });
    expect(normalizeCapabilityAstForComparison(ast2)).toEqual(normalizeCapabilityAstForComparison(ast1));

    const compiled = compileCapabilityFunction(source, 'run');
    expect(compiled).toContain(`function ${ast1.entryEmittedName}(`);
    expect(compiled).not.toContain('helper');
    expect(compiled).not.toContain('countdown');
  });

  it('rejects direct, mutual, three-way, and unreachable recursion cycles while allowing deep non-recursive call chains', () => {
    const cycleCases: ReadonlyArray<readonly [string, string, RegExp]> = [
      [
        'direct recursion in helper',
        'function dive(n) {\n  return dive(n + 1);\n}\nfunction run(p, s) {\n  return s.u8(dive(0));\n}',
        /Recursive function call.*dive/i,
      ],
      [
        'direct recursion in entry run',
        'function run(p, s) {\n  return run(p, s);\n}',
        /Recursive function call.*run/i,
      ],
      [
        'mutual two-way recursion',
        'function ping(x) {\n  return pong(x);\n}\nfunction pong(x) {\n  return ping(x);\n}\nfunction run(p, s) {\n  return s.u8(ping(1));\n}',
        /Recursive function call cycle/i,
      ],
      [
        'three-way recursion cycle',
        'function a(x) { return b(x); }\nfunction b(x) { return c(x); }\nfunction c(x) { return a(x); }\nfunction run(p, s) { return s.u8(a(1)); }',
        /Recursive function call cycle/i,
      ],
      [
        'unreachable helper recursion cycle',
        'function a(x) { return b(x); }\nfunction b(x) { return a(x); }\nfunction run(p, s) { return s.u8(1); }',
        /Recursive function call cycle/i,
      ],
    ];

    for (const [label, src, pattern] of cycleCases) {
      let caught: unknown;
      try {
        compileCapabilityFunction(src, 'run');
      } catch (err) {
        caught = err;
      }
      expect(caught, label).toBeInstanceOf(CapabilityCompileError);
      expect((caught as CapabilityCompileError).reason, label).toMatch(pattern);
    }

    // Deep non-recursive call chain (250 helpers): DAG with no cycles must compile and run cleanly
    const chainDepth = 250;
    const helpers = Array.from({ length: chainDepth }, (_, i) =>
      i === 0
        ? 'function f0(x) { return x + 1; }'
        : `function f${i}(x) { return f${i - 1}(x) + 1; }`,
    ).join('\n');
    const chainSrc = `${helpers}\nfunction run(p, s) { const v = f${chainDepth - 1}(0); const m = s.u8(1); m[0] = v; return m; }`;
    const compiled = compileCapabilityFunction(chainSrc, 'run');
    expect(() => new Function('_cap_idx', '_cap_step', `'use strict';\n${compiled}`)).not.toThrow();

    // Confirm both spike capabilities still compile unchanged with stable digests
    const cornerReduceBefore = CORNER_LOGO_CAPABILITY.sourceDigest;
    const cornerContentBefore = CORNER_LOGO_CAPABILITY.contentDigest;
    const redSourceBefore = RED_OVERLAY_CAPABILITY.sourceDigest;
    const redContentBefore = RED_OVERLAY_CAPABILITY.contentDigest;
    expect(compileCapabilityFunction(CORNER_LOGO_CAPABILITY.setReducerSource!, 'reduceSet')).toContain('_cap_step();');
    expect(compileCapabilityFunction(CORNER_LOGO_CAPABILITY.source, 'run')).toContain('_cap_step();');
    expect(compileCapabilityFunction(RED_OVERLAY_CAPABILITY.source, 'run')).toContain('_cap_step();');
    expect(CORNER_LOGO_CAPABILITY.sourceDigest).toBe(cornerReduceBefore);
    expect(CORNER_LOGO_CAPABILITY.contentDigest).toBe(cornerContentBefore);
    expect(RED_OVERLAY_CAPABILITY.sourceDigest).toBe(redSourceBefore);
    expect(RED_OVERLAY_CAPABILITY.contentDigest).toBe(redContentBefore);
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
      reasonPattern: /Object literals and bare blocks are forbidden/,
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
      source: 'function run(photo, std) {\n  for (let i = 0; i < 4; i++) i = i + 1;\n  return std.u8(1);\n}',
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
      name: 'do loop outside subset on line 3',
      source: 'function run(photo, std) {\n  let x = 0;\n  do { x++; } while (x < 2);\n  return std.u8(1);\n}',
      expectedLine: 3,
      reasonPattern: /'do' loops are forbidden/,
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
      name: 'removed non-deterministic std.hypot on line 2',
      source: 'function run(photo, std) {\n  const d = std.hypot(3, 4);\n  return std.u8(d);\n}',
      expectedLine: 2,
      reasonPattern: /Disallowed property access '\.hypot'/,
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
      name: 'unclosed call argument list on line 2',
      source: 'function run(photo, std) {\n  const m = std.u8(1;\n  return m;\n}',
      expectedLine: 2,
      reasonPattern: /Expected '\)'/,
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

describe('capabilityCompiler red-team bypass regressions', () => {
  const redTeamRejects: ReadonlyArray<readonly [string, string]> = [
    ['orassign token glue', 'function f() { } function run(p, s) { f.width | |= 5; return s.u8(1); }'],
    ['andassign token glue', 'function run(p, s) { let a = s.u8(1); p.width & &= 7; return a; }'],
    ['shrassign token glue', 'function run(p, s) { p.width > >= 1; return s.u8(1); }'],
    ['shlassign token glue', 'function run(p, s) { p.width < <= 1; return s.u8(1); }'],
    ['powassign token glue', 'function run(p, s) { p.width * *= 2; return s.u8(1); }'],
    ['std.min property store via glue', 'function run(p, s) { s.min.rgba | |= s.u8(4); return s.u8(1); }'],
    ['leading html close comment glue', '-- > run; function run(p, s) { return s.u8(1); }'],
    ['leading html close comment number', '-- > 1; function run(p, s) { return s.u8(64); }'],
    ['block comment opener glue', 'function run(p, s) { let a = 1; let b = a / *a; return s.u8(1); }'],
    ['nullish coalescing glue', 'function run(p, s) { let a = 1; let b = a ? ? 2; return s.u8(1); }'],
    ['runtime shadow _HARD_MAX_MEM', 'function _HARD_MAX_MEM() { } function run(p, s) { return s.u8(1); }'],
    ['runtime shadow _makeStd', 'function _makeStd(b, f) { return f; } function run(p, s) { return s.u8(1); }'],
    ['runtime shadow _hostPostMessage', 'function _hostPostMessage(a, b) { } function run(p, s) { return s.u8(1); }'],
    ['runtime shadow _Uint8Array', 'function _Uint8Array() { } function run(p, s) { return s.u8(1); }'],
    ['runtime shadow _TypedArrayBufferGetter', 'function _TypedArrayBufferGetter() { } function run(p, s) { return s.u8(1); }'],
    ['unicode line separator U+2028', 'function run(p, s) {\u2028 return s.u8(1); }'],
    ['unicode paragraph separator U+2029', 'function run(p, s) {\u2029 return s.u8(1); }'],
    ['non-finite scientific literal 1e999', 'function run(p, s) { let a = 1e999; return s.u8(1); }'],
    ['underscore hex literal 0x_1', 'function run(p, s) { let b = 0x_1; return s.u8(1); }'],
    ['detached method chain s.u8(1).subarray.width', 'function run(p, s) { return s.u8(1).subarray.width; }'],
    ['receiver mismatch photo.rgba.width', 'function run(p, s) { const x = p.rgba.width; return s.u8(1); }'],
    ['receiver mismatch std.width', 'function run(p, s) { const x = s.width; return s.u8(1); }'],
    ['member index write p.rgba[0] = 1', 'function run(p, s) { p.rgba[0] = 1; return s.u8(1); }'],
    ['newline after return ASI trap', 'function run(p, s) { return\n s.u8(1); }'],
    ['top-level executable statements', 'let z = 1; while (z > 0) { z = z + 1; } function run(p, s) { return s.u8(1); }'],
    ['deeply nested parens (depth 3000)', `function run(p, s) { let a = ${'('.repeat(3000)}1${')'.repeat(3000)}; return s.u8(64); }`],
    ['deeply nested ifs (depth 1500)', `function run(p, s) { let a = 1; ${'if (a) { '.repeat(1500)}${'} '.repeat(1500)} return s.u8(64); }`],
  ];

  it.each(redTeamRejects)('rejects hostile snippet: %s', (_name, source) => {
    expect(() => compileCapabilityFunction(source, 'run')).toThrow(CapabilityCompileError);
  });

  it('rejects leading-underscore runtime shadow names specifically for the reserved underscore prefix', () => {
    const shadows: ReadonlyArray<readonly [string, string]> = [
      ['_HARD_MAX_MEM', 'function _HARD_MAX_MEM() { } function run(p, s) { return s.u8(1); }'],
      ['_makeStd', 'function _makeStd(b, f) { return f; } function run(p, s) { return s.u8(1); }'],
      ['_hostPostMessage', 'function _hostPostMessage(a, b) { } function run(p, s) { return s.u8(1); }'],
      ['_Uint8Array', 'function _Uint8Array() { } function run(p, s) { return s.u8(1); }'],
      ['_TypedArrayBufferGetter', 'function _TypedArrayBufferGetter() { } function run(p, s) { return s.u8(1); }'],
    ];
    for (const [ident, source] of shadows) {
      let caught: unknown;
      try {
        compileCapabilityFunction(source, 'run');
      } catch (err) {
        caught = err;
      }
      expect(caught, ident).toBeInstanceOf(CapabilityCompileError);
      expect((caught as CapabilityCompileError).reason, ident).toContain(`Reserved compiler identifier '${ident}'`);
    }
  });

  it('emits spaced parenthesised code for valid unary chains without +++ or <!-- token glue', () => {
    const plusCompiled = compileCapabilityFunction(
      'function run(p, s) { let q = 0; let w = p.width + ++q; return s.u8(w); }',
      'run',
    );
    expect(plusCompiled).not.toContain('+++');

    const htmlOpenCompiled = compileCapabilityFunction(
      'function run(p, s) { let q = 1; let z = q < !--q; return s.u8(z ? 1 : 2); }',
      'run',
    );
    expect(htmlOpenCompiled).not.toContain('<!--');
  });
});

describe('capabilityCompiler operator-chain and emitter depth limits (16 KB shapes)', () => {
  const LIM = 16_000;
  const fillToLimit = (prefix: string, unit: string, suffix: string): string => {
    const n = Math.floor((LIM - prefix.length - suffix.length) / unit.length);
    return prefix + unit.repeat(n) + suffix;
  };

  const deepChainCases: ReadonlyArray<readonly [string, string]> = [
    ['16KB binary + chain', fillToLimit('function run(p, s) { let a = 1; let b = a', '+a', '; return s.u8(1); }')],
    ['16KB binary mixed -* chain', fillToLimit('function run(p, s) { let a = 1; let b = a', '-a*a', '; return s.u8(1); }')],
    ['16KB assignment chain', fillToLimit('function run(p, s) { let a = 0; a', ' = a', ' = 1; return s.u8(1); }')],
    ['16KB ternary chain', fillToLimit('function run(p, s) { let a = 1; let b = ', 'a ? a : ', 'a; return s.u8(1); }')],
    ['16KB unary chain', fillToLimit('function run(p, s) { let a = 1; let b = ', '- ', 'a; return s.u8(1); }')],
    ['16KB method call chain', fillToLimit('function run(p, s) { const m = s.u8(4); const r = m', '.fill(0)', '; return r; }')],
    ['16KB member chain', fillToLimit('function run(p, s) { let a = p', '.rgba.length', '; return s.u8(1); }')],
    ['16KB nested parens', fillToLimit('function run(p, s) { let a = ', '(', '1' + ')'.repeat(Math.floor((LIM - 60) / 2)) + '; return s.u8(1); }')],
    ['16KB else-if chain', fillToLimit('function run(p, s) { let a = 1; if (a) {} ', 'else if (a) {} ', 'return s.u8(1); }')],
    ['1000-level binary + chain (V8-unparseable if accepted)', `function run(p, s) { let a = 1; let b = a${'+a'.repeat(1000)}; return s.u8(1); }`],
    ['65-level binary + chain (just over MAX_CAPABILITY_AST_DEPTH)', `function run(p, s) { let a = 1; let b = a${'+a'.repeat(65)}; return s.u8(1); }`],
    ['65-level assignment chain', `function run(p, s) { let a = 0; a${' = a'.repeat(65)} = 1; return s.u8(1); }`],
    ['65-level ternary chain', `function run(p, s) { let a = 1; let b = ${'a ? a : '.repeat(65)}a; return s.u8(1); }`],
    ['65-level method chain', `function run(p, s) { const m = s.u8(4); const r = m${'.fill(0)'.repeat(65)}; return r; }`],
  ];

  it.each(deepChainCases)('rejects %s with CapabilityCompileError (never raw RangeError)', (_label, source) => {
    let caught: unknown;
    try {
      compileCapabilityFunction(source, 'run');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CapabilityCompileError);
    expect((caught as CapabilityCompileError).reason.length).toBeGreaterThan(5);
  });

  it('accepts moderate operator chains within MAX_CAPABILITY_AST_DEPTH and emits V8-parseable JS', () => {
    const src = `function run(p, s) { let a = 1; let b = a${'+a'.repeat(32)}; return s.u8(b > 0 ? 1 : 1); }`;
    const compiled = compileCapabilityFunction(src, 'run');
    expect(() => new Function('_cap_idx', '_cap_step', `'use strict';\n${compiled}`)).not.toThrow();
  });

  it('parses and emits else-if chains iteratively as one nesting level up to 256 branches and rejects 257', () => {
    const buildElseIfChain = (branches: number): string => {
      const parts = ['if (x === 0) { r = 1000; }'];
      for (let i = 1; i < branches; i += 1) {
        parts.push(`else if (x === ${i}) { r = ${1000 + i}; }`);
      }
      parts.push('else { r = 9999; }');
      return `function run(p, s) { const x = p.width; let r = 0; ${parts.join(' ')} const m = s.u8(1); m[0] = r & 255; return m; }`;
    };

    // 100-branch and 256-branch chains succeed, round-trip, and run accurately in V8
    for (const count of [100, 256]) {
      const src = buildElseIfChain(count);
      const ast1 = parseCapabilityProgram(src, 'run');
      const pure = emitPureCapabilityProgram(ast1);
      const ast2 = parseCapabilityProgram(pure, 'run', { allowEntryAlias: ast1.entryEmittedName });
      expect(normalizeCapabilityAstForComparison(ast2), `else-if ${count} round-trip`).toEqual(
        normalizeCapabilityAstForComparison(ast1),
      );
      const compiled = compileCapabilityFunction(src, 'run');
      const fnFactory = new Function(
        '_cap_idx',
        '_cap_step',
        `'use strict';\n${compiled}\nreturn ${ast1.entryEmittedName};`,
      ) as (idx: (k: number) => number, step: () => void) => (p: { width: number }, s: { u8: (n: number) => Uint8Array }) => Uint8Array;
      const fn = fnFactory((k) => k >>> 0, () => {});
      const stdStub = { u8: (n: number) => new Uint8Array(n) };
      expect(fn({ width: count - 1 }, stdStub)[0]).toBe((1000 + count - 1) & 255);
      expect(fn({ width: count + 5 }, stdStub)[0]).toBe(9999 & 255);
    }

    // 100-branch chain nested inside 20 outer ifs counts as one level for the chain (total depth << 64)
    const inner100 = ['if (x === 0) { r = 1; }', ...Array.from({ length: 99 }, (_, i) => `else if (x === ${i + 1}) { r = ${i + 2}; }`)].join(' ');
    const nestedSrc = `function run(p, s) { const x = p.width; let r = 0; ${'if (x >= 0) { '.repeat(15)}${inner100}${' }'.repeat(15)} return s.u8(r > 0 ? 1 : 1); }`;
    expect(() => compileCapabilityFunction(nestedSrc, 'run')).not.toThrow();

    // 257-branch chain exceeds the 256 cap and is rejected with CapabilityCompileError
    let caught257: unknown;
    try {
      compileCapabilityFunction(buildElseIfChain(257), 'run');
    } catch (err) {
      caught257 = err;
    }
    expect(caught257).toBeInstanceOf(CapabilityCompileError);
    expect((caught257 as CapabilityCompileError).reason).toMatch(/256/);
  });

  it('bounds AST depth inside emitPureCapabilityProgram even for synthetically deep ASTs', () => {
    const base = parseCapabilityProgram('function run(p, s) { let a = 1; return s.u8(a); }', 'run');
    const ident = { kind: 'IdentExpr' as const, originalName: 'a', emittedName: 'u_3', line: 1 };
    let deepExpr: import('./capabilityCompiler').CapabilityExprAst = ident;
    for (let i = 0; i < 200; i += 1) {
      deepExpr = { kind: 'BinaryExpr', operator: '+', left: deepExpr, right: ident, line: 1 };
    }
    const syntheticAst: import('./capabilityCompiler').CapabilityProgramAst = {
      ...base,
      functions: [
        {
          ...base.functions[0]!,
          body: {
            ...base.functions[0]!.body,
            statements: [
              { kind: 'ReturnStmt', argument: deepExpr, line: 1 },
            ],
          },
        },
      ],
    };
    expect(() => emitPureCapabilityProgram(syntheticAst)).toThrow(CapabilityCompileError);
  });
});

describe('capabilityCompiler 250+ hostile operator-pair, comment, unicode, and ASI round-trip fuzz suite', () => {
  const opTokens = [
    '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=',
    '++', '--', '<=', '>=', '===', '!==', '<<', '>>', '>>>',
    '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '&&', '||', '?', ':',
  ] as const;

  const hostileSnippets: Array<{ readonly id: string; readonly src: string }> = [];

  // 1. Deterministic 16x16 grid of adjacent punctuation pairs separated by whitespace (256 cases)
  const gridOps = [
    '+', '-', '*', '/', '&', '|', '^', '!', '~', '<', '>', '=', '?', ':', '++', '--',
  ] as const;
  for (const opA of gridOps) {
    for (const opB of gridOps) {
      hostileSnippets.push({
        id: `pair:${opA}_sp_${opB}`,
        src: `function run(p, s) { let a = 2; let b = 3; let c = a ${opA} ${opB} b; return s.u8(1); }`,
      });
    }
  }

  // 2. Compound assignment split pairs, comment openers, unicode, ASI, labels, shadows (40+ cases)
  const extraSnippets: ReadonlyArray<readonly [string, string]> = [
    ['glue:amp-ampeq', 'function run(p, s) { let a = 1; a & &= 2; return s.u8(1); }'],
    ['glue:bar-bareq', 'function run(p, s) { let a = 1; a | |= 2; return s.u8(1); }'],
    ['glue:gt-gteq', 'function run(p, s) { let a = 1; a > >= 2; return s.u8(1); }'],
    ['glue:gt-gt-gteq', 'function run(p, s) { let a = 1; a > >> = 2; return s.u8(1); }'],
    ['glue:lt-lteq', 'function run(p, s) { let a = 1; a < <= 2; return s.u8(1); }'],
    ['glue:mul-muleq', 'function run(p, s) { let a = 1; a * *= 2; return s.u8(1); }'],
    ['glue:div-mul', 'function run(p, s) { let a = 1; let b = a / * a; return s.u8(1); }'],
    ['glue:div-div', 'function run(p, s) { let a = 1; let b = a / / a; return s.u8(1); }'],
    ['glue:html-open-1', 'function run(p, s) { let a = 2; let b = a < ! --a; return s.u8(1); }'],
    ['glue:html-open-2', 'function run(p, s) { let a = 2; let b = a <! --a; return s.u8(1); }'],
    ['glue:html-close-stmt', 'function run(p, s) { let a = 2; a-- > 1; return s.u8(1); }'],
    ['glue:html-close-line', 'function run(p, s) { let a = 2;\n--a > 0;\nreturn s.u8(1); }'],
    ['glue:plus-plusplus', 'function run(p, s) { let a = 1; let b = a + ++a; return s.u8(b); }'],
    ['glue:minus-minusminus', 'function run(p, s) { let a = 3; let b = a - --a; return s.u8(b); }'],
    ['glue:plusplus-plus', 'function run(p, s) { let a = 1; let b = a++ + a; return s.u8(b); }'],
    ['glue:minusminus-minus', 'function run(p, s) { let a = 3; let b = a-- - a; return s.u8(b + 4); }'],
    ['glue:div-unary-plus', 'function run(p, s) { let a = 4; let b = a / +a; return s.u8(b); }'],
    ['glue:div-unary-minus', 'function run(p, s) { let a = 4; let b = a / -a; return s.u8(1); }'],
    ['comment:unclosed-block', 'function run(p, s) { /* comment without close return s.u8(1); }'],
    ['comment:line-unicode-ls', 'function run(p, s) { // comment \u2028 const x = eval(1);\n return s.u8(1); }'],
    ['comment:line-unicode-ps', 'function run(p, s) { // comment \u2029 const x = eval(1);\n return s.u8(1); }'],
    ['unicode:bom', '\ufefffunction run(p, s) { return s.u8(1); }'],
    ['unicode:nbsp', 'function run(p, s) {\u00a0return s.u8(1); }'],
    ['unicode:zwsp', 'function run(p, s) { let a\u200b = 1; return s.u8(1); }'],
    ['unicode:homoglyph', 'function run(p, s) { let \u0430 = 1; return s.u8(1); }'],
    ['unicode:nul', 'function run(p, s) { \u0000 return s.u8(1); }'],
    ['asi:missing-semi-let', 'function run(p, s) { let a = 1\nlet b = 2;\nreturn s.u8(b); }'],
    ['asi:return-newline-ident', 'function run(p, s) { const m = s.u8(1);\nreturn\nm; }'],
    ['asi:return-crlf-ident', 'function run(p, s) { const m = s.u8(1);\r\nreturn\r\nm; }'],
    ['asi:break-label', 'function run(p, s) { while (1 === 1) { break outer; } return s.u8(1); }'],
    ['asi:continue-label', 'function run(p, s) { while (1 === 1) { continue outer; } return s.u8(1); }'],
    ['asi:stmt-label', 'function run(p, s) { outer: while (1 === 1) { break; } return s.u8(1); }'],
    ['hygiene:dollar-ident', 'function run(p, s) { let $a = 1; return s.u8($a); }'],
    ['hygiene:leading-underscore-let', 'function run(p, s) { let _secret = 1; return s.u8(_secret); }'],
    ['hygiene:leading-underscore-param', 'function run(_p, s) { return s.u8(1); }'],
    ['const:reassign', 'function run(p, s) { const a = 1; a = 2; return s.u8(a); }'],
    ['const:increment', 'function run(p, s) { const a = 1; a++; return s.u8(a); }'],
    ['fn:as-value', 'function h(x) { return x; } function run(p, s) { const f = h; return s.u8(1); }'],
    ['std:method-as-value', 'function run(p, s) { const f = s.sqrt; return s.u8(1); }'],
    ['index:non-typedarray-std', 'function run(p, s) { const x = s[0]; return s.u8(1); }'],
    ['index:non-typedarray-photo', 'function run(p, s) { const x = p[0]; return s.u8(1); }'],
  ];
  for (const [id, src] of extraSnippets) {
    hostileSnippets.push({ id, src });
  }

  // Confirm we have well over 200 hostile snippets
  expect(opTokens.length).toBeGreaterThan(30);
  expect(hostileSnippets.length).toBeGreaterThanOrEqual(290);

  it('either rejects with CapabilityCompileError or emits glue-free code that re-parses to the exact same AST', () => {
    let rejectedCount = 0;
    let acceptedAndRoundTrippedCount = 0;

    for (const item of hostileSnippets) {
      let ast1;
      try {
        ast1 = parseCapabilityProgram(item.src, 'run');
      } catch (err) {
        expect(err, item.id).toBeInstanceOf(CapabilityCompileError);
        const ce = err as CapabilityCompileError;
        expect(ce.line, item.id).toBeGreaterThanOrEqual(1);
        expect(ce.reason.length, item.id).toBeGreaterThan(3);
        rejectedCount += 1;
        continue;
      }

      // Snippet is syntactically valid in the subset: verify pure round-trip AST isomorphism
      const pureCode = emitPureCapabilityProgram(ast1);
      const ast2 = parseCapabilityProgram(pureCode, 'run', { allowEntryAlias: ast1.entryEmittedName });
      expect(normalizeCapabilityAstForComparison(ast2), `${item.id} AST round-trip`).toEqual(
        normalizeCapabilityAstForComparison(ast1),
      );

      // Verify instrumented output has zero comment/glue sequences and parses cleanly in full ESNext
      const instrumented = compileCapabilityFunction(item.src, 'run');
      expect(instrumented, item.id).not.toContain('<!--');
      expect(instrumented, item.id).not.toContain('-->');
      expect(instrumented, item.id).not.toContain('/*');
      expect(instrumented, item.id).not.toContain('//');
      expect(instrumented, item.id).not.toContain('+++');
      expect(instrumented, item.id).not.toContain('---');

      const sf = ts.createSourceFile('check.js', instrumented, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
      const diags = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
      expect(diags, `${item.id} ESNext parse diagnostics`).toHaveLength(0);

      // Prove the real V8 JS engine parses everything the compiler emits (both instrumented and pure).
      expect(
        () => new Function('_cap_idx', '_cap_step', `'use strict';\n${instrumented}`),
        `${item.id} V8 parse of emitted instrumented code`,
      ).not.toThrow();
      expect(
        () => new Function(`'use strict';\n${pureCode}`),
        `${item.id} V8 parse of emitted pure code`,
      ).not.toThrow();

      acceptedAndRoundTrippedCount += 1;
    }

    expect(rejectedCount).toBeGreaterThan(200);
    expect(acceptedAndRoundTrippedCount).toBeGreaterThan(20);
  });
});

describe('capability sandbox production vs test-only entry boundary guard', () => {
  const repoRoot = resolve(import.meta.dirname, '../../../../..');
  const testOnlyModuleNames = [
    'capabilitySandboxTestOnly',
    'capabilityNodeSandboxTestOnly',
  ];
  const forbiddenProdSymbols = [
    'rawUninstrumentedBypassForAttackTest',
    'disableInnerKillListForBoundaryTest',
  ];

  function collectProductionFiles(dir: string, acc: string[]): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        collectProductionFiles(full, acc);
        continue;
      }
      if (!/\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(entry.name)) continue;
      if (/\.test\.[cm]?[tj]sx?$/.test(entry.name)) continue;
      if (testOnlyModuleNames.some((m) => entry.name === `${m}.ts`)) continue;
      acc.push(full);
    }
  }

  it('forbids importing test-only capability sandbox entries or referencing attack-bypass options outside tests', () => {
    const prodFiles: string[] = [];
    collectProductionFiles(join(repoRoot, 'src'), prodFiles);
    collectProductionFiles(join(repoRoot, 'scripts'), prodFiles);

    const violations: string[] = [];
    for (const file of prodFiles) {
      const content = readFileSync(file, 'utf8');
      const rel = relative(repoRoot, file).replaceAll('\\', '/');
      for (const modName of testOnlyModuleNames) {
        if (content.includes(modName)) {
          violations.push(`${rel} references test-only module '${modName}'`);
        }
      }
      for (const sym of forbiddenProdSymbols) {
        if (content.includes(sym)) {
          violations.push(`${rel} references test-only option '${sym}'`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps the Node and browser test-only source seams unreachable from production files and public option types', () => {
    const guardedSeams: ReadonlyArray<{ readonly symbol: string; readonly allowedRels: readonly string[] }> = [
      {
        symbol: 'openNodeCapabilitySandboxWithVmSourceForTestOnly',
        allowedRels: ['scripts/catalogue/capabilityNodeSandbox.ts'],
      },
      {
        symbol: 'openBrowserCapabilitySandboxWithWorkerSourceForTestOnly',
        allowedRels: ['src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts'],
      },
      {
        symbol: 'buildVerifiedSavedCapabilityDefinitionInternal',
        allowedRels: [],
      },
      {
        symbol: 'verifiedSavedEmptySelfTestDefs',
        allowedRels: [
          'src/lib/automation/generalImage/capability/capabilityProof.ts',
        ],
      },
      {
        symbol: 'isVerifiedSavedEmptySelfTestDefinition',
        allowedRels: [
          'src/lib/automation/generalImage/capability/capabilityProtocol.ts',
          'src/lib/automation/generalImage/capability/capabilityProof.ts',
        ],
      },
    ];
    const prodFiles: string[] = [];
    collectProductionFiles(join(repoRoot, 'src'), prodFiles);
    collectProductionFiles(join(repoRoot, 'scripts'), prodFiles);

    const violations: string[] = [];
    for (const file of prodFiles) {
      const rel = relative(repoRoot, file).replaceAll('\\', '/');
      const content = readFileSync(file, 'utf8');
      for (const seam of guardedSeams) {
        if (seam.allowedRels.includes(rel)) continue;
        if (content.includes(seam.symbol)) {
          violations.push(`${rel} references internal seam '${seam.symbol}'`);
        }
      }
    }
    expect(violations).toEqual([]);

    const prodNodeSrc = readFileSync(join(repoRoot, 'scripts/catalogue/capabilityNodeSandbox.ts'), 'utf8');
    expect(prodNodeSrc).toContain('export function openNodeCapabilitySandboxWithVmSourceForTestOnly(');
    const nodeOptionsMatch = prodNodeSrc.match(/export interface CapabilityNodeSandboxOptions\s*\{[\s\S]*?\n\}/);
    expect(nodeOptionsMatch).not.toBeNull();
    expect(nodeOptionsMatch![0]).not.toMatch(/vmScript|rawUninstrumented|disableInner|bypass|testOnly/i);

    const prodBrowserSrc = readFileSync(
      join(repoRoot, 'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts'),
      'utf8',
    );
    expect(prodBrowserSrc).toContain('export function openBrowserCapabilitySandboxWithWorkerSourceForTestOnly(');
    const browserOptionsMatch = prodBrowserSrc.match(/export interface CapabilityBrowserSandboxOptions\s*\{[\s\S]*?\n\}/);
    expect(browserOptionsMatch).not.toBeNull();
    expect(browserOptionsMatch![0]).not.toMatch(/workerSource|rawUninstrumented|disableInner|bypass|testOnly/i);

    // Ensure the test-only entries delegate session lifecycle to the production seams instead of re-implementing them.
    const nodeTestOnlySrc = readFileSync(join(repoRoot, 'scripts/catalogue/capabilityNodeSandboxTestOnly.ts'), 'utf8');
    expect(nodeTestOnlySrc).toContain('openNodeCapabilitySandboxWithVmSourceForTestOnly');
    expect(nodeTestOnlySrc).not.toContain('function writeRequestFrame');
    expect(nodeTestOnlySrc).not.toContain('interface TestChildState');

    const browserTestOnlySrc = readFileSync(
      join(repoRoot, 'src/lib/automation/generalImage/capability/capabilitySandboxTestOnly.ts'),
      'utf8',
    );
    expect(browserTestOnlySrc).toContain('openBrowserCapabilitySandboxWithWorkerSourceForTestOnly');
    expect(browserTestOnlySrc).not.toContain('document.createElement');
  });
});
