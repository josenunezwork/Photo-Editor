import { expect, test, type Page, type Route } from '@playwright/test';

import { dropImagePngsOnto, expectProjectHub, libraryApi } from './helpers';

// IMP7-15 — the hosted Cloud-backup e2e coverage.
//
// FILE NAME: this spec must run under the `chromium-hosted` Playwright project
// (port 4187, `VITE_HOSTED_ACCESS_ENABLED=true`), the ONLY env where the
// Supabase client is constructed and the ProjectSyncController mounts. The
// config routes projects purely by a `testMatch` regex on the file path; the
// hosted project matches `/(?:hosted-access|hosted-projects-sync)\.spec\.ts/`
// (see playwright.config.ts, extended by this task) while the desktop
// (`editor-canary|home-library|ux-intuitiveness`) and narrow (`responsive-canary`)
// projects never match `hosted-projects-sync.spec.ts`, so this file inherits the
// hosted baseURL + seeded env WITHOUT editing the shared web-server config.
//
// The Supabase transport is route-mocked exactly like hosted-access.spec.ts: the
// real supabase-js client (built from the seeded VITE_SUPABASE_URL) issues live
// fetches to `${SUPABASE_ORIGIN}/rest/v1/projects*`, the closed v2 RPC surface,
// and `${SUPABASE_ORIGIN}/storage/v1/object/project-files/**`, which Playwright
// intercepts. That exercises the genuine engine → projectSync → supabase-js path
// (not a stub), so the privacy contract asserted below is the real outbound body.

const SUPABASE_ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const AUTH_STORAGE_KEY = 'sb-abcdefghijklmnopqrst-auth-token';
const USER_ID = '3a36bfb8-3d92-46ad-a88e-1e48fbf052ca';

// IMP8 PM-first shell: the retired `#projects-browser` overlay is replaced by the
// Projects section of the Project Hub. `editor.window.project-hub` maps to
// `openProjectHub()` → `setHubOpen(true)` and is idempotent, so running it while
// already on the hub keeps it open without disturbing the sticky section.
const PROJECT_HUB_COMMAND = 'editor.window.project-hub';

// --- Session seeding (verbatim from hosted-access.spec.ts) -------------------

function base64Url(value: Readonly<Record<string, unknown>>): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function testAccessToken(): string {
  return [
    base64Url({ alg: 'HS256', typ: 'JWT' }),
    base64Url({
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1_000) + 3_600,
      role: 'authenticated',
      sub: USER_ID,
    }),
    'hosted-browser-test-signature',
  ].join('.');
}

async function seedHostedSession(page: Page): Promise<void> {
  const now = new Date().toISOString();
  await page.addInitScript(({ key, session }) => {
    window.localStorage.clear();
    window.localStorage.setItem(key, JSON.stringify(session));
  }, {
    key: AUTH_STORAGE_KEY,
    session: {
      access_token: testAccessToken(),
      expires_at: Math.floor(Date.now() / 1_000) + 3_600,
      expires_in: 3_600,
      refresh_token: 'hosted-browser-refresh-token',
      token_type: 'bearer',
      user: {
        app_metadata: { provider: 'email', providers: ['email'] },
        aud: 'authenticated',
        confirmed_at: now,
        created_at: now,
        email: 'hosted.browser@example.com',
        email_confirmed_at: now,
        id: USER_ID,
        identities: [],
        is_anonymous: false,
        role: 'authenticated',
        updated_at: now,
        user_metadata: {},
      },
    },
  });
}

function accessGrant(expiresInMs = 90_000) {
  return {
    access: 'free',
    activeFreeSeats: 1,
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
    freeSeatLimit: 10,
    granted: true,
    heartbeatIntervalSeconds: 30,
    leaseId: 'dc9fc771-20b1-4a73-a84f-25747867f59a',
    requestId: 'hosted-e2e-request',
  } as const;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status,
  });
}

// --- Supabase transport mocks (read-only projects + v2 RPCs + Storage) -------

const ACTIVE_GENERATION = '44444444-4444-4444-8444-444444444444';
const DELETED_GENERATION = '66666666-6666-4666-8666-666666666666';

const PROJECT_BACKUP_PROTOCOL_V2 = {
  protocolVersion: 2,
  legacyMutationsDenied: true,
  maxManifestItems: 64,
  maxObjectBytes: 50 * 1024 * 1024,
  prepareTtlSeconds: 900,
  idempotencyRetentionSeconds: 2_592_000,
} as const;

