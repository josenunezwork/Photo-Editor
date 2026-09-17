// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { admitAgentProcedureWorkspacePolicyV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';

import { ReviewedProcedureWorkspaceV3 } from './ReviewedProcedureWorkspaceV3';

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
  title: 'Even out the mood board',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [
    {
      kind: 'inspect',
      id: 'measure',
      title: 'Measure contrast',
      bind: 'before',
      tool: 'gimpshop.inspect_image',
      args: { scope: 'document', metrics: ['contrast'] },
    },
    {
      kind: 'call',
      id: 'warm',
      title: 'Warm the subject',
      tool: 'gimpshop.set_layer_properties',
      target: { kind: 'role', role: 'subject' },
      args: { opacityBps: 5_000 },
    },
  ],
} as const;

async function admitted() {
  const value = await admitAgentProcedureWorkspacePolicyV3(procedure);
  if (value.status !== 'admitted') throw new Error(`Expected admission, got ${value.code}`);
  return value;
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, dirty: false });
});

describe('Reviewed Procedure V3 provenance disclosure', () => {
  it('mounts the lazily-loaded provenance card on expansion and shows the tool list, class rows, and advisory sentence', async () => {
    const admission = await admitted();
    const user = userEvent.setup();
    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={{} as CanvasActions}>
          <ReviewedProcedureWorkspaceV3
            procedure={admission.procedure}
            audit={admission.audit}
            executionAvailable
            acquireExecutionLease={() => null}
            onClear={vi.fn()}
          />
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    // Collapsed by default: the card's own text is not yet in the document.
    expect(screen.queryByText(/closed to exactly two tools/i)).toBeNull();

    await user.click(
      screen.getByText(
        'What this procedure calls, and how it compares to your operation policy',
      ),
    );

    await screen.findByText(/gimpshop\.inspect_image, gimpshop\.set_layer_properties/);
    expect(screen.getByText('inspect-document')).toBeTruthy();
    expect(screen.getByText('layer-properties')).toBeTruthy();
    expect(screen.getByText(/Agent Run preference/i)).toBeTruthy();
    expect(screen.getByText(/this procedure still reviews every mutation/i)).toBeTruthy();
  });
});
