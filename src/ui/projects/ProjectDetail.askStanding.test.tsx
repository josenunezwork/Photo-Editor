// @vitest-environment jsdom
import { waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { askProjectStanding } from './askProjectStanding';
import { askProjectRestState } from '@/ui/automation/agentRun/creative/partner/askProjectRestState';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// The project page tells project Ask where the project stands: the band's own inputs and the band's own steps.
const mocks = vi.hoisted(() => ({ mounts: 0 }));

vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', () => {
  const Stub = ({ onAvailability }: { onAvailability: (available: boolean) => void }) => {
    useEffect(() => { mocks.mounts += 1; onAvailability(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <section data-look-stub="true"><button type="button">Fill More</button></section>;
  };
  return { CatalogueLookProposal: Stub, default: Stub };
});
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));
vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));
vi.mock('@/lib/library/projectPhotoPrepScheduler', () => ({ startProjectIdlePrep: () => ({ setBlocked: () => undefined, stop: () => undefined }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));

installProjectDetailHarness();

beforeAll(() => {
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => { mocks.mounts = 0; });

/** The page suggests a look only on a project with three photos or more. */
const threePhotos = () => project('project-1', ['ref-1', 'ref-2', 'ref-3'].map(id => ({ ...versionedDocument(), id, title: id })));

describe('Project page: where the project stands, for project Ask', () => {
  it('publishes its band while it is on screen and withdraws it when it leaves', async () => {
    expect(askProjectStanding('project-1')).toBeNull();
    const view = renderDetail(threePhotos());
    await waitFor(() => expect(document.querySelector('[data-look-stub]')).not.toBeNull());
    await waitFor(() => expect(askProjectStanding('project-1')?.band?.proposal).toBe('showing'));
    const standing = askProjectStanding('project-1')!;
    expect(standing.band?.photoCount).toBe(3);
    // Ask's line is derived from the inputs the band was drawn from.
    expect(askProjectRestState({ band: standing.band! }).bandStage.stage).toBe('no-look');
    for (const step of ['onShowProposal', 'onKeepReady', 'onShowHeld', 'onChangeLook', 'onExport', 'onExportChanged', 'onOpenWaiting'] as const) {
      expect(typeof standing.actions[step]).toBe('function');
    }
    view.unmount();
    expect(askProjectStanding('project-1')).toBeNull();
  });
});
