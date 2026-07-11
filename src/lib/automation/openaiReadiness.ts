import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
} from './openaiHarness';
import type { AutomationEditorStatus } from './status';

export const OPENAI_AUTOMATION_DEFAULT_MAX_ROUNDS = 4;
export const OPENAI_AUTOMATION_MIN_ROUNDS = 1;
export const OPENAI_AUTOMATION_MAX_ROUNDS = 8;

export type OpenAiAutomationReadinessStatus = 'key-needed' | 'ready';
export type OpenAiAutomationImageContextStatus = 'available' | 'disabled' | 'no-document' | 'snapshot-unavailable';
export type OpenAiAutomationSourceImageStatus = 'available' | 'canvas-actions-unavailable';
export type OpenAiAutomationNextAction =
  | 'open-source-image-or-create-document'
  | 'run-openai-edit'
  | 'set-session-key'
  | 'wait-for-canvas-actions';

export interface OpenAiAutomationReadinessInput {
  apiKeyPresent: boolean;
  hasCanvasActions: boolean;
  includeImageContext?: boolean;
  model?: string;
  snapshotCompositeAvailable: boolean;
  status: AutomationEditorStatus;
}

export interface OpenAiAutomationReadiness {
  apiKeyPresent: boolean;
  browserBridge: {
    canImportSourceImages: boolean;
    canSnapshotCanvas: boolean;
    ready: boolean;
  };
  canCallOpenAi: boolean;
  canEditCurrentImage: boolean;
  capabilities: {
    canAttachCurrentImageContext: boolean;
    canRunCurrentImageEdit: boolean;
    canRunLiveSmoke: boolean;
    canRunMockSmoke: boolean;
    canRunMockSourceImageSmoke: boolean;
    canRunSourceImageEdit: boolean;
  };
  hasDocument: boolean;
  imageContext: {
    detail: string;
    enabled: boolean;
    status: OpenAiAutomationImageContextStatus;
  };
  maxRounds: {
    default: typeof OPENAI_AUTOMATION_DEFAULT_MAX_ROUNDS;
    maximum: typeof OPENAI_AUTOMATION_MAX_ROUNDS;
    minimum: typeof OPENAI_AUTOMATION_MIN_ROUNDS;
  };
  model: string;
  provider: 'openai';
  recommendedNextAction: OpenAiAutomationNextAction;
  sourceImage: {
    acceptedDataUrlTypes: ['image/png', 'image/jpeg', 'image/webp'];
    detail: string;
    modes: ['open', 'place'];
    status: OpenAiAutomationSourceImageStatus;
  };
  status: OpenAiAutomationReadinessStatus;
  warnings: string[];
}

function imageContextStatus(input: OpenAiAutomationReadinessInput): OpenAiAutomationImageContextStatus {
  if (input.includeImageContext === false) {
    return 'disabled';
  }

  if (!input.status.hasDocument) {
    return 'no-document';
  }

  return input.snapshotCompositeAvailable ? 'available' : 'snapshot-unavailable';
}

function imageContextDetail(status: OpenAiAutomationImageContextStatus): string {
  if (status === 'available') {
    return 'A current canvas snapshot can be sent with the OpenAI request.';
  }

  if (status === 'disabled') {
    return 'Image context is disabled for this preflight/request.';
  }

  if (status === 'no-document') {
    return 'No document is open; use payload.sourceImage or payload.document before expecting current-image context.';
  }

  return 'A document is open, but the compositor snapshot hook is not available.';
}

function recommendedNextAction(input: OpenAiAutomationReadinessInput): OpenAiAutomationNextAction {
  if (!input.apiKeyPresent) {
    return 'set-session-key';
  }

  if (!input.hasCanvasActions) {
    return 'wait-for-canvas-actions';
  }

  if (!input.status.hasDocument) {
    return 'open-source-image-or-create-document';
  }

  return 'run-openai-edit';
}

export function openAiAutomationReadiness(input: OpenAiAutomationReadinessInput): OpenAiAutomationReadiness {
  const imageStatus = imageContextStatus(input);
  const warnings: string[] = [];
  const canAttachCurrentImageContext = imageStatus === 'available';
  const canRunCurrentImageEdit = input.apiKeyPresent && input.status.hasDocument;
  const canRunSourceImageEdit = input.apiKeyPresent && input.hasCanvasActions;

  if (!input.apiKeyPresent) {
    warnings.push('OpenAI API key is not set for this browser session.');
  }

  if (!input.hasCanvasActions) {
    warnings.push('Canvas actions are not ready; source image imports may be unavailable.');
  }

  if (imageStatus === 'no-document') {
    warnings.push('No document is open for current-image context.');
  }

  if (imageStatus === 'snapshot-unavailable') {
    warnings.push('Canvas snapshot is unavailable; the harness can still use editor status and tool calls.');
  }

  const sourceImageStatus: OpenAiAutomationSourceImageStatus = input.hasCanvasActions
    ? 'available'
    : 'canvas-actions-unavailable';

  return {
    apiKeyPresent: input.apiKeyPresent,
    browserBridge: {
      canImportSourceImages: input.hasCanvasActions,
      canSnapshotCanvas: input.snapshotCompositeAvailable,
      ready: true,
    },
    canCallOpenAi: input.apiKeyPresent,
    canEditCurrentImage: canRunCurrentImageEdit,
    capabilities: {
      canAttachCurrentImageContext,
      canRunCurrentImageEdit,
      canRunLiveSmoke: input.apiKeyPresent,
      canRunMockSmoke: true,
      canRunMockSourceImageSmoke: input.hasCanvasActions,
      canRunSourceImageEdit,
    },
    hasDocument: input.status.hasDocument,
    imageContext: {
      detail: imageContextDetail(imageStatus),
      enabled: input.includeImageContext !== false,
      status: imageStatus,
    },
    maxRounds: {
      default: OPENAI_AUTOMATION_DEFAULT_MAX_ROUNDS,
      maximum: OPENAI_AUTOMATION_MAX_ROUNDS,
      minimum: OPENAI_AUTOMATION_MIN_ROUNDS,
    },
    model: input.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    provider: 'openai',
    recommendedNextAction: recommendedNextAction(input),
    sourceImage: {
      acceptedDataUrlTypes: ['image/png', 'image/jpeg', 'image/webp'],
      detail: input.hasCanvasActions
        ? 'payload.sourceImage can open or place a PNG, JPEG, or WebP data URL before the OpenAI call.'
        : 'Canvas actions are not ready, so payload.sourceImage cannot be opened yet.',
      modes: ['open', 'place'],
      status: sourceImageStatus,
    },
    status: input.apiKeyPresent ? 'ready' : 'key-needed',
    warnings,
  };
}
