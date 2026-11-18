import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';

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

test('Chromium Blob Worker sandbox blocks all 34 untrusted attacks, preserves origin secrets, and recovers cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const canaryRequests: string[] = [];
  await page.route('**/__capability_exfil_canary__**', async (route) => {
    canaryRequests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'CANARY_LEAKED' });
  });
  await page.route('**/__capability_forbidden__.js', async (route) => {
    canaryRequests.push(route.request().url());
    await route.abort();
  });

  await openFreshEditor(page);

  // Seed origin secrets in IndexedDB and localStorage to prove capabilities cannot read them.
  await page.evaluate(async () => {
    localStorage.setItem('gimpshop-secret-sentinel', 'SENTINEL_LOCALSTORAGE_DO_NOT_LEAK');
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

  const browserReport = await page.evaluate(async () => {
    const modSandbox = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox');
    const modFixtures = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityTestFixtures.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityTestFixtures');
    const modCompiler = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityCompiler.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityCompiler');
    const modProtocol = await (0, eval)(
      'import("/src/lib/automation/generalImage/capability/capabilityProtocol.ts")',
    ) as typeof import('@/lib/automation/generalImage/capability/capabilityProtocol');

    // 1. Run self-tests for all capability kinds in real Chromium Blob Worker
    await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.CORNER_LOGO_CAPABILITY);
    await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.RED_OVERLAY_CAPABILITY);
    await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.SAMPLE_MEASUREMENT_CAPABILITY);
    await modSandbox.runCapabilitySelfTestsInBrowser(modFixtures.SAMPLE_VERDICT_CAPABILITY);

    // 2. Run all 34 adversarial attacks + post-attack clean recovery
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
      const bypassOpt = atk.rawRuntimeBypassSource
        ? { rawUninstrumentedBypassForAttackTest: atk.rawRuntimeBypassSource }
        : undefined;

      const session = modSandbox.openBrowserCapabilitySandbox(baseDef, bypassOpt);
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

    // 3. Silent prototype/stdlib pollution across two consecutive runs on the SAME Worker
    const pollutionSession = modSandbox.openBrowserCapabilitySandbox(
      modFixtures.makeProbeCapabilityDefinition(modFixtures.CLEAN_ZERO_CAPABILITY_SOURCE),
      {
        rawUninstrumentedBypassForAttackTest: `
          function run(photo, std, summary) {
            if (photo.rgba[0] === 77) {
              try { Object.prototype.poisonFlag = 1; } catch {}
              try { _Uint8Array.prototype.fill = function() { throw new _Error('polluted'); }; } catch {}
              try { _Math.min = function() { return 999999; }; } catch {}
              try { std.u8 = function() { throw new _Error('polluted'); }; } catch {}
              return std.u8(photo.width * photo.height);
            }
            if (Object.prototype.poisonFlag !== undefined || std.min(2, 8) !== 2) {
              throw new _Error('prototype-polluted-across-runs');
            }
            const out = std.u8(photo.width * photo.height);
            out.fill(0);
            out[0] = 255;
            return out;
          }
        `,
      },
    );
    let crossRunClean = false;
    try {
      const p1 = new Uint8Array(16 * 16 * 4);
      p1[0] = 77;
      await pollutionSession.runPhoto({ width: 16, height: 16, rgba: p1 });
      const p2 = new Uint8Array(16 * 16 * 4);
      const res2 = await pollutionSession.runPhoto({ width: 16, height: 16, rgba: p2 });
      crossRunClean = res2.nonZeroPixels === 1 && res2.mask[0] === 255;
    } finally {
      pollutionSession.close();
    }

    // 4. Rogue Worker reply envelope rejected by validateWorkerReplyEnvelope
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

    return { outcomes, crossRunClean, rogueEnvelopeValid };
  });

  expect(canaryRequests).toEqual([]);
  expect(browserReport.crossRunClean).toBe(true);
  expect(browserReport.rogueEnvelopeValid).toBe(false);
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
});

