import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
} from './helpers';

const LOCAL_AI_PREFIX = '/__gimpshop/local-ai/';

interface AutomationWindow {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

type MountedState = {
  readonly history: number;
  readonly jobs: number;
  readonly opacity: number | null;
  readonly revision: number;
  readonly visible: boolean | null;
};

function procedureV3Json(): string {
  return JSON.stringify({
    version: 'agent-procedure-v3',
    title: 'Reviewed two-step visibility',
    policy: {
      review: 'after-every-mutation',
      assertionFailure: 'stop-for-review',
    },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }],
    targetSets: [],
    body: [
      {
        kind: 'call',
        id: 'hide-subject',
        title: 'Hide subject',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: false },
      },
      {
        kind: 'call',
        id: 'show-subject',
        title: 'Show subject',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: true },
      },
    ],
  });
}

function noOpProcedureV3Json(): string {
  return JSON.stringify({
    version: 'agent-procedure-v3',
    title: 'Reviewed no-op proof',
    policy: {
      review: 'after-every-mutation',
      assertionFailure: 'stop-for-review',
    },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }],
    targetSets: [],
    body: [
      {
        kind: 'call',
        id: 'already-visible',
        title: 'Keep subject visible',
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { visible: true },
      },
    ],
  });
}

function milestoneProcedureV3Json(): string {
  return milestoneProcedureV3JsonWithOpacities([9000, 8000, 7000, 6000]);
}

function milestoneProcedureV3JsonWithOpacities(
  opacitiesBps: readonly number[],
): string {
  return JSON.stringify({
    version: 'agent-procedure-v3',
    title: 'Reviewed Four Opacity Changes',
    policy: {
      review: 'human-approved-checked-local-milestones',
      assertionFailure: 'stop-for-review',
    },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }],
    targetSets: [],
    body: opacitiesBps.map((opacityBps, index) => ({
      kind: 'call',
      id: `opacity-${index}`,
      title: `Set opacity ${index + 1}`,
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { opacityBps },
    })),
  });
}

function milestoneProcedureV3JsonWithTrailingInspect(): string {
  return JSON.stringify({
    version: 'agent-procedure-v3',
    title: 'Reviewed milestone with trailing inspection',
    policy: {
      review: 'human-approved-checked-local-milestones',
      assertionFailure: 'stop-for-review',
    },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }],
    targetSets: [],
    body: [
      ...[9000, 8000, 7000, 6000].map((opacityBps, index) => ({
        kind: 'call',
        id: `opacity-${index}`,
        title: `Set opacity ${index + 1}`,
        tool: 'gimpshop.set_layer_properties',
        target: { kind: 'role', role: 'subject' },
        args: { opacityBps },
      })),
      {
        kind: 'inspect',
        id: 'terminal-contrast',
        title: 'Verify terminal contrast',
        bind: 'terminal',
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: ['contrast'] },
      },
    ],
  });
}

async function closeRemoteAndCompanionRequests(
  page: Page,
): Promise<() => Readonly<{ companion: number; remote: number }>> {
  let companion = 0;
  let remote = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      remote += 1;
      return route.abort('blockedbyclient');
    }
    if (
      url.pathname.startsWith(LOCAL_AI_PREFIX) &&
      url.pathname !== LOCAL_AI_PREFIX + 'agent/status' &&
      // IMP19 H mounts a local external-command inbox the workspace polls on
      // every dev-server session. It is a loopback panel feature, not a
      // provider dispatch, so it is outside this invariant — which exists to
      // prove a reviewed local procedure sends nothing to a companion or
      // remote provider.
      url.pathname !== LOCAL_AI_PREFIX + 'agent/inbox'
    ) {
      companion += 1;
      return route.abort('blockedbyclient');
    }
    await route.continue();
  });
  return () => ({ companion, remote });
}