/** One raw `public.projects` row in the PostgREST snake_case shape. */
interface RemoteProjectColumns {
  id: string;
  name: string;
  notes: string;
  color_tag: string | null;
  documents: unknown;
  created_at_ms: number;
  updated_at_ms: number;
  rev: number;
  backup_generation: string;
}

interface RpcCall {
  readonly name: string;
  readonly body: Record<string, unknown>;
}

interface ProjectFence {
  readonly generation: string;
  readonly rev: number;
  readonly exists: boolean;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === [...expected].sort()[index]);
}

function sameFence(value: unknown, expected: ProjectFence): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const fence = value as Record<string, unknown>;
  return hasExactKeys(fence, ['exists', 'generation', 'rev'])
    && fence.generation === expected.generation
    && fence.rev === expected.rev
    && fence.exists === expected.exists;
}

interface SyncMocks {
  /** Captured begin requests, newest last. */
  readonly beginRequests: Record<string, unknown>[];
  /** Captured commit RPC envelopes, newest last. */
  readonly commitCalls: RpcCall[];
  /** Captured delete requests, newest last. */
  readonly deleteRequests: Record<string, unknown>[];
  /** Any forbidden direct table mutation attempted by the browser. */
  readonly directProjectMutations: string[];
  /** Operation ids whose cleanup inventory was retired. */
  readonly cleanupCompletions: string[];
  /** Ordered observable mutation stages. */
  readonly mutationEvents: string[];
  /** Captured Storage uploads (path + byte length). */
  readonly storageUploads: { path: string; bytes: number }[];
  /** Server-admitted immutable uploads returned by begin. */
  readonly preparedUploads: Record<string, unknown>[];
  /** Captured Storage cleanup removals. */
  readonly storageRemovals: string[];
  /** Replaces the scripted GET list rows. */
  setListRows(rows: RemoteProjectColumns[]): void;
  /** Advances the server fence without changing the client's next read row. */
  setServerFence(projectId: string, fence: ProjectFence): void;
  /** Commits the next write but drops its response as an ambiguous 500. */
  loseNextCommitResponse(): void;
}

/**
 * Installs a stateful transport double around the real supabase-js browser
 * client. Reads remain on the owner-scoped projects table. Every mutation goes
 * through the exact v2 RPC surface; a direct table write is recorded and
 * rejected so this test cannot accidentally pass through the retired protocol.
 */
