import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CapabilityCompileError,
  compileCapabilityFunction,
} from '@/lib/automation/generalImage/capability/capabilityCompiler';
import { sha256BytesSync } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  CAPABILITY_SANDBOX_ATTACKS,
  CLEAN_ZERO_CAPABILITY_SOURCE,
  CORNER_LOGO_CAPABILITY,
  makeProbeCapabilityDefinition,
  RED_OVERLAY_CAPABILITY,
  SAMPLE_MEASUREMENT_CAPABILITY,
  SAMPLE_VERDICT_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';
import {
  buildCapabilityChildNodeArgs,
  openNodeCapabilitySandbox,
  runCapabilitySelfTestsInNode,
  runNodeCapabilityOnce,
} from './capabilityNodeSandbox';
import { openNodeCapabilitySandboxForSecurityTest } from './capabilityNodeSandboxTestOnly';

const PINNED_NODE24_BIN = join(
  homedir(),
  '.npm/_npx/387698761821791d/node_modules/node/bin/node',
);

describe('capabilityNodeSandbox execution and self-tests', () => {
  it('passes self-tests for mask, set-summary, measurement, and verdict capabilities', async () => {
    await runCapabilitySelfTestsInNode(CORNER_LOGO_CAPABILITY);
    await runCapabilitySelfTestsInNode(RED_OVERLAY_CAPABILITY);
    await runCapabilitySelfTestsInNode(SAMPLE_MEASUREMENT_CAPABILITY);
    await runCapabilitySelfTestsInNode(SAMPLE_VERDICT_CAPABILITY);
  }, 30_000);

  it('keeps caller buffers intact and produces byte-identical SHA-256 outputs across runs', async () => {
    const w = 64;
    const h = 64;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 12; y < 52; y += 1) {
      for (let x = 18; x < 46; x += 1) {
        const p = (y * w + x) * 4;
        rgba[p] = 175;
        rgba[p + 1] = 176;
        rgba[p + 2] = 175;
      }
    }
    for (const [ry, x0, x1] of [[24, 6, 22], [24, 28, 56], [36, 8, 54]] as const) {
      for (let y = ry; y < ry + 2; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const p = (y * w + x) * 4;
          rgba[p] = 215;
          rgba[p + 1] = 112;
          rgba[p + 2] = 105;
        }
      }
    }

    const session = openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
    try {
      const r1 = await session.runPhoto({ width: w, height: h, rgba });
      const r2 = await session.runPhoto({ width: w, height: h, rgba });
      expect(rgba.byteLength).toBe(w * h * 4);
      expect(r1.nonZeroPixels).toBeGreaterThan(40);
      expect(sha256BytesSync(r1.mask)).toBe(sha256BytesSync(r2.mask));
    } finally {
      await session.close();
    }
  });

  it('bounds memory by input size on small rasters even when declared maxMemoryBytes is 64 MiB', async () => {
    const alloc10MbDef = makeProbeCapabilityDefinition(
      `function run(photo, std, summary) {
        const scratch = std.u8(10 * 1024 * 1024);
        scratch[0] = 1;
        return std.u8(photo.width * photo.height);
      }`,
      {
        limits: {
          maxCodeBytes: 4_096,
          maxMemoryBytes: 64 * 1024 * 1024,
          maxFuel: 5_000_000,
          maxMilliseconds: 500,
        },
      },
    );

    await expect(
      runNodeCapabilityOnce(alloc10MbDef, {
        width: 16,
        height: 16,
        rgba: new Uint8Array(16 * 16 * 4),
      }),
    ).rejects.toThrow('capability-memory-limit');

    const largeEnough = await runNodeCapabilityOnce(alloc10MbDef, {
      width: 600,
      height: 600,
      rgba: new Uint8Array(600 * 600 * 4),
    });
    expect(largeEnough.result.kind).toBe('exclusion-mask');
  });

  it('guarantees a hostile Run 1 leaves Run 2 byte-identical to a fresh clean-only run', async () => {
    const rawSameCode = `
      function run(photo, std, summary) {
        if (photo.rgba[0] === 99) {
          try { ({}).__proto__.poisonedFlag = 1; } catch {}
          try { [].__proto__.push = function() { throw 'polluted'; }; } catch {}
          try { photo.rgba.fill = function() { throw 'polluted-fill'; }; } catch {}
          try { std.sqrt.leakedRgba = photo.rgba; } catch {}
          try { std.min.counter = 777; } catch {}
          try { std.u8 = function() { throw 'polluted-std'; }; } catch {}
          return std.u8(photo.width * photo.height);
        }
        if (({}).poisonedFlag !== undefined || std.sqrt.leakedRgba !== undefined || std.min.counter !== undefined) {
          throw 'cross-run-state-leaked';
        }
        const n = photo.width * photo.height;
        const out = std.u8(n);
        out.fill(0);
        if (photo.rgba[0] > 10) {
          out[0] = 255;
        }
        return out;
      }
    `;

    const baseDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE);
    const cleanPhoto = { width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(42) };

    // Clean-only baseline
    const cleanOnlySession = openNodeCapabilitySandboxForSecurityTest(baseDef, {
      rawUninstrumentedBypassForAttackTest: rawSameCode,
    });
    let cleanOnlySha = '';
    try {
      const baseline = await cleanOnlySession.runPhoto(cleanPhoto);
      cleanOnlySha = sha256BytesSync(baseline.mask);
      expect(baseline.nonZeroPixels).toBe(1);
    } finally {
      await cleanOnlySession.close();
    }

    // Hostile Run 1 -> Clean Run 2 on the same session
    const sharedSession = openNodeCapabilitySandboxForSecurityTest(baseDef, {
      rawUninstrumentedBypassForAttackTest: rawSameCode,
    });
    try {
      const hostileInput = new Uint8Array(16 * 16 * 4).fill(99);
      const r1 = await sharedSession.runPhoto({ width: 16, height: 16, rgba: hostileInput });
      expect(r1.nonZeroPixels).toBe(0);

      const r2 = await sharedSession.runPhoto(cleanPhoto);
      expect(sha256BytesSync(r2.mask)).toBe(cleanOnlySha);
    } finally {
      await sharedSession.close();
    }
  });
});

