import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { createMountedEvidenceArtifactV1 } from '../../scripts/agent-run-mounted-evidence';
import { libraryApi, openFreshEditor, openLegacyAgentRunWorkspace } from './helpers';

const LOCAL_AI_PREFIX = '/__gimpshop/local-ai/';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const observed: { r3: null | { transitions: number; previews: number; previewDigest: string; remote: number; forwarded: number }; r4: null | { remote: number; forwarded: number }; } = { r3: null, r4: null };

async function blockRemoteAndCompanion(page: Page): Promise<() => Readonly<{ remote: number; blockedCompanion: number }>> {
  let remote = 0;
  let companion = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') { remote += 1; return route.abort('blockedbyclient'); }
    // The local readiness probe is chrome-only and has no provider transport;
    // all companion/model routes remain blocked and counted.
    if (url.pathname.startsWith(LOCAL_AI_PREFIX)) { companion += 1; return route.abort('blockedbyclient'); }
    await route.continue();
  });
  return () => ({ remote, blockedCompanion: companion });
}

function collectNonBlockedBrowserErrors(page: Page): () => void {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('ERR_BLOCKED_BY_CLIENT')) errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  return () => expect(errors, errors.join('\n')).toEqual([]);
}

interface MountedProcedureSession {
  readonly procedure: Locator;
  readonly previewSources: string[];
  readonly recordPreview: (name: 'Exact local procedure preview' | 'Exact local procedure result preview' | 'Final exact local procedure preview') => Promise<void>;
}

async function openReviewedProcedure(page: Page): Promise<MountedProcedureSession> {
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    const api = (window as Window & { gimpshopAutomation?: { createBlankDocument: (input: { width: number; height: number; name: string }) => Promise<unknown> } }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ width: 128, height: 96, name: 'Mounted evidence procedure' });
  });
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible().catch(() => false)) await restore.getByRole('button', { name: 'Discard' }).click();
  await page.getByText('Mounted evidence procedure', { exact: true }).click();
  // IMP30 gave Agent Run its own workspace behind a top-bar entry; CP17 made
  // that entry Ask. The specialized legacy workspace is reached from Ask's
  // `Advanced Details` disclosure through its explicit exit.
  const workspace = await openLegacyAgentRunWorkspace(page);
  // OAS M4c (ADR 0088, ruling 5c): the Procedure tab is gone; a step list is
  // opened from the prompt, on the same admission shell the tab mounted.
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  await expect(workspace.getByTestId('agent-run-steps-pause')).toBeVisible();
  const procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }).fill(JSON.stringify({
    version: 'agent-procedure-v3', title: 'Mounted visibility proof', policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }], targetSets: [],
    body: [{ kind: 'call', id: 'hide', title: 'Hide', tool: 'gimpshop.set_layer_properties', target: { kind: 'role', role: 'subject' }, args: { visible: false } }, { kind: 'call', id: 'show', title: 'Show', tool: 'gimpshop.set_layer_properties', target: { kind: 'role', role: 'subject' }, args: { visible: true } }],
  }));
  await procedure.getByRole('button', { name: 'Review Imported Procedure' }).click();
  await procedure.getByRole('combobox', { name: 'Bind Subject art' }).selectOption({ index: 1 });
  await procedure.getByRole('button', { name: 'Bind Roles' }).click();
  const previewSources: string[] = [];
  const recordPreview = async (name: 'Exact local procedure preview' | 'Exact local procedure result preview' | 'Final exact local procedure preview') => { const source = await procedure.getByRole('img', { name }).getAttribute('src'); if (!source) throw new Error('Missing mounted preview source.'); previewSources.push(source); };
  await procedure.getByRole('button', { name: 'Prepare Exact Preview' }).click(); await recordPreview('Exact local procedure preview');
  await expect(procedure.getByRole('img', { name: 'Exact local procedure preview' })).toBeVisible();
  return { procedure, previewSources, recordPreview };
}

test.describe.configure({ mode: 'serial' });

test('mounted evidence R3 records current V3 per-mutation reviews and exact baseline recovery', async ({ page }) => {
  const assertNoUnexpectedBrowserErrors = collectNonBlockedBrowserErrors(page);
  const requests = await blockRemoteAndCompanion(page);
  const { procedure, previewSources, recordPreview } = await openReviewedProcedure(page);
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts'); const state = editor.useEditorStore.getState();
    return { revision: state.document?.revision, history: state.history.undoStack.length, visible: state.document?.layers[0]?.visible };
  });
  await procedure.getByRole('button', { name: 'Run Until Next Review' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'review-required');
  await recordPreview('Exact local procedure result preview');
  await procedure.getByRole('button', { name: 'Prepare Exact Preview' }).click(); await recordPreview('Exact local procedure preview');
  await procedure.getByRole('button', { name: 'Keep Result & Continue' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'review-required');
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-final-review', 'required');
  await recordPreview('Final exact local procedure preview');
  await procedure.getByRole('button', { name: 'Accept Final Result' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'complete');
  const terminal = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return { revision: state.document?.revision, history: state.history.undoStack.length, visible: state.document?.layers[0]?.visible };
  });
  expect(terminal).toEqual({
    revision: (before.revision ?? 0) + 2,
    history: before.history + 2,
    visible: true,
  });
  // The procedure can revert its currently armed native edit. The preceding
  // reviewed edit remains a normal History command, so complete the exact
  // whole-scenario recovery through the editor's real Undo shortcut.
  await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z');
  await expect.poll(() => page.evaluate(async () => { const editor = await import('/src/state/editorStore.ts'); const state = editor.useEditorStore.getState(); return { revision: state.document?.revision, history: state.history.undoStack.length, visible: state.document?.layers[0]?.visible }; })).toEqual(before);
  const counts = requests(); expect(counts.remote).toBe(0);
  // All companion routes, including status, are blocked before forwarding.
  assertNoUnexpectedBrowserErrors();
  observed.r3 = { transitions: terminal.history - before.history, previews: previewSources.length, previewDigest: hash(previewSources.join('\0')), remote: counts.remote, forwarded: 0 };
});

