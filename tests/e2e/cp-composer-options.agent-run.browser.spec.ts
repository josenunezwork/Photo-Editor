import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

import { installReadyCompanion } from './agent-run-support';
import { collectBrowserErrors, openFreshEditor, openLayeredSample } from './helpers';
import { openPublicAsk } from './cp-acceptance-fixtures';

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
  const pacing = ask.getByText(ASK_COPY.moreOptions, { exact: true });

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
