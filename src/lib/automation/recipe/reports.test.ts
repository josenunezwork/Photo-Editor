import { describe, expect, it } from 'vitest';

import {
  automationReportDetail,
  isAiTreatmentPlanReplayProvenance,
  isAutomationReportEventDetail,
  openAiAutomationErrorLines,
  redactOpenAiAutomationSecrets,
} from './reports';
import { automationReportEventDetailFromUnknown, aiTreatmentPlanReplayReportMarkdown, openAiAutomationPanelReportMarkdown } from './automationPanelReports';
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
    expect(detail).not.toHaveProperty('provenance');
  });

  it('accepts strictly validated AI Treatment replay provenance only on runs', () => {
    const provenance = { kind: 'ai-treatment-plan-replay' as const, planFingerprint: 'fnv1a64:0123456789abcdef' };
    const detail = automationReportDetail('run', runResult, 'browser-api', provenance);
    const inheritedKind = Object.assign(
      Object.create({ kind: 'ai-treatment-plan-replay' }) as Record<string, unknown>,
      { artifact: { goal: 'sensitive' }, planFingerprint: provenance.planFingerprint },
    );
    const inheritedProvenance = Object.assign(
      Object.create({ provenance }) as Record<string, unknown>,
      { kind: 'run', result: runResult, source: 'browser-api' },
    );
    const accessorProvenance = Object.create(null) as Record<string, unknown>;
    const proxyProvenance = new Proxy(provenance, {
      get: (target, property, receiver) => property === 'planFingerprint'
        ? 'fnv1a64:bad-report-injection'
        : Reflect.get(target, property, receiver),
    });
    let getterCalls = 0;

    Object.defineProperties(accessorProvenance, {
      kind: {
        enumerable: true,
        get: () => {
          getterCalls += 1;
          return 'ai-treatment-plan-replay';
        },
      },
      planFingerprint: { enumerable: true, value: provenance.planFingerprint },
    });

    expect(isAiTreatmentPlanReplayProvenance(provenance)).toBe(true);
    expect(detail).toMatchObject({ kind: 'run', provenance });
    expect(isAutomationReportEventDetail(detail)).toBe(true);
    expect(isAutomationReportEventDetail({ kind: 'run', provenance: { ...provenance, planFingerprint: 'fnv1a64:UPPERCASE123456' }, result: runResult, source: 'browser-api' })).toBe(false);
    expect(isAutomationReportEventDetail({ kind: 'run', provenance: { ...provenance, extra: 'unsafe' }, result: runResult, source: 'browser-api' })).toBe(false);
    expect(isAiTreatmentPlanReplayProvenance(inheritedKind)).toBe(false);
    expect(isAiTreatmentPlanReplayProvenance(accessorProvenance)).toBe(false);
    expect(getterCalls).toBe(0);
    expect(isAutomationReportEventDetail(inheritedProvenance)).toBe(false);
    const parsedProxyDetail = automationReportEventDetailFromUnknown({
      kind: 'run',
      provenance: proxyProvenance,
      result: runResult,
      source: 'browser-api',
    });

    expect(parsedProxyDetail).toMatchObject({ provenance });

    if (parsedProxyDetail?.kind !== 'run') {
      throw new Error('Expected a parsed run report.');
    }

    expect(parsedProxyDetail.provenance?.planFingerprint).toBe(provenance.planFingerprint);
    expect(() => (automationReportDetail as (...args: unknown[]) => unknown)(
      'run',
      runResult,
      'browser-api',
      null,
    )).toThrow('provenance is invalid');
    expect(isAutomationReportEventDetail({ kind: 'batch', provenance, result: { ...variantResult, processedFileCount: 1, files: [] }, source: 'browser-api' })).toBe(false);
    expect(() => (automationReportDetail as (...args: unknown[]) => unknown)(
      'batch',
      { exportFiles: [], files: [], notes: [], processedFileCount: 0, recipeId: 'batch', recipeName: 'Batch' },
      'browser-api',
      provenance,
    )).toThrow('only valid for run reports');
    expect(() => (automationReportDetail as (...args: unknown[]) => unknown)(
      'variants',
      variantResult,
      'browser-api',
      provenance,
    )).toThrow('only valid for run reports');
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

describe('AI Treatment plan replay reports', () => {
  it('renders a narrow correlation-only projection without artifact identity or provider data', () => {
    const report = aiTreatmentPlanReplayReportMarkdown(runResult, {
      kind: 'ai-treatment-plan-replay',
      planFingerprint: 'fnv1a64:0123456789abcdef',
    });

    expect(report).toContain('# AI Treatment Plan Replay: Launch');
    expect(report).toContain('Plan fingerprint (non-cryptographic correlation only): fnv1a64:0123456789abcdef');
    expect(report).toContain('Validation: Embedded plan fingerprint and closed grammar verified.');
    expect(report).toContain('This replay does not prove canary review, approval, project revision, or target identity.');
    expect(report).toContain('## Steps');
    expect(report).toContain('## Parameters');
    expect(report).toContain('## Operator Notes');
    expect(report).toContain('Review headline.');
    expect(report).not.toContain('project-');
    expect(report).not.toContain('target-');
    expect(report).not.toContain('provider output');
  });
});

describe('OpenAI AI Edit reports', () => {
  it('redacts OpenAI-style secrets from error text', () => {
    const redacted = redactOpenAiAutomationSecrets('Authorization: Bearer abcdefghijklmnop with sk-test-secret-1234567890');

    expect(redacted).toBe('Authorization: Bearer ...redacted with sk-...redacted');
  });

  it('redacts the x-api-key and x-goog-api-key header forms the live transports send', () => {
    expect(redactOpenAiAutomationSecrets('x-api-key: abcdefghijklmnopqrstuvwx'))
      .toBe('x-api-key: ...redacted');
    expect(redactOpenAiAutomationSecrets('request failed (X-Goog-Api-Key=AbCdEfGhIjKlMnOp, status 401)'))
      .toBe('request failed (X-Goog-Api-Key=...redacted, status 401)');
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
      snapshotLabel: '128 × 128 compositor snapshot',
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
