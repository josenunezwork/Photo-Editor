import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';

// u-precachetrim (2026-12-13). Install precache was 2511.89 kB gzip against the 2500 kB ceiling. These modules were
// precached although no offline path needs them; each pin moves them under a first-use root.
const PINS: Readonly<Record<string, readonly [chunk: string, emitted: string]>> = {
  // Reached only through the jobs database's `garbageCollect()` import(), which already swallows a failed load.
  'src/lib/automation/procedure/agentProcedureV2.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/procedure/agentProcedureV3.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/types.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/ranking.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/database.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  'src/lib/automation/project/memory/maintenance.ts': ['automation-memory-maintenance', 'project-automation-lazy/[name]-[hash].js'],
  // Precached only through the cleanup above; its other importers all load the leaf agent-review chunk.
  'src/lib/automation/agent/layer/agentLayerStack.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/layer/agentLayerMask.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/selection/agentSelection.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/capability/agentCapabilityCatalog.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  'src/lib/automation/agent/agentProtocolJson.ts': ['agent-review', 'agent-review-lazy/[name]-[hash].js'],
  // The automation bridge's and Pro panel's project management, reached only through import().
  'src/ui/automation/shared/automationProjectManagement.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectExportNames.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectOriginal.ts': ['automation-project-management', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/shared/automationProjectManagementCopy.ts': ['automation-project-management-copy', 'project-automation-lazy/[name]-[hash].js'],
  // Precache orphans: only first-use chunks (Ask, the Jobs dialog, Project Automation, Cull) import these.
  'src/ui/automation/jobs/AutomationJobLiveRegion.tsx': ['automation-job-live-region', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/automation/jobs/automationJobNarration.ts': ['automation-job-live-region', 'project-automation-lazy/[name]-[hash].js'],
  'src/ui/hooks/useScrollViewportPan.ts': ['review-viewport', 'cull-lazy/[name]-[hash].js'],
  'src/ui/primitives/modalFocusTrap.ts': ['review-viewport', 'cull-lazy/[name]-[hash].js'],
  'src/lib/selection/groundedContactShadow.ts': ['set-photo-math', 'marketplace-batch-lazy/[name]-[hash].js'],
  'src/state/projectPhotoKeepHistory.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/ui/hooks/useRealUnmount.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/ui/dialogs/accounts/sandboxCopy.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/lib/platform/desktopDragOut.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  'src/lib/security/imageWorkerOrigin.ts': ['agent-leaf', 'agent-lazy/[name]-[hash].js'],
  // A precache orphan only the provenance inspector imports.
  'src/ui/canvas/overlay/pixelProvenanceCopy.ts': ['pixel-provenance-inspector', 'provenance-lazy/[name]-[hash].js'],
};

describe('u-precachetrim pins', () => {
  for (const [path, [chunk, emitted]] of Object.entries(PINS)) {
    it(`moves ${path} out of install precache into ${emitted.split('/')[0]}`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe(chunk);
      expect(emittedChunkFileName(chunk)).toBe(emitted);
      expect(emittedChunkFileName(chunk).startsWith('assets/')).toBe(false);
    });
  }
});
