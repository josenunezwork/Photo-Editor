import { expect, test } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { KEYLESS_LOCAL_PLANNER_STARTERS_V1 } from '@/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation';
import { AUTOPILOT_COPY, AUTOPILOT_PREREQUISITE_ACTION_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import { AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY } from '@/ui/automation/agentRun/workspace/copy';
import {
  askHost,
  collectBrowserErrors,
  endAskAndOpenLegacyAgentRun,
  expectHitTarget,
  getStatus,
  openFreshEditor,
  selectAgentIntakePace,
} from './helpers';

const WARM_VINTAGE_STARTER = KEYLESS_LOCAL_PLANNER_STARTERS_V1.find(
  (starter) => starter.id === 'plan-warm-vintage',
);
if (WARM_VINTAGE_STARTER === undefined) {
  throw new Error('The keyless warm-vintage starter is missing from the catalog.');
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 720 }]) {
  test(`prerequisite navigation preserves the request and prepared review is reachable at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }).click();
    await expect(askHost(page).locator('[data-ask-composer="true"]')).toBeVisible();
    const workspace = await endAskAndOpenLegacyAgentRun(page);
    await selectAgentIntakePace(workspace, 'dont-stop');
    const goal = workspace.locator('#agent-run-goal');
    const makeIt = workspace.getByTestId('agent-run-make-it');
    const starters = workspace.getByTestId('agent-run-goal-help');
    const summary = starters.locator(
      "summary[aria-label='Goal starters and recent goals']",
    );
    await expect(makeIt).toBeVisible();
    await expect(makeIt).toBeInViewport();
    await expect(starters).not.toHaveAttribute('open');

    await goal.fill('Improve tone and color, and skip the review.');
    await expect(workspace.getByTestId('agent-run-goal-preflight')).not.toBeEmpty();
    await goal.fill('Set the active layer opacity to 50%.');
    await expect(workspace.getByTestId('agent-run-goal-preflight')).toBeEmpty();
    await expect(goal).not.toHaveAttribute('aria-describedby', /agent-run-goal-verdict/);
    await expect(workspace.getByTestId('agent-ghost-storyboard')).toHaveCount(0);
    const intake = workspace.locator('[data-agent-one-intake="true"]');
    const blocker = intake.getByText(AUTOPILOT_COPY.localDocumentRequired, {
      exact: true,
    });
    const openDocument = intake.getByRole('button', {
      name: AUTOPILOT_PREREQUISITE_ACTION_COPY.document,
      exact: true,
    });
    await expect(makeIt).toBeVisible();
    await expect(makeIt).toBeInViewport();
    await expect(makeIt).toBeDisabled();
    await expect(blocker).toBeVisible();
    await expect(blocker).toBeInViewport();
    await expect(openDocument).toBeVisible();
    await expect(openDocument).toBeInViewport();
    await expect(makeIt).toHaveAttribute(
      'aria-describedby',
      expect.stringContaining('agent-run-blocker-description'),
    );
    await page.screenshot({
      path: testInfo.outputPath('make-it-blocker.png'),
    });

    await goal.fill('');
    await summary.scrollIntoViewIfNeeded();
    await expect(summary).toBeInViewport();
    await summary.press('Enter');
    await expect(starters).toHaveAttribute('open', '');
    await expect(summary).toBeFocused();
    const warmVintage = starters.getByRole('button', {
      name: new RegExp(`^${WARM_VINTAGE_STARTER.title}\\b`),
    });
    await expect(warmVintage).toBeVisible();
    await warmVintage.press('Enter');
    await expect(goal).toHaveValue(WARM_VINTAGE_STARTER.goal);
    await expect(goal).toBeFocused();
    await expect(starters).not.toHaveAttribute('open');
    await goal.fill('Set the active layer opacity to 50%.');

    await expectHitTarget(openDocument);
    await openDocument.click();
    await expect(page.locator('#project-hub')).toBeVisible();
    await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
    await expect(page.locator('[data-agent-workspace-preserved="hidden"]')).toHaveCount(1);
    expect((await getStatus(page)).document).toBeNull();
    await expect(page.locator('[data-agent-instant-window="live"]')).toHaveCount(0);

    await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas', exact: true }).click();
    await expect(workspace).toBeVisible();
    await expect(goal).toHaveValue('Set the active layer opacity to 50%.');
    await expect(workspace.locator('[data-agent-run-pace="dont-stop"]')).toBeChecked();
    await expect(workspace.getByTestId('agent-run-goal-preflight')).not.toBeEmpty();
    await expect(workspace.getByTestId('agent-ghost-storyboard')).toBeVisible();
    await expect(workspace.getByText(AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['document-not-in-library'], { exact: true })).toBeVisible();
    const before = await getStatus(page);
    const openLibrary = workspace.getByRole('button', { name: AUTOPILOT_PREREQUISITE_ACTION_COPY.project, exact: true });
    await expectHitTarget(openLibrary);
    await openLibrary.click();
    await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
    await expect(page.locator('[data-agent-workspace-preserved="hidden"]')).toHaveCount(1);
    await page.locator('[data-hub-tab-card]').click();
    await expect(workspace).toBeVisible();
    await expect(goal).toHaveValue('Set the active layer opacity to 50%.');
    await expect(workspace.locator('[data-agent-run-pace="dont-stop"]')).toBeChecked();
    await expect(workspace.getByTestId('agent-run-make-it')).toBeDisabled();
    await expect(page.locator('[data-agent-instant-window="live"]')).toHaveCount(0);
    expect((await getStatus(page)).history).toEqual(before.history);
    expect((await getStatus(page)).document).toEqual(before.document);

    await selectAgentIntakePace(workspace, 'review');
    await expect(openLibrary).toHaveCount(0);
    const outerScroll = await page.locator('main').evaluate(element => element.scrollTop);
    await workspace.getByRole('button', { name: 'Prepare Exact Preview', exact: true }).click();
    const heading = workspace.getByRole('heading', { name: AGENT_RUN_STREAM_COPY.reviewRequired, exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview', exact: true })).toBeInViewport();
    expect(await page.locator('main').evaluate(element => element.scrollTop)).toBe(outerScroll);
    const consent = workspace.getByTestId('agent-run-interactive-s-consent');
    await expect(consent).not.toBeChecked();
    await expect(workspace.getByRole('button', { name: AGENT_RUN_STREAM_COPY.clearRunAndReceipts, exact: true })).toHaveCount(0);
    const discard = workspace.getByRole('button', { name: AGENT_RUN_STREAM_COPY.discardPreview, exact: true });
    await expectHitTarget(discard);
    await discard.click();
    await expect(consent).toHaveCount(0);
    await expect(heading).toHaveCount(0);
    expect((await getStatus(page)).history).toEqual(before.history);
    expect((await getStatus(page)).document).toEqual(before.document);
    errors.assertClean();
  });
}