async function installSyncMocks(page: Page): Promise<SyncMocks> {
  const beginRequests: Record<string, unknown>[] = [];
  const commitCalls: RpcCall[] = [];
  const deleteRequests: Record<string, unknown>[] = [];
  const directProjectMutations: string[] = [];
  const cleanupCompletions: string[] = [];
  const mutationEvents: string[] = [];
  const storageUploads: { path: string; bytes: number }[] = [];
  const preparedUploads: Record<string, unknown>[] = [];
  const storageRemovals: string[] = [];
  let listRows: RemoteProjectColumns[] = [];
  let loseCommitResponse = false;
  const preparedTargets = new Map<string, { generation: string; rev: number }>();
  const committedWrites = new Map<string, Record<string, unknown>>();
  const beginByOperation = new Map<string, Record<string, unknown>>();
  const serverFences = new Map<string, ProjectFence>();
  const pendingCleanup = new Map<string, readonly string[]>();
  const preparedByOperation = new Map<string, readonly Record<string, unknown>[]>();

  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/**`, async (route) => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split('/').pop() ?? '';
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;

    if (name === 'get_project_backup_protocol_v2') {
      await fulfillJson(route, PROJECT_BACKUP_PROTOCOL_V2);
      return;
    }
    if (name === 'list_project_backup_cleanup_v2') {
      if (!hasExactKeys(body, ['limit'])) {
        await fulfillJson(route, { message: 'invalid cleanup list envelope' }, 422);
        return;
      }
      await fulfillJson(route, []);
      return;
    }
    if (name === 'begin_project_backup_write_v2') {
      if (!hasExactKeys(body, ['request']) || typeof body.request !== 'object' || body.request === null) {
        await fulfillJson(route, { message: 'invalid begin envelope' }, 422);
        return;
      }
      const begin = body.request as Record<string, unknown>;
      if (!hasExactKeys(begin, [
        'expected', 'explicitCreate', 'manifest', 'operationId', 'projectId', 'version',
      ])) {
        await fulfillJson(route, { message: 'invalid begin request' }, 422);
        return;
      }
      beginRequests.push(begin);
      const operationId = String(begin.operationId);
      const priorBegin = beginByOperation.get(operationId);
      if (priorBegin && JSON.stringify(priorBegin) !== JSON.stringify(begin)) {
        await fulfillJson(route, { outcome: 'operation_mismatch', operationId });
        return;
      }
      beginByOperation.set(operationId, structuredClone(begin));
      const committed = committedWrites.get(operationId);
      if (committed) {
        await fulfillJson(route, committed);
        return;
      }
      const projectId = String(begin.projectId);
      const target = serverFences.get(projectId) ?? {
        generation: ACTIVE_GENERATION,
        rev: 0,
        exists: false,
      };
      const admissible = begin.explicitCreate === true
        ? begin.expected === null && target.exists === false
        : begin.explicitCreate === false && target.exists === true && sameFence(begin.expected, target);
      if (!admissible) {
        await fulfillJson(route, {
          outcome: 'conflict', operationId, current: target, cleanupPaths: [],
        });
        return;
      }
      preparedTargets.set(operationId, { generation: target.generation, rev: target.rev });
      const manifest = Array.isArray(begin.manifest)
        ? begin.manifest as Record<string, unknown>[]
        : [];
      const uploads = manifest.map((item) => ({
        documentId: item.documentId,
        path: `${USER_ID}/v2/${projectId}/${target.generation}/${operationId}/${String(item.documentId)}/${String(item.sha256)}.gimpshop`,
        sha256: item.sha256,
        byteLength: item.byteLength,
      }));
      preparedByOperation.set(operationId, uploads);
      preparedUploads.push(...uploads);
      await fulfillJson(route, {
        outcome: 'ready',
        operationId,
        target,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        uploads,
      });
      return;
    }
    if (name === 'commit_project_backup_write_v2') {
      if (!hasExactKeys(body, ['metadata', 'operation_id'])
        || typeof body.metadata !== 'object' || body.metadata === null) {
        await fulfillJson(route, { message: 'invalid commit envelope' }, 422);
        return;
      }
      commitCalls.push({ name, body });
      const operationId = String(body.operation_id);
      const target = preparedTargets.get(operationId);
      const metadata = body.metadata as Record<string, unknown>;
      if (!target || !hasExactKeys(metadata, [
        'colorTag', 'createdAtMs', 'documents', 'id', 'name', 'notes', 'updatedAtMs',
      ])) {
        await fulfillJson(route, { message: 'unknown prepared write' }, 409);
        return;
      }
      const documents = Array.isArray(metadata.documents)
        ? metadata.documents as Record<string, unknown>[]
        : [];
      const admitted = preparedByOperation.get(operationId) ?? [];
      const everyPreparedUploadIsReferenced = admitted.every((item) => documents.some((document) => {
        const archive = typeof document.archive === 'object' && document.archive !== null
          ? document.archive as Record<string, unknown>
          : null;
        return document.id === item.documentId && archive?.version === 'v2'
          && archive.path === item.path && archive.sha256 === item.sha256
          && archive.byteLength === item.byteLength;
      }));
      if (!everyPreparedUploadIsReferenced) {
        await fulfillJson(route, { message: 'manifest reference mismatch' }, 422);
        return;
      }
      const row: RemoteProjectColumns = {
        id: String(metadata.id),
        name: String(metadata.name),
        notes: String(metadata.notes),
        color_tag: metadata.colorTag === null ? null : String(metadata.colorTag),
        documents: metadata.documents,
        created_at_ms: Number(metadata.createdAtMs),
        updated_at_ms: Number(metadata.updatedAtMs),
        rev: target.rev + 1,
        backup_generation: target.generation,
      };
      listRows = [...listRows.filter((candidate) => candidate.id !== row.id), row];
      serverFences.set(row.id, { generation: row.backup_generation, rev: row.rev, exists: true });
      const committed = {
        outcome: 'committed',
        operationId,
        generation: target.generation,
        rev: row.rev,
        exists: true,
      };
      committedWrites.set(operationId, committed);
      if (loseCommitResponse) {
        loseCommitResponse = false;
        await fulfillJson(route, { message: 'committed response was lost' }, 500);
        return;
      }
      await fulfillJson(route, committed);
      return;
    }
    if (name === 'abandon_project_backup_write_v2') {
      await fulfillJson(route, {
        outcome: 'abandoned',
        operationId: String(body.operation_id),
        cleanupPaths: [],
      });
      return;
    }
    if (name === 'delete_project_backup_v2') {
      if (!hasExactKeys(body, ['request']) || typeof body.request !== 'object' || body.request === null) {
        await fulfillJson(route, { message: 'invalid delete envelope' }, 422);
        return;
      }
      const deletion = body.request as Record<string, unknown>;
      if (!hasExactKeys(deletion, ['expected', 'operationId', 'projectId', 'version'])
        || typeof deletion.expected !== 'object' || deletion.expected === null
        || !hasExactKeys(deletion.expected as Record<string, unknown>, ['exists', 'generation', 'rev'])) {
        await fulfillJson(route, { message: 'invalid delete request' }, 422);
        return;
      }
      deleteRequests.push(deletion);
      const operationId = String(deletion.operationId);
      const projectId = String(deletion.projectId);
      const current = serverFences.get(projectId) ?? {
        generation: ACTIVE_GENERATION, rev: 0, exists: false,
      };
      if (!sameFence(deletion.expected, current)) {
        pendingCleanup.set(operationId, []);
        await fulfillJson(route, {
          outcome: 'conflict', operationId, current, cleanupPaths: [],
        });
        return;
      }
      const deleted = listRows.find((row) => row.id === projectId);
      const cleanupPaths = Array.isArray(deleted?.documents)
        ? deleted.documents.flatMap((document) => {
            if (typeof document !== 'object' || document === null) return [];
            const value = document as Record<string, unknown>;
            return value.kind === 'snapshot' && value.archived === true && typeof value.id === 'string'
              ? [`${USER_ID}/${projectId}/${value.id}`]
              : [];
          })
        : [];
      listRows = listRows.filter((row) => row.id !== projectId);
      const deletedFence = {
        generation: DELETED_GENERATION,
        rev: current.rev + 1,
        exists: false,
      } as const;
      serverFences.set(projectId, deletedFence);
      pendingCleanup.set(operationId, cleanupPaths);
      await fulfillJson(route, {
        outcome: 'deleted',
        operationId,
        ...deletedFence,
        cleanupPaths,
      });
      return;
    }
    if (name === 'complete_project_backup_cleanup_v2') {
      if (!hasExactKeys(body, ['operation_id'])) {
        await fulfillJson(route, { message: 'invalid cleanup completion envelope' }, 422);
        return;
      }
      const operationId = String(body.operation_id);
      cleanupCompletions.push(operationId);
      mutationEvents.push(`complete:${operationId}`);
      const paths = pendingCleanup.get(operationId) ?? [];
      const cleaned = paths.every((path) => storageRemovals.includes(path));
      await fulfillJson(route, { outcome: cleaned ? 'cleaned' : 'pending', operationId });
      return;
    }

    await fulfillJson(route, { message: `unexpected sync RPC: ${name}` }, 500);
  });

  await page.route(`${SUPABASE_ORIGIN}/rest/v1/projects*`, async (route) => {
    const request = route.request();
    const method = request.method();

    if (method === 'GET') {
      // `.select().eq('id', …)` (fetchRemote) filters; a bare `.select()`
      // (listRemote) returns everything. PostgREST always answers with an array.
      const idFilter = new URL(request.url()).searchParams.get('id');
      const rows = idFilter?.startsWith('eq.')
        ? listRows.filter((row) => row.id === idFilter.slice(3))
        : listRows;
      await fulfillJson(route, rows);
      return;
    }

    directProjectMutations.push(method);
    await fulfillJson(route, { message: 'direct project mutation is revoked' }, 405);
  });

  await page.route(/https:\/\/abcdefghijklmnopqrst\.supabase\.co\/storage\/v1\/object\/project-files(?:\/.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST') {
      const buffer = request.postDataBuffer();
      storageUploads.push({ bytes: buffer ? buffer.byteLength : 0, path });
      await fulfillJson(route, { Key: path });
      return;
    }
    if (request.method() === 'DELETE') {
      const body = request.postDataJSON() as { prefixes?: unknown };
      if (Array.isArray(body.prefixes)) {
        const paths = body.prefixes.filter((value): value is string => typeof value === 'string');
        storageRemovals.push(...paths);
        mutationEvents.push(...paths.map((value) => `remove:${value}`));
      }
      await fulfillJson(route, { message: 'Successfully deleted' });
      return;
    }
    await fulfillJson(route, { Key: path });
  });

  return {
    beginRequests,
    cleanupCompletions,
    commitCalls,
    deleteRequests,
    directProjectMutations,
    mutationEvents,
    preparedUploads,
    setListRows: (rows) => {
      listRows = rows;
      for (const row of rows) {
        serverFences.set(row.id, {
          generation: row.backup_generation, rev: row.rev, exists: true,
        });
      }
    },
    setServerFence: (projectId, fence) => {
      serverFences.set(projectId, fence);
    },
    loseNextCommitResponse: () => {
      loseCommitResponse = true;
    },
    storageRemovals,
    storageUploads,
  };
}

/**
 * Boots the hosted editor with a granted seat and the Supabase transport mocked.
 * Mirrors the hosted-access.spec.ts claim/release recipe; always grants so the
 * editor mounts and the ProjectSyncController wires the sync backend.
 */
async function bootHostedEditor(
  page: Page,
  opts: { listRows?: RemoteProjectColumns[] } = {},
): Promise<SyncMocks> {
  await seedHostedSession(page);
  await page.route(`${SUPABASE_ORIGIN}/functions/v1/access-session`, async (route) => {
    const request = route.request().postDataJSON() as { action?: unknown };
    if (request.action === 'claim') {
      await fulfillJson(route, accessGrant());
      return;
    }
    await fulfillJson(route, { released: true, requestId: 'hosted-release-request' });
  });
  const mocks = await installSyncMocks(page);
  // Script the remote list BEFORE navigation so the ProjectSyncController's
  // mount-time refresh (a pull fires on controller mount, per the brief) sees it.
  if (opts.listRows) {
    mocks.setListRows(opts.listRows);
  }

  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  // Hosted boots land on the Project Hub like every other boot (`hubOpen` initial
  // true); a fresh context has an empty library, so the adaptive landing is Start.
  await expectProjectHub(page);
  return mocks;
}

async function openBrowserDetail(page: Page, projectId: string) {
  // Post-boot we are already on the hub; enter its Projects section via the left
  // nav rail (the retired #projects-browser overlay's replacement). Bridge-driven
  // seeding happens after the adaptive landing was computed (empty → Start), so an
  // explicit rail click is the deterministic path to the Projects grid.
  const api = libraryApi(page);
  await api.runEditorCommand(PROJECT_HUB_COMMAND);
  await expectProjectHub(page);
  await page.locator('[data-hub-nav="projects"]').click();
  const projectsPane = page.locator('[data-hub-section="projects"]');
  await expect(projectsPane).toBeVisible();
  await projectsPane.locator(`[data-project-card="${projectId}"]`).click();
  const detail = projectsPane.locator(`[data-project-detail="${projectId}"]`);
  await expect(detail).toBeVisible();
  return { detail, projectsPane };
}

test('enabling Cloud backup uses the v2 begin/commit wire without pixels, handles, or local analytics', async ({ page }) => {
  const mocks = await bootHostedEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Backup Subject');
  // Populate the name/notes/color_tag the privacy assertion inspects. This runs
  // BEFORE backup is enabled, so it provokes no premature push.
  const notesText = 'Rev-one exploration notes.';
  await api.updateProjectMetadata(created.id, { colorTag: 'blue', notes: notesText });

  const { detail } = await openBrowserDetail(page, created.id);
  await dropImagePngsOnto(page, detail, ['private-local-snapshot.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  expect(await page.evaluate(async (projectId) => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const project = await library.loadProjectStrict(projectId);
    const source = project?.documents[0]?.source;
    return source ? { kind: source.kind, hasTileDocumentId: 'tileDocumentId' in source } : null;
  }, created.id)).toEqual({ kind: 'snapshot', hasTileDocumentId: true });

  // The detail view renders the Cloud-backup section (hosted-only) with the opt-in
  // toggle Off.
  const section = detail.locator('[data-cloud-backup-section]');
  await expect(section).toBeVisible();
  const toggle = section.locator('[data-cloud-backup-toggle]');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  // Opt in → the engine pushes → the badge settles on "Backed up".
  await toggle.click();
  const status = section.locator('[data-cloud-backup-status]');
  await expect(status.locator('[data-sync-state="synced"]')).toBeVisible();
  await expect(status.locator('[data-sync-state="synced"]')).toContainText('Backed up');

  // The exact v2 begin and commit calls fired; direct table mutation stayed
  // revoked. Inspect commit metadata at the real serialization boundary.
  expect(mocks.beginRequests).toHaveLength(1);
  expect(mocks.commitCalls).toHaveLength(1);
  expect(mocks.directProjectMutations).toEqual([]);
  expect(Object.keys(mocks.beginRequests[0]).sort()).toEqual([
    'expected', 'explicitCreate', 'manifest', 'operationId', 'projectId', 'version',
  ]);
  expect(mocks.beginRequests[0]).toMatchObject({
    version: 'project-backup-write-v2',
    projectId: created.id,
    expected: null,
    explicitCreate: true,
  });
  const manifest = mocks.beginRequests[0].manifest as Record<string, unknown>[];
  expect(manifest).toHaveLength(1);
  expect(Object.keys(manifest[0]).sort()).toEqual(['byteLength', 'documentId', 'sha256']);
  expect(manifest[0].byteLength).toBeGreaterThan(0);
  expect(String(manifest[0].sha256)).toMatch(/^[0-9a-f]{64}$/);
  const call = mocks.commitCalls[0];
  expect(call.name).toBe('commit_project_backup_write_v2');
  expect(Object.keys(call.body).sort()).toEqual(['metadata', 'operation_id']);
  expect(call.body.operation_id).toBe(mocks.beginRequests[0].operationId);
  const body = call.body.metadata as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual([
    'colorTag', 'createdAtMs', 'documents', 'id', 'name', 'notes', 'updatedAtMs',
  ]);

  // Present: the metadata the backup legitimately carries.
  expect(body).toMatchObject({
    colorTag: 'blue',
    id: created.id,
    name: 'Backup Subject',
    notes: notesText,
  });
  expect(body).toHaveProperty('updatedAtMs');
  expect(typeof body.updatedAtMs).toBe('number');
  expect(Array.isArray(body.documents)).toBe(true);
  expect(body.documents).toHaveLength(1);

  // Absent: device-local bookkeeping never leaves the machine (the privacy
  // contract from the brief, asserted key-by-key rather than by inspection).
  for (const forbidden of [
    'lastOpenedAt', 'openCount', 'sync', 'syncBusy', 'rev', 'backupGeneration',
    'server_updated_at', 'user_id',
  ]) {
    expect(body).not.toHaveProperty(forbidden);
  }

  // Absent from every document entry: handles, tile ids, and raw pixel/dataURL
  // payloads. Only ≤48 KB thumbnails are permitted image data.
  for (const doc of body.documents as Record<string, unknown>[]) {
    expect(Object.keys(doc).sort()).toEqual([
      'addedAt', 'archive', 'archived', 'height', 'id', 'kind', 'layerCount', 'thumbnail', 'title', 'width',
    ]);
    for (const forbidden of ['source', 'handle', 'tileDocumentId', 'pixels', 'dataURL', 'storageBytes', 'lastOpenedAt']) {
      expect(doc).not.toHaveProperty(forbidden);
    }
    expect(doc.thumbnail === null || Buffer.byteLength(String(doc.thumbnail), 'utf8') <= 48 * 1024).toBe(true);
    const archive = doc.archive as Record<string, unknown>;
    expect(Object.keys(archive).sort()).toEqual(['byteLength', 'path', 'sha256', 'version']);
    expect(archive).toMatchObject({
      version: 'v2',
      byteLength: manifest[0].byteLength,
      sha256: manifest[0].sha256,
    });
    expect(doc.id).toBe(manifest[0].documentId);
    expect(archive.path).toBe(mocks.preparedUploads[0].path);
  }

  expect(mocks.preparedUploads).toHaveLength(1);
  expect(mocks.storageUploads).toHaveLength(1);
  expect(mocks.storageUploads[0].bytes).toBe(manifest[0].byteLength);
  expect(mocks.storageUploads[0].path).toBe(
    `/storage/v1/object/project-files/${String(mocks.preparedUploads[0].path)}`,
  );
});

