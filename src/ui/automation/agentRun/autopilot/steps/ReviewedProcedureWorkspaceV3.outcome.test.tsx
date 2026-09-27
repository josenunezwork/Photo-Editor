// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { admitAgentProcedureWorkspacePolicyV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';

import { ReviewedProcedureWorkspaceV3 } from './ReviewedProcedureWorkspaceV3';

vi.mock('@/lib/automation/recipe/executionGate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/recipe/executionGate')>();
  return {
    ...actual,
    automationExecutionGate: new actual.AutomationExecutionGate({
      lockManager: { request: async (_name, _options, callback) => callback() },
    }),
  };
});

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

const procedure = {
  version: 'agent-procedure-v3',
  title: 'Terminal local adjustment',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [{
    kind: 'call',
    id: 'dim-subject',
    title: 'Dim subject',
    tool: 'gimpshop.set_layer_properties',
    target: { kind: 'role', role: 'subject' },
    args: { opacityBps: 5000 },
  }],
} as const;

async function admitted() {
  const value = await admitAgentProcedureWorkspacePolicyV3(procedure);
  if (value.status !== 'admitted') throw new Error(`Expected admission, got ${value.code}`);
  return value;
}

/**
 * The workspace's action buttons stay `disabled` while a run's tail work is
 * still settling — notably the primary action, whose label flips to
 * "Accept Final Result" one commit before `canRun` goes true. userEvent
 * silently swallows clicks on disabled elements, so on a contended worker a
 * find-then-click can no-op and the proof spy never fires. Wait for the
 * control to be actionable before every click on a busy-gated button.
 */
async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, name: string) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  await user.click(button);
}

async function mountReady(options: { readonly snapshot?: ReturnType<typeof vi.fn>; readonly onTerminalOutcomeProof?: ReturnType<typeof vi.fn> } = {}) {
  const admission = await admitted();
  const snapshot = options.snapshot ?? vi.fn(async () => ({
    blob: new Blob(['exact local preview'], { type: 'image/png' }),
    dataUrl: 'data:image/png;base64,abc',
    width: 32,
    height: 24,
  }));
  const acquireExecutionLease = vi.fn(() => {
    let active = true;
    return { generation: 1, isActive: () => active, release: () => { active = false; } };
  });
  const mounted = render(
    <CanvasActionsProvider>
      <ActionsRegistrar actions={{ snapshotComposite: snapshot } as unknown as CanvasActions}>
        <ReviewedProcedureWorkspaceV3
          procedure={admission.procedure}
          audit={admission.audit}
          executionAvailable
          acquireExecutionLease={acquireExecutionLease}
          onClear={vi.fn()}
          onTerminalOutcomeProof={options.onTerminalOutcomeProof}
        />
      </ActionsRegistrar>
    </CanvasActionsProvider>,
  );
  const user = userEvent.setup();
  const document = createBlankDocument(32, 24, 'Terminal proof test');
  useEditorStore.setState({ document, dirty: false });
  const select = await screen.findByLabelText('Bind Subject');
  await user.selectOptions(select, (select as HTMLSelectElement).options[1]!.value);
  await user.click(screen.getByRole('button', { name: 'Bind Roles' }));
  await screen.findByText(/Roles bound to exact local layers/i);
  await clickWhenEnabled(user, 'Prepare Exact Preview');
  await screen.findByRole('img', { name: 'Exact local procedure preview' });
  return { ...mounted, user, snapshot, acquireExecutionLease };
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, dirty: false });
});

