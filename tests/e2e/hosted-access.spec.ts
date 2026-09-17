import { expect, test, type Page, type Route } from '@playwright/test';

import {
  canvasArtifact,
  expectCanvasArtifactsEqual,
  getStatus,
  mainCanvas,
  openLayeredSample,
  settleRender,
} from './helpers';

const SUPABASE_ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const AUTH_STORAGE_KEY = 'sb-abcdefghijklmnopqrst-auth-token';
const USER_ID = '3a36bfb8-3d92-46ad-a88e-1e48fbf052ca';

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

async function fulfillJson(route: Route, body: Readonly<Record<string, unknown>>, status = 200): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status,
  });
}

test('signed-out hosted mode blocks the editor behind accessible authentication', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.clear());
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) => route.fulfill({
    body: 'window.turnstile={render:()=>"hosted-e2e-widget",remove:()=>{}};',
    contentType: 'application/javascript',
    status: 200,
  }));
  await page.goto('/');

  await expect(page.getByRole('dialog', { name: 'Hosted access required' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open your editing workspace' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Complete the security check' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', 'https://example.com/terms');
  await expect(page.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', 'https://example.com/privacy');
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
});

test('the eleventh free user gets a truthful payment choice and no editor access', async ({ page }) => {
  await seedHostedSession(page);
  await page.route(`${SUPABASE_ORIGIN}/functions/v1/access-session`, (route) => fulfillJson(route, {
    activeFreeSeats: 10,
    checkoutRequired: true,
    freeSeatLimit: 10,
    granted: false,
    heartbeatIntervalSeconds: 30,
    reason: 'free_capacity_reached',
    requestId: 'hosted-capacity-request',
  }, 402));
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'All 10 free workspaces are active' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get guaranteed access' })).toBeVisible();
  await expect(page.getByText('Review the current price, taxes, and renewal terms in secure Stripe Checkout before paying.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
});

test('lease expiry locks without disposing pixels, then retry restores the same live document', async ({ page }, testInfo) => {
  await seedHostedSession(page);
  let claims = 0;
  let recoveryRequested = false;
  await page.route(`${SUPABASE_ORIGIN}/functions/v1/access-session`, async (route) => {
    const request = route.request().postDataJSON() as { action?: unknown };
    if (request.action === 'claim') {
      claims += 1;
      // Supabase can publish an auth generation while the first startup claim
      // is in flight. Keep every startup-generation response short so an
      // aborted first request cannot accidentally turn the replacement claim
      // into the long recovery lease this test has not requested yet.
      await fulfillJson(route, accessGrant(recoveryRequested ? 90_000 : 8_000));
      return;
    }
    await fulfillJson(route, { released: true, requestId: 'hosted-release-request' });
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await openLayeredSample(page);
  const before = await canvasArtifact(page, testInfo, 'hosted-before-expiry');
  const beforeStatus = await getStatus(page);

  await expect(page.getByRole('heading', { name: 'Workspace access needs attention' })).toBeVisible({ timeout: 12_000 });
  await expect(mainCanvas(page)).toBeAttached();
  expect(await getStatus(page)).toEqual(beforeStatus);

  const claimsBeforeRetry = claims;
  expect(claimsBeforeRetry).toBeGreaterThanOrEqual(1);
  recoveryRequested = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  // Quiet ground before the capture. The retry puts the gate back through its
  // checking screen OVER the still-mounted workspace (`HostedAccessGateImpl`
  // keeps the children and marks their wrapper `inert` + `aria-hidden` while
  // blocked), and `#canvas-workspace` counts as visible underneath it. The
  // capture freezes CSS animations, so the screen's spinner card is a perfectly
  // stable frame: CI run 35181774551 compared it to the picture and saw every
  // pixel differ. Wait for the gate to release the workspace, then settle.
  await expect(page.getByRole('status').filter({ hasText: 'Finding an available workspace' })).toHaveCount(0);
  await expect
    .poll(() => page.locator('#canvas-workspace').evaluate((element) => (
      element.closest('[inert]') === null && element.closest('[aria-hidden="true"]') === null
    )), { message: 'the hosted gate has released the workspace' })
    .toBe(true);
  await settleRender(page);
  const after = await canvasArtifact(page, testInfo, 'hosted-after-retry');
  expectCanvasArtifactsEqual(after, before, { maxChangedPixelRatio: 0.002, maxChannelDelta: 3 });
  expect(await getStatus(page)).toEqual(beforeStatus);
  expect(claims).toBe(claimsBeforeRetry + 1);
});
