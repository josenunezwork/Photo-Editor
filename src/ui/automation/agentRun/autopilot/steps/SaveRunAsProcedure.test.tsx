// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PROCEDURE_SKILL_HANDOFF_EVENT,
  consumeProcedureSkillHandoffV1,
  resetProcedureSkillHandoffsForTest,
} from '@/automationRuntime/procedureSkillHandoff';
import {
  AGENT_RUN_PROCEDURE_FILENAME,
  AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  recordAgentRunProcedureV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import { AutomationMemoryDatabase } from '@/lib/automation/project/memory/index';
import { createAutomationMemoryStore } from '@/state/automationMemoryStore';

import { SaveRunAsProcedure } from './SaveRunAsProcedure';
import {
  AGENT_PROCEDURE_DOWNLOAD_REQUESTED_COPY,
  AGENT_PROCEDURE_JSON_COPIED_COPY,
  AGENT_PROCEDURE_JSON_COPY_FAILED_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/encode', () => ({ downloadBlob: download }));

const copyText = vi.hoisted(() => vi.fn(async (_text: string) => undefined));
vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/clipboard/clipboardText')>();
  return { ...actual, copyTextToClipboard: copyText };
});

afterEach(() => {
  cleanup();
  resetProcedureSkillHandoffsForTest();
});
beforeEach(() => {
  download.mockClear();
  copyText.mockClear();
  copyText.mockResolvedValue(undefined);
});

function recordedLedger(): AgentAcceptedMutationLedgerV1 {
  const document = (revision: number) => ({
    id: 'doc-1',
    revision,
    layers: [
      { id: 'layer-id-one', type: 'raster' },
      { id: 'layer-id-two', type: 'group' },
    ],
  });
  let ledger = recordAcceptedAgentMutationV1(
    EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
    {
      tool: 'gimpshop.set_layer_properties',
      args: { layer: 'layer-1', visible: false },
      document: document(3),
      revisionBefore: 3,
      revisionAfter: 4,
    },
  );
  ledger = recordAcceptedAgentMutationV1(ledger, {
    tool: 'gimpshop.set_layer_properties',
    args: { layer: 'layer-1', opacityBps: 5_000 },
    document: document(4),
    revisionBefore: 4,
    revisionAfter: 5,
  });
  return ledger;
}