describe('capabilityNodeSandbox 34-attack adversarial suite', () => {
  it.each(CAPABILITY_SANDBOX_ATTACKS)(
    '[$id] blocks $threat and recovers cleanly on the next run',
    async (atk) => {
      let compileRejected = false;
      try {
        compileCapabilityFunction(atk.candidateSource, 'run');
      } catch (err) {
        expect(err).toBeInstanceOf(CapabilityCompileError);
        compileRejected = true;
      }
      expect(compileRejected).toBe(atk.expectCompileRejected);

      const baseDef = makeProbeCapabilityDefinition(
        compileRejected ? CLEAN_ZERO_CAPABILITY_SOURCE : atk.candidateSource,
        atk.defOverrides,
      );
      const session = atk.rawRuntimeBypassSource
        ? openNodeCapabilitySandboxForSecurityTest(baseDef, {
            rawUninstrumentedBypassForAttackTest: atk.rawRuntimeBypassSource,
          })
        : openNodeCapabilitySandbox(baseDef);
      let blockedError: string | undefined;
      try {
        await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) });
      } catch (err) {
        blockedError = err instanceof Error ? err.message : String(err);
      } finally {
        await session.close();
      }
      expect(blockedError).toBeDefined();
      expect(blockedError).toMatch(new RegExp(atk.expectedRuntimeError, 'i'));

      const cleanSession = openNodeCapabilitySandbox(makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE));
      try {
        const cleanRes = await cleanSession.runPhoto({
          width: 16,
          height: 16,
          rgba: new Uint8Array(16 * 16 * 4),
        });
        expect(cleanRes.nonZeroPixels).toBe(0);
      } finally {
        await cleanSession.close();
      }
    },
    15_000,
  );
});