async function editorAndJobsState(page: Page): Promise<MountedState> {
  return page.evaluate(async () => {
    const [editor, jobs] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/state/automationJobsStore.ts'),
    ]);
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      jobs: jobs.useAutomationJobsStore.getState().jobs.length,
      opacity: state.document?.layers[0]?.opacity ?? null,
      revision: state.document?.revision ?? -1,
      visible: state.document?.layers[0]?.visible ?? null,
    };
  });
}

async function openV3Document(
  page: Page,
  name: string,
  layered = false,
): Promise<void> {
  await openFreshEditor(page);
  if (layered) {
    await openLayeredSample(page);
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
    });
  } else {
    await page.evaluate(async (documentName) => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().setExperienceMode('pro');
      const api = (window as AutomationWindow).gimpshopAutomation;
      if (!api) throw new Error('Automation bridge unavailable.');
      await api.createBlankDocument({
        height: 96,
        name: documentName,
        width: 128,
      });
    }, name);
  }
  // The standard browser fixture gives each test a fresh context with empty
  // IndexedDB, and this helper opens the explicit document immediately. That
  // leaves no previous-tab recovery state to offer, the same invariant the V2
  // helper documents rather than probing for an optional Restore dialog.
  if (!layered) await page.getByText(name, { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
}

async function openV3(
  page: Page,
  name: string,
  procedureJson = procedureV3Json(),
  layered = false,
): Promise<Locator> {
  await openV3Document(page, name, layered);
  // IMP30 moved Agent Run out of the Pro dock into its own workspace behind a
  // top-bar entry; CP17 made that entry Ask, so the specialized legacy
  // workspace is reached through Ask's explicit `Advanced Details` exit. The
  // viewport, not the route, still selects the presentation, so narrow tests
  // need no separate path.
  const workspace: Locator = await openLegacyAgentRunWorkspace(page);
  // OAS M4c (ADR 0088, ruling 5c): the Procedure tab is gone; a step list is
  // opened from the prompt, on the same admission shell the tab mounted.
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  await expect(workspace.getByTestId('agent-run-steps-pause')).toBeVisible();
  const procedure = workspace.getByRole('region', {
    name: 'Reviewed Procedure',
  });
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(procedureJson);
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-version',
    'agent-procedure-v3',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'binding',
  );
  return procedure;
}

async function bindAndPrepare(procedure: Locator): Promise<void> {
  await procedure
    .getByRole('combobox', { name: 'Bind Subject art' })
    .selectOption({ index: 1 });
  await procedure.getByRole('button', { name: 'Bind Roles' }).click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'ready',
  );
  const approveSchedule = procedure.getByRole('button', {
    name: 'Approve Procedure M Schedule',
  });
  if (await approveSchedule.isVisible()) {
    await approveSchedule.click();
    await expect(
      procedure.getByRole('button', { name: 'Procedure M Schedule Approved' }),
    ).toBeVisible();
  }
  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'preview-ready',
  );
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure preview',
    }),
  ).toBeVisible();
}

test('mounted Procedure M requires a distinct schedule approval and reverts its whole unreviewed span', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 milestone execution proof',
    milestoneProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  await procedure
    .getByRole('combobox', { name: 'Bind Subject art' })
    .selectOption({ index: 1 });
  await procedure.getByRole('button', { name: 'Bind Roles' }).click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'ready',
  );
  const approveSchedule = procedure.getByRole('button', {
    name: 'Approve Procedure M Schedule',
  });
  const preparePreview = procedure.getByRole('button', {
    name: 'Prepare Exact Preview',
  });
  await expect(approveSchedule).toBeVisible();
  await expect(preparePreview).toBeDisabled();
  await expect(procedure).toContainText(
    /Approval required for checked-local milestones/u,
  );
  await approveSchedule.click();
  await expect(preparePreview).toBeEnabled();
  await preparePreview.click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'preview-ready',
  );
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 4,
      revision: before.revision + 4,
      jobs: 0,
    });
  await expect(
    procedure.getByRole('img', {
      name: 'Final exact local procedure preview',
    }),
  ).toBeVisible();
  await procedure
    .getByRole('button', { name: 'Revert Unreviewed Span' })
    .click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history,
      revision: before.revision,
    });
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M requires final acceptance after a trailing read at the milestone boundary', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M trailing read final review proof',
    milestoneProcedureV3JsonWithTrailingInspect(),
    true,
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);

  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 4,
      revision: before.revision + 4,
      jobs: 0,
    });
  const afterMilestone = await editorAndJobsState(page);
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure result preview',
    }),
  ).toBeVisible();

  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await procedure
    .getByRole('button', { name: 'Keep Result & Continue' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-final-review',
    'required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'Final human review required',
  );
  await expect(
    procedure.getByRole('img', {
      name: 'Final exact local procedure preview',
    }),
  ).toBeVisible();
  await expect.poll(() => editorAndJobsState(page)).toEqual(afterMilestone);

  const accept = procedure.getByRole('button', {
    name: 'Accept Final Result',
  });
  await expect(accept).toBeEnabled();
  await accept.click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'complete',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-final-review',
    'none',
  );
  await expect.poll(() => editorAndJobsState(page)).toEqual(afterMilestone);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

