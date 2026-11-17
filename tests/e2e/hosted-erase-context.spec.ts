import { expect, test, type Page, type Route } from '@playwright/test';

/*
 * R60 — Erase Local Data against the CP12/CP13 context sidecars.
 *
 * `clearCreativeExampleDataV1` clears the whole `creativeContinuity` store, so it
 * covers the three new row kinds by construction. That was only ever read from
 * source. This case seeds them through the real Library APIs in a real browser,
 * signs out with **Erase local workspace and sign out**, and then reads the store
 * back: none of the seeded rows survive, only the content-free `lifecycle`
 * marker the erase itself writes, and the schema-5 compatibility opener still
 * opens with its `creativeContinuity` store intact.
 *
 * Erase Local Data is only reachable from hosted sign-out, so this runs on the
 * `chromium-hosted` project (port 4187) with the same synthetic session and
 * intercepted access-session endpoint `hosted-access.spec.ts` uses. No provider
 * or Supabase request reaches the network: Playwright fulfills both the hosted
 * access-session call and Auth's exact `POST /logout?scope=local` revocation.
 *
 * R60 wrote this case pinned `test.fail()` against a shipped defect: hosted
 * **Sign out** replaced the editor with the error boundary ("Error: `Tooltip`
 * must be used within `TooltipProvider`") before the choice dialog could render,
 * so the erase control was unreachable. `App.tsx` mounts the gate above
 * `AppShell`, `AppShell` is where the editor's `TooltipProvider` lives, and the
 * gate rendered `SignOutChoiceDialog` outside it with `showCloseButton` true,
 * which makes the shared `Dialog` render a `Tooltip` with no provider. The gate's
 * unit suite stayed green because it supplied a provider the production tree does
 * not.
 *
 * R61 fixed that at the gate — `HostedAccessGateImpl` now wraps its own surfaces
 * in a `TooltipProvider`, and `HostedAccessGateImpl.test.tsx` renders the gate the
 * way `App.tsx` composes it, with no provider above — and removed the pin. This
 * case is now R60's real positive proof of Erase, so a red here is a real defect:
 * either the sign-out journey broke again or Erase stopped clearing the context
 * rows.
 */

const SUPABASE_ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const AUTH_STORAGE_KEY = 'sb-abcdefghijklmnopqrst-auth-token';
const USER_ID = '3a36bfb8-3d92-46ad-a88e-1e48fbf052ca';

/** Kinds this case exists for: the CP12/CP13 rows Erase had never been shown to remove. */
const SEEDED_KINDS = ['context-owned-preview', 'context-lifecycle', 'context-shared-preview'] as const;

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

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status,
  });
}

interface ContinuityRow { readonly id: string; readonly kind: string | null }

interface SeedResult {
  readonly outcomes: Readonly<Record<string, string>>;
  readonly rows: readonly ContinuityRow[];
}

interface OfflineSyncBoundary {
  protocolReads: number;
  projectReads: number;
  cleanupReads: number;
  readonly authLogouts: Array<Readonly<{
    method: string;
    pathname: string;
    search: string;
    body: string | null;
  }>>;
  readonly unexpectedRequests: string[];
}

/**
 * Keeps the hosted sync controller on a fully intercepted read-only boundary.
 * This erase case has no Cloud-backup opt-in. The production v2 capability is
 * available, and any write or Storage request is therefore a test failure.
 */