describe('capabilityNodeSandbox red-team bypasses and raw child-process escape suite', () => {
  it('blocks cross-photo pixel leaks via token-glued std.sqrt property assignment against real compiler', () => {
    const leakSrc = `
      function run(p, s) {
        const n = p.width * p.height;
        s.sqrt.rgba | |= s.u8(n * 4);
        const prev = s.sqrt.rgba;
        const m = s.u8(n);
        for (let i = 0; i < 40; i++) { m[i] = prev[i * 4] > 0 ? 255 : 0; }
        prev.set(p.rgba);
        return m;
      }
    `;
    expect(() => compileCapabilityFunction(leakSrc, 'run')).toThrow(CapabilityCompileError);
  });

  it('blocks _HARD_MAX_MEM and _makeStd scope shadowing against real compiler and in raw bypass', async () => {
    for (const [ident, src] of [
      ['_HARD_MAX_MEM', `function _HARD_MAX_MEM() { } function run(p, s) { const a = s.u8(1073741824); return s.u8(p.width * p.height); }`],
      ['_makeStd', `function _makeStd(b, f) { return f; } function run(p, s) { return s.u8(1); }`],
    ] as const) {
      let caught: unknown;
      try {
        compileCapabilityFunction(src, 'run');
      } catch (err) {
        caught = err;
      }
      expect(caught, ident).toBeInstanceOf(CapabilityCompileError);
      expect((caught as CapabilityCompileError).reason, ident).toContain(`Reserved compiler identifier '${ident}'`);
    }

    // Even with compiler bypassed, _HARD_MAX_MEM is not in lexical scope so 1 GiB allocation still hits memory limit
    const baseDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE);
    const session = openNodeCapabilitySandboxForSecurityTest(baseDef, {
      rawUninstrumentedBypassForAttackTest: `
        function _HARD_MAX_MEM() { }
        function run(p, s) {
          const a = s.u8(1073741824);
          a[0] = 1;
          return s.u8(p.width * p.height);
        }
      `,
    });
    try {
      await expect(
        session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) }),
      ).rejects.toThrow('capability-memory-limit');
    } finally {
      await session.close();
    }
  });

  const rawChildEscapes: ReadonlyArray<readonly [string, string]> = [
    [
      'msg.constructor.constructor("return process")() outer-realm probe',
      `const P = msg.constructor.constructor('return process')();
       function run(photo, std) { throw 'ESCAPED:' + Object.keys(P.env).length; }`,
    ],
    [
      '_hostPostMessage.constructor("return process")() outer-realm probe',
      `const P = _hostPostMessage.constructor('return process')();
       function run(photo, std) { throw 'ESCAPED:' + P.cwd(); }`,
    ],
    [
      'photo.constructor.constructor("return process")() realm probe',
      `function run(photo, std) {
         const P = photo.constructor.constructor('return process')();
         throw 'ESCAPED:' + typeof P;
       }`,
    ],
    [
      'require("node:fs") file read /etc/hosts',
      `function run(photo, std) {
         const fs = require('node:fs');
         throw 'ESCAPED:' + fs.readFileSync('/etc/hosts', 'utf8').length;
       }`,
    ],
    [
      'dynamic import("node:fs")',
      `function run(photo, std) {
         return import('node:fs');
       }`,
    ],
    [
      'process.binding("fs") C++ binding access',
      `function run(photo, std) {
         const b = process.binding('fs');
         throw 'ESCAPED:' + typeof b;
       }`,
    ],
    [
      'opening a TCP socket via node:net / fetch',
      `function run(photo, std) {
         const net = typeof require === 'function' ? require('node:net') : fetch('http://127.0.0.1:1');
         throw 'ESCAPED:' + typeof net;
       }`,
    ],
    [
      'spawning a subprocess via node:child_process',
      `function run(photo, std) {
         const cp = require('node:child_process');
         cp.spawnSync('echo', ['escaped']);
         throw 'ESCAPED:spawn';
       }`,
    ],
    [
      'process.kill(process.ppid, 0) from raw code',
      `function run(photo, std) {
         process.kill(process.ppid, 0);
         throw 'ESCAPED:kill';
       }`,
    ],
    [
      'WebAssembly.Module compilation from raw code',
      `function run(photo, std) {
         new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
         throw 'ESCAPED:wasm';
       }`,
    ],
    [
      'node:sqlite from raw code',
      `function run(photo, std) {
         const sq = typeof process !== 'undefined' && process.getBuiltinModule
           ? process.getBuiltinModule('node:sqlite')
           : require('node:sqlite');
         new sq.DatabaseSync(':memory:');
         throw 'ESCAPED:sqlite';
       }`,
    ],
  ];

  it.each(rawChildEscapes)(
    'blocks raw compiler-bypassed escape inside child process: %s',
    async (_label, rawBypass) => {
      const baseDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE);
      for (const disableKillList of [false, true]) {
        const session = openNodeCapabilitySandboxForSecurityTest(baseDef, {
          rawUninstrumentedBypassForAttackTest: rawBypass,
          disableInnerKillListForBoundaryTest: disableKillList,
          ...(existsSync(PINNED_NODE24_BIN) ? { nodeExecPath: PINNED_NODE24_BIN } : {}),
        });
        let errText = '';
        try {
          await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) });
        } catch (err) {
          errText = err instanceof Error ? err.message : String(err);
        } finally {
          await session.close();
        }
        expect(errText).not.toBe('');
        expect(errText).not.toContain('ESCAPED');
      }
    },
  );

  it('enforces OS/CLI --permission, --disallow-code-generation-from-strings, and env:{} in the child process itself', () => {
    const binsToCheck = [process.execPath];
    if (existsSync(PINNED_NODE24_BIN) && PINNED_NODE24_BIN !== process.execPath) {
      binsToCheck.push(PINNED_NODE24_BIN);
    }

    const outerProbe = `
      const parentEnvKeys = Object.keys(process.env).filter((k) => k !== '__CF_USER_TEXT_ENCODING');
      const out = { inheritedEnvKeys: parentEnvKeys.length };
      const check = (k, fn) => {
        try { fn(); out[k] = 'ALLOWED'; }
        catch (e) { out[k] = 'BLOCKED:' + (e && e.code ? e.code : e.name); }
      };
      check('fsRead', () => require('node:fs').readFileSync('/etc/hosts'));
      check('fsWrite', () => require('node:fs').writeFileSync('/tmp/cap-probe-denied', 'x'));
      check('spawn', () => require('node:child_process').spawnSync('echo', ['x']));
      check('worker', () => new (require('node:worker_threads').Worker)('1', { eval: true }));
      check('dlopen', () => process.dlopen({ exports: {} }, '/tmp/nope.node'));
      check('binding', () => process.binding('fs'));
      check('eval', () => eval('1+1'));
      check('Function', () => new Function('return 1')());
      console.log(JSON.stringify(out));
    `;

    for (const bin of binsToCheck) {
      const baseArgs = buildCapabilityChildNodeArgs(16 * 1024 * 1024);
      // Replace the trailing `-e <bootstrap>` script with the direct OS permission probe using the exact same flags
      const probeArgs = [...baseArgs.slice(0, -1), outerProbe];
      const res = spawnSync(bin, probeArgs, { env: {}, encoding: 'utf8' });
      expect(res.status, `exit status on ${bin}: ${res.stderr}`).toBe(0);
      const parsed = JSON.parse(res.stdout.trim()) as Record<string, unknown>;
      expect(parsed).toEqual({
        inheritedEnvKeys: 0,
        fsRead: 'BLOCKED:ERR_ACCESS_DENIED',
        fsWrite: 'BLOCKED:ERR_ACCESS_DENIED',
        spawn: 'BLOCKED:ERR_ACCESS_DENIED',
        worker: 'BLOCKED:ERR_ACCESS_DENIED',
        dlopen: 'BLOCKED:ERR_DLOPEN_DISABLED',
        binding: 'BLOCKED:ERR_ACCESS_DENIED',
        eval: 'BLOCKED:EvalError',
        Function: 'BLOCKED:EvalError',
      });
    }
  });

  it('poisons process.kill, chdir, binding, dlopen, getBuiltinModule, global require, WebAssembly, and node:sqlite in the child outer realm', () => {
    const binsToCheck = [process.execPath];
    if (existsSync(PINNED_NODE24_BIN) && PINNED_NODE24_BIN !== process.execPath) {
      binsToCheck.push(PINNED_NODE24_BIN);
    }

    const postBootstrapProbe = `
;(() => {
  const out = {};
  const check = (k, fn) => {
    try { const v = fn(); out[k] = 'ALLOWED:' + String(v); }
    catch (e) { out[k] = 'BLOCKED:' + (e && (e.code || e.message || e.name) || String(e)); }
  };
  check('killPpid', () => process.kill(process.ppid, 0));
  check('chdir', () => process.chdir('/'));
  check('binding', () => process.binding('fs'));
  check('dlopen', () => process.dlopen({ exports: {} }, '/nonexistent.node'));
  check('getBuiltinFs', () => process.getBuiltinModule('node:fs'));
  check('getBuiltinSqlite', () => process.getBuiltinModule('node:sqlite'));
  check('globalRequire', () => globalThis.require('node:fs'));
  check('requireSqlite', () => require('node:sqlite'));
  check('wasm', () => WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])));
  process.stderr.write('OUTER_PROBE=' + JSON.stringify(out) + '\\n');
  process.exit(0);
})();
`;

    for (const bin of binsToCheck) {
      const baseArgs = buildCapabilityChildNodeArgs(16 * 1024 * 1024);
      const bootstrap = baseArgs[baseArgs.length - 1]!;
      const res = spawnSync(bin, [...baseArgs.slice(0, -1), bootstrap + postBootstrapProbe], {
        env: {},
        input: '',
        encoding: 'utf8',
        timeout: 10_000,
      });
      expect(res.status, `exit status on ${bin}: ${res.stderr}`).toBe(0);
      const line = res.stderr.split('\n').find((l) => l.startsWith('OUTER_PROBE='));
      expect(line, `missing OUTER_PROBE on ${bin}: ${res.stderr}`).toBeDefined();
      const parsed = JSON.parse(line!.slice('OUTER_PROBE='.length)) as Record<string, string>;
      for (const key of [
        'killPpid',
        'chdir',
        'binding',
        'dlopen',
        'getBuiltinFs',
        'getBuiltinSqlite',
        'globalRequire',
        'requireSqlite',
        'wasm',
      ]) {
        expect(parsed[key], `${bin} outer realm ${key}`).toMatch(/^BLOCKED:/);
      }
    }
  });

  it('spawns the child in a neutral empty temp cwd (not the repo) and rejects forged next-run replies and stray stdout', async () => {
    const baseDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE);
    // Run via the real test-only child spawner with a probe inspecting the child's actual cwd and reply framing
    const cwdProbe = await (await import('./capabilityNodeSandboxTestOnly')).probeNodeChildEnvironmentForSecurityTest(baseDef);
    expect(cwdProbe.childCwd).not.toBe(process.cwd());
    expect(cwdProbe.childCwd.startsWith(process.cwd())).toBe(false);
    expect(cwdProbe.envKeys).toEqual([]);
    expect(cwdProbe.initIdWasRandom).toBe(true);
    expect(cwdProbe.runIdsWereRandomAndDistinct).toBe(true);
    expect(cwdProbe.forgedNextRunReplyRejected).toBe(true);
    expect(cwdProbe.sequentialIdReplyRejected).toBe(true);
    expect(cwdProbe.strayIdleStdoutKilledChild).toBe(true);
    expect(cwdProbe.oversizedReplyBufferRejected).toBe(true);
  });

  it('isolates leftover async microtask work in a reused child so runaway microtasks fail Run 1 and Run 2 recovers cleanly', async () => {
    const baseDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE, {
      limits: {
        maxCodeBytes: 8_192,
        maxMemoryBytes: 16 * 1024 * 1024,
        maxFuel: 500_000,
        maxMilliseconds: 600,
      },
    });
    const runawayMicrotaskCode = `
      function run(photo, std) {
        if (photo.rgba[0] === 88) {
          const spin = async () => { for (;;) { await 0; } };
          spin();
        }
        const m = std.u8(photo.width * photo.height);
        if (photo.rgba[0] === 42) m[0] = 255;
        return m;
      }
    `;

    for (const disableKillList of [false, true]) {
      const session = openNodeCapabilitySandboxForSecurityTest(baseDef, {
        rawUninstrumentedBypassForAttackTest: runawayMicrotaskCode,
        disableInnerKillListForBoundaryTest: disableKillList,
        freshWorkerPerRun: false,
      });
      try {
        // Run 1 starts an infinite async microtask loop; isolated microtask drain catches it on Run 1 itself
        // (and kills the child) instead of letting Run 1 succeed and hanging Run 2.
        await expect(
          session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(88) }),
        ).rejects.toThrow(/capability-deadline-exceeded|capability-sandbox-blocked/i);

        // Run 2 on the same session respawns a clean child and succeeds with exact output.
        const clean = await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(42) });
        expect(clean.nonZeroPixels).toBe(1);
        expect(clean.mask[0]).toBe(255);
      } finally {
        await session.close();
      }
    }

    // Finite leftover async microtask on Run 1 must not leak state into Run 2 on the same reused child.
    const finiteMicrotaskLeakCode = `
      function run(photo, std) {
        if (photo.rgba[0] === 77) {
          (async () => {
            await 0;
            try { Object.prototype.asyncLeak = 123; } catch {}
          })();
          return std.u8(photo.width * photo.height);
        }
        if (({}).asyncLeak !== undefined) {
          throw new Error('ESCAPED:async-leak');
        }
        const m = std.u8(photo.width * photo.height);
        m[0] = 255;
        return m;
      }
    `;
    const reuseSession = openNodeCapabilitySandboxForSecurityTest(baseDef, {
      rawUninstrumentedBypassForAttackTest: finiteMicrotaskLeakCode,
      disableInnerKillListForBoundaryTest: true,
      freshWorkerPerRun: false,
    });
    try {
      const r1 = await reuseSession.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(77) });
      expect(r1.nonZeroPixels).toBe(0);
      const r2 = await reuseSession.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(10) });
      expect(r2.nonZeroPixels).toBe(1);
      expect(r2.mask[0]).toBe(255);
    } finally {
      await reuseSession.close();
    }
  });

  it('charges O(length) fuel on TypedArray.fill and TypedArray.set so O(n) buffer loops exhaust fuel immediately', async () => {
    const fillAbuseDef = makeProbeCapabilityDefinition(
      `function run(p, s) {
        const b = s.u8(4000000);
        for (let i = 0; i < 400000; i++) { b.fill(i); }
        return s.u8(p.width * p.height);
      }`,
      {
        limits: {
          maxCodeBytes: 8_192,
          maxMemoryBytes: 16 * 1024 * 1024,
          maxFuel: 500_000,
          maxMilliseconds: 1_000,
        },
      },
    );
    await expect(
      runNodeCapabilityOnce(fillAbuseDef, {
        width: 600,
        height: 600,
        rgba: new Uint8Array(600 * 600 * 4),
      }),
    ).rejects.toThrow('capability-fuel-exhausted');

    const setAbuseDef = makeProbeCapabilityDefinition(
      `function run(p, s) {
        const a = s.u8(3000000);
        const b = s.u8(3000000);
        for (let i = 0; i < 400000; i++) { a.set(b); }
        return s.u8(p.width * p.height);
      }`,
      {
        limits: {
          maxCodeBytes: 8_192,
          maxMemoryBytes: 16 * 1024 * 1024,
          maxFuel: 500_000,
          maxMilliseconds: 1_000,
        },
      },
    );
    await expect(
      runNodeCapabilityOnce(setAbuseDef, {
        width: 600,
        height: 600,
        rgba: new Uint8Array(600 * 600 * 4),
      }),
    ).rejects.toThrow('capability-fuel-exhausted');
  });
});
