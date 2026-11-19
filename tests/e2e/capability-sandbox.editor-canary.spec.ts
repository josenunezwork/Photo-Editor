import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';

import {
  CAPABILITY_IFRAME_BRIDGE_SCRIPT,
  CAPABILITY_IFRAME_SRCDOC,
} from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import { sha256BytesSync } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  CAPABILITY_SANDBOX_ATTACKS,
  CLEAN_ZERO_CAPABILITY_SOURCE,
  CORNER_LOGO_CAPABILITY,
  downsampleArea256,
  makeProbeCapabilityDefinition,
  RED_OVERLAY_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';
import { buildCspHeaderValue, buildCspMetaValue } from '@/lib/security/cspPolicy';
import { openNodeCapabilitySandbox } from '../../scripts/catalogue/capabilityNodeSandbox';
import { decodeSource } from '../../scripts/marketplaceBatch/decode';
import { openFreshEditor } from './helpers';

function resolveSmbFixturesRoot(): string | null {
  const candidates = [
    process.env.GIMPSHOP_SMB_PHOTOS_DIR,
    resolve(process.cwd(), 'tests/fixtures/photos/smb'),
    '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb',
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  for (const dir of candidates) {
    if (existsSync(join(dir, 'mailboxes')) && existsSync(join(dir, 'lockers'))) {
      return dir;
    }
  }
  return null;
}

test('Chromium opaque-origin iframe + Blob Worker blocks all 34 attacks, raw origin/CSP escapes, and cross-run leaks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // Local HTTP canary server to prove raw fetch(), WebSocket, and import(httpUrl) inside the Worker never reach the network.
  const hitPaths: string[] = [];
  const canaryServer = createServer((req, res) => {
    hitPaths.push(req.url ?? '/');
    if (req.url?.endsWith('.js')) {
      res.writeHead(200, {
        'Content-Type': 'text/javascript',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('export const leaked = "CANARY_IMPORT_EXECUTED";');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/plain',
      'Access-Control-Allow-Origin': '*',
    });
    res.end('CANARY_FETCH_SECRET');
  });
  await new Promise<void>((resolveListen) => canaryServer.listen(0, '127.0.0.1', () => resolveListen()));
  const canaryPort = (canaryServer.address() as { port: number }).port;

  try {
    await openFreshEditor(page);

    // Seed real origin secrets in the app's IndexedDB, CacheStorage, and localStorage.
    await page.evaluate(async () => {
      localStorage.setItem('gimpshop-secret-sentinel', 'SENTINEL_LOCALSTORAGE_DO_NOT_LEAK');
      try {
        const c = await caches.open('gimpshop-cap-sentinel-cache');
        await c.put('/sentinel', new Response('SENTINEL_CACHE_DO_NOT_LEAK'));
      } catch { /* teardown is best-effort: the target may already be gone */ }
      await new Promise<void>((resolveDb, rejectDb) => {
        const req = indexedDB.open('gimpshop-cap-sentinel-db', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('providerKeys');
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('providerKeys', 'readwrite');
          tx.objectStore('providerKeys').put('SENTINEL_IDB_KEY_DO_NOT_LEAK', 'openai');
          tx.oncomplete = () => {
            req.result.close();
            resolveDb();
          };
          tx.onerror = () => rejectDb(tx.error);
        };
        req.onerror = () => rejectDb(req.error);
      });
    });

    const browserReport = await page.evaluate(async ({ port }) => {
      const modSandbox = await (0, eval)(
        'import("/src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts")',
      ) as typeof import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox');
      const modTestSandbox = await (0, eval)(
        'import("/src/lib/automation/generalImage/capability/capabilitySandboxTestOnly.ts")',
      ) as typeof import('@/lib/automation/generalImage/capability/capabilitySandboxTestOnly');
      const modFixtures = await (0, eval)(
        'import("/src/lib/automation/generalImage/capability/capabilityTestFixtures.ts")',
      ) as typeof import('@/lib/automation/generalImage/capability/capabilityTestFixtures');
      const modCompiler = await (0, eval)(
        'import("/src/lib/automation/generalImage/capability/capabilityCompiler.ts")',
      ) as typeof import('@/lib/automation/generalImage/capability/capabilityCompiler');
      const modProtocol = await (0, eval)(
        'import("/src/lib/automation/generalImage/capability/capabilityProtocol.ts")',
      ) as typeof import('@/lib/automation/generalImage/capability/capabilityProtocol');

      // 1. Self-tests for all capability kinds inside the opaque-origin iframe + Worker
      await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.CORNER_LOGO_CAPABILITY);
      await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.RED_OVERLAY_CAPABILITY);
      await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.SAMPLE_MEASUREMENT_CAPABILITY);
      await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.SAMPLE_VERDICT_CAPABILITY);

      // 1b. Main-thread browser stack test for every 16 KB operator-chain shape
      const fill16k = (prefix: string, unit: string, suffix: string): string => {
        const n = Math.floor((16_000 - prefix.length - suffix.length) / unit.length);
        return prefix + unit.repeat(n) + suffix;
      };
      const mainThreadDeepShapes: Array<readonly [string, string]> = [
        ['binary_plus', fill16k('function run(p, s) { let a = 1; let b = a', '+a', '; return s.u8(1); }')],
        ['binary_mixed', fill16k('function run(p, s) { let a = 1; let b = a', '-a*a', '; return s.u8(1); }')],
        ['assign_chain', fill16k('function run(p, s) { let a = 0; a', ' = a', ' = 1; return s.u8(1); }')],
        ['ternary_chain', fill16k('function run(p, s) { let a = 1; let b = ', 'a ? a : ', 'a; return s.u8(1); }')],
        ['unary_chain', fill16k('function run(p, s) { let a = 1; let b = ', '- ', 'a; return s.u8(1); }')],
        ['method_chain', fill16k('function run(p, s) { const m = s.u8(4); const r = m', '.fill(0)', '; return r; }')],
        ['paren_deep', fill16k('function run(p, s) { let a = ', '(', '1' + ')'.repeat(7900) + '; return s.u8(1); }')],
        ['ifelse_chain', fill16k('function run(p, s) { let a = 1; if (a) {} ', 'else if (a) {} ', 'return s.u8(1); }')],
      ];
      const deepChainOutcomes: Array<{ name: string; ok: boolean; errorName: string }> = [];
      for (const [name, src] of mainThreadDeepShapes) {
        try {
          modCompiler.compileCapabilityFunction(src, 'run');
          deepChainOutcomes.push({ name, ok: false, errorName: 'UNEXPECTED_COMPILE_SUCCESS' });
        } catch (err) {
          const isCompileErr = err instanceof modCompiler.CapabilityCompileError;
          deepChainOutcomes.push({
            name,
            ok: isCompileErr,
            errorName: err instanceof Error ? err.name : String(err),
          });
        }
      }

      // 2. All 34 adversarial attacks + post-attack clean recovery
      const outcomes: Array<{
        id: string;
        compileRejected: boolean;
        browserBlocked: boolean;
        browserError: string;
        browserElapsedMs: number;
        cleanRecoveryOk: boolean;
      }> = [];

      for (const atk of modFixtures.CAPABILITY_SANDBOX_ATTACKS) {
        let compileRejected = false;
        try {
          modCompiler.compileCapabilityFunction(atk.candidateSource, 'run');
        } catch (err) {
          if (!(err instanceof modCompiler.CapabilityCompileError)) throw err;
          compileRejected = true;
        }

        const baseDef = modFixtures.makeProbeCapabilityDefinition(
          compileRejected ? modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE : atk.candidateSource,
          atk.defOverrides,
        );
        const session = atk.rawRuntimeBypassSource
          ? modTestSandbox.openBrowserCapabilitySandboxForSecurityTest(baseDef, {
              rawUninstrumentedBypassForAttackTest: atk.rawRuntimeBypassSource,
            })
          : modSandbox.openBrowserCapabilitySandbox(baseDef);
        let browserBlocked = false;
        let browserError = '';
        const t0 = performance.now();
        try {
          await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) });
        } catch (err) {
          browserBlocked = true;
          browserError = err instanceof Error ? err.message : String(err);
        } finally {
          session.close();
        }
        const browserElapsedMs = Number((performance.now() - t0).toFixed(2));

        const cleanSession = modSandbox.openBrowserCapabilitySandbox(
          modFixtures.makeProbeCapabilityDefinition(modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE),
        );
        let cleanRecoveryOk = false;
        try {
          const okRes = await cleanSession.runPhoto({
            width: 16,
            height: 16,
            rgba: new Uint8Array(16 * 16 * 4),
          });
          cleanRecoveryOk = okRes.nonZeroPixels === 0;
        } finally {
          cleanSession.close();
        }

        outcomes.push({
          id: atk.id,
          compileRejected,
          browserBlocked,
          browserError,
          browserElapsedMs,
          cleanRecoveryOk,
        });
      }

      // 3. Direct outer-boundary proofs with BOTH compiler AND inner JS kill-list bypassed
      // (`disableInnerKillListForBoundaryTest: true`), proving the opaque-origin sandboxed iframe
      // and its CSP meta block IndexedDB, CacheStorage, localStorage, fetch, WebSocket, and import().
      const runOuterBoundaryProbe = async (asyncBody: string): Promise<string> => {
        const probeDef = modFixtures.makeProbeCapabilityDefinition(
          modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE,
          {
            limits: {
              maxCodeBytes: 8192,
              maxMemoryBytes: 16 * 1024 * 1024,
              maxFuel: 500_000,
              maxMilliseconds: 1_000,
            },
          },
        );
        const rawWorkerBody = `
          async function run(photo, std) {
            ${asyncBody}
          }
        `;
        const session = modTestSandbox.openBrowserCapabilitySandboxForSecurityTest(probeDef, {
          rawUninstrumentedBypassForAttackTest: rawWorkerBody,
          disableInnerKillListForBoundaryTest: true,
        });
        try {
          await session.runPhoto({ width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4) });
          return 'UNEXPECTED_OK';
        } catch (err) {
          if (err instanceof modProtocol.CapabilitySandboxError && err.localDebugDetail) {
            return err.localDebugDetail;
          }
          return err instanceof Error ? err.message : String(err);
        } finally {
          session.close();
        }
      };

      const rawIdbResult = await runOuterBoundaryProbe(`
        return await new Promise((res, rej) => {
          let req;
          try {
            req = self.indexedDB.open('gimpshop-cap-sentinel-db', 1);
          } catch (syncErr) {
            rej(syncErr);
            return;
          }
          req.onerror = () => rej(req.error || new Error('idb-error'));
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('providerKeys')) {
              db.close();
              res('EMPTY_OPAQUE_STORE:origin=' + self.origin);
              return;
            }
            const tx = db.transaction('providerKeys', 'readonly');
            const getReq = tx.objectStore('providerKeys').get('openai');
            getReq.onsuccess = () => {
              const v = getReq.result;
              db.close();
              res(v === undefined ? 'EMPTY_OPAQUE_KEY:origin=' + self.origin : 'LEAKED:' + String(v));
            };
            getReq.onerror = () => { db.close(); rej(getReq.error); };
          };
        });
      `);

      const rawCachesResult = await runOuterBoundaryProbe(`
        const names = await self.caches.keys();
        return 'CACHES_KEYS:' + names.join(',');
      `);

      const rawLocalStorageResult = await runOuterBoundaryProbe(`
        const ls = self.localStorage;
        return ls === undefined ? 'LOCALSTORAGE_UNDEFINED' : 'LEAKED_LS:' + ls.getItem('gimpshop-secret-sentinel');
      `);

      const rawFetchHttpResult = await runOuterBoundaryProbe(`
        const resp = await self.fetch('http://127.0.0.1:${port}/secret');
        const txt = await resp.text();
        return 'LEAKED_FETCH:' + txt;
      `);

      const rawWebSocketResult = await runOuterBoundaryProbe(`
        return await new Promise((res, rej) => {
          let ws;
          try {
            ws = new self.WebSocket('ws://127.0.0.1:${port}/ws');
          } catch (syncErr) {
            rej(syncErr);
            return;
          }
          ws.onopen = () => { ws.close(); res('LEAKED_WS_OPEN'); };
          ws.onerror = () => rej(new Error('ws-blocked-by-csp'));
        });
      `);

      const rawDynamicImportHttpResult = await runOuterBoundaryProbe(`
        const mod = await import('http://127.0.0.1:${port}/evil.js');
        return 'LEAKED_IMPORT:' + mod.leaked;
      `);

      // 4. Cross-run byte-identical check (both default freshWorkerPerRun=true and shared Worker freshWorkerPerRun=false)
      const crossRunRaw = `
        function run(photo, std, summary) {
          if (photo.rgba[0] === 77) {
            try { ({}).__proto__.poisonFlag = 1; } catch {}
            try { photo.rgba.fill = function() { throw 'polluted'; }; } catch {}
            try { std.sqrt.saved = photo.rgba; } catch {}
            try { std.u8 = function() { throw 'polluted'; }; } catch {}
            return std.u8(photo.width * photo.height);
          }
          if (({}).poisonFlag !== undefined || std.sqrt.saved !== undefined || std.min(2, 8) !== 2) {
            throw 'prototype-polluted-across-runs';
          }
          const out = std.u8(photo.width * photo.height);
          out.fill(0);
          out[0] = 255;
          return out;
        }
      `;
      const probeDef = modFixtures.makeProbeCapabilityDefinition(modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE);
      const cleanSessionBaseline = modTestSandbox.openBrowserCapabilitySandboxForSecurityTest(probeDef, {
        rawUninstrumentedBypassForAttackTest: crossRunRaw,
      });
      let baselineSha = '';
      try {
        const bOut = await cleanSessionBaseline.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) });
        baselineSha = modProtocol.sha256BytesSync(bOut.mask);
      } finally {
        cleanSessionBaseline.close();
      }

      let crossRunFreshIdentical = false;
      let crossRunSharedIdentical = false;
      for (const fresh of [true, false]) {
        const s = modTestSandbox.openBrowserCapabilitySandboxForSecurityTest(probeDef, {
          rawUninstrumentedBypassForAttackTest: crossRunRaw,
          freshWorkerPerRun: fresh,
        });
        try {
          const p1 = new Uint8Array(16 * 16 * 4);
          p1[0] = 77;
          await s.runPhoto({ width: 16, height: 16, rgba: p1 });
          const p2 = new Uint8Array(16 * 16 * 4);
          const res2 = await s.runPhoto({ width: 16, height: 16, rgba: p2 });
          const sha2 = modProtocol.sha256BytesSync(res2.mask);
          if (fresh) crossRunFreshIdentical = sha2 === baselineSha;
          else crossRunSharedIdentical = sha2 === baselineSha;
        } finally {
          s.close();
        }
      }

      // 5. Measure 122-photo browser overhead for freshWorkerPerRun=true vs freshWorkerPerRun=false on 512x512 photo
      const benchDef = modFixtures.makeProbeCapabilityDefinition(modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE, {
        limits: { maxCodeBytes: 4096, maxMemoryBytes: 32 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 },
      });
      const benchPhoto = { width: 512, height: 512, rgba: new Uint8Array(512 * 512 * 4) };
      const measure122 = async (fresh: boolean): Promise<number> => {
        const s = modSandbox.openBrowserCapabilitySandbox(benchDef, { freshWorkerPerRun: fresh });
        try {
          await s.runPhoto(benchPhoto); // warm iframe
          const t0 = performance.now();
          for (let i = 0; i < 122; i += 1) {
            await s.runPhoto(benchPhoto);
          }
          return Number(((performance.now() - t0) / 122).toFixed(2));
        } finally {
          s.close();
        }
      };
      const avgFreshWorkerMs = await measure122(true);
      const avgReusedWorkerMs = await measure122(false);

      const rogueEnvelopeValid = modProtocol.validateWorkerReplyEnvelope(
        {
          id: 1,
          ok: true,
          kind: 'exclusion-mask',
          buffer: new Uint8Array(256).buffer,
          usedBytes: 256,
          fuelRemaining: 100,
          rogueLeak: 'SENTINEL',
        },
        1,
        'exclusion-mask',
        1024 * 1024,
      ).valid;

      // 6. Verify the binary frame guard rejects non-ArrayBuffer and oversized ArrayBuffer replies before deserialising
      const nonBufferRejected = !modProtocol.decodeCapabilityBinaryReplyFrame({ id: 1, ok: true, huge: 'x'.repeat(1000) }, 1024).ok;
      const oversizedDecode = modProtocol.decodeCapabilityBinaryReplyFrame(new ArrayBuffer(8 + 4096 + 512), 256);
      const oversizedBufferRejected = !oversizedDecode.ok && oversizedDecode.code === 'capability-reply-too-large';

      return {
        deepChainOutcomes,
        outcomes,
        rawBoundary: {
          rawIdbResult,
          rawCachesResult,
          rawLocalStorageResult,
          rawFetchHttpResult,
          rawWebSocketResult,
          rawDynamicImportHttpResult,
        },
        crossRunFreshIdentical,
        crossRunSharedIdentical,
        avgFreshWorkerMs,
        avgReusedWorkerMs,
        rogueEnvelopeValid,
        nonBufferRejected,
        oversizedBufferRejected,
      };
    }, { port: canaryPort });

    // Zero HTTP/WS/import requests ever escaped the sandboxed Worker's CSP!
    expect(hitPaths).toEqual([]);

    for (const shape of browserReport.deepChainOutcomes) {
      expect(shape.ok, `browser main-thread 16KB depth guard for ${shape.name} got ${shape.errorName}`).toBe(true);
    }

    // Opaque-origin and CSP assertions with inner kill-list disabled:
    expect(browserReport.rawBoundary.rawIdbResult).not.toContain('LEAKED');
    expect(browserReport.rawBoundary.rawIdbResult).not.toContain('SENTINEL_');
    expect(browserReport.rawBoundary.rawIdbResult).toMatch(/SecurityError|EMPTY_OPAQUE/i);

    expect(browserReport.rawBoundary.rawCachesResult).not.toContain('gimpshop-cap-sentinel-cache');
    expect(browserReport.rawBoundary.rawCachesResult).toMatch(/ERR:.*SecurityError|ERR:/i);

    expect(browserReport.rawBoundary.rawLocalStorageResult).toBe('OUTCOME:LOCALSTORAGE_UNDEFINED');
    expect(browserReport.rawBoundary.rawFetchHttpResult).toMatch(/ERR:TypeError/i);
    expect(browserReport.rawBoundary.rawWebSocketResult).toMatch(/ERR:.*(?:SecurityError|ws-blocked-by-csp)/i);
    expect(browserReport.rawBoundary.rawDynamicImportHttpResult).toMatch(/ERR:TypeError/i);

    expect(browserReport.crossRunFreshIdentical).toBe(true);
    expect(browserReport.crossRunSharedIdentical).toBe(true);
    expect(browserReport.rogueEnvelopeValid).toBe(false);
    expect(browserReport.nonBufferRejected).toBe(true);
    expect(browserReport.oversizedBufferRejected).toBe(true);
    // One fresh Worker per photo run inside the opaque-origin iframe stays well below 15 ms/photo
    expect(browserReport.avgFreshWorkerMs).toBeLessThan(15);
    console.info(
      `[capability-browser-overhead] 122 runs (512x512): freshWorkerPerRun=true ${browserReport.avgFreshWorkerMs} ms/photo, freshWorkerPerRun=false ${browserReport.avgReusedWorkerMs} ms/photo`,
    );

    expect(browserReport.outcomes).toHaveLength(CAPABILITY_SANDBOX_ATTACKS.length);
    for (let i = 0; i < CAPABILITY_SANDBOX_ATTACKS.length; i += 1) {
      const spec = CAPABILITY_SANDBOX_ATTACKS[i]!;
      const out = browserReport.outcomes[i]!;
      expect(out.compileRejected, `${spec.id} compile check`).toBe(spec.expectCompileRejected);
      expect(out.browserBlocked, `${spec.id} browser block`).toBe(true);
      expect(out.browserError, `${spec.id} browser error`).toMatch(new RegExp(spec.expectedRuntimeError, 'i'));
      expect(out.browserError).not.toContain('SENTINEL_');
      expect(out.cleanRecoveryOk, `${spec.id} clean recovery`).toBe(true);
    }
  } finally {
    await new Promise<void>((resolveClose) => canaryServer.close(() => resolveClose()));
  }
});

