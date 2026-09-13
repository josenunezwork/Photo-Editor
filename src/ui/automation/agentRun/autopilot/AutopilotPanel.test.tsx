// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';

import { AutopilotPanel, type AutopilotRunStateV1 } from './AutopilotPanel';
import {
  AUTOPILOT_COPY,
  AUTOPILOT_OPERATION_COPY,
  AUTOPILOT_PROVIDER_ROUTE_LABEL,
  AUTOPILOT_STAGE_COPY,
  autopilotProviderLabel,
} from './autopilotCopy';

const available = { providerLabel: 'Configured model', sourceDocumentName: 'Portrait', unavailableReason: null };

function ResetHarness() {
  const [run, setRun] = useState<AutopilotRunStateV1>({ kind: 'terminal', outcome: 'created', outputAvailable: true });
  const [submissions, setSubmissions] = useState(0);
  return <>
    <AutopilotPanel
      availability={available}
      onStartAnother={() => setRun({ kind: 'idle' })}
      onStop={vi.fn()}
      onSubmit={() => setSubmissions(current => current + 1)}
      run={run}
    />
    <output data-testid="submission-count">{submissions}</output>
  </>;
}

afterEach(cleanup);

describe('AutopilotPanel', () => {
  it('submits one initial prompt with Make It and exposes the bounded disclosure', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={submit} run={{ kind: 'idle' }} />);
    const prompt = screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel });
    expect(document.activeElement).toBe(prompt);
    await user.type(prompt, 'Make this portrait feel cinematic');
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.makeIt }));
    expect(submit).toHaveBeenCalledWith('Make this portrait feel cinematic');
    await user.click(screen.getByText(AUTOPILOT_COPY.details));
    expect(screen.getAllByText(AUTOPILOT_COPY.providerLimits).length).toBeGreaterThan(0);
    expect(screen.getAllByText(AUTOPILOT_COPY.outputFromDocument(available.sourceDocumentName ?? '')).length).toBeGreaterThan(0);
  });

  it('uses Ctrl+Enter once and provides a reachable Stop while work is factual', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const stop = vi.fn();
    const { rerender } = render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={stop} onSubmit={submit} run={{ kind: 'idle' }} />);
    await user.type(screen.getByRole('textbox'), 'Add a warm look');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(submit).toHaveBeenCalledTimes(1);
    rerender(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={stop} onSubmit={submit} run={{ kind: 'working', operation: 'verify-output', stage: 'checking-output' }} />);
    expect(screen.getByRole('status').textContent).toContain(`${AUTOPILOT_STAGE_COPY['checking-output']}: ${AUTOPILOT_OPERATION_COPY['verify-output']}`);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.stop }));
    expect(stop).toHaveBeenCalledOnce();
  });

  it('keeps unavailable model setup truthful before the task starts', async () => {
    const user = userEvent.setup();
    const configureModel = vi.fn();
    render(<AutopilotPanel availability={{ ...available, providerLabel: null, unavailableReason: AUTOPILOT_COPY.providerUnavailable }} onConfigureModel={configureModel} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'idle' }} />);
    const unavailable = AUTOPILOT_COPY.providerUnavailable;
    expect(screen.getByRole('status').textContent).toContain(unavailable);
    expect((screen.getByRole('button', { name: AUTOPILOT_COPY.makeIt }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText((_, element) => element?.textContent === `${AUTOPILOT_COPY.providerPrefix} ${AUTOPILOT_COPY.noConfiguredModel}.`)).toBeTruthy();
    expect(screen.getByText(AUTOPILOT_COPY.configureModelBeforeStarting)).toBeTruthy();
    expect(screen.queryByText(AUTOPILOT_COPY.providerLimits)).toBeNull();
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.configureModel }));
    expect(configureModel).toHaveBeenCalledOnce();
  });

  it('latches a pending initial submit, handles its rejection, and keeps Stop available', async () => {
    const user = userEvent.setup();
    let reject: (reason?: unknown) => void = () => undefined;
    const pending = new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise; });
    const submit = vi.fn(() => pending);
    const stop = vi.fn();
    const { rerender } = render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={stop} onSubmit={submit} run={{ kind: 'idle' }} />);
    const prompt = screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel });
    await user.type(prompt, 'Give this a clean editorial finish');
    fireEvent.keyDown(prompt, { ctrlKey: true, key: 'Enter' });
    fireEvent.keyDown(prompt, { ctrlKey: true, key: 'Enter' });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.preparing);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.stop }));
    expect(stop).toHaveBeenCalledOnce();
    rerender(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={stop} onSubmit={submit} run={{ kind: 'terminal', outcome: 'stopped', outputAvailable: false }} />);
    reject(new Error('admission rejected'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.stoppedBeforeOutput));
  });

  it('places a settled result before any new task action and never offers an uncertain retry', async () => {
    const { rerender } = render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'terminal', outcome: 'failed', outputAvailable: true }} />);
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.failedWithOutput);
    expect(screen.getByRole('region', { name: AUTOPILOT_COPY.title }).dataset['autopilotStage']).toBe('terminal');
    expect(screen.getByRole('region', { name: AUTOPILOT_COPY.title }).dataset['autopilotOutcome']).toBe('failed');
    expect(screen.getByRole('button', { name: AUTOPILOT_COPY.editRequest })).toBeTruthy();
    rerender(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'working', operation: null, stage: 'interpreting-task' }} />);
    rerender(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'terminal', outcome: 'uncertain', outputAvailable: true }} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.uncertain));
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.makeAnother })).toBeNull();
  });

  it('retains a failed pre-output request for editing but clears a completed task for another run', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    const { rerender } = render(<AutopilotPanel availability={available} onStartAnother={reset} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'idle' }} />);
    const prompt = screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel });
    await user.type(prompt, 'Retain this request');
    rerender(<AutopilotPanel availability={available} onStartAnother={reset} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'terminal', outcome: 'failed', outputAvailable: false }} />);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.editRequest }));
    expect((screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel }) as HTMLTextAreaElement).value).toBe('Retain this request');
    expect(reset).toHaveBeenCalledOnce();
    rerender(<AutopilotPanel availability={available} onStartAnother={reset} onStop={vi.fn()} onSubmit={vi.fn()} run={{ kind: 'terminal', outcome: 'created', outputAvailable: true }} />);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.makeAnother }));
    expect((screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel }) as HTMLTextAreaElement).value).toBe('');
  });

  it('ignores a stopped admission that rejects after the next task has started', async () => {
    const user = userEvent.setup();
    let rejectFirst: (reason?: unknown) => void = () => undefined;
    const first = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
    const second = new Promise<void>(() => undefined);
    let submissions = 0;
    const submit = vi.fn(() => ++submissions === 1 ? first : second);
    render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={submit} run={{ kind: 'idle' }} />);
    const prompt = screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel });
    await user.type(prompt, 'First task');
    fireEvent.keyDown(prompt, { ctrlKey: true, key: 'Enter' });
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.stop }));
    await user.type(prompt, ' revised');
    fireEvent.keyDown(prompt, { ctrlKey: true, key: 'Enter' });
    expect(submit).toHaveBeenCalledTimes(2);
    rejectFirst(new Error('stopped attempt settled late'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.preparing));
  });

  it('asks the parent to reset settlement before a new task can submit', async () => {
    const user = userEvent.setup();
    render(<ResetHarness />);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.makeAnother }));
    await user.type(screen.getByRole('textbox', { name: AUTOPILOT_COPY.promptLabel }), 'A second task');
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.makeIt }));
    expect(screen.getByTestId('submission-count').textContent).toBe('1');
  });

  it('offers View Output only when the parent supplies an output route, including uncertain results', async () => {
    const user = userEvent.setup();
    const viewOutput = vi.fn();
    render(<AutopilotPanel availability={available} onStartAnother={vi.fn()} onStop={vi.fn()} onSubmit={vi.fn()} onViewOutput={viewOutput} run={{ kind: 'terminal', outcome: 'uncertain', outputAvailable: true }} />);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.viewOutput }));
    expect(viewOutput).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.editRequest })).toBeNull();
  });

  it('labels only its closed provider routes while retaining the exact selected model', () => {
    const geminiModel = 'gemini-2.5-pro';
    const companionModel = 'qwen-local';
    expect(autopilotProviderLabel('gemini-browser', geminiModel)).toBe(`${AUTOPILOT_PROVIDER_ROUTE_LABEL['gemini-browser']}: ${geminiModel}`);
    expect(autopilotProviderLabel('companion', companionModel)).toBe(`${AUTOPILOT_PROVIDER_ROUTE_LABEL.companion}: ${companionModel}`);
    expect(autopilotProviderLabel('unavailable', 'ignored')).toBe(AUTOPILOT_COPY.noConfiguredModel);
  });
});
