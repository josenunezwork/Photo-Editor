import { describe, expect, it } from 'vitest';

import * as chunkPolicy from './chunk-policy';

import {
  AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
  AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
  AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
  AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
  EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
  DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
  CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
  CULL_ON_DEMAND_CHUNK_NAMES,
  LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
  LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
  PERFORMANCE_ON_DEMAND_CHUNK_NAMES,
  PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
  PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
  WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
  WORKER_ON_DEMAND_OUTPUT_ROOT,
  WORKER_OUTPUT_FILE_KINDS,
  type ChunkPolicyModuleInfo,
  type GetChunkPolicyModuleInfo,
  isEagerReachable,
  createCanvasChunkRule,
  createIconChunkRule,
  iconFilesNamedBy,
  startupIconFiles,
  agentExperienceOnDemandChunkRoot,
  agentLookOnDemandChunkRoot,
  agentProviderOnDemandChunkRoot,
  designerTeamOnDemandChunkRoot,
  editorCoachOnDemandChunkRoot,
  isAgentExperienceOnDemandChunkName,
  isAgentLookOnDemandChunkName,
  isAgentProviderOnDemandChunkName,
  isEditorCoachOnDemandChunkName,
  isDesignerTeamOnDemandChunkName,
  isAgentRunOnDemandChunkName,
  isCreativeStudioOnDemandChunkName,
  isLutPickerOnDemandChunkName,
  isLocalSegmentationOnDemandChunkName,
  isPixelProvenanceOnDemandChunkName,
  isProjectAutomationOnDemandChunkName,
  isWholeLayerFiltersOnDemandChunkName,
  projectAutomationOnDemandChunkRoot,
  projectMethodOnDemandChunkRoot,
  wholeLayerFiltersOnDemandChunkRoot,
  workerOutputFileName,
  EDITOR_BOOT_COLOCATION_SOURCE_PATHS,
  PROJECT_METHOD_ON_DEMAND_CHUNK_NAMES,
} from './chunk-policy';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import { buildPrecacheManifest } from './sw-build';

describe('isAgentRunOnDemandChunkName', () => {
  it('admits only reviewed exact chunk names', () => {
    expect(new Set(AGENT_RUN_ON_DEMAND_CHUNK_NAMES).size).toBe(AGENT_RUN_ON_DEMAND_CHUNK_NAMES.length);
    for (const name of AGENT_RUN_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentRunOnDemandChunkName(name)).toBe(true);
      expect(emittedChunkFileName(name)).not.toMatch(/^assets\//);
    }
    // A start-up file in one of these chunks would be left out of the offline install.
    expect(EDITOR_BOOT_COLOCATION_SOURCE_PATHS.filter((path) =>
      isAgentRunOnDemandChunkName(manualChunkForPinnedSource(`/project/${path}`) ?? ''))).toEqual([]);
    expect(isAgentRunOnDemandChunkName('agent-run')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agent-run-contracts')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agent-reviewed-areas')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agentRunReplay')).toBe(false);
    expect(isAgentRunOnDemandChunkName('interactiveRunCheckpoint')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agent-image-task')).toBe(true);
  });

  it('fails closed for shared or future agent-like names', () => {
    expect(isAgentRunOnDemandChunkName('agentRunLimits')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agentRunFutureFeature')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agent-run-extra')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agent-reviewed-areas-extra')).toBe(false);
  });
});

describe('reviewed non-agent on-demand roots', () => {
  it('admits only the exact project method chunks', () => {
    for (const name of ['project-method', 'project-method-contracts', 'project-method-engine', 'project-method-capability']) {
      expect(projectMethodOnDemandChunkRoot(name)).toBe('project-method-lazy');
      expect(isAgentRunOnDemandChunkName(name)).toBe(false);
    }
    expect(projectMethodOnDemandChunkRoot('project-method-extra')).toBeNull();
    expect(projectMethodOnDemandChunkRoot('projectMethodTypes')).toBeNull();
  });
  it('keeps the local picker and provenance inspector on exact, separate paths', () => {
    expect([...LUT_PICKER_ON_DEMAND_CHUNK_NAMES]).toEqual(['lut-picker']);
    expect(isLutPickerOnDemandChunkName('lut-picker')).toBe(true);
    expect(isLutPickerOnDemandChunkName('lut-picker-future')).toBe(false);
    expect([...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES]).toEqual(['pixel-provenance', 'pixel-provenance-inspector']);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance')).toBe(true);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance-inspector')).toBe(true);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance-future')).toBe(false);
  });

  it('keeps local segmentation on its exact reviewed chunk names', () => {
    expect([...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'local-segmentation',
      'local-upscale',
      'segmentation-worker-math',
      'objectSegmentation.worker',
      'promptSegmentation.worker',
      'largeFill.worker',
      'litert-runtime',
    ]);
    expect(isLocalSegmentationOnDemandChunkName('local-segmentation')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('litert-runtime')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('objectSegmentation.worker')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('promptSegmentation.worker')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('local-segmentation-future')).toBe(false);
    expect(isLocalSegmentationOnDemandChunkName('assets/segmentation-lazy')).toBe(false);
  });

  it('keeps only the reviewed Creative Studio entry on its first-use root', () => {
    expect([...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES]).toEqual(['creative-studio-root', 'creative-studio-artifacts']);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-root')).toBe(true);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-artifacts')).toBe(true);
    expect(isCreativeStudioOnDemandChunkName('CreativeStudioRoot')).toBe(false);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-controller')).toBe(false);
    expect(isCreativeStudioOnDemandChunkName('assets/creative-studio-root')).toBe(false);
  });
});

