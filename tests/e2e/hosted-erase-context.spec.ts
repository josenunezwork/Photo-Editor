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
 * or Supabase request leaves the browser: `signOut({ scope: 'local' })` is local
 * by contract and the access-session route is fulfilled here.
 *
 * KNOWN DEFECT — this case is pinned `test.fail()` and proves nothing about Erase
 * until the pin is removed. Hosted **Sign out** currently replaces the editor with
 * the error boundary ("Error: `Tooltip` must be used within `TooltipProvider`")
 * before the choice dialog can render, so the erase control is unreachable:
 * `App.tsx` mounts the gate above `AppShell`, `AppShell.tsx:708` is where
 * `TooltipProvider` lives, and `HostedAccessGateImpl` renders `SignOutChoiceDialog`
 * outside it with `showCloseButton` true, which makes `Dialog.tsx:103` render a
 * `Tooltip` with no provider. `HostedAccessGateImpl.test.tsx:167` supplies a
 * provider the production tree does not, which is why the unit suite is green.
 *
 * With `SignOutChoiceDialog` wrapped in a `TooltipProvider` this whole case passes
 * in 6.9 s. That file is not this lane's to edit; the verified one-line patch is in
 * `scratchpad/proposals/disabled-docs-hygiene-HostedAccessGateImpl.md`. When it
 * lands, this test starts passing, Playwright reports "expected to fail" as a
 * failure, and the `test.fail()` line below is what you delete.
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

async function fulfillJson(route: Route, body: Readonly<Record<string, unknown>>, status = 200): Promise<void> {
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

/**
 * Every write below goes through the shipped module, not a hand-written row:
 * `saveProjectDirectionWithExampleV1` is Save Direction, `saveCreativeExampleV1`
 * is the independent Save Example that converts an exclusive claim into the
 * shared marker, and `forgetProjectContextV1` is project Forget, which leaves the
 * content-free per-project lifecycle fence.
 */
async function seedContextRows(page: Page): Promise<SeedResult> {
  return page.evaluate(async () => {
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

    const rows = await library.runCreativeExampleTransactionV1('readonly', (_projects, _values, _store, stored) => stored
      .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
      .map((value) => ({ id: String(value['id']), kind: typeof value['kind'] === 'string' ? value['kind'] : null })));
    return { outcomes, rows };
  });
}

async function readContinuityRows(page: Page): Promise<readonly ContinuityRow[]> {
  return page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    return library.runCreativeExampleTransactionV1('readonly', (_projects, _values, _store, stored) => stored
      .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
      .map((value) => ({ id: String(value['id']), kind: typeof value['kind'] === 'string' ? value['kind'] : null })));
  });
}

/** The schema-5 opener CP12's rollback foundation depends on. */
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
  // Delete this line together with the gate fix; see the KNOWN DEFECT note above.
  test.fail();
  await seedHostedSession(page);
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
    owned: 'saved', shared: 'saved', sharedSave: 'unchanged', fence: 'saved', forget: 'forgotten',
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

  expect(await openCompatibilityDatabase(page)).toMatchObject({ version: 5 });
  expect((await openCompatibilityDatabase(page)).stores).toContain('creativeContinuity');
});