for (const [kind, spareCommands] of [
  ['full', 0],
  ['low', 3],
] as const) {
  test(`mounted Procedure M refuses a ${kind} History capacity before any mutation`, async ({
    page,
  }) => {
    const errors = collectBrowserErrors(page);
    const requestCounts = await closeRemoteAndCompanionRequests(page);
    const procedure = await openV3(
      page,
      `V3 Procedure M ${kind} History capacity proof`,
      milestoneProcedureV3Json(),
    );
    const before = await editorAndJobsState(page);
    await bindAndPrepare(procedure);
    await page.evaluate(async (spare) => {
      const editor = await import('/src/state/editorStore.ts');
      const history = editor.useEditorStore.getState().history;
      editor.useEditorStore.setState({
        history: {
          ...history,
          maxDepth: history.undoStack.length + spare,
        },
      });
    }, spareCommands);
    await expect.poll(() => editorAndJobsState(page)).toMatchObject(before);
    await procedure
      .getByRole('button', { name: 'Run Approved Milestone' })
      .click();
    await expect(procedure).toHaveAttribute(
      'data-agent-procedure-v3-status',
      'attention-required',
    );
    await expect(procedure.getByRole('status')).toContainText(
      'enough retained History depth',
    );
    await expect.poll(() => editorAndJobsState(page)).toMatchObject(before);
    expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
    errors.assertClean();
  });
}

