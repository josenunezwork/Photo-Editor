import { expect, test, type Locator } from '@playwright/test';

import {
  STEPS_INTAKE_FIXTURE_V1,
  STEPS_INTAKE_FIXTURE_V3,
} from '@/ui/automation/agentRun/autopilot/steps/stepsIntakeFixtures';
import { AUTOPILOT_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { STEPS_PAUSE_COPY } from '@/ui/automation/agentRun/autopilot/steps/stepsPauseCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

import {
  installReadyCompanion,
  openAgentRun,
  openSteps,
  primaryAgentAction,
} from './agent-run-support';
import { collectBrowserErrors, openFreshEditor, openLayeredSample, selectAgentIntakePace } from './helpers';
import { openPublicAsk } from './cp-acceptance-fixtures';

async function admitProcedure(
  workspace: Locator,
  source: string,
): Promise<Locator> {
  const procedure = workspace.getByRole('region', {
    exact: true,
    name: 'Reviewed Procedure',
  });
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(source);
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  return procedure;
}

test('UX13 Steps keeps legacy V1 reviewable but only V3 re-enables the checked-local Make It intake', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'UX13 checked-local Steps admission');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await selectAgentIntakePace(workspace, 'dont-stop');
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Settle this checked-local task through reviewed steps.');
  await expect(primaryAgentAction(workspace)).toBeEnabled();

  await openSteps(workspace);
  let procedure = await admitProcedure(workspace, STEPS_INTAKE_FIXTURE_V1);
  await expect(procedure).toHaveAttribute('data-agent-procedure-status', 'ready');
  await expect(procedure.getByRole('checkbox')).toBeVisible();
  await expect(procedure.getByRole('button', { name: 'Prepare Local Preview' })).toBeDisabled();
  await expect(procedure.getByRole('button', { name: 'Run Until Next Review' })).toBeDisabled();
  expect(requestCount()).toBe(0);

  await workspace
    .getByRole('button', { name: STEPS_PAUSE_COPY.backToRequest })
    .click();
  await expect(primaryAgentAction(workspace)).toBeDisabled();
  await expect(workspace).toContainText(AUTOPILOT_COPY.legacyStepsRequireV3);

  await openSteps(workspace);
  await procedure.getByRole('button', { name: 'Clear / Replace Procedure' }).click();
  procedure = await admitProcedure(workspace, STEPS_INTAKE_FIXTURE_V3);
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-version',
    'agent-procedure-v3',
  );
  await workspace
    .getByRole('button', { name: STEPS_PAUSE_COPY.backToRequest })
    .click();
  await expect(workspace.locator('[data-agent-intake-affordance="steps"]')).toHaveAttribute(
    'data-agent-intake-steps',
    'true',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('UX13 Ask keeps a first request in its stable composer while optional pacing stays disclosed', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openFreshEditor(page);
  await openLayeredSample(page);
  const ask = await openPublicAsk(page);
  const composer = ask.locator('[data-ask-composer="true"]');
  const pacing = ask.getByText(ASK_COPY.pacingDetails, { exact: true });

  await expect(composer).toBeFocused();
  await expect(pacing).toBeVisible();
  const details = pacing.locator('xpath=..');
  await expect(details).not.toHaveAttribute('open', '');
  await composer.fill('Warm the image while preserving the neutral whites.');
  await pacing.click();
  await expect(details).toHaveAttribute('open', '');
  await expect(composer).toHaveValue(
    'Warm the image while preserving the neutral whites.',
  );
  await pacing.click();
  await expect(details).not.toHaveAttribute('open', '');
  await expect(composer).toHaveValue(
    'Warm the image while preserving the neutral whites.',
  );
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});
