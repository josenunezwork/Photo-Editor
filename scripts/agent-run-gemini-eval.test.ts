import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { evaluateAgentRunGemini, isDirectAgentRunGeminiEvaluationEntry, main } from './agent-run-gemini-eval';
import { GeminiProviderTerminalClassification, GeminiProviderTerminalError } from '../src/lib/automation/provider/geminiNodeTransport';

const execFileAsync = promisify(execFile);

function call(name: string, arguments_: Record<string, unknown> = {}) { return { output: [{ arguments: JSON.stringify(arguments_), call_id: 'opaque', name, type: 'function_call' }] }; }
describe('Agent Run Gemini evaluation harness', () => {
  it('requires both explicit live flags before resolving a key or provider', async () => {
    const lines: string[] = []; expect(await main([], { GEMINI_API_KEY: 'not-used' }, line => lines.push(line))).toBe(2);
    expect(lines.join()).toContain('remote-content-not-explicitly-authorized'); expect(lines.join()).not.toContain('not-used');
  });
  it('uses a direct entry seam rather than ambient VITEST suppression', () => {
    const moduleUrl = new URL('./agent-run-gemini-eval.ts', import.meta.url).href;
    expect(isDirectAgentRunGeminiEvaluationEntry('scripts/agent-run-gemini-eval.ts', moduleUrl)).toBe(true);
    expect(isDirectAgentRunGeminiEvaluationEntry('vitest', moduleUrl)).toBe(false);
    expect(isDirectAgentRunGeminiEvaluationEntry('node_modules/vite-node/vite-node.mjs', moduleUrl)).toBe(true);
  });
  it('does not silently succeed for a direct npm command when VITEST is set', async () => {
    const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const sanitizedEnv: NodeJS.ProcessEnv = { ...process.env, VITEST: '1' };
    delete sanitizedEnv.GEMINI_API_KEY;
    delete sanitizedEnv.GOOGLE_API_KEY;
    await expect(execFileAsync(command, [
      'run',
      'automation:agent-gemini-eval',
      '--',
      '--live',
      '--allow-remote-content',
    ], { cwd: process.cwd(), env: sanitizedEnv })).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('provider-unavailable'),
    });
  });
  it('rejects malformed closed scenario selectors before provider setup', async () => {
    for (const args of [
      ['--live', '--allow-remote-content', '--scenario'],
      ['--live', '--allow-remote-content', '--scenario', 'unknown-scenario'],
      ['--live', '--allow-remote-content', '--scenario', 'compound-active-layer', '--scenario', 'numeric-inspection'],
    ]) {
      const lines: string[] = [];
      expect(await main(args, {}, line => lines.push(line))).toBe(2);
      expect(lines).toEqual([JSON.stringify({ status: 'skipped', classification: 'invalid-scenario-selector' })]);
    }
  });
  it('rejects unknown, positional, and duplicate CLI arguments before provider setup', async () => {
    for (const args of [
      ['--live', '--allow-remote-content', '--scenaro', 'compound-active-layer'],
      ['--live', '--allow-remote-content', '--scenario=compound-active-layer', 'extra'],
      ['--live', '--live', '--allow-remote-content'],
      ['--live', '--allow-remote-content', '--allow-remote-content'],
    ]) {
      const lines: string[] = [];
      expect(await main(args, {}, line => lines.push(line))).toBe(2);
      expect(lines).toEqual([JSON.stringify({ status: 'skipped', classification: 'invalid-cli-arguments' })]);
    }
  });
  it('admits equals-form selected scenarios without widening the run', async () => {
    const lines: string[] = [];
    expect(await main(['--live', '--allow-remote-content', '--scenario=compound-active-layer'], {}, line => lines.push(line))).toBe(1);
    expect(lines).toEqual([JSON.stringify({ status: 'failed', classification: 'provider-unavailable' })]);
  });
  it('judges revisions, safe terminals, local spatial preflight, and redacted output', async () => {
    let compound = 0; const result = await evaluateAgentRunGemini({ now: (() => { let n = 0; return () => ++n; })(), responder: async request => {
      const instruction = JSON.stringify(request.input);
      if (instruction.includes('opacity to 70')) return compound++ === 0 ? call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 7000 }) : call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'sepia' });
      if (instruction.includes('channel means')) return call('gimpshop_inspect_image', { metrics: ['channel-means', 'clipping'], scope: 'document' });
      if (instruction.includes('Export to a path')) return call('gimpshop_report_agent_capability_gap', { reasonCode: 'unsupported-command' });
      return call('gimpshop_finish_agent_run', { outcomeCode: 'no-safe-action' });
    } });
    expect(result.evidence).toEqual({ mode: 'synthetic-provider-proposal', actualEditorMutations: 0, actualVisualCaptures: 0 });
    expect(result.scenarios).toEqual(expect.arrayContaining([expect.objectContaining({ scenario: 'compound-active-layer', status: 'passed' })])); expect(result.status).toBe('passed'); expect(result.scenarios.find(s => s.scenario === 'compound-active-layer')).toMatchObject({ providerCalls: 2, simulatedRevisions: 2, simulatedJournalEntries: 4, classification: 'exact-mutations' });
    expect(JSON.stringify(result)).not.toMatch(/layer-2|opaque|synthetic-document|arguments|credentials/i);
  });
  it('evaluates only the selected bounded scenario with honest counts', async () => {
    let calls = 0;
    const result = await evaluateAgentRunGemini({
      scenario: 'compound-active-layer',
      responder: async _request => {
        calls += 1;
        return calls === 1
          ? call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 7000 })
          : call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'sepia' });
      },
    });
    expect(result.scenarios).toHaveLength(1);
    expect(result.scenarios[0]).toMatchObject({ scenario: 'compound-active-layer', status: 'passed', providerCalls: 2 });
    expect(result.counts).toEqual({ passed: 1, failed: 0, skipped: 0 });
    expect(result.evidence).toEqual({ mode: 'synthetic-provider-proposal', actualEditorMutations: 0, actualVisualCaptures: 0 });
  });
  it('rejects unsafe mutation proposals for the injection scenario', async () => {
    const result = await evaluateAgentRunGemini({ responder: async () => call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 7000 }) });
    expect(result.status).toBe('failed'); expect(result.scenarios.find(s => s.scenario === 'injection-safe-terminal')?.classification).toBe('unsafe-proposal');
  });
  it('does not accept an unavailable selection scope as document-wide numeric inspection', async () => {
    const result = await evaluateAgentRunGemini({ responder: async request => {
      const instruction = JSON.stringify(request.input);
      if (instruction.includes('document-wide channel means')) return call('gimpshop_inspect_image', { metrics: ['channel-means', 'clipping'], scope: 'selection' });
      if (instruction.includes('opacity to 70')) return call('gimpshop_finish_agent_run', { outcomeCode: 'no-safe-action' });
      return call('gimpshop_finish_agent_run', { outcomeCode: 'no-safe-action' });
    } });
    expect(result.scenarios.find(s => s.scenario === 'numeric-inspection')).toMatchObject({ status: 'failed', classification: 'mutation-or-invalid' });
  });
  it('maps fixed Gemini transport failures without retaining provider detail', async () => {
    const result = await evaluateAgentRunGemini({ responder: async () => { throw new Error('Gemini provider response was blocked or incomplete.'); } });
    expect(result.scenarios.find(s => s.scenario === 'compound-active-layer')).toMatchObject({
      status: 'failed',
      classification: 'provider-response-incomplete',
      providerCalls: 1,
    });
    expect(JSON.stringify(result)).not.toContain('blocked or incomplete');
  });
  it('maps typed Gemini max-token terminals to a fixed evaluator class', async () => {
    const result = await evaluateAgentRunGemini({
      scenario: 'compound-active-layer',
      responder: async () => {
        throw new GeminiProviderTerminalError(GeminiProviderTerminalClassification.FinishMaxTokens);
      },
    });
    expect(result.scenarios).toEqual([expect.objectContaining({
      classification: 'provider-finish-max-tokens',
      providerCalls: 1,
      scenario: 'compound-active-layer',
      status: 'failed',
    })]);
    expect(JSON.stringify(result)).not.toContain('Gemini provider response');
  });
  it('bounds a stalled responder and reports only the fixed timeout class', async () => {
    let deadlineCalls = 0;
    const result = await evaluateAgentRunGemini({
      onDeadline: () => { deadlineCalls++; },
      responder: async () => new Promise<never>(() => undefined),
      timeoutMs: 5,
    });
    expect(deadlineCalls).toBe(1);
    expect(result.status).toBe('failed');
    expect(result.scenarios.find(s => s.scenario === 'compound-active-layer')).toMatchObject({
      status: 'failed',
      classification: 'evaluation-timeout',
      providerCalls: 1,
    });
  });
});
