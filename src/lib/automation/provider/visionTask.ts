import { isRecord } from '@/lib/guards';

export const VISION_TASK_SCHEMA_VERSION = 1 as const;

export type VisionTaskKind = 'example-transfer' | 'project-goal';
export type VisionTaskOutputPolicy = 'new-export';
export type VisionTaskExecutionPolicy = 'canary';

export interface VisionTaskExample {
  before: string;
  desiredAfter: string;
}

/** Selects targets without inventing a closed vocabulary of visual styles. */
export interface VisionTaskTargetSelector {
  paths: string[];
}

export interface VisionTaskOutput {
  policy: VisionTaskOutputPolicy;
}

export interface VisionTaskExecution {
  canary: number;
  policy: VisionTaskExecutionPolicy;
}

export interface VisionTask {
  examples: VisionTaskExample[];
  execution: VisionTaskExecution;
  goal: string;
  kind: VisionTaskKind;
  output: VisionTaskOutput;
  targetSelector: VisionTaskTargetSelector;
  version: typeof VISION_TASK_SCHEMA_VERSION;
}

export interface VisionTaskParseResult {
  errors: string[];
  task: VisionTask | null;
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  errors: string[],
): void {
  const allowedKeys = new Set(allowed);

  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      errors.push((path ? path + '.' : '') + key + ' is not supported.');
    }
  }
}

export const VISION_TASK_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Vision Task',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'kind', 'goal', 'targetSelector'],
  properties: {
    version: { const: VISION_TASK_SCHEMA_VERSION },
    kind: { enum: ['example-transfer', 'project-goal'] },
    goal: { type: 'string', minLength: 1 },
    examples: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['before', 'desiredAfter'],
        properties: {
          before: { type: 'string', minLength: 1 },
          desiredAfter: { type: 'string', minLength: 1 },
        },
      },
    },
    targetSelector: {
      type: 'object',
      additionalProperties: false,
      required: ['paths'],
      properties: { paths: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } } },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      properties: { policy: { const: 'new-export' } },
    },
    execution: {
      type: 'object',
      additionalProperties: false,
      properties: {
        policy: { const: 'canary' },
        canary: { type: 'integer', minimum: 1 },
      },
    },
  },
} as const;

function requiredText(value: unknown, path: string, errors: string[]): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    errors.push(path + ' must be a non-empty string.');
    return null;
  }

  return value.trim();
}

function parseExamples(value: unknown, errors: string[]): VisionTaskExample[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push('examples must be an array when provided.');
    return [];
  }

  return value.flatMap((item, index) => {
    const path = 'examples[' + index.toString() + ']';
    if (!isRecord(item)) {
      errors.push(path + ' must be an object.');
      return [];
    }
    rejectUnknownKeys(item, ['before', 'desiredAfter'], path, errors);
    const before = requiredText(item.before, path + '.before', errors);
    const desiredAfter = requiredText(item.desiredAfter, path + '.desiredAfter', errors);
    return before && desiredAfter ? [{ before, desiredAfter }] : [];
  });
}

function parseTargets(value: unknown, errors: string[]): string[] {
  if (!isRecord(value)) {
    errors.push('targetSelector.paths must be a non-empty array.');
    return [];
  }
  rejectUnknownKeys(value, ['paths'], 'targetSelector', errors);
  if (!Array.isArray(value.paths)) {
    errors.push('targetSelector.paths must be a non-empty array.');
    return [];
  }
  const paths = value.paths.map((item, index) => requiredText(item, 'targetSelector.paths[' + index.toString() + ']', errors))
    .filter((item): item is string => item !== null);
  if (paths.length === 0) errors.push('targetSelector.paths must contain at least one path.');
  if (new Set(paths).size !== paths.length) errors.push('targetSelector.paths must be distinct.');
  return paths;
}

function parseExecution(value: unknown, errors: string[]): VisionTaskExecution {
  if (value === undefined) return { canary: 1, policy: 'canary' };
  if (!isRecord(value)) {
    errors.push('execution must be an object when provided.');
    return { canary: 1, policy: 'canary' };
  }
  rejectUnknownKeys(value, ['canary', 'policy'], 'execution', errors);
  if (value.policy !== undefined && value.policy !== 'canary') errors.push('execution.policy must be canary.');
  const canary = value.canary === undefined ? 1 : value.canary;
  if (typeof canary !== 'number' || !Number.isInteger(canary) || canary < 1) {
    errors.push('execution.canary must be a positive integer.');
    return { canary: 1, policy: 'canary' };
  }
  return { canary, policy: 'canary' };
}

export function visionTaskFromUnknown(value: unknown): VisionTaskParseResult {
  const errors: string[] = [];
  if (!isRecord(value)) return { errors: ['Vision task must be an object.'], task: null };
  rejectUnknownKeys(
    value,
    ['version', 'kind', 'goal', 'examples', 'targetSelector', 'output', 'execution'],
    '',
    errors,
  );
  if (value.version !== VISION_TASK_SCHEMA_VERSION) errors.push('version must be ' + VISION_TASK_SCHEMA_VERSION.toString() + '.');
  const kind = value.kind === 'example-transfer' || value.kind === 'project-goal' ? value.kind : null;
  if (!kind) errors.push('kind must be example-transfer or project-goal.');
  const goal = requiredText(value.goal, 'goal', errors);
  const examples = parseExamples(value.examples, errors);
  const targets = parseTargets(value.targetSelector, errors);
  const outputValue = value.output;
  if (isRecord(outputValue)) {
    rejectUnknownKeys(outputValue, ['policy'], 'output', errors);
  }
  if (outputValue !== undefined && (!isRecord(outputValue) || (outputValue.policy !== undefined && outputValue.policy !== 'new-export'))) {
    errors.push('output.policy must be new-export.');
  }
  const execution = parseExecution(value.execution, errors);
  if (kind === 'example-transfer' && examples.length === 0) errors.push('example-transfer requires at least one before/desiredAfter example pair.');
  if (execution.canary > targets.length && targets.length > 0) {
    errors.push('execution.canary cannot exceed the number of selected targets.');
  }

  if (errors.length > 0 || !kind || !goal) return { errors, task: null };
  return {
    errors: [],
    task: {
      examples,
      execution,
      goal,
      kind,
      output: { policy: 'new-export' },
      targetSelector: { paths: targets },
      version: VISION_TASK_SCHEMA_VERSION,
    },
  };
}
