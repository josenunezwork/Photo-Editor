// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { syncArchiveTooLargeErrorText } from '@/lib/hosted/syncErrorCopy';
import { CLOUD_BACKUP_REMOVED_ELSEWHERE, SYNC_UNAVAILABLE_MESSAGE } from '@/lib/library/cloudBackupFailure';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSyncBackend } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

const controls = vi.hoisted(() => ({
  backend: null as ProjectSyncBackend | null,
  retry: vi.fn(),
  hosted: { enabled: true, grant: { leaseId: 'lease-1' }, userId: 'account-a' },
  state: {
    syncAuthorityAccountId: 'account-a' as string | null,
    syncAuthorityByProjectId: {} as Record<string, boolean | undefined>,
    syncAuthorityReady: false,
    syncAuthorityError: false,
    syncBusy: {} as Record<string, string | undefined>,
    updateProjectSyncMeta: vi.fn(),
  },
}));

vi.mock('@/ui/hosted/HostedAccessGate', () => ({ useHostedAccess: () => controls.hosted }));
vi.mock('@/state/libraryStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/state/libraryStore')>()),
  getProjectSyncBackend: () => controls.backend,
  getProjectSyncBootstrap: (accountId: string | null) => (
    accountId === controls.state.syncAuthorityAccountId ? { accountId, retry: controls.retry } : null
  ),
  useLibraryStore: (selector: (state: typeof controls.state) => unknown) => selector(controls.state),
}));

import {
  BrowserRefreshButton,
  CloudBackupSection,
  PlaceholderDownloadButton,
  RemoteProjectActions,
} from './SyncControls';
import { PROJECT_SOURCE_RECOVERY_COPY as RECOVERY_COPY } from './projectSourceRecoveryCopy';
import {
  CLOUD_BACKUP_CHECKING,
  CLOUD_BACKUP_CHECK_FAILED,
  CLOUD_BACKUP_CHECK_RETRY,
  CLOUD_BACKUP_LOCAL_ONLY,
  CLOUD_BACKUP_UNAVAILABLE,
  CLOUD_BACKUP_NOW,
  CLOUD_COPY_KEPT,
  CLOUD_DELETE_COPY,
  CLOUD_DELETE_PENDING,
  CLOUD_PROJECT_CONTENT_UNAVAILABLE,
  CLOUD_PROJECT_DELETE_FAILED,
  CLOUD_PROJECTS_REFRESH_FAILED,
  CLOUD_RETRY_BACKUP,
  CLOUD_RETRY_DELETE_COPY,
  cloudLinkedFilesNote,
  cloudTurnOffBody,
} from './syncCopy';

vi.stubGlobal('ResizeObserver', class {
  observe() {}
  unobserve() {}
  disconnect() {}
});

const project: LibraryProject = {
  id: 'project-1',
  name: 'Project',
  createdAt: 1,
  updatedAt: 2,
  documents: [],
  sync: { enabled: true, syncedAt: null, remoteRev: 1, lastError: null, replacedRemoteAt: null },
};

function renderControls(node: ReactNode) {
  return render(<TooltipProvider>{node}</TooltipProvider>);
}