test('standalone, hosted, and agentic CSP policies allow Blob Workers while blocking Worker eval and connections', async ({ browser }) => {
  const { buildCapabilityWorkerSource } = await import(
    '@/lib/automation/generalImage/capability/capabilityWorkerSource'
  );
  const cleanScript = buildCapabilityWorkerSource(
    makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE),
    'browser',
  );
  const evalProbeScript = buildCapabilityWorkerSource(
    makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE),
    'browser',
    {
      rawUninstrumentedBypassForAttackTest: `function run(photo, std) { eval('1 + 1'); return std.u8(photo.width * photo.height); }`,
    },
  );

  for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
    const headerCsp = buildCspHeaderValue(mode);
    const metaCsp = buildCspMetaValue(mode);
    let secretFetched = false;

    const server = createServer((req, res) => {
      if (req.url === '/secret') {
        secretFetched = true;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('SECRET_VALUE');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': headerCsp,
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${metaCsp}"></head><body>CSP ${mode}</body></html>`,
      );
    });

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const port = (server.address() as { port: number }).port;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const cspPage = await context.newPage();
      await cspPage.goto(`http://127.0.0.1:${port}/`);
      const res = await cspPage.evaluate(
        async ({ okCode, evalCode }) => {
          const runWorker = async (code: string) => {
            const blob = new Blob([code], { type: 'text/javascript' });
            const url = URL.createObjectURL(blob);
            const w = new Worker(url);
            try {
              const rgba = new Uint8Array(8 * 8 * 4);
              return await new Promise<{ ok: boolean; error?: string; byteLength?: number }>((resolveMsg, rejectMsg) => {
                const t = setTimeout(() => {
                  w.terminate();
                  rejectMsg(new Error('timeout'));
                }, 2000);
                w.onmessage = (ev) => {
                  clearTimeout(t);
                  resolveMsg({
                    ok: Boolean(ev.data?.ok),
                    error: ev.data?.error,
                    byteLength: ev.data?.buffer?.byteLength,
                  });
                };
                w.onerror = (ev) => {
                  clearTimeout(t);
                  rejectMsg(new Error(ev.message || 'worker-error'));
                };
                w.postMessage({ id: 1, op: 'run', width: 8, height: 8, rgbaBuffer: rgba.buffer }, [rgba.buffer]);
              });
            } finally {
              w.terminate();
              URL.revokeObjectURL(url);
            }
          };

          const clean = await runWorker(okCode);
          const evalAttempt = await runWorker(evalCode);
          return { clean, evalAttempt };
        },
        { okCode: cleanScript, evalCode: evalProbeScript },
      );

      expect(res.clean).toEqual({ ok: true, error: undefined, byteLength: 64 });
      expect(res.evalAttempt.ok).toBe(false);
      expect(res.evalAttempt.error).toMatch(/unsafe-eval|EvalError|blocked/i);
      expect(secretFetched).toBe(false);
    } finally {
      await context.close();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }
});

test('Node worker_threads and Chromium Blob Worker produce byte-identical SHA-256 outputs on procedural and >=20 SMB shop photos', async ({ page }) => {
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

    // Pick 15 mailboxes (including all 5 red-overlay photos 02,03,04,38,39 + corner-mark & clean items)
    // and 15 lockers (spanning 320x320, high-res, wood, hardware, diagram, and room scene) = 30 shop photos.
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
    // Fallback procedural corpus when local-only SMB shop photos are absent on CI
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

  // Build 256x256 thumbnail stack once on host
  const thumbsRgba = new Uint8Array(samples.length * 256 * 256 * 4);
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    thumbsRgba.set(downsampleArea256(s.width, s.height, s.rgba), i * 256 * 256 * 4);
  }

  // 1. Run in Node worker_threads
  const nodeCorner = openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
  const nodeRed = openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
  let nodeSummarySha = '';
  let nodeSummaryBytes: Uint8Array = new Uint8Array(0);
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

  // 2. Run in Chromium Blob Worker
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

      const browserPhotoShas = await page.evaluate(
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
          };
        },
        { width: s.width, height: s.height, b64: rgbaB64 },
      );

      expect(browserPhotoShas, `SHA-256 parity mismatch on ${s.id}`).toEqual({
        cornerSha: expected.cornerSha,
        redSha: expected.redSha,
        cornerNz: expected.cornerNz,
        redNz: expected.redNz,
      });
    }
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