test('an ambiguous commit surfaces Retry and replays the same durable v2 operation', async ({ page }) => {
  const mocks = await bootHostedEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Retry Subject');
  const { detail } = await openBrowserDetail(page, created.id);
  const section = detail.locator('[data-cloud-backup-section]');

  // Persist the commit server-side but lose its response. The client cannot
  // distinguish that from a failed commit, so it keeps the operation for Retry.
  mocks.loseNextCommitResponse();
  await section.locator('[data-cloud-backup-toggle]').click();
  const status = section.locator('[data-cloud-backup-status]');
  await expect(status.locator('[data-sync-state="error"]')).toBeVisible();
  const retry = section.locator('[data-cloud-backup-now]');
  await expect(retry).toHaveText(/Retry/);

  // Retry asks begin with the same operation id. The server returns its terminal
  // committed result, so the client settles without issuing a second commit.
  const firstOperationId = mocks.beginRequests[0]?.operationId;
  expect(typeof firstOperationId).toBe('string');
  expect(mocks.commitCalls).toHaveLength(1);

  await retry.click();
  await expect(status.locator('[data-sync-state="synced"]')).toBeVisible();
  expect(mocks.beginRequests).toHaveLength(2);
  expect(mocks.commitCalls).toHaveLength(1);
  expect(mocks.beginRequests[1]).toEqual(mocks.beginRequests[0]);
  expect(new Set(mocks.beginRequests.map((request) => request.operationId))).toEqual(new Set([firstOperationId]));
  expect(mocks.commitCalls[0]?.body.operation_id).toBe(firstOperationId);
  expect(mocks.directProjectMutations).toEqual([]);
});

