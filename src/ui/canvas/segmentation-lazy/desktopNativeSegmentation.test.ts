import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_SIZE } from '@/lib/segmentation/salientObjectModel';
import { nativeSegment, withNativeObjectModel } from './desktopNativeSegmentation';

const PLANE = SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;
const source = { width: 4, height: 2, rgba: new Uint8Array(32).fill(5) };
const webPlane = { width: SALIENT_OBJECT_SIZE, height: SALIENT_OBJECT_SIZE, alpha: new Uint8Array(PLANE).fill(1) };

function web(): LocalObjectModelPorts & { calls: number } {
  const ports = {
    calls: 0,
    segmentObject: vi.fn(async () => { ports.calls += 1; return webPlane; }),
    segmentPeople: vi.fn(async () => null),
  };
  return ports;
}

type Models = NonNullable<PlatformHost['models']>;
function host(models: Partial<Record<keyof Models, (...args: never[]) => unknown>> | null): PlatformHost {
  return { ...webPlatformHost, models: models as Models | null };
}
const listed = (available: string[]) => vi.fn(async () => ({ ok: true, value: { available } }));
const nativePlane = (size = SALIENT_OBJECT_SIZE) => ({ ok: true, value: { width: size, height: size, alpha: new Uint8Array(size * size).fill(250) } });

describe('desktop native segmentation routing', () => {
  it('uses the native IS-Net plane when the shell lists the model', async () => {
    const segment = vi.fn(async () => nativePlane());
    const ports = web();
    const result = await withNativeObjectModel(ports, { host: host({ status: listed(['isnet']), segment }) }).segmentObject(source);
    expect(result.alpha[0]).toBe(250);
    expect(segment).toHaveBeenCalledWith({ model: 'isnet', width: 4, height: 2, rgba: source.rgba });
    expect(ports.calls).toBe(0);
  });

  it.each([
    ['the model is not listed', { status: listed(['sam31']), segment: vi.fn(async () => nativePlane()) }],
    ['status fails', { status: vi.fn(async () => ({ ok: false, code: 'not-configured' })), segment: vi.fn(async () => nativePlane()) }],
    ['segment answers ok:false', { status: listed(['isnet']), segment: vi.fn(async () => ({ ok: false, code: 'failed' })) }],
    ['segment throws', { status: listed(['isnet']), segment: vi.fn(async () => { throw new Error('ipc'); }) }],
    ['the plane is the wrong size', { status: listed(['isnet']), segment: vi.fn(async () => nativePlane(512)) }],
  ])('falls back to the web path silently when %s', async (_name, models) => {
    const ports = web();
    const result = await withNativeObjectModel(ports, { host: host(models) }).segmentObject(source);
    expect(result).toBe(webPlane);
    expect(ports.calls).toBe(1);
  });

  it('falls back when the native call runs past the deadline', async () => {
    vi.useFakeTimers();
    try {
      const ports = web();
      const pending = withNativeObjectModel(ports, { host: host({ status: listed(['isnet']), segment: () => new Promise(() => undefined) }), timeoutMs: 1000 }).segmentObject(source);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBe(webPlane);
      expect(ports.calls).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('leaves the web build unchanged: no models section, no native call, the web answer as is', async () => {
    const ports = web();
    expect(webPlatformHost.models).toBeNull();
    expect(await nativeSegment('isnet', source, { host: webPlatformHost })).toBeNull();
    expect(await withNativeObjectModel(ports, { host: webPlatformHost }).segmentObject(source)).toBe(webPlane);
    expect(ports.calls).toBe(1);
  });

  it('passes person masks through to the web path', async () => {
    const ports = web();
    const segment = vi.fn(async () => nativePlane());
    await withNativeObjectModel(ports, { host: host({ status: listed(['isnet']), segment }) }).segmentPeople(source);
    expect(ports.segmentPeople).toHaveBeenCalledWith(source);
    expect(segment).not.toHaveBeenCalled();
  });

  it('still honours the caller abort', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(nativeSegment('isnet', source, { host: host({ status: listed(['isnet']), segment: vi.fn() }), signal: controller.signal })).rejects.toBeDefined();
  });
});

describe('automation and saved Methods never reach the native models', () => {
  it('no automation, Method, project or script file names models.segment, models.status or this module', () => {
    // Kept rule 3 (ADR 0263): `models.*` answers a person's editor action only.
    // Gate guard registries name this test file by path so scoped runs execute it; they still may never name
    // `models.segment`, `models.status`, or the production module itself.
    const gateGuardRegistries = new Set([
      'scripts/gate.mjs',
      'scripts/gate.test.ts',
      'scripts/gate/contractLinks.json',
      'scripts/gate/contractLinks.test.ts',
    ]);
    let raw = '';
    try {
      raw = execFileSync('git', ['grep', '-n', '-E', String.raw`models\.(segment|status)\b|desktopNativeSegmentation`, '--',
        'src/lib/automation', 'src/automationRuntime', 'src/ui/projects', 'src/ui/automation', 'scripts', 'src/lib/segmentation',
        // Generated pin and size manifests list every source file by path; they are data, not callers.
        ':(exclude)scripts/featureProjects/workingSet/editor-source.json', ':(exclude)scripts/bundle-baseline.json'], { encoding: 'utf8' }).trim();
    } catch (error) {
      // git grep exits 1 when nothing matches.
      if ((error as { status?: number }).status !== 1) throw error;
    }
    const hits = [...new Set(
      raw.split('\n').filter(Boolean).flatMap((entry) => {
        const match = /^([^:]+):\d+:(.*)$/.exec(entry);
        if (!match) return [entry];
        const [, file, text] = match;
        if (
          gateGuardRegistries.has(file!)
          && !/models\.(?:segment|status)\b/.test(text!)
          && !text!.replaceAll('desktopNativeSegmentation.test.ts', '').includes('desktopNativeSegmentation')
        ) {
          return [];
        }
        return [file!];
      }),
    )].join('\n');
    expect(hits).toBe('');
  });
});