async function installOfflineSyncBoundary(page: Page): Promise<OfflineSyncBoundary> {
  const boundary: OfflineSyncBoundary = {
    protocolReads: 0,
    projectReads: 0,
    cleanupReads: 0,
    authLogouts: [],
    unexpectedRequests: [],
  };
  await page.route(`${SUPABASE_ORIGIN}/**`, async (route) => {
    const request = route.request();
    boundary.unexpectedRequests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    await fulfillJson(route, { message: 'Unexpected hosted request was blocked.' }, 503);
  });
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    if (name === 'get_project_backup_protocol_v2') {
      boundary.protocolReads += 1;
      await fulfillJson(route, {
        protocolVersion: 2,
        legacyMutationsDenied: true,
        maxManifestItems: 64,
        maxObjectBytes: 50 * 1024 * 1024,
        prepareTtlSeconds: 900,
        idempotencyRetentionSeconds: 2_592_000,
      });
      return;
    }
    if (name === 'list_project_backup_cleanup_v2') {
      boundary.cleanupReads += 1;
      await fulfillJson(route, []);
      return;
    }
    boundary.unexpectedRequests.push(`${route.request().method()} ${name}`);
    await fulfillJson(route, { message: 'Cloud mutation was not expected.' }, 503);
  });
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/projects*`, async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      boundary.projectReads += 1;
      await fulfillJson(route, []);
      return;
    }
    boundary.unexpectedRequests.push(`${request.method()} projects`);
    await fulfillJson(route, { message: 'Direct project mutation is revoked.' }, 405);
  });
  await page.route(/https:\/\/abcdefghijklmnopqrst\.supabase\.co\/storage\/v1\/object\/project-files(?:\/.*)?$/, async (route) => {
    boundary.unexpectedRequests.push(`${route.request().method()} Storage`);
    await fulfillJson(route, { message: 'Storage access was not expected.' }, 503);
  });
  await page.route(`${SUPABASE_ORIGIN}/auth/v1/logout*`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    boundary.authLogouts.push({
      method: request.method(),
      pathname: url.pathname,
      search: url.search,
      body: request.postData(),
    });
    await route.fulfill({ body: '', status: 204 });
  });
  return boundary;
}

/**
 * Every write below goes through the shipped module, not a hand-written row:
 * `saveProjectDirectionWithExampleV1` is Save Direction, `saveCreativeExampleV1`
 * is the independent Save Example that converts an exclusive claim into the
 * shared marker, and `forgetProjectContextV1` is project Forget, which leaves the
 * content-free per-project lifecycle fence.
 */
async function seedContextRows(page: Page): Promise<SeedResult> {
  return page.evaluate(async (userId) => {
    const [library, continuity, examples, fixtures, digest] = await Promise.all([
      import('/src/lib/library/libraryDb.ts'),
      import('/src/lib/library/creativeContinuityDb.ts'),
      import('/src/lib/library/creativeExampleDb.ts'),
      import('/src/lib/referenceImages/testFixtures.ts'),
      import('/src/lib/automation/core/digest.ts'),
    ]);

    const preview = fixtures.pngFixture();
    const previewDigest = await digest.sha256Blob(preview);
    const example = (projectId: string) => ({
      version: 'creative-project-example-v1' as const,
      id: 'example',
      projectId,
      assignmentId: null,
      sourceDigest: 'a'.repeat(64),
      sourceGeneration: 1,
      candidateId: 'candidate',
      treatment: { templateId: 'temperature-v1' as const, temperaturePermille: 180 },
      previewDigest,
      createdAt: 1,
    });
    const direction = (projectId: string) => ({
      projectId,
      id: 'direction',
      assignmentId: null,
      expectedProjectRevision: 1,
      expectedRevision: null,
      payload: {
        version: 'project-context-payload-v1' as const,
        scope: 'project' as const,
        kind: 'direction' as const,
        property: 'temperature' as const,
        name: 'Warm daylight',
        reference: { exampleId: 'example', previewDigest },
      },
    });

    const saveDirection = async (projectId: string): Promise<string> => {
      await library.saveProject({ id: projectId, name: projectId, createdAt: 1, updatedAt: 1, documents: [] });
      const result = await continuity.saveProjectDirectionWithExampleV1(direction(projectId), example(projectId), fixtures.pngFixture());
      return result.code;
    };

    const outcomes: Record<string, string> = {};
    // Exclusive ownership of a preview this direction created.
    outcomes['owned'] = await saveDirection('erase-owned');
    // The same save, then an explicit standalone Save Example, which revokes the
    // exclusive claim and leaves the durable shared marker in its place.
    outcomes['shared'] = await saveDirection('erase-shared');
    outcomes['sharedSave'] = (await examples.saveCreativeExampleV1(example('erase-shared'), fixtures.pngFixture())).code;
    // Project Forget: every context row for that project goes, the fence stays.
    outcomes['fence'] = await saveDirection('erase-fence');
    outcomes['forget'] = (await continuity.forgetProjectContextV1({ projectId: 'erase-fence', expectedProjectRevision: 2 })).code;
    await library.saveProject({
      id: 'erase-sync',
      name: 'erase-sync',
      createdAt: 1,
      updatedAt: 1,
      documents: [],
    });
    outcomes['sync'] = (await library.beginProjectSyncConsentV1(userId, 'erase-sync')).status;

    const rows = await library.runCreativeExampleTransactionV1('readonly', (_projects, _values, _store, stored) => stored
      .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
      .map((value) => ({ id: String(value['id']), kind: typeof value['kind'] === 'string' ? value['kind'] : null })));
    return { outcomes, rows };
  }, USER_ID);
}

async function readContinuityRows(page: Page): Promise<readonly ContinuityRow[]> {
  return page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    return library.runCreativeExampleTransactionV1('readonly', (_projects, _values, _store, stored) => stored
      .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
      .map((value) => ({ id: String(value['id']), kind: typeof value['kind'] === 'string' ? value['kind'] : null })));
  });
}

async function readSyncEraseState(page: Page) {
  return page.evaluate(async (userId) => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const authority = await library.readProjectSyncAuthorityV1(userId, 'erase-sync');
    return authority.status === 'local-only'
      ? { status: authority.status, reason: authority.reason, sync: authority.project.sync }
      : { status: authority.status };
  }, USER_ID);
}

/** The compatibility opener shares the current Library schema after local erasure. */
async function openCompatibilityDatabase(page: Page): Promise<Readonly<{ version: number; stores: readonly string[] }>> {
  return page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const db = await library.openCreativeExampleDatabaseV1();
    const result = { version: db.version, stores: [...db.objectStoreNames] };
    db.close();
    return result;
  });
}

test('Erase Local Data removes every saved context row and leaves the compatibility opener working', async ({ page }) => {
  await seedHostedSession(page);
  const syncBoundary = await installOfflineSyncBoundary(page);
  await page.route(`${SUPABASE_ORIGIN}/functions/v1/access-session`, async (route) => {
    const request = route.request().postDataJSON() as { action?: unknown };
    if (request.action === 'claim') {
      await fulfillJson(route, {
        access: 'free',
        activeFreeSeats: 1,
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        freeSeatLimit: 10,
        granted: true,
        heartbeatIntervalSeconds: 30,
        leaseId: 'dc9fc771-20b1-4a73-a84f-25747867f59a',
        requestId: 'hosted-erase-request',
      });
      return;
    }
    await fulfillJson(route, { released: true, requestId: 'hosted-erase-release' });
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();

  // Gate on quiet ground: seed before any sign-out interaction saturates the tab.
  const seeded = await seedContextRows(page);
  expect(seeded.outcomes).toEqual({
    owned: 'saved', shared: 'saved', sharedSave: 'unchanged', fence: 'saved', forget: 'forgotten', sync: 'changed',
  });
  // Fail closed: without all three kinds present the post-erase claim is vacuous.
  for (const kind of SEEDED_KINDS) {
    expect(seeded.rows.filter((row) => row.kind === kind).length, kind).toBeGreaterThan(0);
  }

  await page.getByRole('button', { name: 'Hosted account. Free seat.' }).click();
  await expect(page.getByRole('dialog', { name: 'Hosted account' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  const prompt = page.getByRole('alertdialog', { name: 'Sign out of this browser?' });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Erase local workspace and sign out' }).click();

  // The prompt closes in the same `finally` that finishes the erase, and the
  // blocking overlay is only queryable once that Radix dialog stops
  // `aria-hidden`-ing the tree behind it.
  await expect(page.getByRole('dialog', { name: 'Hosted access required' })).toBeVisible();
  await expect(prompt).toHaveCount(0);

  const after = await readContinuityRows(page);
  expect(after.filter((row) => SEEDED_KINDS.includes(row.kind as typeof SEEDED_KINDS[number]))).toEqual([]);
  expect(after.map((row) => row.id).filter((id) => id !== 'lifecycle')).toEqual([]);
  // The one row Erase writes is the content-free fence, not a copy of anything.
  expect(after).toHaveLength(1);
  expect(after[0]?.kind).toBeNull();
  expect(JSON.stringify(after)).not.toContain('Warm daylight');

  expect(await readSyncEraseState(page)).toMatchObject({
    status: 'local-only',
    reason: 'missing-consent',
    sync: {
      enabled: false,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
    },
  });
  expect(syncBoundary.protocolReads).toBeGreaterThan(0);
  expect(syncBoundary.projectReads).toBeGreaterThan(0);
  expect(syncBoundary.cleanupReads).toBeGreaterThan(0);
  expect(syncBoundary.authLogouts).toEqual([{
    method: 'POST',
    pathname: '/auth/v1/logout',
    search: '?scope=local',
    body: null,
  }]);
  expect(syncBoundary.unexpectedRequests).toEqual([]);

  const compatibility = await openCompatibilityDatabase(page);
  expect(compatibility.version).toBe(9);
  expect([...compatibility.stores].sort()).toEqual([
    'creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts',
    'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections',
    'imageMethods', 'projects', 'providerKeys', 'recentAssets',
  ]);
});
