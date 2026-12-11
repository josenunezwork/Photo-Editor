// w-methodchunk (2026-12-11): the Method engine the image task reads statically left project-method-contracts for its
// own on-demand chunk, project-method-engine. w-bundlereds2 had moved it into contracts to clear the image task's
// closure ceiling, which took contracts' own size from about 110 kB to 193 kB (warn line 150 kB). The engine is still
// read statically by the image task and the Project Methods jobs layer, so its bytes stay in their closures; only the
// contracts chunk's own size drops. These checks keep the new name in the project-method family and out of boot.

import { describe, expect, it } from 'vitest';

import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import {
  EDITOR_BOOT_COLOCATION_SOURCE_PATHS,
  PROJECT_METHOD_ON_DEMAND_CHUNK_NAMES,
  isAgentRunOnDemandChunkName,
  projectMethodOnDemandChunkRoot,
} from './chunk-policy';
import { buildPrecacheManifest } from './sw-build';

const METHOD_ENGINE_SOURCES: readonly string[] = [
  'src/lib/automation/generalImage/catalogueSetSummary.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodEscalation.ts',
  'src/lib/automation/generalImage/methodInvocation.ts',
  'src/lib/automation/generalImage/methodLibrary.ts',
  'src/lib/automation/generalImage/methodLibrarySidecar.ts',
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodModelCopy.ts',
  'src/lib/automation/generalImage/methodQualification.ts',
  'src/lib/automation/generalImage/methodSampleProof.ts',
  'src/lib/automation/generalImage/methodUnavailable.ts',
  'src/lib/marketplace/brandMarks.ts',
  'src/lib/marketplace/cornerGraphic.ts',
  'src/lib/marketplace/outlineSpecks.ts',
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
