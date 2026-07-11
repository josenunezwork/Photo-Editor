import type { AutomationBatchRunResult, AutomationRunResult, AutomationVariantRunResult } from './runtime';

export type AutomationReportKind = 'batch' | 'run' | 'variants';
export type AutomationReportSource = 'browser-api' | 'dom-event' | 'panel';
export type OpenAiAutomationReportSource = '' | 'live' | 'live-smoke' | 'mock';
export type OpenAiAutomationVerificationState = 'failed' | 'key-needed' | 'ready' | 'running' | 'unverified' | 'verified';

export type AutomationReportResult = AutomationBatchRunResult | AutomationRunResult | AutomationVariantRunResult;

export interface OpenAiAutomationPanelReportMetadata {
  commandCount: number;
  imageContextSource: string;
  responseIds: readonly string[];
  rounds: number;
  toolCallCount: number;
  toolNames: readonly string[];
}

export type AutomationReportEventDetail =
  | { kind: 'batch'; result: AutomationBatchRunResult; source: AutomationReportSource }
  | { kind: 'run'; result: AutomationRunResult; source: AutomationReportSource }
  | { kind: 'variants'; result: AutomationVariantRunResult; source: AutomationReportSource };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isAutomationRunResult(value: unknown): value is AutomationRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && Array.isArray(value.steps)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes)
    && isRecord(value.parameters);
}

export function isAutomationBatchRunResult(value: unknown): value is AutomationBatchRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && typeof value.processedFileCount === 'number'
    && Array.isArray(value.files)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes);
}

export function isAutomationVariantRunResult(value: unknown): value is AutomationVariantRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && typeof value.processedVariantCount === 'number'
    && Array.isArray(value.variants)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes);
}

export function automationReportDetail(
  kind: AutomationReportKind,
  result: AutomationReportResult,
  source: AutomationReportSource,
): AutomationReportEventDetail {
  if (kind === 'run' && isAutomationRunResult(result)) {
    return { kind, result, source };
  }

  if (kind === 'batch' && isAutomationBatchRunResult(result)) {
    return { kind, result, source };
  }

  if (kind === 'variants' && isAutomationVariantRunResult(result)) {
    return { kind, result, source };
  }

  throw new Error('Automation report kind does not match the result payload.');
}

export function isAutomationReportEventDetail(value: unknown): value is AutomationReportEventDetail {
  if (!isRecord(value)) {
    return false;
  }

  const sourceOk = value.source === 'browser-api' || value.source === 'dom-event' || value.source === 'panel';

  if (!sourceOk) {
    return false;
  }

  if (value.kind === 'run') {
    return isAutomationRunResult(value.result);
  }

  if (value.kind === 'batch') {
    return isAutomationBatchRunResult(value.result);
  }

  if (value.kind === 'variants') {
    return isAutomationVariantRunResult(value.result);
  }

  return false;
}

function automationErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function redactOpenAiAutomationSecrets(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-...redacted')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ...redacted');
}

export function openAiAutomationErrorLines(error: unknown, fallback: string): string[] {
  const message = redactOpenAiAutomationSecrets(automationErrorMessage(error, fallback));
  const lines = message.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);

  return lines.length > 0 ? lines : [fallback];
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
      '```',
    );
  }

  if (resultText.length > 0) {
    lines.push(
      '',
      '## Run Summary',
      '',
      '```text',
      resultText,
      '```',
    );
  }

  if (options.metadata) {
    lines.push(
      '',
      '## Run Metadata',
      '',
      '```json',
      openAiAutomationPanelMetadataJson(options.metadata),
      '```',
    );
  }

  return lines.join('\n');
}