function backend(overrides: Partial<ProjectSyncBackend> = {}): ProjectSyncBackend {
  return {
    canMutateCloud: true,
    refresh: vi.fn(async () => undefined),
    enableBackup: vi.fn(async () => undefined),
    disableBackup: vi.fn(async () => undefined),
    backupNow: vi.fn(async () => undefined),
    downloadRemoteProject: vi.fn(async () => undefined),
    downloadRemoteDocument: vi.fn(async () => undefined),
    recoverRemoteDocument: vi.fn(async () => ({ status: 'refused' as const })),
    deleteRemoteProject: vi.fn(async () => undefined),
    deleteLocalAndCloudProject: vi.fn(async () => undefined),
    invalidateForAuthChange: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', 'true');
  controls.backend = backend();
  controls.state.syncAuthorityAccountId = 'account-a';
  controls.state.syncAuthorityByProjectId = {};
  controls.state.syncAuthorityReady = false;
  controls.state.syncAuthorityError = false;
  controls.state.syncBusy = {};
  controls.retry.mockClear();
});

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('Cloud backup authority controls', () => {
  it('omits hosted controls from a standalone build even with an enabled test context', () => {
    vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', 'false');
    const view = renderControls(<><BrowserRefreshButton /><CloudBackupSection onDialogOpenChange={() => undefined} project={project} /></>);
    expect(view.container.textContent).toBe('');
    expect(view.container.querySelector('button')).toBeNull();
  });

  it('shows a checking state and exposes no cloud mutation while authority is unknown', () => {
    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={project} />);

    expect(screen.getAllByText(CLOUD_BACKUP_CHECKING).length).toBeGreaterThan(0);
    expect(screen.getByRole('status', { name: CLOUD_BACKUP_CHECKING })).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(controls.backend?.enableBackup).not.toHaveBeenCalled();
  });

  it('settles initialization failure and retries without exposing a cloud mutation', () => {
    controls.state.syncAuthorityError = true;
    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={project} />);

    expect(screen.getAllByText(CLOUD_BACKUP_CHECK_FAILED).length).toBeGreaterThan(0);
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: CLOUD_BACKUP_CHECK_RETRY }));
    expect(controls.retry).toHaveBeenCalledTimes(1);
    expect(controls.backend?.enableBackup).not.toHaveBeenCalled();
  });

  it('keeps local Disable available for known enabled authority without v2 mutation capability', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: true };
    controls.backend = backend({ canMutateCloud: false });
    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={project} />);

    const toggle = screen.getByRole('switch', { name: 'Back up this project to your account' });
    expect(toggle.tagName).toBe('BUTTON');
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
  });

  it('renders the exact oversized archive cause as visible assistive status text', () => {
    const detail = syncArchiveTooLargeErrorText(
      'Named document.psd',
      60 * 1024 * 1024,
      50 * 1024 * 1024,
    );
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: true };
    const oversized = {
      ...project,
      sync: { ...project.sync!, lastError: detail },
    };

    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={oversized} />);

    const error = screen.getByText((text) => text.includes(detail));
    expect(error.getAttribute('role')).toBe('status');
    expect(error.textContent).toContain(detail);
    expect(error.className).not.toContain('sr-only');
    expect(
      document.querySelector('[data-sync-state="error"]')?.getAttribute('title'),
    ).toContain(detail);
  });

  it('uses Title Case backup buttons, plain linked-file wording and a one-sentence turn-off dialog', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: true };
    const linked = {
      ...project,
      documents: [{ source: { kind: 'handle' } }, { source: { kind: 'folder' } }] as unknown as LibraryProject['documents'],
    };
    const view = renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={linked} />);
    expect(screen.getByRole('button', { name: 'Back Up Now' })).toBeTruthy();
    expect(CLOUD_BACKUP_NOW).toBe('Back Up Now');
    const note = view.container.querySelector('[data-cloud-handle-note]')?.textContent;
    expect(note).toBe(cloudLinkedFilesNote(2));
    expect(note).toBe('2 photos are linked files on this device and aren’t backed up. Save them in the project to include them.');
    expect(note).not.toMatch(/snapshot/i);
    expect(cloudLinkedFilesNote(1)).toMatch(/^1 photo is a linked file/);

    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByText(cloudTurnOffBody('Project'))).toBeTruthy();
    expect(cloudTurnOffBody('Project')).toBe('Keep the cloud copy of “Project”, or delete it? Your project stays on this device either way.');

    view.unmount();
    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={{ ...project, sync: { ...project.sync!, lastError: 'boom' } }} />);
    expect(screen.getByRole('button', { name: CLOUD_RETRY_BACKUP }).textContent).toBe(CLOUD_RETRY_BACKUP);
  });

  it('says why a project cannot be backed up where it would invite to turn the backup on', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: false };
    controls.backend = backend({ backupRefusal: (asked) => `Not possible for ${asked.id}.` });
    const off = { ...project, sync: { ...project.sync!, enabled: false } };

    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={off} />);

    expect(screen.getByText('Not possible for project-1.')).toBeTruthy();
    expect(screen.queryByText(CLOUD_BACKUP_LOCAL_ONLY)).toBeNull();
  });

  it('keeps a refusal visible when offline and matches the card badge title', () => {
    const onlineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      controls.state.syncAuthorityReady = true;
      controls.state.syncAuthorityByProjectId = { [project.id]: true };
      const detail = syncArchiveTooLargeErrorText('Named document.psd', 60 * 1024 * 1024, 50 * 1024 * 1024);
      const view = renderControls(<CloudBackupSection
        onDialogOpenChange={() => undefined}
        project={{ ...project, sync: { ...project.sync!, lastError: detail } }}
      />);
      const box = view.container.querySelector('[data-cloud-backup-error]')?.textContent ?? '';
      const badgeTitle = view.container.querySelector('[data-sync-state="error"]')?.getAttribute('title') ?? '';
      expect(box).toContain(detail);
      expect(box).not.toContain('no connection');
      expect(badgeTitle).toBe(box);

      view.unmount();
      const offlineView = renderControls(<CloudBackupSection
        onDialogOpenChange={() => undefined}
        project={{ ...project, sync: { ...project.sync!, lastError: SYNC_UNAVAILABLE_MESSAGE } }}
      />);
      const offlineBox = offlineView.container.querySelector('[data-cloud-backup-error]')?.textContent ?? '';
      const offlineTitle = offlineView.container.querySelector('[data-sync-state="error"]')?.getAttribute('title') ?? '';
      expect(offlineBox).toContain(': no connection.');
      expect(offlineTitle).toBe(offlineBox);
    } finally {
      onlineSpy.mockRestore();
    }
  });

  it('shows the deleted-on-another-device notice only for the account whose copy was removed', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: false };
    const removed = {
      ...project,
      sync: { ...project.sync!, enabled: false, lastError: CLOUD_BACKUP_REMOVED_ELSEWHERE },
    };

    const view = renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={removed} />);
    expect(screen.getByText(/deleted on another device/)).toBeTruthy();

    view.unmount();
    controls.hosted = { enabled: true, grant: { leaseId: 'lease-2' }, userId: 'account-b' };
    controls.state.syncAuthorityAccountId = 'account-b';
    controls.state.syncAuthorityByProjectId = {};
    try {
      renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={removed} />);
      expect(screen.queryByText(/deleted on another device/)).toBeNull();
      expect(screen.getByText(CLOUD_BACKUP_LOCAL_ONLY)).toBeTruthy();
    } finally {
      controls.hosted = { enabled: true, grant: { leaseId: 'lease-1' }, userId: 'account-a' };
    }
  });

  it('manages a retained copy only for the exact current-account disabled authority', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: false };
    const disableBackup = vi.fn(async () => undefined);
    controls.backend = backend({ disableBackup });
    const retained = {
      ...project,
      sync: { ...project.sync!, enabled: false, remoteCopyState: 'retained' as const },
    };

    const rendered = renderControls(
      <CloudBackupSection onDialogOpenChange={() => undefined} project={retained} />,
    );

    expect(screen.getByText(CLOUD_COPY_KEPT)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: CLOUD_DELETE_COPY }));
    expect(disableBackup).toHaveBeenCalledWith(project.id, { deleteRemote: true });

    rendered.unmount();
    controls.state.syncAuthorityAccountId = 'account-b';
    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={retained} />);
    expect(screen.queryByText(CLOUD_COPY_KEPT)).toBeNull();
    expect(screen.queryByRole('button', { name: CLOUD_DELETE_COPY })).toBeNull();
  });

  it('explains why Delete cloud copy is unavailable instead of silently disabling it', async () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: false };
    const disableBackup = vi.fn(async () => undefined);
    controls.backend = backend({ canMutateCloud: false, disableBackup });
    const retained = {
      ...project,
      sync: { ...project.sync!, enabled: false, remoteCopyState: 'retained' as const },
    };

    renderControls(<CloudBackupSection onDialogOpenChange={() => undefined} project={retained} />);

    const del = screen.getByRole('button', { name: CLOUD_DELETE_COPY });
    expect(del.getAttribute('aria-disabled')).toBe('true');
    expect((del as HTMLButtonElement).disabled).toBeFalsy();
    expect(del.getAttribute('data-cloud-delete-retry')).toBe('true');
    fireEvent.click(del);
    expect(disableBackup).not.toHaveBeenCalled();
    fireEvent.focus(del);
    expect((await screen.findAllByText(CLOUD_BACKUP_UNAVAILABLE)).length).toBeGreaterThan(0);
  });

  it('offers retry for an account-bound legacy deletion failure and lets typed absent win', () => {
    controls.state.syncAuthorityReady = true;
    controls.state.syncAuthorityByProjectId = { [project.id]: false };
    const disableBackup = vi.fn(async () => undefined);
    controls.backend = backend({ disableBackup });
    const legacy = {
      ...project,
      sync: {
        ...project.sync!,
        enabled: false,
        lastError: 'Cloud copy deletion failed: offline',
      },
    };

    const rendered = renderControls(
      <CloudBackupSection onDialogOpenChange={() => undefined} project={legacy} />,
    );

    expect(screen.getByText(CLOUD_DELETE_PENDING)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: CLOUD_RETRY_DELETE_COPY }));
    expect(disableBackup).toHaveBeenCalledWith(project.id, { deleteRemote: true });

    rendered.unmount();
    renderControls(
      <CloudBackupSection
        onDialogOpenChange={() => undefined}
        project={{
          ...legacy,
          sync: { ...legacy.sync, remoteCopyState: 'absent' },
        }}
      />,
    );
    expect(screen.queryByRole('button', { name: CLOUD_RETRY_DELETE_COPY })).toBeNull();
  });

  it('keeps refresh failures visible for explicit retry', async () => {
    controls.backend = backend({
      refresh: vi.fn(async () => { throw new Error('offline'); }),
    });
    renderControls(<BrowserRefreshButton />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh cloud projects' }));

    await waitFor(() => expect(screen.getByText(CLOUD_PROJECTS_REFRESH_FAILED)).toBeTruthy());
    expect(screen.getByText(CLOUD_PROJECTS_REFRESH_FAILED).className).not.toContain('sr-only');
  });

  it('launches an explicit recovery review without starting a cloud transfer', () => {
    const onRecover = vi.fn();
    renderControls(<PlaceholderDownloadButton documentId="doc-1" projectId={project.id} title="Photo"
      source={{ kind: 'placeholder', reason: 'remote-pending' }} busy={false} onRecover={onRecover} />);
    const opener = screen.getByRole('button', { name: RECOVERY_COPY.launchOne('Photo') });

    fireEvent.click(opener);

    expect(onRecover).toHaveBeenCalledExactlyOnceWith(opener, 'doc-1');
    expect(controls.backend?.downloadRemoteDocument).not.toHaveBeenCalled();
    expect(controls.backend?.recoverRemoteDocument).not.toHaveBeenCalled();
  });

  it('explains another-device handles without offering recovery', () => {
    const onRecover = vi.fn();
    renderControls(<PlaceholderDownloadButton documentId="doc-1" projectId={project.id} title="Photo"
      source={{ kind: 'placeholder', reason: 'remote-handle' }} busy={false} onRecover={onRecover} />);

    expect(screen.getByText(RECOVERY_COPY.remoteHandle)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(onRecover).not.toHaveBeenCalled();
    expect(controls.backend?.recoverRemoteDocument).not.toHaveBeenCalled();
  });

  it.each(['backend', 'project', 'review'] as const)('refuses recovery launch while %s is unavailable or busy', (reason) => {
    if (reason === 'backend') controls.backend = null;
    if (reason === 'project') controls.state.syncBusy[project.id] = 'Downloading';
    const onRecover = vi.fn();
    renderControls(<PlaceholderDownloadButton documentId="doc-1" projectId={project.id} title="Photo"
      source={{ kind: 'placeholder', reason: 'remote-pending' }} busy={reason === 'review'} onRecover={onRecover} />);

    const launch = screen.getByRole('button', { name: RECOVERY_COPY.launchOne('Photo') });
    expect(launch.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(launch);
    expect(onRecover).not.toHaveBeenCalled();
  });

  it('offers only explicit Delete for unreadable cloud content and keeps failures retryable', async () => {
    const deleteRemoteProject = vi.fn(async () => { throw new Error('offline'); });
    controls.backend = backend({ deleteRemoteProject });
    renderControls(<RemoteProjectActions
      onDialogOpenChange={() => undefined}
      remote={{
        status: 'unreadable',
        id: 'legacy-bad',
        name: 'Historical project',
        notes: '',
        colorTag: null,
        updatedAt: 42,
        reason: 'unreadable-documents',
      }}
    />);

    expect(screen.queryByRole('button', { name: 'Download Historical project from cloud' })).toBeNull();
    expect(screen.getByText(CLOUD_PROJECT_CONTENT_UNAVAILABLE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Historical project from cloud' }));
    const confirmation = screen.getByRole('alertdialog', { name: 'Delete From Cloud?' });
    const confirm = within(confirmation).getByRole('button', { name: 'Delete from Cloud' });

    fireEvent.click(confirm);
    await waitFor(() => {
      expect(within(confirmation).getByRole('alert').textContent).toBe(CLOUD_PROJECT_DELETE_FAILED);
    });
    expect(screen.getByRole('alertdialog', { name: 'Delete From Cloud?' })).toBe(confirmation);

    fireEvent.click(confirm);
    await waitFor(() => {
      expect(deleteRemoteProject).toHaveBeenCalledTimes(2);
      expect(within(confirmation).getByRole('alert').textContent).toBe(CLOUD_PROJECT_DELETE_FAILED);
    });

    fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog', { name: 'Delete From Cloud?' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Historical project from cloud' }));
    expect(within(screen.getByRole('alertdialog', { name: 'Delete From Cloud?' })).queryByRole('alert')).toBeNull();
    expect(deleteRemoteProject).toHaveBeenCalledTimes(2);
  });
});