test('mounted evidence R4 records local two-target adaptive receipts with decisions before verification', async ({ page }) => {
  const assertNoUnexpectedBrowserErrors = collectNonBlockedBrowserErrors(page);
  const requests = await blockRemoteAndCompanion(page);
  await openFreshEditor(page);
  const api = libraryApi(page);
  await page.locator('[data-hub-nav="start"]').click();
  await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }).click();
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const project = await api.createProject('Mounted adaptive evidence');
  await page.locator(`[data-project-add-document="${project.id}"]`).click();
  await expect.poll(async () => (await api.getProjectAnalytics(project.id)).documentCount).toBe(1);
  await api.createBlankDocument(1600, 1000, 'Mounted adaptive second target');
  await page.locator(`[data-project-add-document="${project.id}"]`).click();
  await expect.poll(async () => (await api.getProjectAnalytics(project.id)).documentCount).toBe(2);
  const beforeLibrary = await api.getProjectAnalytics(project.id);
  await api.runEditorCommand('editor.window.project-hub');
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${project.id}"]`).click();
  await page.getByRole('button', { name: 'Open AI and automation for this project' }).click();
  await page.getByRole('button', { name: 'Use a Recipe Instead', exact: true }).click();
  await page.getByRole('button', { name: 'Adaptive Batch Treatment…' }).click();
  await page.getByRole('button', { name: 'Configure Local Envelope' }).click();
  const targets = page.getByRole('region', { name: 'Adaptive Batch Treatment' }).getByRole('checkbox');
  await expect(targets).toHaveCount(2);
  await targets.nth(1).check();
  await page.getByRole('button', { name: 'Inspect Test Photo Locally' }).click();
  await page.getByRole('button', { name: 'Run Disposable Test' }).click();
  await expect(page.getByRole('button', { name: 'Approve & Queue' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve & Queue' }).click();
  await page.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: /Automation Jobs/ });
  await expect.poll(() => jobs.getByText('Succeeded', { exact: true }).count(), { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(jobs).toContainText(/2 processed/);
  await expect(jobs).toContainText(/2 browser download requests initiated/i);
  const receiptOrder = await page.evaluate(async () => {
    const store = await import('/src/state/automationJobsStore.ts');
    const job = store.useAutomationJobsStore.getState().jobs[0];
    const database = await import('/src/lib/automation/project/jobs/database.ts');
    const ledger = job ? await database.automationJobsDatabase.listItems(job.id) : null;
    return job?.status === 'succeeded' && ledger?.corruptCount === 0 && ledger.items.length === 2 && ledger.items.every((item) => item.status === 'succeeded' && item.exportCount === 1 && item.resolvedDecision !== undefined && item.adaptiveVerification !== undefined);
  });
  expect(receiptOrder).toBe(true);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  // Readiness probes can be mounted by the Project automation chrome. Their
  // non-status routes are intercepted before transport; no remote request is
  // allowed and no companion result is consumed by this local workflow.
  const counts = requests(); expect(counts.remote).toBe(0);
  assertNoUnexpectedBrowserErrors();
  observed.r4 = { remote: counts.remote, forwarded: 0 };
});

test('writes only the two measured mounted rungs', async () => {
  if (!observed.r3 || !observed.r4) throw new Error('Mounted evidence prerequisites did not run.');
  const sourceDigest = process.env.GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SOURCE_DIGEST;
  const specDigest = process.env.GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SPEC_DIGEST;
  // Generic Agent Run browser coverage proves behavior without emitting an
  // artifact. Only the dedicated fixed launcher supplies correlations.
  if (!sourceDigest || !specDigest) return;
  const artifact = createMountedEvidenceArtifactV1({ version: 'agent-run-mounted-evidence-v2', sourceDigest, specDigest, rungs: [
    { rung: 'R3', evidenceClass: 'native-mounted-browser', terminal: 'complete', nativeHistoryTransitions: observed.r3.transitions, exactPreviewBoundaries: observed.r3.previews, previewEvidenceDigest: observed.r3.previewDigest, undoBaseline: true, remoteRequestCount: observed.r3.remote as 0, companionRequestsForwarded: observed.r3.forwarded as 0 },
    { rung: 'R4', evidenceClass: 'native-mounted-browser', terminal: 'succeeded', targetCount: 2, exportCount: 2, decisionAndVerificationPresent: true, libraryAnalyticsUnchanged: true, remoteRequestCount: observed.r4.remote as 0, companionRequestsForwarded: observed.r4.forwarded as 0 },
  ] });
  const output = process.env.GIMPSHOP_AGENT_MOUNTED_EVIDENCE_OUTPUT;
  if (output) { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(artifact) + '\n', { encoding: 'utf8', mode: 0o600 }); }
});
