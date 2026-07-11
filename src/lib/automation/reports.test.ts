import { describe, expect, it } from 'vitest';

import {
  automationReportDetail,
  isAutomationReportEventDetail,
  openAiAutomationErrorLines,
  openAiAutomationPanelReportMarkdown,
  redactOpenAiAutomationSecrets,
} from './reports';
import type { AutomationRunResult, AutomationVariantRunResult } from './runtime';

const runResult: AutomationRunResult = {
  documentName: 'Launch.png',
  exportFiles: [],
  notes: ['Review headline.'],
  parameters: { headline: 'Launch' },
  recipeId: 'launch',
  recipeName: 'Launch',
  steps: [{ index: 0, label: 'Note: Review headline.', note: 'Review headline.', status: 'noted', type: 'operator-note' }],
};

const variantResult: AutomationVariantRunResult = {
  exportFiles: [],
  notes: ['Blue note.', 'Red note.'],
  processedVariantCount: 2,
  recipeId: 'variants',
  recipeName: 'Variants',
  variants: [
    { name: 'Blue', result: runResult, variables: { headline: 'Blue' } },
    { name: 'Red', result: { ...runResult, parameters: { headline: 'Red' } }, variables: { headline: 'Red' } },
  ],
};

describe('automation report events', () => {
  it('accepts valid single-run report details', () => {
    const detail = automationReportDetail('run', runResult, 'browser-api');

    expect(isAutomationReportEventDetail(detail)).toBe(true);
  });

  it('accepts valid variant queue report details', () => {
    const detail = automationReportDetail('variants', variantResult, 'dom-event');

    expect(isAutomationReportEventDetail(detail)).toBe(true);
  });

  it('rejects mismatched or incomplete report details', () => {
    expect(isAutomationReportEventDetail({ kind: 'run', result: variantResult, source: 'browser-api' })).toBe(false);
    expect(isAutomationReportEventDetail({ kind: 'run', result: runResult, source: 'unknown' })).toBe(false);
    expect(isAutomationReportEventDetail({ kind: 'run', result: { recipeId: 'x' }, source: 'browser-api' })).toBe(false);
  });
});

describe('OpenAI AI Edit reports', () => {
  it('redacts OpenAI-style secrets from error text', () => {
    const redacted = redactOpenAiAutomationSecrets('Authorization: Bearer abcdefghijklmnop with sk-test-secret-1234567890');

    expect(redacted).toBe('Authorization: Bearer ...redacted with sk-...redacted');
  });

  it('normalizes multiline OpenAI harness errors', () => {
    const lines = openAiAutomationErrorLines(new Error(' first line \n\n sk-live-secret-1234567890 '), 'fallback');

    expect(lines).toEqual(['first line', 'sk-...redacted']);
  });

  it('creates failed OpenAI AI Edit reports with sanitized failure details', () => {
    const report = openAiAutomationPanelReportMarkdown({
      errors: openAiAutomationErrorLines(new Error('Provider rejected sk-live-secret-1234567890'), 'AI Edit failed.'),
      instruction: 'Denoise the photo.',
      liveVerification: 'failed',
      mockVerification: 'ready',
      model: 'gpt-5-mini',
      resultText: '',
      snapshotLabel: '',
      source: 'live-smoke',
    });

    expect(report).toContain('- Source: live-smoke');
    expect(report).toContain('- Status: failed');
    expect(report).toContain('- Live verification: failed');
    expect(report).toContain('- Source image: not selected');
    expect(report).toContain('## Failure Details');
    expect(report).toContain('Provider rejected sk-...redacted');
    expect(report).not.toContain('sk-live-secret-1234567890');
    expect(report).not.toContain('## Run Summary');
  });

  it('creates succeeded OpenAI AI Edit reports with run summaries', () => {
    const report = openAiAutomationPanelReportMarkdown({
      errors: [],
      instruction: '  ',
      liveVerification: 'key-needed',
      metadata: {
        commandCount: 1,
        imageContextSource: 'compositor',
        responseIds: ['resp_123'],
        rounds: 2,
        toolCallCount: 1,
        toolNames: ['gimpshop_apply_photo_action'],
      },
      mockVerification: 'verified',
      model: 'gpt-5-mini',
      resultText: 'Tool calls: 1',
      snapshotLabel: '128x128 compositor snapshot',
      source: 'mock',
      sourceImageLabel: 'scene.png',
    });

    expect(report).toContain('- Source: mock');
    expect(report).toContain('- Status: succeeded');
    expect(report).toContain('- Mock verification: verified');
    expect(report).toContain('- Live verification: key needed');
    expect(report).toContain('- Source image: scene.png');
    expect(report).toContain('- Instruction: none');
    expect(report).toContain('## Run Summary');
    expect(report).toContain('Tool calls: 1');
    expect(report).toContain('## Run Metadata');
    expect(report).toContain('"imageContextSource": "compositor"');
    expect(report).toContain('"toolNames": [');
    expect(report).toContain('"gimpshop_apply_photo_action"');
    expect(report).toContain('"responseIds": [');
    expect(report).toContain('"resp_123"');
    expect(report).not.toContain('## Failure Details');
  });

  it('redacts accidental secrets from all OpenAI AI Edit report fields', () => {
    const report = openAiAutomationPanelReportMarkdown({
      errors: ['Bearer live-secret-token-1234567890'],
      instruction: 'Denoise with sk-instruction-secret-1234567890',
      liveVerification: 'failed',
      metadata: {
        commandCount: 1,
        imageContextSource: 'Bearer metadata-token-1234567890',
        responseIds: ['sk-response-secret-1234567890'],
        rounds: 1,
        toolCallCount: 1,
        toolNames: ['sk-tool-secret-1234567890'],
      },
      mockVerification: 'ready',
      model: 'gpt-5-mini',
      resultText: 'Tool output mentioned sk-result-secret-1234567890',
      snapshotLabel: 'Bearer snapshot-token-1234567890',
      source: 'live',
      sourceImageLabel: 'sk-file-secret-1234567890.png',
    });

    expect(report).toContain('sk-...redacted');
    expect(report).toContain('Bearer ...redacted');
    expect(report).not.toContain('sk-instruction-secret-1234567890');
    expect(report).not.toContain('sk-result-secret-1234567890');
    expect(report).not.toContain('Bearer snapshot-token-1234567890');
    expect(report).not.toContain('sk-file-secret-1234567890');
    expect(report).not.toContain('live-secret-token-1234567890');
    expect(report).not.toContain('Bearer metadata-token-1234567890');
    expect(report).not.toContain('sk-response-secret-1234567890');
    expect(report).not.toContain('sk-tool-secret-1234567890');
  });
});
