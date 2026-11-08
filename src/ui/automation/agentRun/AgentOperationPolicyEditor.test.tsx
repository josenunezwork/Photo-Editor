// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createDefaultAgentOperationPolicyV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyStateV1,
  type AgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentOperationPolicyWriteResultV1 } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';

import { TooltipProvider } from '@/ui/primitives';
import { TOGGLE_GROUP_COARSE_FLOOR_CLASS } from '@/ui/primitives/ToggleGroup';

import { agentOperationPolicyBadgeV1 } from './AgentCapabilityBrowser';
import {
  AGENT_OPERATION_POLICY_STATE_HINTS_V1,
  POLICY_TRANSFER_NOTICE_ID,
  AgentOperationPolicyEditor,
} from './AgentOperationPolicyEditor';

// Radix's tooltipped controls measure themselves; jsdom has no
// ResizeObserver. Matches the stub the primitives' own suites use.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(cleanup);

function policyWith(
  entries: ReadonlyArray<readonly [AgentOperationClassV1, AgentOperationPolicyStateV1]>,
): AgentOperationPolicyV1 {
  let policy = createDefaultAgentOperationPolicyV1();
  for (const [operationClass, state] of entries) {
    const result = setAgentOperationPolicyClassV1(policy, operationClass, state);
    if (!result.ok) throw new Error('expected a legal edit');
    policy = result.policy;
  }
  return policy;
}

function readyResolution(policy: AgentOperationPolicyV1): AgentOperationPolicyResolutionV1 {
  return { origin: 'stored', policy, status: 'ready' };
}

function renderEditor(resolution: AgentOperationPolicyResolutionV1) {
  const onChange = vi.fn<(policy: AgentOperationPolicyV1) => AgentOperationPolicyWriteResultV1>(
    () => ({ ok: true }),
  );
  const onReset = vi.fn<() => AgentOperationPolicyWriteResultV1>(() => ({ ok: true }));
  // Mirrors the real tree: AppShell wraps everything in TooltipProvider, and a
  // Radix portal still inherits React context from its owner.
  render(
    <TooltipProvider>
      <AgentOperationPolicyEditor
        onChange={onChange}
        onOpenChange={() => undefined}
        onReset={onReset}
        open
        resolution={resolution}
      />
    </TooltipProvider>,
  );
  return { onChange, onReset };
}

/**
 * A host that republishes a new resolution on every accepted edit, which is
 * what `AgentRunWorkspace` does. The editor must survive its own resync.
 */
function renderHostedEditor(
  initial: AgentOperationPolicyResolutionV1,
  write: () => AgentOperationPolicyWriteResultV1 = () => ({ ok: true }),
) {
  function Host() {
    const [resolution, setResolution] = useState(initial);
    return (
      <AgentOperationPolicyEditor
        onChange={(policy) => {
          const result = write();
          if (result.ok) setResolution({ origin: 'stored', policy, status: 'ready' });
          return result;
        }}
        onOpenChange={() => undefined}
        onReset={() => ({ ok: true })}
        open
        resolution={resolution}
      />
    );
  }
  render(
    <TooltipProvider>
      <Host />
    </TooltipProvider>,
  );
}