describe('Reviewed Procedure V3 terminal outcome proof', () => {
  it('keeps a constructor-named role unbound until the person chooses a layer', async () => {
    const source = {
      ...procedure,
      roles: [{ key: 'constructor', label: 'Constructor', accepts: ['raster'] }],
      body: [{ ...procedure.body[0], target: { kind: 'role', role: 'constructor' } }],
    } as const;
    const admission = await admitAgentProcedureWorkspacePolicyV3(source);
    if (admission.status !== 'admitted') throw new Error(`Expected admission, got ${admission.code}`);
    const user = userEvent.setup();
    useEditorStore.setState({ document: createBlankDocument(32, 24, 'Constructor role'), dirty: false });
    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={{} as CanvasActions}>
          <ReviewedProcedureWorkspaceV3
            procedure={admission.procedure}
            audit={admission.audit}
            executionAvailable={false}
            acquireExecutionLease={() => null}
            onClear={vi.fn()}
          />
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );
    const select = await screen.findByLabelText('Bind Constructor') as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(2));
    expect(select.value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Bind Roles' }));
    expect(screen.queryByText(/Roles bound to exact local layers/u)).toBeNull();
    await user.selectOptions(select, select.options[1]!.value);
    await user.click(screen.getByRole('button', { name: 'Bind Roles' }));
    expect(await screen.findByText(/Roles bound to exact local layers/u)).toBeTruthy();
  });

  it('distinguishes same-name role candidates before an explicit binding', async () => {
    const admission = await admitted();
    const user = userEvent.setup();
    const document = createBlankDocument(32, 24, 'Duplicate layer names');
    const original = document.layers[0]!;
    document.layers = [original, { ...original, id: 'second-background' }];
    useEditorStore.setState({ document, dirty: false });
    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={{} as CanvasActions}>
          <ReviewedProcedureWorkspaceV3
            procedure={admission.procedure}
            audit={admission.audit}
            executionAvailable={false}
            acquireExecutionLease={() => null}
            onClear={vi.fn()}
          />
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    const select = await screen.findByLabelText('Bind Subject') as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(3));
    expect(select.options[1]?.textContent).toMatch(/Background.*Root \/ Background.*candidate 1/u);
    expect(select.options[2]?.textContent).toMatch(/Background.*Root \/ Background.*candidate 2/u);
    await user.selectOptions(select, select.options[2]!.value);
    expect(select.value).toBe('candidate-2');
    await user.click(screen.getByRole('button', { name: 'Bind Roles' }));
    expect(await screen.findByText(/Roles bound to exact local layers/u)).toBeTruthy();
  });

  it('emits the fixed parameter-free proof exactly once after final human acceptance', async () => {
    const onTerminalOutcomeProof = vi.fn();
    const { user } = await mountReady({ onTerminalOutcomeProof });

    await clickWhenEnabled(user, 'Run Until Next Review');
    await clickWhenEnabled(user, 'Accept Final Result');

    await waitFor(() => expect(onTerminalOutcomeProof).toHaveBeenCalledTimes(1));
    expect(onTerminalOutcomeProof).toHaveBeenCalledWith({
      version: 'agent-procedure-terminal-outcome-proof-v3',
      completion: 'complete',
      settlement: 'proven',
      humanReview: 'accepted',
      operationClassCounts: { inspection: 0, branch: 0, mutation: 1, assertion: 0 },
      closedActionClassCounts: { 'set-layer-opacity': 1, 'set-layer-visibility': 0 },
      assertionOutcomeCounts: { passed: 0, failed: 0 },
    });
    expect((screen.getByRole('button', { name: 'Keep Result & Continue' }) as HTMLButtonElement).disabled).toBe(true);
    expect(JSON.stringify(onTerminalOutcomeProof.mock.calls[0]![0])).not.toMatch(
      /Terminal local adjustment|subject|dim-subject|data:image|digest|revision/i,
    );
  });

  it('withholds the proof when the user clears instead of accepting the final result', async () => {
    const onTerminalOutcomeProof = vi.fn();
    const { user } = await mountReady({ onTerminalOutcomeProof });

    await clickWhenEnabled(user, 'Run Until Next Review');
    await screen.findByRole('button', { name: 'Accept Final Result' });
    await user.click(screen.getByRole('button', { name: 'Clear Procedure' }));

    expect(onTerminalOutcomeProof).not.toHaveBeenCalled();
  });

  it('withholds the proof when the final accepted document becomes stale', async () => {
    const onTerminalOutcomeProof = vi.fn();
    const { user } = await mountReady({ onTerminalOutcomeProof });

    await clickWhenEnabled(user, 'Run Until Next Review');
    await screen.findByRole('button', { name: 'Accept Final Result' });
    useEditorStore.setState({ document: createBlankDocument(32, 24, 'Replacement') });

    await waitFor(() => expect(
      screen.getByLabelText('Reviewed Procedure').getAttribute('data-agent-procedure-v3-status'),
    ).toBe('binding'));
    expect(onTerminalOutcomeProof).not.toHaveBeenCalled();
  });

  it('withholds the proof when the exact final preview cannot be captured', async () => {
    const onTerminalOutcomeProof = vi.fn();
    const snapshot = vi.fn()
      .mockResolvedValueOnce({
        blob: new Blob(['activation'], { type: 'image/png' }),
        dataUrl: 'data:image/png;base64,activation',
        width: 32,
        height: 24,
      })
      .mockResolvedValue(null);
    const { user } = await mountReady({ onTerminalOutcomeProof, snapshot });

    await clickWhenEnabled(user, 'Run Until Next Review');
    await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    expect((screen.getByRole('button', { name: 'Accept Final Result' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onTerminalOutcomeProof).not.toHaveBeenCalled();
  });
});
