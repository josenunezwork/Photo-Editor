import { expect, test, type Page, type Route } from '@playwright/test';

import { expectProjectHub, libraryApi } from './helpers';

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
// fetches to `${SUPABASE_ORIGIN}/rest/v1/projects*` and
// `${SUPABASE_ORIGIN}/storage/v1/object/project-files/**`, which Playwright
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

// --- Supabase transport mocks (projects table + Storage bucket) --------------

/** One raw `public.projects` row in the PostgREST snake_case shape. */
interface RemoteProjectColumns {
  id: string;
  name: string;
  notes: string;
  color_tag: string | null;
  documents: unknown[];
  created_at_ms: number;
  updated_at_ms: number;
  rev: number;
}

interface SyncMocks {
  /** Captured upsert (POST/PATCH) bodies, newest last. */
  readonly upsertBodies: Record<string, unknown>[];
  /** Captured Storage uploads (path + byte length). */
  readonly storageUploads: { path: string; bytes: number }[];
  /** Replaces the scripted GET list rows. */
  setListRows(rows: RemoteProjectColumns[]): void;
  /** Forces the next upsert response status (>=500 → transport error). */
  setUpsertStatus(status: number): void;
}

/**
 * Installs the projects-table + Storage route mocks and returns handles to
 * script responses and inspect captured requests. A monotonic `rev` counter is
 * bumped on each successful upsert so the engine records a fresh server rev.
 */
async function installSyncMocks(page: Page): Promise<SyncMocks> {
  const upsertBodies: Record<string, unknown>[] = [];
  const storageUploads: { path: string; bytes: number }[] = [];
  let listRows: RemoteProjectColumns[] = [];
  let upsertStatus = 200;
  let rev = 0;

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

    if (method === 'POST' || method === 'PATCH') {
      // supabase-js `.upsert(obj).select()` sends the writable columns object.
      const body = request.postDataJSON() as Record<string, unknown>;
      upsertBodies.push(body);
      if (upsertStatus >= 400) {
        await fulfillJson(route, { message: 'cloud backup upsert failed' }, upsertStatus);
        return;
      }
      rev += 1;
      // Echo the posted columns back with the incremented server-owned rev; the
      // engine validates this via remoteProjectRowFromColumns.
      await fulfillJson(route, [{ ...body, rev }]);
      return;
    }

    if (method === 'DELETE') {
      await fulfillJson(route, {});
      return;
    }

    await fulfillJson(route, {});
  });

  await page.route(`${SUPABASE_ORIGIN}/storage/v1/object/project-files/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const buffer = request.postDataBuffer();
    storageUploads.push({ bytes: buffer ? buffer.byteLength : 0, path });
    await fulfillJson(route, { Key: path });
  });

  return {
    setListRows: (rows) => {
      listRows = rows;
    },
    setUpsertStatus: (status) => {
      upsertStatus = status;
    },
    storageUploads,
    upsertBodies,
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

test('enabling Cloud backup pushes an upsert whose body carries no pixels, handles, or local analytics', async ({ page }) => {
  const mocks = await bootHostedEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Backup Subject');
  // Populate the name/notes/color_tag the privacy assertion inspects. This runs
  // BEFORE backup is enabled, so it provokes no premature push.
  const notesText = 'Rev-one exploration notes.';
  await api.updateProjectMetadata(created.id, { colorTag: 'blue', notes: notesText });

  const { detail } = await openBrowserDetail(page, created.id);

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

  // The upsert fired; inspect the captured outbound body — the real serialization
  // boundary (remoteRowFromProject → columnsForUpsert), asserted mechanically.
  expect(mocks.upsertBodies.length).toBeGreaterThanOrEqual(1);
  const body = mocks.upsertBodies[mocks.upsertBodies.length - 1];

  // Present: the metadata the backup legitimately carries.
  expect(body).toMatchObject({
    color_tag: 'blue',
    id: created.id,
    name: 'Backup Subject',
    notes: notesText,
    user_id: USER_ID,
  });
  expect(body).toHaveProperty('updated_at_ms');
  expect(typeof body.updated_at_ms).toBe('number');
  expect(Array.isArray(body.documents)).toBe(true);

  // Absent: device-local bookkeeping never leaves the machine (the privacy
  // contract from the brief, asserted key-by-key rather than by inspection).
  for (const forbidden of ['lastOpenedAt', 'openCount', 'sync', 'syncBusy', 'rev', 'server_updated_at']) {
    expect(body).not.toHaveProperty(forbidden);
  }

  // Absent from every document entry: handles, tile ids, and raw pixel/dataURL
  // payloads. Only ≤48 KB thumbnails are permitted image data.
  for (const doc of body.documents as Record<string, unknown>[]) {
    for (const forbidden of ['source', 'handle', 'tileDocumentId', 'pixels', 'dataURL', 'storageBytes', 'lastOpenedAt']) {
      expect(doc).not.toHaveProperty(forbidden);
    }
  }

  // No snapshot-source documents on a fresh project → no Storage object uploaded.
  expect(mocks.storageUploads).toHaveLength(0);
});

test('a failed upsert surfaces a Retry affordance that recovers once the server heals', async ({ page }) => {
  const mocks = await bootHostedEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Retry Subject');
  const { detail } = await openBrowserDetail(page, created.id);
  const section = detail.locator('[data-cloud-backup-section]');

  // Script the upsert to fail, then enable backup → the badge reports an error and
  // the action offers Retry.
  mocks.setUpsertStatus(500);
  await section.locator('[data-cloud-backup-toggle]').click();
  const status = section.locator('[data-cloud-backup-status]');
  await expect(status.locator('[data-sync-state="error"]')).toBeVisible();
  const retry = section.locator('[data-cloud-backup-now]');
  await expect(retry).toHaveText(/Retry/);

  // Heal the server and retry → the push succeeds and the badge settles on synced.
  mocks.setUpsertStatus(200);
  await retry.click();
  await expect(status.locator('[data-sync-state="synced"]')).toBeVisible();
});

test('a remote-only project renders a grayed "In cloud" card with Download and Delete controls', async ({ page }) => {
  // The remote-only ("In cloud") project must exist in the scripted list before
  // the controller's mount-time refresh so the pull surfaces it as a summary.
  const remoteId = 'remote-only-cloud-project';
  const remoteName = 'Cloud Only Project';
  await bootHostedEditor(page, {
    listRows: [{
      color_tag: 'purple',
      created_at_ms: Date.now() - 100_000,
      documents: [],
      id: remoteId,
      name: remoteName,
      notes: '',
      rev: 3,
      updated_at_ms: Date.now() - 50_000,
    }],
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

  // Both cloud actions are present and labelled (their reconstruction/deletion
  // paths are covered by the syncEngine unit tests; here we only assert affordances).
  await expect(card.locator(`[data-remote-download="${remoteId}"]`)).toBeVisible();
  await expect(card.locator(`[data-remote-delete="${remoteId}"]`)).toHaveAttribute(
    'aria-label',
    `Delete ${remoteName} from cloud`,
  );
});