test('a remote-only project exposes Download and completes exact v2 delete cleanup', async ({ page }) => {
  // The remote-only ("In cloud") project must exist in the scripted list before
  // the controller's mount-time refresh so the pull surfaces it as a summary.
  const remoteId = 'remote-only-cloud-project';
  const remoteName = 'Cloud Only Project';
  const remoteRow: RemoteProjectColumns = {
    color_tag: 'purple',
    created_at_ms: Date.now() - 100_000,
    documents: [{
      id: 'remote-document',
      title: 'Remote document',
      width: 10,
      height: 10,
      layerCount: 1,
      addedAt: Date.now() - 80_000,
      kind: 'snapshot',
      archived: true,
      thumbnail: null,
    }],
    id: remoteId,
    name: remoteName,
    notes: '',
    rev: 3,
    backup_generation: ACTIVE_GENERATION,
    updated_at_ms: Date.now() - 50_000,
  };
  const mocks = await bootHostedEditor(page, {
    listRows: [remoteRow],
  });

  const api = libraryApi(page);
  await api.runEditorCommand(PROJECT_HUB_COMMAND);
  await expectProjectHub(page);
  await page.locator('[data-hub-nav="projects"]').click();
  const projectsPane = page.locator('[data-hub-section="projects"]');
  await expect(projectsPane).toBeVisible();

  // The refresh may still be in flight; poll the remote card into view.
  const card = projectsPane.locator(`[data-remote-project-card="${remoteId}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('[data-remote-project-badge]')).toHaveText('In cloud');

  // Both cloud actions are present and labelled. Delete exercises the real
  // browser client through the CAS RPC and exact cleanup sequence.
  await expect(card.locator(`[data-remote-download="${remoteId}"]`)).toBeVisible();
  const deleteButton = card.locator(`[data-remote-delete="${remoteId}"]`);
  await expect(deleteButton).toHaveAttribute(
    'aria-label',
    `Delete ${remoteName} from cloud`,
  );
  // Advance only the server fence after the card's row was read. The first
  // exact delete must conflict, retain the card, and gain no cleanup authority.
  mocks.setServerFence(remoteId, { generation: ACTIVE_GENERATION, rev: 4, exists: true });
  await deleteButton.click();
  const deleteConfirmation = page.getByRole('alertdialog', { name: 'Delete From Cloud?' });
  await deleteConfirmation.getByRole('button', { name: 'Delete from cloud' }).click();
  await expect(card).toBeVisible();
  await expect(deleteConfirmation.getByRole('alert')).toContainText('This cloud project could not be deleted.');
  expect(mocks.deleteRequests).toHaveLength(1);
  expect(Object.keys(mocks.deleteRequests[0]).sort()).toEqual([
    'expected', 'operationId', 'projectId', 'version',
  ]);
  expect(mocks.deleteRequests[0]).toMatchObject({
    version: 'project-backup-delete-v2',
    projectId: remoteId,
    expected: { generation: ACTIVE_GENERATION, rev: 3, exists: true },
  });
  expect(mocks.storageRemovals).toEqual([]);

  // A fresh read at the advanced fence allows a second explicit delete. Its
  // cleanup cannot complete until the exact Storage removal has occurred.
  mocks.setListRows([{ ...remoteRow, rev: 4 }]);
  await deleteConfirmation.getByRole('button', { name: 'Delete from cloud' }).click();
  await expect(card).toBeHidden();

  expect(mocks.deleteRequests).toHaveLength(2);
  expect(mocks.deleteRequests[1]).toMatchObject({
    version: 'project-backup-delete-v2',
    projectId: remoteId,
    expected: { generation: ACTIVE_GENERATION, rev: 4, exists: true },
  });
  const operationId = mocks.deleteRequests[1].operationId;
  expect(typeof operationId).toBe('string');
  expect(mocks.storageRemovals).toEqual([`${USER_ID}/${remoteId}/remote-document`]);
  expect(mocks.cleanupCompletions).toEqual([mocks.deleteRequests[0].operationId, operationId]);
  expect(mocks.mutationEvents.slice(-2)).toEqual([
    `remove:${USER_ID}/${remoteId}/remote-document`,
    `complete:${String(operationId)}`,
  ]);
  expect(mocks.directProjectMutations).toEqual([]);
});

test('a malformed historical project is visible as delete-only and never exposes its content', async ({ page }) => {
  const remoteId = 'historical-unreadable-project';
  const remoteName = 'Historical Project';
  const quarantinedSentinel = 'NEVER_RENDER_OR_TRANSPORT_THIS_HISTORICAL_PAYLOAD';
  const mocks = await bootHostedEditor(page, {
    listRows: [{
      color_tag: null,
      created_at_ms: Date.now() - 100_000,
      // Historical schemas required an array but admitted much broader entry
      // shapes. This row passes that database-era check and fails the current
      // closed document grammar. Only its validated top-level CAS fence may
      // cross into the delete-only descriptor.
      documents: [{ archived: true, privatePayload: quarantinedSentinel }],
      id: remoteId,
      name: remoteName,
      notes: 'The document payload must stay quarantined.',
      rev: 8,
      backup_generation: ACTIVE_GENERATION,
      updated_at_ms: Date.now() - 50_000,
    }],
  });

  const api = libraryApi(page);
  await api.runEditorCommand(PROJECT_HUB_COMMAND);
  await expectProjectHub(page);
  await page.locator('[data-hub-nav="projects"]').click();
  const projectsPane = page.locator('[data-hub-section="projects"]');
  const card = projectsPane.locator(`[data-remote-project-card="${remoteId}"]`);
  await expect(card).toBeVisible();
  await expect(card).toContainText('Content unavailable');
  await expect(card).toContainText('Saved content is unavailable. This cloud project can only be deleted.');
  await expect(page.locator('body')).not.toContainText(quarantinedSentinel);
  await expect(card.locator(`[data-remote-download="${remoteId}"]`)).toHaveCount(0);

  await card.locator(`[data-remote-delete="${remoteId}"]`).click();
  await page.getByRole('alertdialog', { name: 'Delete From Cloud?' })
    .getByRole('button', { name: 'Delete from cloud' }).click();
  await expect(card).toBeHidden();

  expect(mocks.beginRequests).toEqual([]);
  expect(mocks.commitCalls).toEqual([]);
  expect(mocks.storageUploads).toEqual([]);
  expect(mocks.storageRemovals).toEqual([]);
  expect(mocks.deleteRequests).toHaveLength(1);
  expect(Object.keys(mocks.deleteRequests[0]).sort()).toEqual([
    'expected', 'operationId', 'projectId', 'version',
  ]);
  expect(mocks.deleteRequests[0]).toMatchObject({
    version: 'project-backup-delete-v2',
    projectId: remoteId,
    expected: { generation: ACTIVE_GENERATION, rev: 8, exists: true },
  });
  expect(mocks.cleanupCompletions).toEqual([mocks.deleteRequests[0].operationId]);
  expect(mocks.directProjectMutations).toEqual([]);
});