test('mounted Procedure M accepts a four-edit span then reverts only its fifth native edit', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M fifth edit revert proof',
    milestoneProcedureV3JsonWithOpacities([9000, 8000, 7000, 6000, 5000]),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 4,
      revision: before.revision + 4,
      opacity: 0.6,
      jobs: 0,
    });
  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await procedure
    .getByRole('button', { name: 'Keep Result & Continue' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 5,
      revision: before.revision + 5,
      opacity: 0.5,
      jobs: 0,
    });
  await procedure.getByRole('button', { name: 'Revert Native Edit' }).click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 4,
      revision: before.revision + 4,
      opacity: 0.6,
      jobs: 0,
    });
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M stops after one partial Undo failure without auto-Redo and preserves recovery preview', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M partial Undo recovery proof',
    milestoneProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await page.evaluate(() => {
    (
      window as unknown as Record<string, unknown>
    ).__gimpshopReviewedProcedureV3Fault = { undoFailAt: 1 };
  });
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 4,
      revision: before.revision + 4,
      opacity: 0.6,
      jobs: 0,
    });
  await procedure
    .getByRole('button', { name: 'Revert Unreviewed Span' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 3,
      revision: before.revision + 3,
      opacity: 0.7,
      jobs: 0,
    });
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure recovery preview',
    }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure recovery preview',
    }),
  ).toHaveAttribute(
    'data-agent-procedure-v3-preview-revision',
    (before.revision + 3).toString(),
  );
  await expect(
    procedure.getByRole('button', {
      name: /Revert (?:Native Edit|Unreviewed Span)/u,
    }),
  ).toHaveCount(0);
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 3,
      revision: before.revision + 3,
      opacity: 0.7,
    });
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 performs two native mutations with fresh one-use reviews and a final preview', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 mounted execution proof');
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  expect(before.visible).toBe(true);
  await bindAndPrepare(procedure);

  const firstRun = procedure.getByRole('button', {
    name: 'Run Until Next Review',
  });
  await expect(firstRun).toBeEnabled();
  await firstRun.click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 1,
      revision: before.revision + 1,
      visible: false,
    });
  await expect(
    procedure.getByRole('button', { name: 'Revert Native Edit' }),
  ).toBeVisible();

  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'preview-ready',
  );
  const continueButton = procedure.getByRole('button', {
    name: 'Keep Result & Continue',
  });
  await expect(continueButton).toBeEnabled();
  await continueButton.click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 2,
      revision: before.revision + 2,
      visible: true,
    });

  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-final-review',
    'required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'Final human review required',
  );
  await expect(
    procedure.getByRole('img', {
      name: 'Final exact local procedure preview',
    }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('button', { name: 'Accept Final Result' }),
  ).toBeEnabled();
  await procedure.getByRole('button', { name: 'Accept Final Result' }).click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'complete',
  );
  await expect(
    procedure.getByRole('img', {
      name: 'Final exact local procedure preview',
    }),
  ).toBeVisible();
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 2,
      revision: before.revision + 2,
      visible: true,
    });
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 Revert uses the exact native History command and fails closed after History drift', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 native revert proof');
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  const revert = procedure.getByRole('button', { name: 'Revert Native Edit' });
  await expect(revert).toBeVisible();
  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'preview-ready',
  );
  await expect(revert).toBeVisible();
  await revert.click();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();

  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(revert).toBeVisible();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const history = editor.useEditorStore.getState().history;
    editor.useEditorStore.setState({
      history: {
        ...history,
        undoStack: [...history.undoStack],
        redoStack: [...history.redoStack],
      },
    });
  });
  await revert.click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'exact document, checkpoint, or History witness changed',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-checkpoint',
    'retained',
  );
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M retains a recovery preview and rollback-only Revert when publication loses its successor digest', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M post-publication digest recovery proof',
    milestoneProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await page.evaluate(() => {
    (
      window as unknown as Record<string, unknown>
    ).__gimpshopReviewedProcedureV3Fault = {
      postPublication: 'no-successor',
    };
  });
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 1,
      revision: before.revision + 1,
      opacity: 0.9,
      jobs: 0,
    });
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure recovery preview',
    }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('button', { name: 'Revert Native Edit' }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('button', { name: 'Keep Result & Continue' }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Run Approved Milestone' }),
  ).toBeDisabled();
  await procedure.getByRole('button', { name: 'Revert Native Edit' }).click();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M keeps recovery preview and rollback-only Revert when checkpoint persistence fails', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M persist recovery proof',
    milestoneProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await page.evaluate(() => {
    (
      window as unknown as Record<string, unknown>
    ).__gimpshopReviewedProcedureV3Fault = { persist: 'fail' };
  });
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 1,
      revision: before.revision + 1,
      opacity: 0.9,
      jobs: 0,
    });
  await expect(
    procedure.getByRole('img', {
      name: 'Exact local procedure recovery preview',
    }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('button', { name: 'Revert Native Edit' }),
  ).toBeVisible();
  await expect(
    procedure.getByRole('button', { name: 'Keep Result & Continue' }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Run Approved Milestone' }),
  ).toBeDisabled();
  await procedure.getByRole('button', { name: 'Revert Native Edit' }).click();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 invalidates an ABA preview and settles Stop after native publication', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 ABA and Stop proof');
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  await bindAndPrepare(procedure);
  const run = procedure.getByRole('button', { name: 'Run Until Next Review' });
  await expect(run).toBeEnabled();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const original = editor.useEditorStore.getState().document;
    if (!original) throw new Error('Document unavailable.');
    editor.useEditorStore.setState({ document: { ...original } });
    editor.useEditorStore.setState({ document: original });
  });
  await expect(run).toBeDisabled();
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();

  await bindAndPrepare(procedure);
  const beforeStop = await editorAndJobsState(page);
  expect(beforeStop.jobs).toBe(0);
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3DigestGateSeen = false;
    state.__v3ReleaseDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, 'digest', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['digest']>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const isCommandWitness = Boolean(
          bytes &&
          new TextDecoder()
            .decode(bytes)
            .includes('"domain":"command-witness"'),
        );
        const output = await original(...args);
        if (isCommandWitness && state.__v3DigestGateSeen !== true) {
          state.__v3DigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await run.click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      revision: beforeStop.revision + 1,
      visible: false,
    });
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Record<string, unknown>).__v3DigestGateSeen,
      ),
    )
    .toBe(true);
  const stop = procedure.getByRole('button', { name: 'Stop' });
  await expect(stop).toBeEnabled();
  await stop.click();
  await page.evaluate(() => {
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseDigestGate;
    if (typeof release === 'function') release();
  });
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'Stop settled after a proven native edit',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-checkpoint',
    'retained',
  );
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M Stop settles a partial checked-local span for local review and Revert', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M partial Stop proof',
    milestoneProcedureV3JsonWithOpacities([9000, 8000, 7000, 6000, 5000]),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3PartialSpanDigestGateSeen = false;
    state.__v3ReleasePartialSpanDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, 'digest', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['digest']>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const isMutationReceipt =
          bytes &&
          new TextDecoder().decode(bytes).includes('"kind":"mutation"');
        const output = await original(...args);
        if (isMutationReceipt && state.__v3PartialSpanDigestGateSeen !== true) {
          state.__v3PartialSpanDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 1,
      revision: before.revision + 1,
      opacity: 0.9,
      jobs: 0,
    });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3PartialSpanDigestGateSeen,
      ),
    )
    .toBe(true);
  await procedure.getByRole('button', { name: 'Stop' }).click();
  await page.evaluate(() => {
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleasePartialSpanDigestGate;
    if (typeof release === 'function') release();
  });
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'Stop settled after a proven native edit',
  );
  await procedure.getByRole('button', { name: 'Revert Native Edit' }).click();
  await expect.poll(() => editorAndJobsState(page)).toMatchObject(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted legacy after-every-mutation requires one review and reverts exactly one native edit', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 legacy one edit review proof');
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 1,
      revision: before.revision + 1,
      visible: false,
      jobs: 0,
    });
  await expect(
    procedure.getByRole('button', { name: 'Revert Unreviewed Span' }),
  ).toHaveCount(0);
  await procedure.getByRole('button', { name: 'Revert Native Edit' }).click();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 recovers to fresh role binding after a native semantic no-op', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 no-op recovery proof',
    noOpProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  expect(before).toMatchObject({ jobs: 0, visible: true });
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'binding',
  );
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 rejects a final preview whose exact document drifts during digest', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 final preview drift proof');
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  // Quiet ground: preview preparation itself digests review-witness bytes
  // since the IMP43 resolution lifecycle, so arm the digest gate only after
  // the prepared preview has enabled the final-review action. Armed earlier,
  // the gate catches the preparation's own digest and deadlocks the button
  // this test is about to click.
  await expect(
    procedure.getByRole('button', { name: 'Keep Result & Continue' }),
  ).toBeEnabled();
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3FinalDigestGateSeen = false;
    state.__v3ReleaseFinalDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, 'digest', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['digest']>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const isFinalPreviewDigest =
          bytes &&
          new TextDecoder()
            .decode(bytes)
            .includes('gimpshop/review-witness/v3');
        const output = await original(...args);
        if (isFinalPreviewDigest && state.__v3FinalDigestGateSeen !== true) {
          state.__v3FinalDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole('button', { name: 'Keep Result & Continue' })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3FinalDigestGateSeen,
      ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseFinalDigestGate;
    if (typeof release === 'function') release();
  });
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    /^(?:attention-required|binding)$/,
  );
  await expect(
    procedure.getByRole('img', { name: 'Final exact local procedure preview' }),
  ).toHaveCount(0);
  const reboundRole = procedure.getByRole('combobox', {
    name: 'Bind Subject art',
  });
  await expect(reboundRole).toBeEnabled();
  await reboundRole.selectOption({ index: 1 });
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted V3 clears prior Revert authority when a later checkpoint settlement drifts', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, 'V3 settlement drift proof');
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'review-required',
  );
  await procedure
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'preview-ready',
  );
  const beforeSecond = await editorAndJobsState(page);
  expect(beforeSecond).toMatchObject({
    revision: before.revision + 1,
    visible: false,
    jobs: 0,
  });
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3SettlementDigestGateSeen = false;
    state.__v3ReleaseSettlementDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, 'digest', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['digest']>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const digestInput = bytes ? new TextDecoder().decode(bytes) : '';
        const isSecondMutationReceipt =
          digestInput.includes('gimpshop/receipt/v3') &&
          digestInput.includes('"kind":"mutation"') &&
          digestInput.includes('"nodeId":"show-subject"');
        const output = await original(...args);
        if (
          isSecondMutationReceipt &&
          state.__v3SettlementDigestGateSeen !== true
        ) {
          state.__v3SettlementDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole('button', { name: 'Keep Result & Continue' })
    .click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({ revision: beforeSecond.revision + 1, visible: true });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3SettlementDigestGateSeen,
      ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layerId = state.document?.activeLayerId;
    if (!layerId) throw new Error('Active layer unavailable.');
    state.setLayerOpacity(layerId, 0.5);
    editor.useEditorStore.getState().undo();
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseSettlementDigestGate;
    if (typeof release === 'function') release();
  });
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'Document or History changed while the native command settled',
  );
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();
  await expect(
    procedure.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toBeDisabled();
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test('mounted Procedure M clears an earlier span when a later native settlement has ABA History drift', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    'V3 Procedure M terminal witness drift proof',
    milestoneProcedureV3JsonWithOpacities([9000, 8000]),
  );
  const before = await editorAndJobsState(page);
  await bindAndPrepare(procedure);
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3MTerminalDigestGateSeen = false;
    state.__v3ReleaseMTerminalDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, 'digest', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['digest']>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const digestInput = bytes ? new TextDecoder().decode(bytes) : '';
        const isSecondMutationReceipt =
          digestInput.includes('gimpshop/receipt/v3') &&
          digestInput.includes('"kind":"mutation"') &&
          digestInput.includes('"nodeId":"opacity-1"');
        const output = await original(...args);
        if (
          isSecondMutationReceipt &&
          state.__v3MTerminalDigestGateSeen !== true
        ) {
          state.__v3MTerminalDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole('button', { name: 'Run Approved Milestone' })
    .click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      history: before.history + 2,
      revision: before.revision + 2,
      opacity: 0.8,
      jobs: 0,
    });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3MTerminalDigestGateSeen,
      ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layerId = state.document?.activeLayerId;
    if (!layerId) throw new Error('Active layer unavailable.');
    state.setLayerOpacity(layerId, 0.5);
    editor.useEditorStore.getState().undo();
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseMTerminalDigestGate;
    if (typeof release === 'function') release();
  });
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-v3-status',
    'attention-required',
  );
  await expect(procedure.getByRole('status')).toContainText(
    'no exact recovery witness remains',
  );
  await expect(
    procedure.getByRole('button', {
      name: /Revert (?:Native Edit|Unreviewed Span)/u,
    }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Keep Result & Continue' }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Bind Roles' }),
  ).toBeEnabled();
  const clear = procedure.getByRole('button', { name: 'Clear Procedure' });
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(procedure).not.toHaveAttribute(
    'data-agent-procedure-version',
    'agent-procedure-v3',
  );
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});