describe('AgentOperationPolicyEditor', () => {
  // UX9 G9. The policy rows are the densest control in this dialog and were 28 px
  // tall on a touch screen; the primitive's coarse floor is opt-in because the
  // 40 px tool options bar cannot take it.
  it('gives each policy toggle the 44px coarse-pointer floor', () => {
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));

    const items = document.querySelectorAll('[role="radiogroup"] [role="radio"], [role="radiogroup"] button');

    expect(items.length).toBeGreaterThan(0);
    for (const item of Array.from(items)) {
      expect(item.className).toContain(TOGGLE_GROUP_COARSE_FLOOR_CLASS);
    }
  });

  it('renders one row for each of the 24 operation classes', () => {
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    const rows = document.querySelectorAll('[data-agent-operation-policy-class]');
    expect(rows).toHaveLength(24);
    expect(AGENT_OPERATION_CLASS_IDS_V1).toHaveLength(24);
    for (const id of AGENT_OPERATION_CLASS_IDS_V1) {
      expect(document.querySelector(`[data-agent-operation-policy-class="${id}"]`)).not.toBeNull();
    }
    expect(document.querySelector('[data-agent-operation-policy-class="text-content-update"]')).not.toBeNull();
  });

  it('reports content-free counts and persists an explicit tightening', async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    expect(screen.getByText(/tightens 0 of 24 classes/i)).toBeTruthy();

    const row = document.querySelector(
      '[data-agent-operation-policy-class="canvas-size"]',
    ) as HTMLElement;
    await user.click(within(row).getByRole('radio', { name: /Document Geometry: Block/i }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.classes['canvas-size']).toBe('block');
    // Every other class keeps its baseline; a tightening is never a sweep.
    expect(next.classes['text-creation']).toBe('allow');
  });

  it('surfaces the gallery badge copy for ask and block, and nothing for allow', () => {
    expect(agentOperationPolicyBadgeV1('block')?.label).toBe('Blocked by Your Policy');
    expect(agentOperationPolicyBadgeV1('ask')?.label).toBe('Always Ask');
    expect(agentOperationPolicyBadgeV1('allow')).toBeNull();
    expect(agentOperationPolicyBadgeV1(undefined)).toBeNull();
  });

  it('renders a degraded notice that has no dismiss control', () => {
    renderEditor(unreadableAgentOperationPolicyResolutionV1('policy-document-checksum-mismatch'));
    const notice = screen.getByTestId('agent-operation-policy-degraded');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('integrity check');
    expect(notice.textContent).toContain('nothing is blocked');
    expect(notice.textContent).toContain('left untouched');
    expect(within(notice).queryAllByRole('button')).toHaveLength(0);
    // The notice is not conditional on any local dismissal state: re-rendering
    // the same resolution keeps it.
    expect(screen.getByTestId('agent-operation-policy-degraded')).toBe(notice);
  });

  it('lists exactly the classes an imported policy would loosen, and lands only on confirm', async () => {
    const user = userEvent.setup();
    const current = policyWith([
      ['canvas-size', 'block'],
      ['text-creation', 'ask'],
      ['layer-stack', 'ask'],
    ]);
    const incoming = policyWith([
      ['canvas-size', 'ask'],
      ['text-creation', 'allow'],
      ['layer-stack', 'block'],
    ]);
    const { onChange } = renderEditor(readyResolution(current));

    await user.click(screen.getByRole('textbox', { name: /Policy text/i }));
    await user.paste(serializeAgentOperationPolicyDocumentV1(incoming));
    await user.click(screen.getByRole('button', { name: 'Review Pasted Policy' }));

    const confirm = screen.getByTestId('agent-operation-policy-import-confirm');
    const loosened = confirm.querySelectorAll('[data-agent-operation-policy-loosened]');
    expect(
      [...loosened].map((node) => node.getAttribute('data-agent-operation-policy-loosened')).sort(),
    ).toEqual(['canvas-size', 'text-creation']);
    // Staging a review is not an import.
    expect(onChange).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole('button', { name: 'Replace Policy' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const applied = onChange.mock.calls[0][0];
    expect(applied.classes['canvas-size']).toBe('ask');
    expect(applied.classes['layer-stack']).toBe('block');
  });

  it('refuses a corrupt paste with a coded message and changes nothing', async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    await user.click(screen.getByRole('textbox', { name: /Policy text/i }));
    await user.paste('{ not json');
    await user.click(screen.getByRole('button', { name: 'Review Pasted Policy' }));
    expect(screen.queryByTestId('agent-operation-policy-import-confirm')).toBeNull();
    expect(screen.getByText(/Nothing was changed\./i)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('attaches the refusal to the field it belongs to, not merely beside it', async () => {
    const user = userEvent.setup();
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    const field = screen.getByRole('textbox', { name: /Policy text/i });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(field.getAttribute('aria-errormessage')).toBeNull();

    await user.click(field);
    await user.paste('{ not json');
    await user.click(screen.getByRole('button', { name: 'Review Pasted Policy' }));

    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-errormessage')).toBe(
      POLICY_TRANSFER_NOTICE_ID,
    );
    // A reference that resolves to nothing is silent, which is the defect.
    expect(
      document.getElementById(POLICY_TRANSFER_NOTICE_ID)?.textContent,
    ).toMatch(/Nothing was changed\./i);
    // The error is the error message, never a plain description as well.
    expect(field.getAttribute('aria-describedby')).toBeNull();
  });

  it('describes — rather than invalidates — an ordinary export result', async () => {
    const user = userEvent.setup();
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    await user.click(screen.getByRole('button', { name: 'Copy Policy' }));

    const field = screen.getByRole('textbox', { name: /Policy text/i });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(field.getAttribute('aria-describedby')).toBe(
      POLICY_TRANSFER_NOTICE_ID,
    );
  });

  // IMP18 lane F review fix — the host republishes a fresh policy identity on
  // every accepted edit, and the resync effect used to wipe this line on the
  // same commit that rendered it.
  it('keeps the import confirmation visible after the host republishes the imported policy', async () => {
    const user = userEvent.setup();
    const incoming = policyWith([['canvas-size', 'block']]);
    renderHostedEditor(readyResolution(createDefaultAgentOperationPolicyV1()));

    await user.click(screen.getByRole('textbox', { name: /Policy text/i }));
    await user.paste(serializeAgentOperationPolicyDocumentV1(incoming));
    await user.click(screen.getByRole('button', { name: 'Review Pasted Policy' }));
    await user.click(
      within(screen.getByTestId('agent-operation-policy-import-confirm')).getByRole(
        'button',
        { name: 'Replace Policy' },
      ),
    );

    expect(screen.getByText('The policy from the box below is now active.')).toBeTruthy();
    // The import still landed: the row shows the imported value.
    const row = document.querySelector(
      '[data-agent-operation-policy-class="canvas-size"]',
    ) as HTMLElement;
    expect(
      within(row)
        .getByRole('radio', { name: /Document Geometry: Block/i })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  // IMP18 lane F review fix — "applies to the current session only" is a false
  // claim while the stored document is unreadable: the degraded resolution
  // stands and the unsaved setting has no effect at all.
  it('does not claim a session-only effect when a write fails against an unreadable policy', async () => {
    const user = userEvent.setup();
    renderHostedEditor(
      unreadableAgentOperationPolicyResolutionV1('policy-document-checksum-mismatch'),
      () => ({ code: 'policy-storage-write-failed', ok: false }),
    );
    const row = document.querySelector(
      '[data-agent-operation-policy-class="canvas-size"]',
    ) as HTMLElement;
    await user.click(within(row).getByRole('radio', { name: /Document Geometry: Block/i }));

    expect(screen.getByText(/still unreadable and every operation is still reviewed/i))
      .toBeTruthy();
    expect(screen.queryByText(/applies to the current session only/i)).toBeNull();
    // The degraded notice is untouched by the failed gesture.
    expect(screen.getByTestId('agent-operation-policy-degraded')).toBeTruthy();
  });

  // IMP18 lane F review fix — ten catalog classes are not reachable by any
  // agent tool, so a Block on one must not read as a live enforcement.
  it('marks the classes no agent tool can propose and leaves reachable ones unmarked', () => {
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    const reachable = new Set(
      Object.values(AGENT_STEP_TOOL_CLASS_V1).filter((value) => value !== null),
    );
    const marked = [...document.querySelectorAll('[data-agent-operation-policy-unproposable]')]
      .map((node) => node.getAttribute('data-agent-operation-policy-unproposable'))
      .sort();
    expect(marked).toEqual(
      [...AGENT_OPERATION_CLASS_IDS_V1].filter((id) => !reachable.has(id)).sort(),
    );
    expect(marked).toContain('open-save');
    expect(marked).not.toContain('canvas-size');
    expect(marked.length + reachable.size).toBe(AGENT_OPERATION_CLASS_IDS_V1.length);
  });

  // AGENTS.md §Copy conventions — tooltips are sentence case with no trailing
  // period. All three hints previously began lowercase.
  it('writes the three state tooltips in sentence case with no trailing period', () => {
    for (const hint of Object.values(AGENT_OPERATION_POLICY_STATE_HINTS_V1)) {
      expect(hint[0]).toBe(hint[0].toUpperCase());
      expect(hint.endsWith('.')).toBe(false);
    }
  });

  it('resets through the host rather than writing an all-allow document itself', async () => {
    const user = userEvent.setup();
    const { onChange, onReset } = renderEditor(readyResolution(policyWith([['open-save', 'block']])));
    await user.click(screen.getByRole('button', { name: 'Reset to Catalog Defaults' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});
