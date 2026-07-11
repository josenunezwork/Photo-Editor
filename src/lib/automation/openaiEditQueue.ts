import { OPENAI_AUTOMATION_DEFAULT_MODEL } from './openaiHarness';

export interface OpenAiAutomationEditQueueJob {
  id: string;
  imagePath?: string;
  instruction?: string;
  instructionFilePath?: string;
  maxRounds?: number;
  model?: string;
}

export interface OpenAiAutomationEditQueue {
  jobs: OpenAiAutomationEditQueueJob[];
  maxRounds?: number;
  mock: boolean;
  model: string;
  outputDir?: string;
}

export interface OpenAiAutomationEditQueueParseResult {
  errors: string[];
  queue: OpenAiAutomationEditQueue | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function optionalString(value: unknown, errors: string[], path: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'string') {
    errors.push(path + ' must be a string when provided.');
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    errors.push(path + ' must not be empty when provided.');
    return undefined;
  }

  return trimmed;
}

function optionalPositiveInteger(value: unknown, errors: string[], path: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    errors.push(path + ' must be a positive number when provided.');
    return undefined;
  }

  return Math.round(value);
}

export function openAiAutomationEditQueueJobId(value: string, fallbackIndex: number): string {
  const fallback = 'job-' + (fallbackIndex + 1).toString().padStart(2, '0');
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);

  return normalized || fallback;
}

function queueJobFromUnknown(value: unknown, index: number, errors: string[]): OpenAiAutomationEditQueueJob | null {
  const path = 'jobs[' + index.toString() + ']';

  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return null;
  }

  const instruction = optionalString(value.instruction, errors, path + '.instruction');
  const instructionFilePath = optionalString(value.instructionFile, errors, path + '.instructionFile')
    ?? optionalString(value.instructionFilePath, errors, path + '.instructionFilePath');

  if (instruction !== undefined && instructionFilePath !== undefined) {
    errors.push(path + ' cannot provide both instruction and instructionFile.');
  }

  if (instruction === undefined && instructionFilePath === undefined) {
    errors.push(path + ' requires instruction or instructionFile.');
  }

  const rawId = optionalString(value.id, errors, path + '.id') ?? instruction ?? instructionFilePath ?? '';
  const id = openAiAutomationEditQueueJobId(rawId, index);
  const imagePath = optionalString(value.image, errors, path + '.image')
    ?? optionalString(value.imagePath, errors, path + '.imagePath');
  const model = optionalString(value.model, errors, path + '.model');
  const maxRounds = optionalPositiveInteger(value.maxRounds, errors, path + '.maxRounds');

  if (errors.some((error) => error.startsWith(path))) {
    return null;
  }

  return {
    id,
    ...(imagePath === undefined ? {} : { imagePath }),
    ...(instruction === undefined ? {} : { instruction }),
    ...(instructionFilePath === undefined ? {} : { instructionFilePath }),
    ...(maxRounds === undefined ? {} : { maxRounds }),
    ...(model === undefined ? {} : { model }),
  };
}

export function openAiAutomationEditQueueFromUnknown(value: unknown): OpenAiAutomationEditQueueParseResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { errors: ['OpenAI edit queue must be an object.'], queue: null };
  }

  if (!Array.isArray(value.jobs)) {
    return { errors: ['OpenAI edit queue requires jobs array.'], queue: null };
  }

  const jobs = value.jobs
    .map((job, index) => queueJobFromUnknown(job, index, errors))
    .filter((job): job is OpenAiAutomationEditQueueJob => job !== null);
  const ids = new Set<string>();

  jobs.forEach((job) => {
    if (ids.has(job.id)) {
      errors.push('jobs contains duplicate id: ' + job.id);
    }

    ids.add(job.id);
  });

  if (jobs.length === 0) {
    errors.push('OpenAI edit queue requires at least one valid job.');
  }

  const model = optionalString(value.model, errors, 'model') ?? OPENAI_AUTOMATION_DEFAULT_MODEL;
  const outputDir = optionalString(value.outputDir, errors, 'outputDir');
  const maxRounds = optionalPositiveInteger(value.maxRounds, errors, 'maxRounds');

  if (value.mock !== undefined && typeof value.mock !== 'boolean') {
    errors.push('mock must be a boolean when provided.');
  }

  if (errors.length > 0) {
    return { errors, queue: null };
  }

  return {
    errors: [],
    queue: {
      jobs,
      ...(maxRounds === undefined ? {} : { maxRounds }),
      mock: value.mock === true,
      model,
      ...(outputDir === undefined ? {} : { outputDir }),
    },
  };
}
