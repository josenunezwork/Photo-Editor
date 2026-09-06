import { describe, expect, it, vi } from 'vitest';
import type { CreativeSeriesIntentV1, CreativeSeriesTargetHeadV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { CreativeSeriesRenderPortV1, CreativeSeriesRenderRequestV1 } from '@/lib/automation/project/jobs/creativeSeriesJobPort';
import { prepareProjectSeriesV1, type ProjectSeriesPreparationInputV1 } from './projectSeriesAdaptation';

function fixture(ids = ['canary', 'dark', 'light', 'gray', 'warm', 'excluded', 'extreme']) {
  const intent: CreativeSeriesIntentV1 = { version: 'creative-series-intent-v1', id: 'intent', projectId: 'project', revision: 1, canaryRefId: 'canary',
    groups: [{ id: 'group', anchorRefId: 'canary', targetRefIds: ids }], excludedRefIds: ids.includes('excluded') ? ['excluded'] : [], preserveMoodRefIds: ids.includes('warm') ? ['warm'] : [],
    neutralPatches: ids.filter((id) => ['gray', 'warm', 'neutral'].includes(id)).map((documentRefId) => ({ documentRefId, headTileId: `head-${documentRefId}`, rect: { x: 0, y: 0, width: 32, height: 32 } })),
  };
  const heads: CreativeSeriesTargetHeadV1[] = ids.map((documentRefId) => ({ documentRefId, headTileId: `head-${documentRefId}`, snapshotRevision: 1, groupId: 'group', anchorRefId: 'canary' }));
  const input: ProjectSeriesPreparationInputV1 = { id: 'manifest', assignmentId: 'assignment', assignmentDigest: 'assignment-digest', projectUpdatedAt: 10, intent, heads };
  const active = new Set<object>();
  const render = vi.fn<CreativeSeriesRenderPortV1['render']>(async (request) => {
    const id = request.head.documentRefId;
    const gray = id === 'dark' ? 90 : id === 'light' ? 110 : id === 'extreme' ? 30 : 100;
    const rgb = id === 'warm' ? [130, 90, 60] : id === 'neutral' && request.temperatureOffsetPermille === 0 ? [105, 100, 95] : [gray, gray, gray];
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = rgb[0]; pixels[i + 1] = rgb[1]; pixels[i + 2] = rgb[2]; pixels[i + 3] = 255; }
    const token = {}; active.add(token);
    return { status: 'rendered', width: 64, height: 64, pixels, previewUrl: `blob:${id}:${request.purpose}:${request.temperatureOffsetPermille}`, candidateDigest: `candidate-${id}`, proofDigest: `proof-${id}`, previewDigest: `preview-${id}`, token };
  });
  const port: CreativeSeriesRenderPortV1 = { render, release: vi.fn((token) => { active.delete(token); }), dispose: vi.fn() };
  return { input, port, render, active };
}

describe('complete per-target series preparation', () => {
  it('keeps every member inspectable and derives unequal plans without durable memory or execution', async () => {
    const f = fixture();
    const result = await prepareProjectSeriesV1(f.input, f.port, new AbortController().signal);
    expect(result).not.toBeNull();
    expect(result!.manifest.targets.map((target) => target.documentRefId)).toEqual(f.input.heads.map((head) => head.documentRefId));
    const dark = result!.manifest.targets.find((target) => target.documentRefId === 'dark');
    const light = result!.manifest.targets.find((target) => target.documentRefId === 'light');
    expect(dark).toMatchObject({ disposition: 'candidate', exposureMilliEv: 300 });
    expect(light).toMatchObject({ disposition: 'candidate', exposureMilliEv: -300 });
    expect(result!.manifest.targets.find((target) => target.documentRefId === 'excluded')).toMatchObject({ disposition: 'excluded' });
    expect(result!.manifest.targets.find((target) => target.documentRefId === 'extreme')).toMatchObject({ disposition: 'exception', reason: 'exposure-out-of-range' });
    expect(result!.previewUrls.size).toBe(7);
    expect('set' in result!.previewUrls).toBe(false);
    expect(result!.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(f.render.mock.calls.filter(([request]) => ['gray', 'warm', 'excluded'].includes(request.head.documentRefId)).every(([request]) => request.temperatureOffsetPermille === 0)).toBe(true);
    expect(f.render.mock.calls.filter(([request]) => request.head.documentRefId === 'excluded').every(([request]) => request.exposureMilliEv === 0)).toBe(true);
    result!.release(); result!.release(); expect(f.active.size).toBe(0);
  });
  it('uses the smallest qualifying signed-lower neutral correction and keeps the exposure-only baseline distinct', async () => {
    const f = fixture(['canary', 'neutral']);
    const result = await prepareProjectSeriesV1(f.input, f.port, new AbortController().signal);
    expect(result!.manifest.targets[1]).toMatchObject({ disposition: 'candidate', temperatureOffsetPermille: -10 });
    const requests = f.render.mock.calls.map(([request]) => request).filter((request) => request.head.documentRefId === 'neutral');
    expect(requests.some((request) => request.temperatureOffsetPermille > 0)).toBe(false);
    expect(requests[requests.length - 1]?.purpose).toBe('candidate');
    result!.release();
  });
  it('refuses incomplete or duplicated membership before reading any source', async () => {
    const f = fixture();
    expect(await prepareProjectSeriesV1({ ...f.input, heads: [f.input.heads[0], f.input.heads[0]] }, f.port, new AbortController().signal)).toBeNull();
    expect(f.render).not.toHaveBeenCalled();
  });
  it('releases all retained references and candidates on source drift or cancellation', async () => {
    for (const mode of ['drift', 'abort'] as const) {
      const f = fixture(); const controller = new AbortController();
      const render = f.render.getMockImplementation()!;
      f.render.mockImplementation(async (request, signal) => {
        if (request.head.documentRefId === 'light') {
          if (mode === 'drift') return { status: 'refused', reason: 'source-drift' };
          controller.abort();
        }
        return render(request, signal);
      });
      expect(await prepareProjectSeriesV1(f.input, f.port, controller.signal)).toBeNull(); expect(f.active.size).toBe(0);
    }
  });
  it('turns a fullsize-only clipping failure into an exception without a candidate artifact', async () => {
    const f = fixture(['canary', 'dark']); const render = f.render.getMockImplementation()!;
    f.render.mockImplementation(async (request: CreativeSeriesRenderRequestV1, signal) => {
      const result = await render(request, signal);
      if (result.status === 'rendered' && request.purpose === 'candidate') for (let i = 0; i < 8; i += 1) result.pixels[i * 4] = 255;
      return result;
    });
    const result = await prepareProjectSeriesV1(f.input, f.port, new AbortController().signal);
    expect(result!.manifest.targets[1]).toMatchObject({ disposition: 'exception', reason: 'clipping-increased' });
    expect(result!.artifacts.size).toBe(0); expect(result!.previewUrls.size).toBe(2);
    result!.release(); expect(f.active.size).toBe(0);
  });
});
