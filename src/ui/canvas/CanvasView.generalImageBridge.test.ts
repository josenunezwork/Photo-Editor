import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCanvasPort, GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { GeneralImageStagedComposition } from '@/lib/automation/generalImage/compositionTypes';
import { createLazyGeneralImageCanvasPort } from './CanvasView';

const binding = { documentId: 'doc', revision: 1, generation: 3 };
const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const capture: GeneralImageCapture = { binding, sourceKey: 'source-key', asset: source };
const staged: GeneralImageStagedComposition = { stagedId: 'stage', pixels: source, plan: { kind: 'source-cutout', regionId: 'region', name: 'Cutout' } };

describe('CanvasView lazy General Image facade', () => {
  it.each(['openGeneralImageCollectionLearningSource', 'openGeneralImageCollectionIndividualSource'])('refuses %s outside agentic before acquiring the opening slot or loading its host', opener => {
    const canvas = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const documentIO = readFileSync(resolve(process.cwd(), 'src/ui/canvas/hooks/useDocumentIO.ts'), 'utf8');
    const start = canvas.indexOf(`const ${opener} = useCallback(async `);
    expect(start).toBeGreaterThan(-1);
    const callback = canvas.slice(start, canvas.indexOf('\n  }, [', start));
    expect(callback).toMatch(/=> \{\s*if \(!__AGENTIC_PROVIDERS__\) return \{ status: 'not-opened' as const, reason: 'source-unavailable' as const \};\s*if \(repairOpenBusyRef\.current\)/u);
    expect(callback).toContain(`import('./agent/generalImage/${opener}')`);
    for (const source of [canvas, documentIO]) {
      expect(source).not.toMatch(/import\s+(?!type\b)[^;]*from\s+['"][^'"]*agent\/generalImage\//u);
    }
  });

  it('is the production facade and forwards selection and composition through one lazy host', async () => {
    const restoreRegion = async () => 'fresh-region';
    const restoreStage = async () => 'fresh-stage';
    const host: Required<GeneralImageCanvasPort> = {
      capture: vi.fn(async () => capture),
      readOperationCrop: vi.fn(async () => null),
      readAreaWriteScope: vi.fn(async () => null),
      publish: vi.fn(async () => ({ status: 'stale' as const })),
      registerCanonicalRegion: vi.fn(async () => 'canonical-region-1'),
      deferCanonicalRegion: vi.fn(async () => restoreRegion),
      stageComposition: vi.fn(async () => staged),
      stageNativeAdjustmentStep: vi.fn(async () => null),
      deferComposition: vi.fn(async () => restoreStage),
      publishComposition: vi.fn(async () => ({ status: 'cancelled' as const })),
      releaseComposition: vi.fn(async () => undefined),
    };
    const load = vi.fn(async () => host);
    const facade = createLazyGeneralImageCanvasPort(load, () => () => true);
    const sourceText = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    expect(sourceText).toContain('const generalImage = useMemo(() => createLazyGeneralImageCanvasPort(');
    expect(sourceText).toMatch(/const generalImage = useMemo\(\(\) => createLazyGeneralImageCanvasPort\(\s*\(\) => __AGENTIC_PROVIDERS__\s*\? import\('\.\/agent\/generalImage\/generalImageCanvasHost'\)/u);
    await facade.releaseComposition('not-loaded');
    expect(load).not.toHaveBeenCalled();
    const signal = new AbortController().signal;
    expect(await facade.capture(signal, { selection: 'protected' })).toBe(capture);
    expect(host.capture).toHaveBeenCalledWith(signal, { selection: 'protected' });
    const crop = { x: 0, y: 0, width: 1, height: 1 };
    expect(await facade.readOperationCrop(binding, crop, signal)).toBeNull();
    expect(await facade.readAreaWriteScope(binding, signal)).toBeNull();
    expect(host.readAreaWriteScope).toHaveBeenCalledWith(binding, signal);
    expect(host.readOperationCrop).toHaveBeenCalledWith(binding, crop, signal);
    const plan = staged.plan;
    const stageInput = { binding, source, plan, regions: [], protectionMask: null, signal };
    expect(await facade.stageComposition(stageInput)).toBe(staged);
    expect(host.stageComposition).toHaveBeenCalledWith(stageInput);
    const nativeInput = { binding, source, step: { base: 'ORIGINAL' as const, operations: [{ kind: 'masked-adjustment' as const, regionId: 'region', adjustment: 'brightness-contrast' as const, values: { brightness: 0.1, contrast: 0 }, name: 'Tone' }] }, regions: [], protectionMask: null, base: null, signal };
    expect(await facade.stageNativeAdjustmentStep(nativeInput)).toBeNull();
    expect(host.stageNativeAdjustmentStep).toHaveBeenCalledWith(nativeInput);
    expect(await facade.deferCanonicalRegion(binding, 'canonical-region-1')).toBe(restoreRegion);
    expect(host.deferCanonicalRegion).toHaveBeenCalledWith(binding, 'canonical-region-1');
    expect(await facade.deferComposition('stage', signal)).toBe(restoreStage);
    expect(host.deferComposition).toHaveBeenCalledWith('stage', signal);
    const publicationInput = { stagedId: 'stage', signal };
    expect(await facade.publishComposition(publicationInput)).toEqual({ status: 'cancelled' });
    expect(host.publishComposition).toHaveBeenNthCalledWith(1, publicationInput, undefined);
    const projectKeepMutation = { deferHistoryCleanup: vi.fn() };
    expect(await facade.publishComposition(publicationInput, projectKeepMutation)).toEqual({ status: 'cancelled' });
    expect(host.publishComposition).toHaveBeenNthCalledWith(2, publicationInput, projectKeepMutation);
    await facade.releaseComposition('stage');
    expect(host.releaseComposition).toHaveBeenCalledWith('stage');
    expect(load).toHaveBeenCalledOnce();
  });

  it('refuses an aborted or superseded capture while its host is loading', async () => {
    let finish!: (host: GeneralImageCanvasPort) => void;
    const host: GeneralImageCanvasPort = { capture: vi.fn(async () => capture), publish: vi.fn(async () => ({ status: 'stale' as const })) };
    let revision = 1;
    const facade = createLazyGeneralImageCanvasPort(() => new Promise(resolveHost => { finish = resolveHost; }), () => {
      const expected = revision;
      return () => revision === expected;
    });
    const stopped = new AbortController();
    const first = facade.capture(stopped.signal, { selection: 'editable' });
    const second = facade.capture(new AbortController().signal, { selection: 'protected' });
    stopped.abort();
    revision += 1;
    finish(host);
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(host.capture).not.toHaveBeenCalled();
  });
});
