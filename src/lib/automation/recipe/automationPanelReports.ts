import { automationRunReportMarkdown } from '@/lib/automation/recipe/automationRunReports';
import { type OpenAiAutomationVerificationState, redactOpenAiAutomationSecrets, type OpenAiAutomationPanelReportMetadata, type OpenAiAutomationReportSource, type AiTreatmentPlanReplayProvenance, strictOwnDataRecord, ownDataValue, isAutomationVariantRunResult, isAutomationRunResult, isAutomationBatchRunResult, type AutomationReportEventDetail, aiTreatmentPlanReplayProvenanceFromUnknown } from '@/lib/automation/recipe/reports';
import type { AutomationRunResult } from '@/lib/automation/recipe/runtime';

export function automationReportEventDetailFromUnknown(value: unknown): AutomationReportEventDetail | null {
  const baseDescriptors = strictOwnDataRecord(value, ['kind', 'result', 'source']);
  const replayDescriptors = baseDescriptors ?? strictOwnDataRecord(value, ['kind', 'provenance', 'result', 'source']);

  if (!replayDescriptors) {
    return null;
  }

  const kind = ownDataValue(replayDescriptors, 'kind');
  const result = ownDataValue(replayDescriptors, 'result');
  const source = ownDataValue(replayDescriptors, 'source');
  const provenanceValue = Object.prototype.hasOwnProperty.call(replayDescriptors, 'provenance')
    ? ownDataValue(replayDescriptors, 'provenance')
    : undefined;
  const sourceOk = source === 'browser-api' || source === 'dom-event' || source === 'panel';

  if (!sourceOk) {
    return null;
  }

  if (kind === 'run') {
    if (!isAutomationRunResult(result)) {
      return null;
    }

    if (provenanceValue === undefined) {
      return { kind, result, source };
    }

    const provenance = aiTreatmentPlanReplayProvenanceFromUnknown(provenanceValue);

    return provenance ? { kind, provenance, result, source } : null;
  }

  if (kind === 'batch') {
    return provenanceValue === undefined && isAutomationBatchRunResult(result)
      ? { kind, result, source }
      : null;
  }

  if (kind === 'variants') {
    return provenanceValue === undefined && isAutomationVariantRunResult(result)
      ? { kind, result, source }
      : null;
  }

  return null;
}

/**
 * A deliberately narrow handoff: fingerprint correlation is not authentication
 * or authorization, and artifact/source identity is intentionally excluded.
 */
export function aiTreatmentPlanReplayReportMarkdown(result: AutomationRunResult, provenance: AiTreatmentPlanReplayProvenance): string {
  const runReport = automationRunReportMarkdown(result);

  return [
    runReport.replace(/^# Automation Run:.*$/m, '# AI Treatment Plan Replay: ' + result.recipeName),
    '',
    '## Replay Provenance',
    '',
    '- Plan fingerprint (non-cryptographic correlation only): ' + provenance.planFingerprint,
    '- Validation: Embedded plan fingerprint and closed grammar verified.',
    'This replay does not prove canary review, approval, project revision, or target identity.',
  ].join('\n');
}

export function openAiAutomationVerificationText(state: OpenAiAutomationVerificationState): string {
  return state === 'key-needed' ? 'key needed' : state;
}

function finiteReportNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function redactedStringArray(values: readonly string[]): string[] {
  return values.map((value) => redactOpenAiAutomationSecrets(value));
}

function openAiAutomationPanelMetadataJson(metadata: OpenAiAutomationPanelReportMetadata): string {
  return JSON.stringify({
    commandCount: finiteReportNumber(metadata.commandCount),
    imageContextSource: redactOpenAiAutomationSecrets(metadata.imageContextSource),
    responseIds: redactedStringArray(metadata.responseIds),
    rounds: finiteReportNumber(metadata.rounds),
    toolCallCount: finiteReportNumber(metadata.toolCallCount),
    toolNames: redactedStringArray(metadata.toolNames),
  }, null, 2);
}

export function openAiAutomationPanelReportMarkdown(options: {
  errors: readonly string[];
  instruction: string;
  liveVerification: OpenAiAutomationVerificationState;
  metadata?: OpenAiAutomationPanelReportMetadata | null;
  mockVerification: OpenAiAutomationVerificationState;
  model: string;
  resultText: string;
  snapshotLabel: string;
  source: OpenAiAutomationReportSource;
  sourceImageLabel?: string;
}): string {
  const errors = options.errors.map((error) => redactOpenAiAutomationSecrets(error));
  const instruction = redactOpenAiAutomationSecrets(options.instruction.trim() || 'none');
  const model = redactOpenAiAutomationSecrets(options.model);
  const resultText = redactOpenAiAutomationSecrets(options.resultText.trim());
  const snapshotLabel = redactOpenAiAutomationSecrets(options.snapshotLabel || 'not attached');
  const sourceImageLabel = redactOpenAiAutomationSecrets(options.sourceImageLabel?.trim() || 'not selected');
  const lines = [
    '# OpenAI AI Edit Report',
    '',
    '- Source: ' + (options.source || 'unknown'),
    '- Status: ' + (errors.length > 0 ? 'failed' : 'succeeded'),
    '- Model: ' + model,
    '- Mock verification: ' + openAiAutomationVerificationText(options.mockVerification),
    '- Live verification: ' + openAiAutomationVerificationText(options.liveVerification),
    '- Snapshot: ' + snapshotLabel,
    '- Source image: ' + sourceImageLabel,
    '- Instruction: ' + instruction,
  ];

  if (errors.length > 0) {
    lines.push(
      '',
      '## Failure Details',
      '',
      '```text',
      errors.join('\n'),
      '```'
    );
  }

  if (resultText.length > 0) {
    lines.push(
      '',
      '## Run Summary',
      '',
      '```text',
      resultText,
      '```'
    );
  }

  if (options.metadata) {
    lines.push(
      '',
      '## Run Metadata',
      '',
      '```json',
      openAiAutomationPanelMetadataJson(options.metadata),
      '```'
    );
  }

  return lines.join('\n');
}