/** Hand-built module graph: id → info. Missing ids resolve to null. */
function graphInfo(
  graph: Record<string, Partial<ChunkPolicyModuleInfo>>,
): GetChunkPolicyModuleInfo {
  return (id) => {
    const node = graph[id];
    if (node === undefined) return null;
    return {
      isEntry: node.isEntry ?? false,
      importers: node.importers ?? [],
      dynamicImporters: node.dynamicImporters ?? [],
    };
  };
}

describe('isEagerReachable', () => {
  it('classifies a direct static chain to an entry module as eager', () => {
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'app.ts': { importers: ['entry'] },
      'radix-dialog': { importers: ['app.ts'] },
    });

    expect(isEagerReachable('radix-dialog', getInfo, new Map())).toBe(true);
  });

  it('classifies a module reached only through a dynamic edge as lazy', () => {
    // panels.ts is only ever dynamic-imported from the entry graph, so the
    // slider that only panels.ts imports must not be preloaded. Dynamic
    // importers are recorded in the graph and deliberately not traversed.
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'panels.ts': { dynamicImporters: ['entry'] },
      'radix-slider': { importers: ['panels.ts'] },
    });

    expect(isEagerReachable('radix-slider', getInfo, new Map())).toBe(false);
  });

  it('keeps a module eager when one of several importers reaches the entry', () => {
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'lazy-surface.ts': { dynamicImporters: ['entry'] },
      'menu.ts': { importers: ['entry'] },
      'radix-dropdown': { importers: ['lazy-surface.ts', 'menu.ts'] },
    });

    expect(isEagerReachable('radix-dropdown', getInfo, new Map())).toBe(true);
  });

  it('terminates on import cycles and classifies an entry-less cycle as lazy', () => {
    const getInfo = graphInfo({
      'a.ts': { importers: ['b.ts'] },
      'b.ts': { importers: ['a.ts'] },
    });

    expect(isEagerReachable('a.ts', getInfo, new Map())).toBe(false);
  });

  it('resolves a cycle whose far side reaches the entry as eager, from either end', () => {
    const graph = {
      entry: { isEntry: true },
      'a.ts': { importers: ['b.ts', 'entry'] },
      'b.ts': { importers: ['a.ts'] },
    };

    // Walking from b first exercises the truncated back-edge (a is visited
    // with b already on the path); the shared cache must not be poisoned by
    // that path-dependent intermediate, so a must still classify eager after.
    const cache = new Map<string, boolean>();
    expect(isEagerReachable('b.ts', graphInfo(graph), cache)).toBe(true);
    expect(isEagerReachable('a.ts', graphInfo(graph), cache)).toBe(true);
  });

  it('fails safe: an unresolvable module counts as eager (preload-preserving)', () => {
    // The conservative direction from the lane spec: when the graph cannot be
    // resolved, keep the module in the preloaded chunk so an uncertain walk
    // can only ever keep today's byte shape, never silently unpreload.
    const getInfo: GetChunkPolicyModuleInfo = () => null;

    expect(isEagerReachable('mystery-module', getInfo, new Map())).toBe(true);
  });

  it('treats a chain ending in an unresolvable importer as eager', () => {
    const getInfo = graphInfo({
      'radix-portal': { importers: ['unknowable.ts'] },
    });

    expect(isEagerReachable('radix-portal', getInfo, new Map())).toBe(true);
  });

  it('honors the memo cache instead of re-querying the graph', () => {
    const lookups = new Map<string, number>();
    const getInfo: GetChunkPolicyModuleInfo = (id) => {
      const seen = (lookups.get(id) ?? 0) + 1;
      lookups.set(id, seen);
      if (seen > 1) {
        throw new Error(`getInfo called twice for ${id} — the cache was ignored`);
      }
      if (id === 'entry') return { isEntry: true, importers: [], dynamicImporters: [] };
      return { isEntry: false, importers: ['entry'], dynamicImporters: [] };
    };

    const cache = new Map<string, boolean>();
    expect(isEagerReachable('radix-dialog', getInfo, cache)).toBe(true);
    // Second call must be answered entirely from the cache.
    expect(isEagerReachable('radix-dialog', getInfo, cache)).toBe(true);
  });

  it('memoizes negative results once they are definitive', () => {
    const lookups = new Map<string, number>();
    const getInfo: GetChunkPolicyModuleInfo = (id) => {
      const seen = (lookups.get(id) ?? 0) + 1;
      lookups.set(id, seen);
      if (seen > 1) {
        throw new Error(`getInfo called twice for ${id} — the cache was ignored`);
      }
      if (id === 'lazy-only') return { isEntry: false, importers: [], dynamicImporters: ['entry'] };
      return null;
    };

    const cache = new Map<string, boolean>();
    expect(isEagerReachable('lazy-only', getInfo, cache)).toBe(false);
    expect(isEagerReachable('lazy-only', getInfo, cache)).toBe(false);
    expect(cache.get('lazy-only')).toBe(false);
  });
});

