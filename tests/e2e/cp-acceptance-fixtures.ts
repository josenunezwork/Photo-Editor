import { writeFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { manualChunkForPinnedSource } from '../../vite.config';
import { isAgentExperienceOnDemandChunkName, isAgentLookOnDemandChunkName, isAgentRunOnDemandChunkName } from '../../scripts/chunk-policy';
import { ccBytesHash, ccSourceFixture, expectCcHitTarget, readCcDocument } from './cc-fixtures';
import { canvasArtifact, revealAskOptions, selectAgentIntakePace } from './helpers';

/** Directory names include eager contracts; the reviewed chunk registry owns family membership. */
export function cpIsAgentFamilyRequest(path: string): boolean {
  const chunk = manualChunkForPinnedSource(path);
  return chunk !== undefined && (isAgentRunOnDemandChunkName(chunk)
    || isAgentExperienceOnDemandChunkName(chunk) || isAgentLookOnDemandChunkName(chunk));
}

/** Persist passing evidence too: list reporters alone discard body attachments. */
export async function attachCpEvidence(testInfo: TestInfo, name: string, body: string | Buffer, contentType: string) {
  const path = testInfo.outputPath(name);
  await writeFile(path, body);
  await testInfo.attach(name, { path, contentType });
}

export async function cpCanvasArtifact(page: Page, testInfo: TestInfo, name: string) {
  const artifact = await canvasArtifact(page, testInfo, name);
  await attachCpEvidence(testInfo, `${name}.png`, artifact.bytes, 'image/png');
  return artifact;
}

/** The real Open input creates a document; dropping on an existing photo adds a layer. */
export async function openCpFixtureAsDocument(page: Page, name: string) {
  const priorId = (await readCcDocument(page))?.id;
  const fixture = ccSourceFixture();
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: fixture.png });
  await expect.poll(async () => {
    const document = await readCcDocument(page);
    return document && document.id !== priorId ? { width: document.width, height: document.height, undo: document.undo,
      redo: document.redo, selection: document.selection, layers: document.layers.length, sourceHash: document.layers[0]?.sourceHash } : null;
  }).toEqual({ width: fixture.width, height: fixture.height, undo: 0, redo: 0, selection: false, layers: 1, sourceHash: ccBytesHash(fixture.data) });
  return (await readCcDocument(page))!;
}

/** Public entry only; document observations below grant no session authority. */
export async function openPublicAsk(page: Page, entryPoint: 'editor' | 'hub' = 'editor') {
  const entry = page.locator(entryPoint === 'hub' ? '[data-hub-open-ask]' : '[data-agent-run-topbar-shortcut]');
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await expectCcHitTarget(entry);
  await entry.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  return host;
}

/**
 * `Open Ask` legitimately names two public controls: the top-bar entry that
 * opens Ask from the editor, and the card's own return control that Ask
 * portals over the canvas while the editor panels are shown. Scope each click
 * to its own control rather than disambiguating with `.first()`.
 */
export function askCanvasStatus(page: Page) {
  return page.locator('[data-ask-canvas-status="true"]');
}

/**
 * UX10 F1: with the editor panels shown, Ask's card stands over the canvas only
 * while Ask needs the person (a refusal or decision, running or paused work, a
 * save in progress or unconfirmed, a changed photo, a draft on screen). An idle
 * Ask draws no card, and the top-bar Ask entry is the way back. The caller names
 * the state it set up, so a card that should be there and is not (or the
 * reverse) fails here instead of silently taking the other route.
 */
export async function returnToAskFromEditorPanels(page: Page, via: 'card' | 'top-bar') {
  if (via === 'card') {
    const reopen = askCanvasStatus(page).getByRole('button', { name: ASK_COPY.openAsk, exact: true });
    await expectCcHitTarget(reopen);
    await reopen.click();
    return;
  }
  const entry = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await expectCcHitTarget(entry);
  // The entry is on screen, so the shell has settled the panels presentation: an idle Ask has no card.
  await expect(askCanvasStatus(page)).toHaveCount(0);
  await entry.click();
}

/**
 * UX10 A2: after a request, Mark Area is one of Ask's options inside More Options, unless the
 * runtime asked for an area (then it is the one answer above the box). This opens it from there.
 */
export async function startMarkAreaFromOptions(host: Locator) {
  await revealAskOptions(host);
  const mark = host.getByRole('button', { name: ASK_COPY.markArea, exact: true });
  await expectCcHitTarget(mark);
  await mark.click();
}

/**
 * Specialized legacy coverage must take the explicit public exit from Ask.
 *
 * The Ask host is NOT unmounted by that exit: since `524c2233` AgentWorkspaceShell
 * keeps it mounted behind `hidden` while the legacy surface owns the visible
 * workspace, so the public contract is "Ask is no longer displayed, legacy is, and
 * the unkept Ask draft was never applied" — not "the host element disappeared".
 */
export async function openLegacyAgentRunFromAsk(page: Page) {
  const host = page.locator('[data-creative-partner-host="true"]');
  const before = await readCcDocument(page);
  // ASK6: the exit sits in Ask's one More Options disclosure below the box; opened only if closed.
  await revealAskOptions(host);
  const legacy = host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true });
  await expectCcHitTarget(legacy);
  await legacy.click();
  await expect(host).toBeHidden();
  // The legacy workspace's own region name is a literal in AgentRunWorkspace;
  // that surface exports no copy module at this baseline.
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(workspace).toBeVisible();
  // OAS M4 (decision 16): the one pace step, inside the shared opener, so the
  // reviewed-flow specs that import it change by zero lines.
  await selectAgentIntakePace(workspace, 'review');
  expect(await readCcDocument(page)).toEqual(before);
}

export async function submitPublicAsk(page: Page, text: string, expectedReview: 'complete' | 'partial' = 'complete') {
  const host = page.locator('[data-creative-partner-host="true"]');
  await host.locator('[data-ask-composer="true"]').fill(text);
  const submit = host.locator('form button[type="submit"]');
  await expectCcHitTarget(submit);
  await submit.click();
  const keep = host.getByRole('button', {
    name: expectedReview === 'partial' ? ASK_COPY.keepPartial : ASK_COPY.keep,
    exact: true,
  });
  await expect(keep).toBeEnabled();
  return keep;
}

export async function keepPublicAsk(page: Page, undo: number) {
  const keep = page.locator('[data-creative-partner-host="true"]').getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(undo);
  return (await readCcDocument(page))!;
}

/** Revision is monotonic across replay; content and resource bytes must agree. */
export function cpDocumentContent(snapshot: NonNullable<Awaited<ReturnType<typeof readCcDocument>>>) {
  const { revision: _revision, undo: _undo, redo: _redo, ...content } = snapshot;
  return content;
}
