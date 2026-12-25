import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CapabilityCompileError,
  compileCapabilityFunction,
} from '@/lib/automation/generalImage/capability/capabilityCompiler';
import { CAPABILITY_SANDBOX_ERROR_MESSAGES, CapabilitySandboxError } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { CAPABILITY_SANDBOX_ATTACKS, CLEAN_ZERO_CAPABILITY_SOURCE, makeProbeCapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityTestFixtures';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { openNodeCapabilitySandboxForSecurityTest } from './capabilityNodeSandboxTestOnly';

const PINNED_NODE24_BIN = join(
  homedir(),
  '.npm/_npx/387698761821791d/node_modules/node/bin/node',
);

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

  it.skipIf(process.platform === 'win32')('reports out-of-memory when the child printed the heap-limit report but its exit arrives after the deadline', async () => {
    // Linux can hold an aborting child in the core-dump handler past the run deadline; this wrapper does the same here:
    // it runs Node 24 (CI's runtime) and, when the child dies by a signal, waits three seconds before exiting.
    // Many small objects make V8 print incremental-marking GC lines, over 512 bytes before its FATAL ERROR line.
    const node = existsSync(PINNED_NODE24_BIN) ? PINNED_NODE24_BIN : process.execPath;
    const dir = mkdtempSync(join(tmpdir(), 'cap-slow-abort-'));
    const wrapper = join(dir, 'node-slow-abort');
    writeFileSync(wrapper, `#!/bin/sh\n'${node}' "$@"\nstatus=$?\nif [ "$status" -ge 128 ]; then /bin/sleep 3; fi\nexit "$status"\n`);
    chmodSync(wrapper, 0o755);
    const def = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE, {
      limits: { maxCodeBytes: 8_192, maxMemoryBytes: 64 * 1024 * 1024, maxFuel: 500_000, maxMilliseconds: 1_000 },
    });
    const session = openNodeCapabilitySandboxForSecurityTest(def, {
      rawUninstrumentedBypassForAttackTest: `
        function run(photo, std) {
          if (photo.rgba[0] === 99) {
            const a = [];
            for (let i = 0; i < 1e9; i++) { a.push({ x: i, y: i + 1, s: 'x'.repeat(300) }); }
          }
          return std.u8(photo.width * photo.height);
        }
      `,
      freshWorkerPerRun: false,
      nodeExecPath: wrapper,
    });
    try {
      let err: unknown;
      try {
        await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(99) });
      } catch (caught) {
        err = caught;
      }
      expect(err).toBeInstanceOf(CapabilitySandboxError);
      const ce = err as CapabilitySandboxError;
      expect(ce.code).toBe('capability-out-of-memory');
      expect(ce.toModelError()).toEqual({
        code: 'capability-out-of-memory',
        message: CAPABILITY_SANDBOX_ERROR_MESSAGES['capability-out-of-memory'],
      });
    } finally {
      await session.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
