import { expect, test } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { AUTOPILOT_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { STEPS_PAUSE_COPY } from '@/ui/automation/agentRun/autopilot/steps/stepsPauseCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { TASTE_COPY } from '@/ui/automation/agentRun/creative/partner/taste/tasteCopy';
import { AGENT_INTAKE_PACE_CHOICES_V1 } from '@/ui/automation/agentRun/workspace/agentIntakePresentationCopy';
import {
  askHost,
  collectBrowserErrors,
  endAskAndOpenLegacyAgentRun,
  expectHitTarget,
  openFreshEditor,
  selectAgentIntakePace,
  revealAskOptions,
} from './helpers';

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 720 }, { width: 390, height: 420 }]) {
  test(`request controls and the return from Steps remain reachable at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }).click();
    const ask = askHost(page);
    await expect(ask.locator('[data-ask-composer="true"]')).toBeVisible();
    const legacy = ask.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true });
    // ASK1/ASK6: before a first request the exit is one disclosure away, inside More Options (`data-ask-advanced`), and nowhere else.
    await expect(ask.locator('[data-ask-advanced="true"]')).not.toHaveAttribute('open', '');
    await revealAskOptions(ask);
    await expect(legacy).toHaveCount(1);
    await expect(legacy).toBeVisible();
    if (viewport.height >= 720) {
      // The exit is secondary by design and sits below the photo: reachable means one scroll away and then unobstructed.
      await legacy.scrollIntoViewIfNeeded();
      await expect.poll(() => legacy.evaluate(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit !== null && element.contains(hit);
      })).toBe(true);
    }
    expect(await legacy.evaluate(element => element.closest('details')?.getAttribute('data-ask-advanced'))).toBe('true');
    await expect(ask.getByRole('button', { name: ASK_COPY.markArea, exact: true })).toHaveCount(0);
    await expect(ask.getByRole('button', { name: TASTE_COPY.compare, exact: true })).toHaveCount(0);

    const workspace = await endAskAndOpenLegacyAgentRun(page);
    await selectAgentIntakePace(workspace, 'dont-stop');
    await expect(workspace.getByText(AUTOPILOT_COPY.localDocumentRequired, { exact: true })).toBeVisible();
    const makeIt = workspace.getByTestId('agent-run-make-it');
    await expect(makeIt).toBeDisabled();
    await expect(makeIt).toHaveAccessibleDescription(new RegExp(AUTOPILOT_COPY.localDocumentRequired.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const pace = workspace.getByTestId('agent-run-intake-pace');
    for (const choice of AGENT_INTAKE_PACE_CHOICES_V1) {
      const radio = pace.getByRole('radio', { name: choice.label, exact: true });
      await expectHitTarget(radio);
      const box = await radio.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await pace.getByRole('radio', { name: AGENT_INTAKE_PACE_CHOICES_V1[0]!.label, exact: true }).press('ArrowRight');
    await expect(workspace.locator('[data-agent-run-pace="plan"]')).toBeChecked();
    const goal = workspace.locator('#agent-run-goal');
    await goal.fill('Keep these words while I inspect Steps.');
    const stepsButton = workspace.locator('[data-agent-intake-affordance="steps"]');
    const outerScroll = await page.locator('main').evaluate(element => element.scrollTop);
    const closeWorkspace = page.getByRole('button', { name: 'Close the Agent workspace', exact: true });
    const headerY = (await closeWorkspace.boundingBox())!.y;
    await stepsButton.click();
    const steps = workspace.getByTestId('agent-run-steps-pause');
    await expect(steps.locator('#agent-run-steps-pause-heading')).toBeFocused();
    expect(await page.locator('main').evaluate(element => element.scrollTop)).toBe(outerScroll);
    expect((await closeWorkspace.boundingBox())!.y).toBe(headerY);
    const back = steps.getByRole('button', { name: STEPS_PAUSE_COPY.backToRequest });
    await expectHitTarget(back);
    await back.click();
    await expect(steps).toBeHidden();
    await expect(stepsButton).toBeFocused();
    expect(await page.locator('main').evaluate(element => element.scrollTop)).toBe(outerScroll);
    expect((await closeWorkspace.boundingBox())!.y).toBe(headerY);
    await expectHitTarget(stepsButton);
    await expect(goal).toHaveValue('Keep these words while I inspect Steps.');
    const bounds = await workspace.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    errors.assertClean();
  });
}