describe('SaveRunAsProcedure', () => {
  it('renders nothing before the terminal action row is visible', () => {
    const { container } = render(
      <SaveRunAsProcedure
        allowLocalSkillSave={false}
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible={false}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders the closed refusal copy for a run without accepted edits', () => {
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave={false}
        ledger={EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1}
        mutationsUsed={0}
        visible
      />,
    );
    expect(
      screen.getByRole('region', { name: 'Reuse This Run' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY['no-accepted-mutations'],
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Download Procedure JSON' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Copy Procedure JSON' }),
    ).toBeNull();
  });

  it('renders refusal copy when the ledger cannot account for every mutation', () => {
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave={false}
        ledger={recordedLedger()}
        mutationsUsed={3}
        visible
      />,
    );
    expect(
      screen.getByText(
        AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY['ledger-malformed'],
      ),
    ).toBeTruthy();
  });

  it('offers download and copy for a recorded run and says nothing is imported or run', () => {
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave={false}
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Reuse This Run' }),
    ).toBeTruthy();
    expect(
      screen.getByText(/2 accepted layer edits/, { exact: false }),
    ).toBeTruthy();
    expect(
      screen.getByText(/1\s+symbolic layer role/, { exact: false }),
    ).toBeTruthy();
    expect(
      screen.getByText(/No layer identity.*run authority/i, { exact: false }),
    ).toBeTruthy();
    const downloadButton = screen.getByRole('button', {
      name: 'Download Procedure JSON',
    });
    const copyButton = screen.getByRole('button', {
      name: 'Copy Procedure JSON',
    });
    expect(downloadButton.getAttribute('type')).toBe('button');
    expect(copyButton.getAttribute('type')).toBe('button');
    expect(
      screen.getByTestId('agent-run-local-skill-ineligible').textContent,
    ).toMatch(/fully finished, settled run/i);
    expect(
      screen.queryByRole('button', { name: 'Save to Skill Library' }),
    ).toBeNull();
  });

  it('saves only admitted source, then hands the durable row to fresh review on a separate gesture', async () => {
    const database = new AutomationMemoryDatabase({
      databaseName: `agent-run-skill-${crypto.randomUUID()}`,
      indexedDb: new IDBFactory(),
      now: () => 100,
    });
    const memoryStore = createAutomationMemoryStore(database);
    const onOpenProcedureWorkspace = vi.fn();
    let eventDetail: unknown = null;
    let consumption: ReturnType<typeof consumeProcedureSkillHandoffV1> | null =
      null;
    const onHandoff = (event: Event) => {
      eventDetail = (event as CustomEvent<unknown>).detail;
      const handoffId = (event as CustomEvent<{ handoffId?: unknown }>).detail
        ?.handoffId;
      consumption = consumeProcedureSkillHandoffV1(handoffId, database);
    };
    window.addEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
    const user = userEvent.setup();
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave
        ledger={recordedLedger()}
        memoryStore={memoryStore}
        mutationsUsed={2}
        onOpenProcedureWorkspace={onOpenProcedureWorkspace}
        visible
      />,
    );
    const name = screen.getByLabelText('Local skill name') as HTMLInputElement;
    expect(name.value).toBe('');
    expect(
      (screen.getByRole('button', {
        name: 'Save to Skill Library',
      }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.clear(name);
    await user.type(name, 'portrait-polish');
    await user.dblClick(
      screen.getByRole('button', { name: 'Save to Skill Library' }),
    );
    expect(
      await screen.findByText(
        'Saved “portrait-polish” version 1 locally. Nothing was bound, previewed, or run.',
      ),
    ).toBeTruthy();
    const skills = memoryStore.getState().skills;
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ skillId: 'portrait-polish', version: 1 });
    const persisted = JSON.stringify(skills[0]);
    expect(persisted).not.toMatch(/doc-1|layer-id-one|layer-id-two|goal|preview|consent/i);
    expect(onOpenProcedureWorkspace).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-run-saved-skill').textContent).toMatch(
      /“portrait-polish” version 1/i,
    );

    await user.click(screen.getByRole('button', { name: 'Review Saved Skill' }));
    expect(onOpenProcedureWorkspace).toHaveBeenCalledTimes(1);
    expect(eventDetail).toEqual({ handoffId: expect.any(String) });
    expect(JSON.stringify(eventDetail)).not.toMatch(/source|layer|goal|authority/i);
    expect(consumption).not.toBeNull();
    await expect(consumption!).resolves.toMatchObject({
      status: 'admitted',
      source: expect.stringContaining('"version":"agent-procedure-v3"'),
    });
    window.removeEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
  });

  it('locks the explicit lineage name while a local save is pending', async () => {
    const database = new AutomationMemoryDatabase({
      databaseName: `agent-run-skill-${crypto.randomUUID()}`,
      indexedDb: new IDBFactory(),
      now: () => 100,
    });
    const originalSave = database.saveNextProcedureSkillVersion.bind(database);
    let releaseSave: () => void = () => undefined;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    vi.spyOn(database, 'saveNextProcedureSkillVersion').mockImplementation(
      async (draft) => {
        await saveGate;
        return originalSave(draft);
      },
    );
    const memoryStore = createAutomationMemoryStore(database);
    const user = userEvent.setup();
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave
        ledger={recordedLedger()}
        memoryStore={memoryStore}
        mutationsUsed={2}
        onOpenProcedureWorkspace={vi.fn()}
        visible
      />,
    );
    const name = screen.getByLabelText('Local skill name') as HTMLInputElement;
    await user.type(name, 'slow-skill');
    await user.click(
      screen.getByRole('button', { name: 'Save to Skill Library' }),
    );
    expect(name.disabled).toBe(true);
    expect(name.value).toBe('slow-skill');
    await user.type(name, '-other');
    expect(name.value).toBe('slow-skill');
    releaseSave();
    expect(
      await screen.findByText(/Ready to review: “slow-skill” version 1/i),
    ).toBeTruthy();
    expect(name.disabled).toBe(false);
    expect(name.value).toBe('slow-skill');
  });

  it('rejects reserved identity-like skill names before storage', async () => {
    const database = new AutomationMemoryDatabase({
      databaseName: `agent-run-skill-${crypto.randomUUID()}`,
      indexedDb: new IDBFactory(),
    });
    const memoryStore = createAutomationMemoryStore(database);
    const user = userEvent.setup();
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave
        ledger={recordedLedger()}
        memoryStore={memoryStore}
        mutationsUsed={2}
        visible
      />,
    );
    const name = screen.getByLabelText('Local skill name') as HTMLInputElement;
    await user.type(name, 'run-polish');
    await user.tab();
    expect(screen.getByRole('alert').textContent).toMatch(/run-.*reserved/i);
    expect(
      (screen.getByRole('button', {
        name: 'Save to Skill Library',
      }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(memoryStore.getState().skills).toEqual([]);
  });

  it('downloads the exact canonical procedure JSON under the fixed filename', async () => {
    const ledger = recordedLedger();
    const recording = recordAgentRunProcedureV1(ledger, { mutationsUsed: 2 });
    expect(recording.status).toBe('recorded');
    if (recording.status !== 'recorded') return;
    const user = userEvent.setup();
    render(<SaveRunAsProcedure allowLocalSkillSave={false} ledger={ledger} mutationsUsed={2} visible />);
    await user.click(
      screen.getByRole('button', { name: 'Download Procedure JSON' }),
    );
    expect(download).toHaveBeenCalledTimes(1);
    const [blob, fileName] = download.mock.calls[0] as [Blob, string];
    expect(fileName).toBe(AGENT_RUN_PROCEDURE_FILENAME);
    expect(blob.type).toBe('application/json');
    // jsdom's Blob has no .text(); read the bytes through FileReader instead.
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('read failed'));
      reader.readAsText(blob);
    });
    expect(text).toBe(recording.canonicalJson);
    const feedback = await screen.findByText(
      AGENT_PROCEDURE_DOWNLOAD_REQUESTED_COPY,
    );
    expect(feedback.getAttribute('role')).toBe('status');
  });

  it('copies the exact canonical procedure JSON', async () => {
    const ledger = recordedLedger();
    const recording = recordAgentRunProcedureV1(ledger, { mutationsUsed: 2 });
    if (recording.status !== 'recorded') throw new Error('expected recorded');
    const user = userEvent.setup();
    render(<SaveRunAsProcedure allowLocalSkillSave={false} ledger={ledger} mutationsUsed={2} visible />);
    await user.click(
      screen.getByRole('button', { name: 'Copy Procedure JSON' }),
    );
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith(recording.canonicalJson);
    expect(
      await screen.findByText(
        AGENT_PROCEDURE_JSON_COPIED_COPY,
      ),
    ).toBeTruthy();
  });

  it('surfaces a copy failure without losing the download alternative', async () => {
    copyText.mockRejectedValueOnce(new Error(''));
    const user = userEvent.setup();
    render(
      <SaveRunAsProcedure
        allowLocalSkillSave={false}
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Copy Procedure JSON' }),
    );
    expect(
      await screen.findByText(
        AGENT_PROCEDURE_JSON_COPY_FAILED_COPY,
      ),
    ).toBeTruthy();
    const copyButton = screen.getByRole('button', {
      name: 'Copy Procedure JSON',
    }) as HTMLButtonElement;
    const downloadButton = screen.getByRole('button', {
      name: 'Download Procedure JSON',
    }) as HTMLButtonElement;
    expect(copyButton.disabled).toBe(false);
    expect(downloadButton.disabled).toBe(false);
  });
});