describe('startupIconFiles', () => {
  const barrel = "export { default as Search, default as SearchIcon } from './icons/search.js';\nexport { default as Curves } from './icons/curves.js';";
  const info = (hubCode: string | null): GetChunkPolicyModuleInfo => (id) => {
    const node = (importers: string[], code: string | null, isEntry = false) => ({ isEntry, importers, dynamicImporters: [], code });
    if (id === 'entry') return node([], '', true);
    if (id === 'hub') return node(['entry'], hubCode);
    if (id === 'panel') return node([], 'import { Curves } from "lucide-react";');
    return id === 'barrel' ? node(['hub', 'panel'], barrel) : null;
  };

  it('keeps an icon only lazy surfaces name out of start-up, and follows aliases', () => {
    const files = startupIconFiles('barrel', info('import { SearchIcon as Find } from "lucide-react";'), new Map());
    expect([...files]).toEqual(['search']);
  });

  it.each([
    ['a namespace import', 'import * as icons from "lucide-react";'],
    ['a name the barrel does not list', 'import { Mystery } from "lucide-react";'],
    ['unreadable source', null],
  ])('answers unknown for %s, so every icon stays preloaded', (_, code) => {
    expect(startupIconFiles('barrel', info(code), new Map())).toBe('unknown');
  });

  it('lists only the icons the chosen screens name', () => {
    const lookup = info('import { SearchIcon as Find } from "lucide-react";');
    expect([...iconFilesNamedBy('barrel', lookup, importer => importer === 'panel')]).toEqual(['curves']);
    expect([...iconFilesNamedBy('barrel', lookup, () => false)]).toEqual([]);
  });

  it('stores an icon later only when every screen that draws it is stored later', () => {
    const at = (file: string) => `/lucide-react/dist/esm/${file}.js`;
    const lookup: GetChunkPolicyModuleInfo = id => info('import { Search } from "lucide-react";')(id === at('lucide-react') ? 'barrel' : id);
    const place = (icon: string, background: string[]) => createIconChunkRule(new Map(), source => background.includes(source))(at(`icons/${icon}`), lookup);
    expect(place('search', ['hub', 'panel'])).toBe('icons');
    expect(place('curves', [])).toBe('icons-lazy');
    expect(place('curves', ['panel'])).toBe('menu-rare-icons');
  });
});

describe('the canvas file', () => {
  it('holds what only the canvas reads, and nothing recovery reads as well', () => {
    const graph: Record<string, { imports?: string[]; later?: string[] }> = {
      main: { imports: ['shell'], later: ['/src/ui/canvas/CanvasView.tsx', 'recovery'] },
      shell: {},
      recovery: { later: ['restore'] },
      restore: { imports: ['/src/shared.ts'] },
      '/src/ui/canvas/CanvasView.tsx': { imports: ['shell', '/src/shared.ts', '/src/paint.ts'], later: ['/src/dialog.ts'] },
      '/src/shared.ts': {}, '/src/paint.ts': { imports: ['/src/brush.ts'] }, '/src/brush.ts': {}, '/src/dialog.ts': {},
    };
    const lookup: GetChunkPolicyModuleInfo = (id) => graph[id] ? {
      isEntry: id === 'main', importers: [], dynamicImporters: [], importedIds: graph[id].imports ?? [], dynamicallyImportedIds: graph[id].later ?? [],
    } : null;
    const isCanvasOnly = createCanvasChunkRule();
    expect(Object.keys(graph).filter((id) => isCanvasOnly(id, lookup, () => Object.keys(graph)))).toEqual(['/src/ui/canvas/CanvasView.tsx', '/src/paint.ts', '/src/brush.ts']);
  });
});