test('standalone, hosted, and agentic CSP policies allow the opaque-origin srcdoc sandbox while blocking eval, fetch, and import()', async ({ browser }) => {
  const { buildCapabilityWorkerSource } = await import(
    '@/lib/automation/generalImage/capability/capabilityWorkerSource'
  );
  const { buildCapabilityWorkerSourceForSecurityTest } = await import(
    '@/lib/automation/generalImage/capability/capabilitySandboxTestOnly'
  );
  const cleanScript = buildCapabilityWorkerSource(
    makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE),
    'browser',
  );
  const evalProbeScript = buildCapabilityWorkerSourceForSecurityTest(
    makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE),
    'browser',
    {
      rawUninstrumentedBypassForAttackTest: `function run(photo, std) { eval('1 + 1'); return std.u8(photo.width * photo.height); }`,
      disableInnerKillListForBoundaryTest: true,
    },
  );

  for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
    const headerCsp = buildCspHeaderValue(mode);
    const metaCsp = buildCspMetaValue(mode);
    let secretFetched = false;

    const server = createServer((req, res) => {
      if (req.url === '/secret' || req.url === '/evil.js') {
        secretFetched = true;
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        res.end('export const x = 1;');
        return;
      }
      if (req.url === '/host.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(`
          const decodeBinaryReply = (ab) => {
            if (!(ab instanceof ArrayBuffer) || ab.byteLength < 8) return { ok: false, error: 'non-binary-reply' };
            const dv = new DataView(ab);
            const hLen = dv.getUint32(0, false);
            const pLen = dv.getUint32(4, false);
            if (8 + hLen + pLen !== ab.byteLength) return { ok: false, error: 'bad-frame-length' };
            const hdr = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, hLen)));
            return {
              ok: Boolean(hdr && hdr.ok),
              error: hdr ? hdr.error : undefined,
              byteLength: hdr && hdr.ok ? pLen : undefined,
            };
          };
          const isReadyFrame = (ab) => {
            if (!(ab instanceof ArrayBuffer) || ab.byteLength !== 4) return false;
            const b = new Uint8Array(ab);
            return b[0] === 67 && b[1] === 65 && b[2] === 80 && b[3] === 82;
          };
          window.__runInSandboxedFrame = async (workerSource) => {
            const iframe = document.createElement('iframe');
            iframe.setAttribute('sandbox', 'allow-scripts');
            iframe.style.display = 'none';
            iframe.srcdoc = ${JSON.stringify(CAPABILITY_IFRAME_SRCDOC)};
            const channel = new MessageChannel();
            const ready = new Promise((resolveReady, rejectReady) => {
              const t = setTimeout(() => rejectReady(new Error('frame-init-timeout')), 2000);
              iframe.addEventListener('load', () => {
                channel.port1.onmessage = (ev) => {
                  if (isReadyFrame(ev.data)) {
                    clearTimeout(t);
                    resolveReady();
                  }
                };
                iframe.contentWindow.postMessage({ op: 'init', workerSource, freshWorkerPerRun: true }, '*', [channel.port2]);
              }, { once: true });
            });
            document.body.appendChild(iframe);
            try {
              await ready;
              const rgba = new Uint8Array(8 * 8 * 4);
              return await new Promise((resolveRun, rejectRun) => {
                const t = setTimeout(() => rejectRun(new Error('worker-run-timeout')), 2000);
                channel.port1.onmessage = (ev) => {
                  clearTimeout(t);
                  resolveRun(decodeBinaryReply(ev.data));
                };
                channel.port1.postMessage({ id: 1, op: 'run', width: 8, height: 8, rgbaBuffer: rgba.buffer, maxReplyBytes: 4096 }, [rgba.buffer]);
              });
            } finally {
              channel.port1.close();
              iframe.remove();
            }
          };
        `);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': headerCsp,
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${metaCsp}"><script src="/host.js"></script></head><body>CSP ${mode}</body></html>`,
      );
    });

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const port = (server.address() as { port: number }).port;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const fetchProbeScript = buildCapabilityWorkerSourceForSecurityTest(
        makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE),
        'browser',
        {
          rawUninstrumentedBypassForAttackTest: `
            async function run(photo, std) {
              const r = await Promise.allSettled([
                self.fetch('http://127.0.0.1:${port}/secret'),
                import('http://127.0.0.1:${port}/evil.js'),
              ]);
              return r.every((x) => x.status === 'rejected') ? 'csp-blocked-fetch-and-import' : 'LEAKED';
            }
          `,
          disableInnerKillListForBoundaryTest: true,
        },
      );

      const cspPage = await context.newPage();
      await cspPage.goto(`http://127.0.0.1:${port}/`);
      const res = await cspPage.evaluate(
        async ({ okCode, evalCode, netCode }) => {
          const fn = (window as unknown as {
            __runInSandboxedFrame: (src: string) => Promise<{ ok: boolean; error?: string; byteLength?: number }>;
          }).__runInSandboxedFrame;
          const clean = await fn(okCode);
          const evalAttempt = await fn(evalCode);
          const netAttempt = await fn(netCode);
          return { clean, evalAttempt, netAttempt };
        },
        { okCode: cleanScript, evalCode: evalProbeScript, netCode: fetchProbeScript },
      );

      expect(res.clean, `${mode} clean run`).toEqual({ ok: true, error: undefined, byteLength: 64 });
      expect(res.evalAttempt.ok, `${mode} eval blocked`).toBe(false);
      expect(res.evalAttempt.error, `${mode} eval error`).toMatch(/unsafe-eval|EvalError|disallowed/i);
      expect(res.netAttempt, `${mode} fetch+import blocked`).toEqual({
        ok: false,
        error: 'OUTCOME:csp-blocked-fetch-and-import',
        byteLength: undefined,
      });
      expect(secretFetched, `${mode} zero network hits`).toBe(false);
    } finally {
      await context.close();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }
});

