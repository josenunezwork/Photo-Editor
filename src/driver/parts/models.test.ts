import { describe, expect, it, vi } from 'vitest';

// Every loader entry point the models could be started through; models() must call none of them.
const loaders = vi.hoisted(() => ({
  warmPage: vi.fn(), fetchEarly: vi.fn(), pagePort: vi.fn(), connect: vi.fn(), selectAskObject: vi.fn(), warmAsk: vi.fn(),
}));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  warmPageObjectSegmentation: loaders.warmPage,
  fetchPageObjectModelEarly: loaders.fetchEarly,
  pageObjectSegmentation: loaders.pagePort,
  connectObjectSegmentation: loaders.connect,
}));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject: loaders.selectAskObject,
  warmAskObjectSelector: loaders.warmAsk,
}));

import { noteAskAreaSelectorProgress, endAskAreaSelectorDownload } from '@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';

import { DRIVER_MODEL_IDS, readModels } from './models';

describe('driver models()', () => {
  it('reads unknown with no download, downloading while one runs, and calls no loader', () => {
    expect(readModels()).toEqual({ objectFinder: 'unknown', subjectCutout: 'unknown', catalogueLook: 'unknown' });

    const token = {};
    noteAskAreaSelectorProgress(token, { loaded: 10, total: 100 }, () => undefined);
    expect(readModels().objectFinder).toBe('downloading');
    endAskAreaSelectorDownload(token);

    reportObjectModelDownload({ loaded: 1, total: 100 });
    expect(readModels()).toEqual({ objectFinder: 'unknown', subjectCutout: 'downloading', catalogueLook: 'downloading' });
    reportObjectModelDownload(null);
    expect(readModels().subjectCutout).toBe('unknown');

    for (const loader of Object.values(loaders)) expect(loader).not.toHaveBeenCalled();
  });

  it('does not import a loader module', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./models.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual([
      '@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload',
      '@/lib/segmentation/objectModelDownload',
      '@/driver/driverApi',
    ]);
  });

  it('names three models', () => {
    expect(DRIVER_MODEL_IDS).toEqual(['objectFinder', 'subjectCutout', 'catalogueLook']);
  });
});