describe('Designer Team on-demand roots', () => {
  it('names one root per lane family', () => {
    expect([...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'design-grammar', 'design-council', 'design-evaluators', 'design-substrate', 'design-delivery',
    ]);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES) {
      expect(isDesignerTeamOnDemandChunkName(name)).toBe(true);
      expect(designerTeamOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isDesignerTeamOnDemandChunkName('design-grammar-extra')).toBe(false);
    expect(designerTeamOnDemandChunkRoot('design-grammar-extra')).toBeNull();
    expect(designerTeamOnDemandChunkRoot('agent-run')).toBeNull();
    expect(designerTeamOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('Agent Experience on-demand roots', () => {
  it('names one root per lane family', () => {
    expect([...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'agent-brief', 'agent-review', 'agent-project', 'agent-learn',
    ]);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentExperienceOnDemandChunkName(name)).toBe(true);
      expect(agentExperienceOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isAgentExperienceOnDemandChunkName('agent-brief-extra')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-brief-extra')).toBeNull();
    // The Agent Run workspace's own chunk stays owned by its exact-name
    // registry and the agent-lazy/ root, never an AX family root.
    expect(isAgentExperienceOnDemandChunkName('agent-run')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('agent')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('design-grammar')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('Canvas Reply reserved on-demand roots', () => {
  it('names exactly the two roots the orchestrator reserved', () => {
    // north star §11 item 8: `agent-look` (CR6) and `editor-coach` (CR8).
    // `agent-fan` is deliberately NOT reserved — the Fan routes to agent-lazy.
    expect([...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES]).toEqual(['agent-look']);
    expect([...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES]).toEqual(['editor-coach']);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentLookOnDemandChunkName(name)).toBe(true);
      expect(agentLookOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    for (const name of EDITOR_COACH_ON_DEMAND_CHUNK_NAMES) {
      expect(isEditorCoachOnDemandChunkName(name)).toBe(true);
      expect(editorCoachOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(agentLookOnDemandChunkRoot('agent-look')).toBe('agent-look-lazy');
    expect(editorCoachOnDemandChunkRoot('editor-coach')).toBe('editor-coach-lazy');
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isAgentLookOnDemandChunkName('agent-look-extra')).toBe(false);
    expect(agentLookOnDemandChunkRoot('agent-look-extra')).toBeNull();
    expect(agentLookOnDemandChunkRoot('agentLook')).toBeNull();
    // The Agent Run workspace's own chunk keeps its exact-name registry and the
    // agent-lazy/ root; a Look name never captures it, and vice versa.
    expect(isAgentLookOnDemandChunkName('agent-run')).toBe(false);
    expect(agentLookOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentLookOnDemandChunkRoot('')).toBeNull();
    expect(isEditorCoachOnDemandChunkName('editor-coach-extra')).toBe(false);
    expect(editorCoachOnDemandChunkRoot('editor-coach-extra')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('editorCoach')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('agent-look')).toBeNull();
    expect(agentLookOnDemandChunkRoot('editor-coach')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of EDITOR_COACH_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) {
      expect((EDITOR_COACH_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name)).toBe(false);
    }
  });
});

describe('the whole-layer CPU filter root', () => {
  it('names exactly the one root the fence lane reserved', () => {
    expect([...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES]).toEqual(['whole-layer-filters']);
  });

  it('maps the name to its own emitted directory', () => {
    for (const name of WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES) {
      expect(isWholeLayerFiltersOnDemandChunkName(name)).toBe(true);
      expect(wholeLayerFiltersOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-filters')).toBe('whole-layer-filters-lazy');
  });

  it('never captures the install-precached whole-layer-pixel-ops chunk', () => {
    // The load-bearing case for this whole registry. Healing and resizing call
    // `whole-layer-pixel-ops`, so it MUST stay install-precached; a
    // `startsWith('whole-layer')` rule here would strip it out of the offline
    // install set with every list still reporting it as precached. Exact names only.
    expect(isWholeLayerFiltersOnDemandChunkName('whole-layer-pixel-ops')).toBe(false);
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-pixel-ops')).toBeNull();
  });

  it('fails closed for a name it does not own', () => {
    expect(isWholeLayerFiltersOnDemandChunkName('whole-layer-filters-extra')).toBe(false);
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-filters-extra')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('wholeLayerFilters')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('agent-look')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('')).toBeNull();
    expect(agentLookOnDemandChunkRoot('whole-layer-filters')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('whole-layer-filters')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('the two 2026-09-05 install-precache eviction roots', () => {
  // north-star §11.38. Both arrive carrying weight rather than reserving space
  // for it: each names a graph that was ALREADY behind an `await import()` and
  // was warmed into every install anyway, because a chunk with no on-demand
  // route emits into `assets/`.
  it('names exactly the two roots the eviction lane reserved', () => {
    expect([...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES]).toEqual(['project-automation']);
    expect([...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES]).toEqual(['agent-provider']);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) {
      expect(isProjectAutomationOnDemandChunkName(name)).toBe(true);
      expect(projectAutomationOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    for (const name of AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentProviderOnDemandChunkName(name)).toBe(true);
      expect(agentProviderOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(projectAutomationOnDemandChunkRoot('project-automation')).toBe('project-automation-lazy');
    expect(agentProviderOnDemandChunkRoot('agent-provider')).toBe('agent-provider-lazy');
  });

  it('leaves nearby project chunk names on the ordinary asset path', () => {
    expect(isProjectAutomationOnDemandChunkName('project-automation-extra')).toBe(false);
    expect(projectAutomationOnDemandChunkRoot('project-automation-extra')).toBeNull();
  });

  it('never captures an Agent family name, and is never captured by one', () => {
    // `agent-provider` is the provider SEAT, charged to the non-Agent
    // aggregate. The Agent registries must not claim it, and it must not claim
    // them — an `agentRun*` prefix rule once mislabelled a boot-reachable Jobs
    // graph as Agent-Run-only, which is why every registry here is exact.
    expect(isAgentProviderOnDemandChunkName('agent-run')).toBe(false);
    expect(agentProviderOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent-look')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent-learn')).toBeNull();
    expect(isAgentRunOnDemandChunkName('agent-provider')).toBe(false);
    expect(isAgentExperienceOnDemandChunkName('agent-provider')).toBe(false);
    expect(isAgentLookOnDemandChunkName('agent-provider')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-provider')).toBeNull();
    expect(agentLookOnDemandChunkRoot('agent-provider')).toBeNull();
  });

  it('fails closed for a name it does not own', () => {
    expect(isProjectAutomationOnDemandChunkName('project-automation-extra')).toBe(false);
    expect(projectAutomationOnDemandChunkRoot('project-automation-extra')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('projectAutomation')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('project')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('')).toBeNull();
    expect(isAgentProviderOnDemandChunkName('agent-provider-extra')).toBe(false);
    expect(agentProviderOnDemandChunkRoot('agent-provider-extra')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agentProvider')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('project-automation')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('agent-provider')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) {
      expect((AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name)).toBe(false);
    }
  });
});

describe('worker-build output root', () => {
  // The fifth kind of registration in this file, and the only one that is not
  // a chunk-NAME registry. Vite builds Workers in a separate Rollup pass whose
  // output file names come from config.worker.rollupOptions.output, so there is
  // no chunk name to review and no name map to consult: the routing is three
  // patterns, applied to everything that pass emits.
  it('reserves exactly one root for every worker-build artifact', () => {
    expect(WORKER_ON_DEMAND_OUTPUT_ROOT).toBe('worker-lazy');
    expect([...WORKER_OUTPUT_FILE_KINDS]).toEqual(['entry', 'chunk', 'asset']);
  });

  it('routes all three output kinds out of the install-precached root', () => {
    // All three, because Vite spreads this output config over its own
    // assets/-rooted defaults: a kind left unconfigured silently keeps the
    // default, which is the whole failure this root exists to prevent.
    expect(workerOutputFileName('entry')).toBe('worker-lazy/[name]-[hash].js');
    expect(workerOutputFileName('chunk')).toBe('worker-lazy/[name]-[hash].js');
    expect(workerOutputFileName('asset')).toBe('worker-lazy/[name]-[hash].[ext]');
    for (const kind of WORKER_OUTPUT_FILE_KINDS) {
      expect(workerOutputFileName(kind).startsWith('assets/')).toBe(false);
    }
  });

  it('routes the photo prep worker to the common worker root', () => {
    expect(chunkPolicy.workerEntryFileName({ name: 'projectPhotoPrep.worker' })).toBe('worker-lazy/[name]-[hash].js');
  });

  it('keeps the emitted directory unhashed, like every other root', () => {
    // A root that hashed its own directory would break every path-segment
    // predicate downstream: the precache filter, the budget root lists and
    // the boot chunk-name ban all match on this exact literal.
    for (const kind of WORKER_OUTPUT_FILE_KINDS) {
      const [root, ...rest] = workerOutputFileName(kind).split('/');
      expect(root).toBe(WORKER_ON_DEMAND_OUTPUT_ROOT);
      expect(rest).toHaveLength(1);
      expect(rest[0].startsWith('[name]-[hash].')).toBe(true);
    }
  });

  it('is not a chunk name any main-build registry can claim', () => {
    // The scope statement on the constant, enforced: this root holds worker
    // output and nothing else, so no reserved chunk name may equal it and no
    // name mapper may resolve to it. The reverse direction matters too — a
    // future 'worker' chunk name in the MAIN build must keep failing closed
    // to assets/, where the precache and boot guards already watch it.
    const reserved = new Set([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...CULL_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PERFORMANCE_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
    ] as readonly string[]);
    expect(reserved.has(WORKER_ON_DEMAND_OUTPUT_ROOT)).toBe(false);
    expect(reserved.has('worker')).toBe(false);
    expect(wholeLayerFiltersOnDemandChunkRoot('worker')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('worker')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('worker')).toBeNull();
  });
});

/** Exact reviewed workflow names remain independent of the production registries. */
const REVIEWED_WORKFLOW_FAMILIES = [
  ['text-format', chunkPolicy.TEXT_FORMAT_ON_DEMAND_CHUNK_NAMES, chunkPolicy.textFormatOnDemandChunkRoot],
  ['color-comparison', chunkPolicy.COLOR_COMPARISON_ON_DEMAND_CHUNK_NAMES, chunkPolicy.colorComparisonOnDemandChunkRoot],
  ['library-organization', chunkPolicy.LIBRARY_ORGANIZATION_ON_DEMAND_CHUNK_NAMES, chunkPolicy.libraryOrganizationOnDemandChunkRoot],
  ['project-duplicates', chunkPolicy.PROJECT_DUPLICATES_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectDuplicatesOnDemandChunkRoot],
  ['project-deliverables', chunkPolicy.PROJECT_DELIVERABLES_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectDeliverablesOnDemandChunkRoot],
  ['project-home', chunkPolicy.PROJECT_HOME_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectHomeOnDemandChunkRoot],
  ['project-families', chunkPolicy.PROJECT_FAMILIES_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectFamiliesOnDemandChunkRoot],
  ['project-overview', chunkPolicy.PROJECT_OVERVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectOverviewOnDemandChunkRoot],
  ['project-products', chunkPolicy.PROJECT_PRODUCTS_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectProductsOnDemandChunkRoot],
  ['selection-refinement', chunkPolicy.SELECTION_REFINEMENT_ON_DEMAND_CHUNK_NAMES, chunkPolicy.selectionRefinementOnDemandChunkRoot],
  ['mask-reuse', chunkPolicy.MASK_REUSE_ON_DEMAND_CHUNK_NAMES, chunkPolicy.maskReuseOnDemandChunkRoot],
  ['gradient-ramp', chunkPolicy.GRADIENT_RAMP_ON_DEMAND_CHUNK_NAMES, chunkPolicy.gradientRampOnDemandChunkRoot],
  ['library-source-recovery', chunkPolicy.LIBRARY_SOURCE_RECOVERY_ON_DEMAND_CHUNK_NAMES, chunkPolicy.librarySourceRecoveryOnDemandChunkRoot],
  ['export-comparison', chunkPolicy.EXPORT_COMPARISON_ON_DEMAND_CHUNK_NAMES, chunkPolicy.exportComparisonOnDemandChunkRoot],
  ['target-review', chunkPolicy.TARGET_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.targetReviewOnDemandChunkRoot],
  ['guide-workflow', chunkPolicy.GUIDE_WORKFLOW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.guideWorkflowOnDemandChunkRoot],
  ['layer-clipping', chunkPolicy.LAYER_CLIPPING_ON_DEMAND_CHUNK_NAMES, chunkPolicy.layerClippingOnDemandChunkRoot],
  ['blend-if-review', chunkPolicy.BLEND_IF_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.blendIfReviewOnDemandChunkRoot],
  ['library-snapshot-open', chunkPolicy.LIBRARY_SNAPSHOT_OPEN_ON_DEMAND_CHUNK_NAMES, chunkPolicy.librarySnapshotOpenOnDemandChunkRoot],
  ['export-size-set', chunkPolicy.EXPORT_SIZE_SET_ON_DEMAND_CHUNK_NAMES, chunkPolicy.exportSizeSetOnDemandChunkRoot],
  ['job-history', chunkPolicy.JOB_HISTORY_ON_DEMAND_CHUNK_NAMES, chunkPolicy.jobHistoryOnDemandChunkRoot],
  ['saved-selection-reuse', chunkPolicy.SAVED_SELECTION_REUSE_ON_DEMAND_CHUNK_NAMES, chunkPolicy.savedSelectionReuseOnDemandChunkRoot],
  ['layer-grouping', chunkPolicy.LAYER_GROUPING_ON_DEMAND_CHUNK_NAMES, chunkPolicy.layerGroupingOnDemandChunkRoot],
  ['layer-naming', chunkPolicy.LAYER_NAMING_ON_DEMAND_CHUNK_NAMES, chunkPolicy.layerNamingOnDemandChunkRoot],
  ['effect-color-review', chunkPolicy.EFFECT_COLOR_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.effectColorReviewOnDemandChunkRoot],
  ['vector-anchor-geometry', chunkPolicy.VECTOR_ANCHOR_GEOMETRY_ON_DEMAND_CHUNK_NAMES, chunkPolicy.vectorAnchorGeometryOnDemandChunkRoot],
  ['shape-selection', chunkPolicy.SHAPE_SELECTION_ON_DEMAND_CHUNK_NAMES, chunkPolicy.shapeSelectionOnDemandChunkRoot],
  ['layer-style-selection', chunkPolicy.LAYER_STYLE_SELECTION_ON_DEMAND_CHUNK_NAMES, chunkPolicy.layerStyleSelectionOnDemandChunkRoot],
  ['palette-extraction', chunkPolicy.PALETTE_EXTRACTION_ON_DEMAND_CHUNK_NAMES, chunkPolicy.paletteExtractionOnDemandChunkRoot],
  ['cull-preview', chunkPolicy.CULL_PREVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.cullPreviewOnDemandChunkRoot],
  ['document-close-review', chunkPolicy.DOCUMENT_CLOSE_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.documentCloseReviewOnDemandChunkRoot],
  ['layer-photographic-merge', chunkPolicy.LAYER_PHOTOGRAPHIC_MERGE_ON_DEMAND_CHUNK_NAMES, chunkPolicy.layerPhotographicMergeOnDemandChunkRoot],
  ['effect-settings-reuse', chunkPolicy.EFFECT_SETTINGS_REUSE_ON_DEMAND_CHUNK_NAMES, chunkPolicy.effectSettingsReuseOnDemandChunkRoot],
  ['export-delivery-review', chunkPolicy.EXPORT_DELIVERY_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.exportDeliveryReviewOnDemandChunkRoot],
  ['history-return', chunkPolicy.HISTORY_RETURN_ON_DEMAND_CHUNK_NAMES, chunkPolicy.historyReturnOnDemandChunkRoot],
  ['channel-mixer-review', chunkPolicy.CHANNEL_MIXER_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.channelMixerReviewOnDemandChunkRoot],
  ['library-version-review', chunkPolicy.LIBRARY_VERSION_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.libraryVersionReviewOnDemandChunkRoot],
  ['saved-selection-management', chunkPolicy.SAVED_SELECTION_MANAGEMENT_ON_DEMAND_CHUNK_NAMES, chunkPolicy.savedSelectionManagementOnDemandChunkRoot],
  ['batch-export-review', chunkPolicy.BATCH_EXPORT_REVIEW_ON_DEMAND_CHUNK_NAMES, chunkPolicy.batchExportReviewOnDemandChunkRoot],
  ['catalogue-check', chunkPolicy.CATALOGUE_CHECK_ON_DEMAND_CHUNK_NAMES, chunkPolicy.catalogueCheckOnDemandChunkRoot],
  ['project-methods', chunkPolicy.PROJECT_METHODS_ON_DEMAND_CHUNK_NAMES, chunkPolicy.projectMethodsOnDemandChunkRoot],
] as const;

describe('reviewed workflow on-demand families', () => {
  it.each(REVIEWED_WORKFLOW_FAMILIES)('keeps %s exact, separately routed, and closed to nearby names', (name, names, rootFor) => {
    // Project destinations load in two steps, the strip on the page and then its window, into one root.
    const second = { 'project-deliverables': 'project-deliverables-window' }[name as string];
    expect([...names]).toEqual(second ? [name, second] : [name]);
    for (const own of names) expect(rootFor(own)).toBe(`${name}-lazy`);
    for (const rejected of ['', `${name}-extra`, `${name}-lazy`, `assets/${name}`, 'agent-run', 'whole-layer-pixel-ops']) {
      expect(rootFor(rejected)).toBeNull();
    }
    for (const [other] of REVIEWED_WORKFLOW_FAMILIES) {
      if (other !== name) expect(rootFor(other)).toBeNull();
    }
  });

  it('keeps every workflow name distinct from all existing reserved feature names', () => {
    const existing = [
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PERFORMANCE_ON_DEMAND_CHUNK_NAMES,
      ...CULL_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
      'history-recipe-recorder',
    ];
    const all = [...existing, ...REVIEWED_WORKFLOW_FAMILIES.map(([name]) => name)];
    expect(new Set(all).size).toBe(all.length);
  });
});


describe('marketplace shared numerical leaf', () => {
  it('routes only the reviewed chunks to one non-Agent root', () => {
    expect([...chunkPolicy.MARKETPLACE_BATCH_ON_DEMAND_CHUNK_NAMES]).toEqual(['marketplace-batch', 'marketplace-color-difference', 'set-photo-math', 'agent-ask-set', 'ask-set-compare']);
    for (const name of ['marketplace-batch', 'marketplace-color-difference', 'set-photo-math', 'agent-ask-set', 'ask-set-compare']) {
      expect(chunkPolicy.marketplaceBatchOnDemandChunkRoot(name)).toBe('marketplace-batch-lazy');
      expect(chunkPolicy.marketplaceBatchOnDemandChunkRoot(name + '-extra')).toBeNull();
    }
    expect(chunkPolicy.marketplaceBatchOnDemandChunkRoot('agent-run')).toBeNull();
  });
});


describe('editor first-use codec routing', () => {
  it('registers the PSD codec and vendor as independent first-use chunks', () => {
    expect([...chunkPolicy.EDITOR_FEATURE_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'content-aware-scale', 'image-codecs', 'native-selection', 'photo-action-preview', 'canvas-extension', 'export-dialog', 'wand-select-host', 'photoshop', 'photoshop-vendor', 'gpu-paint', 'automation-panel', 'clear-history', 'project-photo-conflict', 'desktop-host', 'automation-jobs-dialog', 'blob-ai-mark',
    ]);
  });
});

describe('chunk-policy.methodEngine', () => {
// w-methodchunk (2026-12-11): the Method engine the image task reads statically left project-method-contracts for its
// own on-demand chunk, project-method-engine. w-bundlereds2 had moved it into contracts to clear the image task's
// closure ceiling, which took contracts' own size from about 110 kB to 193 kB (warn line 150 kB). The engine is still
// read statically by the image task and the Project Methods jobs layer, so its bytes stay in their closures; only the
// contracts chunk's own size drops. These checks keep the new name in the project-method family and out of boot.



const METHOD_ENGINE_SOURCES: readonly string[] = [
  'src/lib/automation/generalImage/catalogueSetSummary.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodLookPresentation.ts',
  'src/lib/automation/generalImage/methodEscalation.ts',
  'src/lib/automation/generalImage/methodInvocation.ts',
  'src/lib/automation/generalImage/methodLibrary.ts',
  'src/lib/automation/generalImage/methodLibrarySidecar.ts',
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodModelCopy.ts',
  'src/lib/automation/generalImage/methodQualification.ts',
  'src/lib/automation/generalImage/methodSampleProof.ts',
  'src/lib/automation/core/methodSampleWitness.ts',
  'src/lib/automation/generalImage/methodUnavailable.ts',
  'src/lib/marketplace/brandMarks.ts',
  'src/lib/marketplace/cornerGraphic.ts',
  'src/lib/marketplace/outlineFault.ts',
  'src/lib/marketplace/outlineFromPhoto.ts',
  'src/lib/marketplace/outlineSpecks.ts',
  'src/lib/marketplace/plainPaper.ts',
];

const MODES = ['standalone', 'hosted', 'agentic'] as const;

describe('project-method-engine chunk', () => {
  it('is a reserved project-method chunk name routed to project-method-lazy/', () => {
    expect(PROJECT_METHOD_ON_DEMAND_CHUNK_NAMES).toContain('project-method-engine');
    expect(projectMethodOnDemandChunkRoot('project-method-engine')).toBe('project-method-lazy');
    expect(isAgentRunOnDemandChunkName('project-method-engine')).toBe(false);
    expect(emittedChunkFileName('project-method-engine')).toBe('project-method-lazy/[name]-[hash].js');
    // Exact names only: a lookalike never joins the family.
    expect(projectMethodOnDemandChunkRoot('project-method-engine-extra')).toBeNull();
  });

  it('pins every Method engine module to it in every build mode', () => {
    for (const mode of MODES) {
      for (const path of METHOD_ENGINE_SOURCES) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe('project-method-engine');
      }
    }
  });

  it('leaves the contract modules in project-method-contracts', () => {
    for (const mode of ['standalone', 'hosted'] as const) {
      for (const file of ['methodProtocol', 'methodRecipeProtocol', 'methodLearning', 'protocol']) {
        expect(manualChunkForPinnedSource(`/repo/src/lib/automation/generalImage/${file}.ts`, mode), `${file} in ${mode}`)
          .toBe('project-method-contracts');
      }
    }
  });

  it('keeps the engine out of boot and the install precache', () => {
    const boot = new Set<string>(EDITOR_BOOT_COLOCATION_SOURCE_PATHS);
    for (const path of METHOD_ENGINE_SOURCES) expect(boot.has(path), path).toBe(false);
    const manifest = buildPrecacheManifest(['assets/app-abc.js', 'project-method-lazy/project-method-engine-abc123.js']);
    expect(manifest).toContain('assets/app-abc.js');
    expect(manifest).not.toContain('project-method-engine');
  });
});
});

describe('chunk-policy.precacheTrim', () => {
// w-precachetrim (2026-12-11): the install precache was 2500.59 kB gzip against the ADR 0162 2500 kB ceiling once
// gzip became pako level 6 on every Node. Decided: evict, keep the ceiling. Each module below sat in an unpinned
// `assets/` chunk whose ONLY importer in the built manifest was one first-use chunk, so it was install-precached but
// unusable offline without that first-use chunk. Each is now pinned into the first-use chunk that reads it.



/** Moved module -> the only first-use chunk that read its old `assets/` chunk on main (manifest importers, 4a60fc8e8d). */
const PRECACHE_TRIM_PINS: Readonly<Record<string, string>> = Object.freeze({
  // assets/useCatalogueCheckDraft-*.js (3.27 kB gz), imported only by project-methods.
  'src/ui/projects/catalogue-flow/useCatalogueCheckDraft.ts': 'project-methods',
  'src/lib/automation/project/context/contextForgetStore.ts': 'project-methods',
  'src/lib/automation/project/context/contextPreselect.ts': 'project-methods',
  'src/lib/automation/project/context/contextPreselectSetting.ts': 'project-methods',
  'src/lib/automation/project/context/shadowNoteScore.ts': 'project-methods',
  // assets/folderConflictWriter-*.js (1.96 kB gz), imported only by batch-export-review.
  'src/lib/export/folderConflictWriter.ts': 'batch-export-review',
  'src/lib/library/batchExportNameTemplate.ts': 'batch-export-review',
  // assets/selectionRefinementPreview-*.js (1.47 kB gz), imported only by selection-refinement.
  'src/engine/gl/selectionRefinementPreview.ts': 'selection-refinement',
  // assets/creativeStudioCopy-*.js (0.39 kB gz), imported only by creative-studio-root.
  'src/ui/creativeStudio/creativeStudioCopy.ts': 'creative-studio-root',
});

describe('w-precachetrim placements', () => {
  it('pins each moved module into the first-use chunk that reads it, outside the install precache', () => {
    let classified = 0;
    for (const [path, chunk] of Object.entries(PRECACHE_TRIM_PINS)) {
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe(chunk);
      }
      const emitted = emittedChunkFileName(chunk).replace('[name]-[hash]', `${chunk}-AbCd1234`);
      expect(emitted.startsWith('assets/'), `${chunk} emits to ${emitted}`).toBe(false);
      // The pure manifest builder the build's standalonePrecachePaths calls: the chunk must be filtered out.
      const manifest = JSON.parse(buildPrecacheManifest([emitted])) as unknown;
      classified += 1;
      expect(JSON.stringify(manifest), `${emitted} must not be install-precached`).not.toContain(emitted);
    }
    expect(classified).toBe(Object.keys(PRECACHE_TRIM_PINS).length);
  });

  it('control: an unpinned `assets/` chunk is still install-precached by the same builder', () => {
    expect(buildPrecacheManifest(['assets/control-AbCd1234.js'])).toContain('assets/control-AbCd1234.js');
  });
});
});