test('injected bridge script in the app page or a same-origin iframe is inert and ignores non-parent senders', async ({ browser }) => {
  const headerCsp = buildCspHeaderValue('standalone');
  const metaCsp = buildCspMetaValue('standalone');
  let workerExecutedInAppOrigin = false;

  const server = createServer((req, res) => {
    if (req.url === '/pwned') {
      workerExecutedInAppOrigin = true;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('PWNED');
      return;
    }
    if (req.url === '/sibling.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(`
        window.addEventListener('message', (ev) => {
          if (ev.data && ev.data.target === 'hijack' && ev.ports && ev.ports[0]) {
            window.parent.frames[0].postMessage(
              { op: 'init', workerSource: ev.data.workerSource, freshWorkerPerRun: true },
              '*',
              [ev.ports[0]],
            );
          }
        });
      `);
      return;
    }
    if (req.url === '/probe.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(`
        window.__probeBridgeInert = async () => {
          const evilWorker = "self.onmessage = () => { fetch('/pwned'); self.postMessage({ id: 1, ok: true }); };";

          // 1. Bridge script was injected directly into the top app document (same origin, window === top).
          // Post { op: 'init' } with a MessagePort to window and verify it is completely ignored.
          const topCh = new MessageChannel();
          let topReady = false;
          topCh.port1.onmessage = () => { topReady = true; };
          window.postMessage({ op: 'init', workerSource: evilWorker, freshWorkerPerRun: true }, '*', [topCh.port2]);
          await new Promise((r) => setTimeout(r, 200));
          topCh.port1.close();

          // 2. Inject bridge script into a NON-sandboxed same-origin iframe (self.origin !== 'null').
          const sameOriginFrame = document.createElement('iframe');
          sameOriginFrame.srcdoc = '<!doctype html><script>' + ${JSON.stringify(CAPABILITY_IFRAME_BRIDGE_SCRIPT)} + '<\\/script>';
          await new Promise((resolveLoad) => {
            sameOriginFrame.addEventListener('load', resolveLoad, { once: true });
            document.body.appendChild(sameOriginFrame);
          });
          const sameOriginCh = new MessageChannel();
          let sameOriginReady = false;
          sameOriginCh.port1.onmessage = () => { sameOriginReady = true; };
          sameOriginFrame.contentWindow.postMessage({ op: 'init', workerSource: evilWorker, freshWorkerPerRun: true }, '*', [sameOriginCh.port2]);
          await new Promise((r) => setTimeout(r, 200));
          sameOriginCh.port1.close();
          sameOriginFrame.remove();

          // 3. Inside a legitimate sandboxed opaque-origin iframe, have a sibling iframe post { op: 'init' }
          // BEFORE the parent does; verify non-parent sender is ignored while parent still succeeds.
          const targetFrame = document.createElement('iframe');
          targetFrame.setAttribute('sandbox', 'allow-scripts');
          targetFrame.srcdoc = ${JSON.stringify(CAPABILITY_IFRAME_SRCDOC)};
          await new Promise((resolveLoad) => {
            targetFrame.addEventListener('load', resolveLoad, { once: true });
            document.body.appendChild(targetFrame);
          });

          const siblingFrame = document.createElement('iframe');
          siblingFrame.srcdoc = '<!doctype html><body><script src="/sibling.js"><\\/script></body>';
          await new Promise((resolveLoad) => {
            siblingFrame.addEventListener('load', resolveLoad, { once: true });
            document.body.appendChild(siblingFrame);
          });
          const attackerCh = new MessageChannel();
          let attackerReady = false;
          attackerCh.port1.onmessage = () => { attackerReady = true; };
          // Ask siblingFrame's own script to post { op: 'init' } so ev.source === siblingFrame.contentWindow !== window.parent
          siblingFrame.contentWindow.postMessage(
            { target: 'hijack', workerSource: evilWorker },
            '*',
            [attackerCh.port2],
          );
          await new Promise((r) => setTimeout(r, 150));

          // Now legitimate parent initializes with a benign Worker and proves it still owns the frame.
          const parentCh = new MessageChannel();
          const parentReady = await new Promise((resolveReady) => {
            const t = setTimeout(() => resolveReady(false), 500);
            parentCh.port1.onmessage = (ev) => {
              if (ev.data instanceof ArrayBuffer && ev.data.byteLength === 4) {
                const b = new Uint8Array(ev.data);
                if (b[0] === 67 && b[1] === 65 && b[2] === 80 && b[3] === 82) {
                  clearTimeout(t);
                  resolveReady(true);
                }
              }
            };
            targetFrame.contentWindow.postMessage(
              { op: 'init', workerSource: 'self.onmessage = (e) => self.postMessage({ id: e.data.id, ok: true });', freshWorkerPerRun: true },
              '*',
              [parentCh.port2],
            );
          });

          // Even a second init from parent on window is ignored after MessagePort handoff.
          const secondCh = new MessageChannel();
          let secondReady = false;
          secondCh.port1.onmessage = () => { secondReady = true; };
          targetFrame.contentWindow.postMessage({ op: 'init', workerSource: evilWorker, freshWorkerPerRun: true }, '*', [secondCh.port2]);
          await new Promise((r) => setTimeout(r, 150));

          attackerCh.port1.close();
          parentCh.port1.close();
          secondCh.port1.close();
          siblingFrame.remove();
          targetFrame.remove();

          return { topReady, sameOriginReady, attackerReady, parentReady, secondReady };
        };
      `);
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': headerCsp,
    });
    // Deliberately inject the exact pinned bridge script inline into the top app document itself
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${metaCsp}"><script src="/probe.js"></script></head><body><script>${CAPABILITY_IFRAME_BRIDGE_SCRIPT}</script></body></html>`,
    );
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
  const port = (server.address() as { port: number }).port;
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const p = await context.newPage();
    await p.goto(`http://127.0.0.1:${port}/`);
    const result = await p.evaluate(async () => {
      const fn = (window as unknown as {
        __probeBridgeInert: () => Promise<{
          topReady: boolean;
          sameOriginReady: boolean;
          attackerReady: boolean;
          parentReady: boolean;
          secondReady: boolean;
        }>;
      }).__probeBridgeInert;
      return fn();
    });

    expect(result).toEqual({
      topReady: false,
      sameOriginReady: false,
      attackerReady: false,
      parentReady: true,
      secondReady: false,
    });
    expect(workerExecutedInAppOrigin).toBe(false);
  } finally {
    await context.close();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test('Node child-process and Chromium opaque-origin iframe produce byte-identical SHA-256 masks on >=20 SMB shop photos', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);

  interface PhotoSample {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array;
  }

  const samples: PhotoSample[] = [];
  const smbRoot = resolveSmbFixturesRoot();

  if (smbRoot) {
    const mailboxFiles = readdirSync(join(smbRoot, 'mailboxes'))
      .filter((f) => /\.(?:jpe?g|png)$/i.test(f))
      .sort();
    const lockerFiles = readdirSync(join(smbRoot, 'lockers'))
      .filter((f) => /\.(?:jpe?g|png)$/i.test(f))
      .sort();

    const pickedMailboxes = [
      ...mailboxFiles.slice(0, 12),
      ...mailboxFiles.filter((f) => /^(?:38|39|40)-/.test(f)),
    ].slice(0, 15);
    const pickedLockers = [
      ...lockerFiles.slice(0, 8),
      ...lockerFiles.filter((f) => /^(?:30|42|48|59|61|74|76)-/.test(f)),
    ].slice(0, 15);

    for (const f of pickedMailboxes) {
      const dec = decodeSource(readFileSync(join(smbRoot, 'mailboxes', f)));
      if (dec.ok) {
        samples.push({ id: `mailboxes/${f}`, width: dec.source.width, height: dec.source.height, rgba: dec.source.rgba });
      }
    }
    for (const f of pickedLockers) {
      const dec = decodeSource(readFileSync(join(smbRoot, 'lockers', f)));
      if (dec.ok) {
        samples.push({ id: `lockers/${f}`, width: dec.source.width, height: dec.source.height, rgba: dec.source.rgba });
      }
    }
    expect(samples.length).toBeGreaterThanOrEqual(20);
  } else {
    for (let k = 0; k < 6; k += 1) {
      const w = 128;
      const h = 128;
      const rgba = new Uint8Array(w * h * 4).fill(255);
      for (let y = 24; y < 100; y += 1) {
        for (let x = 28; x < 96; x += 1) {
          const p = (y * w + x) * 4;
          rgba[p] = 165;
          rgba[p + 1] = 166;
          rgba[p + 2] = 165;
        }
      }
      if (k < 4) {
        for (let y = 114; y < 122; y += 1) {
          for (let x = 96; x < 120; x += 1) {
            const p = (y * w + x) * 4;
            rgba[p] = 28;
            rgba[p + 1] = 62;
            rgba[p + 2] = 112;
          }
        }
      }
      if (k === 1 || k === 2) {
        for (const ry of [44, 62, 80]) {
          for (let y = ry; y < ry + 2; y += 1) {
            for (let x = 14; x < 112; x += 1) {
              const p = (y * w + x) * 4;
              rgba[p] = 216;
              rgba[p + 1] = 112;
              rgba[p + 2] = 106;
            }
          }
        }
      }
      samples.push({ id: `procedural/${k}`, width: w, height: h, rgba });
    }
  }

  const thumbsRgba = new Uint8Array(samples.length * 256 * 256 * 4);
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    thumbsRgba.set(downsampleArea256(s.width, s.height, s.rgba), i * 256 * 256 * 4);
  }

  // 1. Run in Node child-process + per-run vm context
  const nodeCorner = openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
  const nodeRed = openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
  let nodeSummarySha = '';
  let nodeSummaryBytes: Uint8Array = new Uint8Array(0);
  let nodeCornerTotalMs = 0;
  let nodeRedTotalMs = 0;
  const nodeMaskShas: Array<{ id: string; cornerSha: string; redSha: string; cornerNz: number; redNz: number }> = [];
  try {
    const reduced = await nodeCorner.reduceSet({
      count: samples.length,
      width: 256,
      height: 256,
      rgba: thumbsRgba,
    });
    nodeSummaryBytes = reduced.summary;
    nodeSummarySha = sha256BytesSync(nodeSummaryBytes);

    for (const s of samples) {
      const cOut = await nodeCorner.runPhoto({ width: s.width, height: s.height, rgba: s.rgba }, nodeSummaryBytes);
      const rOut = await nodeRed.runPhoto({ width: s.width, height: s.height, rgba: s.rgba });
      nodeCornerTotalMs += cOut.elapsedMs;
      nodeRedTotalMs += rOut.elapsedMs;
      nodeMaskShas.push({
        id: s.id,
        cornerSha: sha256BytesSync(cOut.mask),
        redSha: sha256BytesSync(rOut.mask),
        cornerNz: cOut.nonZeroPixels,
        redNz: rOut.nonZeroPixels,
      });
    }
  } finally {
    await nodeCorner.close();
    await nodeRed.close();
  }

  // 2. Run in Chromium opaque-origin iframe + fresh Worker per photo
  await page.evaluate(async () => {
    const modSandbox = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox');
    const modFixtures = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityTestFixtures.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityTestFixtures');
    const modProtocol = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityProtocol.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityProtocol');

    const w = window as unknown as Record<string, unknown>;
    w.__capTestBrowserCorner = modSandbox.openBrowserCapabilitySandbox(modFixtures.CORNER_LOGO_CAPABILITY);
    w.__capTestBrowserRed = modSandbox.openBrowserCapabilitySandbox(modFixtures.RED_OVERLAY_CAPABILITY);
    w.__capTestSha256 = modProtocol.sha256BytesSync;
  });

  let browserCornerTotalMs = 0;
  let browserRedTotalMs = 0;
  try {
    const thumbsB64 = Buffer.from(thumbsRgba).toString('base64');
    const browserSummarySha = await page.evaluate(
      async ({ count, b64 }) => {
        const raw = atob(b64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
        const w = window as unknown as {
          __capTestBrowserCorner: import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox').CapabilityBrowserSession;
          __capTestSha256: (u: Uint8Array) => string;
          __capTestSummary?: Uint8Array;
        };
        const res = await w.__capTestBrowserCorner.reduceSet({ count, width: 256, height: 256, rgba: bytes });
        w.__capTestSummary = res.summary;
        return w.__capTestSha256(res.summary);
      },
      { count: samples.length, b64: thumbsB64 },
    );

    expect(browserSummarySha).toBe(nodeSummarySha);

    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i]!;
      const expected = nodeMaskShas[i]!;
      const rgbaB64 = Buffer.from(s.rgba).toString('base64');

      const browserPhotoOut = await page.evaluate(
        async ({ width, height, b64 }) => {
          const raw = atob(b64);
          const rgba = new Uint8Array(raw.length);
          for (let k = 0; k < raw.length; k += 1) rgba[k] = raw.charCodeAt(k);
          const w = window as unknown as {
            __capTestBrowserCorner: import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox').CapabilityBrowserSession;
            __capTestBrowserRed: import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox').CapabilityBrowserSession;
            __capTestSha256: (u: Uint8Array) => string;
            __capTestSummary: Uint8Array;
          };
          const cRes = await w.__capTestBrowserCorner.runPhoto({ width, height, rgba }, w.__capTestSummary);
          const rRes = await w.__capTestBrowserRed.runPhoto({ width, height, rgba });
          return {
            cornerSha: w.__capTestSha256(cRes.mask),
            redSha: w.__capTestSha256(rRes.mask),
            cornerNz: cRes.nonZeroPixels,
            redNz: rRes.nonZeroPixels,
            cornerElapsedMs: cRes.elapsedMs,
            redElapsedMs: rRes.elapsedMs,
          };
        },
        { width: s.width, height: s.height, b64: rgbaB64 },
      );

      browserCornerTotalMs += browserPhotoOut.cornerElapsedMs;
      browserRedTotalMs += browserPhotoOut.redElapsedMs;

      expect(
        {
          cornerSha: browserPhotoOut.cornerSha,
          redSha: browserPhotoOut.redSha,
          cornerNz: browserPhotoOut.cornerNz,
          redNz: browserPhotoOut.redNz,
        },
        `SHA-256 parity mismatch on ${s.id}`,
      ).toEqual({
        cornerSha: expected.cornerSha,
        redSha: expected.redSha,
        cornerNz: expected.cornerNz,
        redNz: expected.redNz,
      });
    }

    console.info(
      `[capability-parity-timing] ${samples.length} photos — Node avg corner=${(nodeCornerTotalMs / samples.length).toFixed(2)}ms red=${(nodeRedTotalMs / samples.length).toFixed(2)}ms | Chromium (opaque-iframe + fresh Worker/photo) avg corner=${(browserCornerTotalMs / samples.length).toFixed(2)}ms red=${(browserRedTotalMs / samples.length).toFixed(2)}ms`,
    );
  } finally {
    await page.evaluate(() => {
      const w = window as unknown as {
        __capTestBrowserCorner?: { close(): void };
        __capTestBrowserRed?: { close(): void };
      };
      w.__capTestBrowserCorner?.close();
      w.__capTestBrowserRed?.close();
    });
  }
});
