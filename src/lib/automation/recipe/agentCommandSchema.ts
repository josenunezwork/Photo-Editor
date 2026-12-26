import { APP_SHORT_NAME } from '@/lib/brand';
import { LOCAL_METHOD_COMMAND_SCHEMA } from './localMethodCommand';
import { COMPILE_LAYER_PROGRAM_COMMAND_SCHEMA, RUN_LAYER_PROGRAM_COMMAND_SCHEMA } from './layerProgramCommand';
import { PROJECT_MANAGEMENT_SCHEMAS } from './projectManagement';
/**
 * The agent command schema and its worked examples.
 */

import type { AutomationRecipe } from './recipeTypes';
import { AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA, AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA, AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA, AUTOMATION_OPENAI_EDIT_SCHEMA, AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA, AUTOMATION_RECIPE_JSON_VALUE_SCHEMA, AUTOMATION_RECIPE_SCHEMA, AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA, AUTOMATION_VARIABLES_SCHEMA, AUTOMATION_VARIANT_QUEUE_SCHEMA } from './recipeSchemas';
import { AUTOMATION_CREATIVE_BRIEF_SCHEMA, automationCreativeBriefExample } from './briefs';
import { AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA, AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA, AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA } from './editorCommandExecution';

export const AUTOMATION_AGENT_COMMAND_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: `${APP_SHORT_NAME} Visible Agent Command`,
  description: 'A bridge-compatible command JSON object for the visible Automation panel Agent Command inbox.',
  oneOf: [
    { type: 'object', required: ['command', 'payload'], additionalProperties: false, properties: { command: { const: 'run-local-method' }, payload: LOCAL_METHOD_COMMAND_SCHEMA } },
    { type: 'object', required: ['command', 'payload'], additionalProperties: false, properties: { command: { const: 'compile-layer-program' }, payload: COMPILE_LAYER_PROGRAM_COMMAND_SCHEMA } },
    { type: 'object', required: ['command', 'payload'], additionalProperties: false, properties: { command: { const: 'run-layer-program' }, payload: RUN_LAYER_PROGRAM_COMMAND_SCHEMA } },
    ...Object.entries(PROJECT_MANAGEMENT_SCHEMAS).map(([command, payload]) => ({ type: 'object', required: ['command', 'payload'], additionalProperties: false, properties: { command: { const: command }, payload } })),
    {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: { enum: ['list-recipes', 'list-task-packs', 'get-creative-brief-example', 'get-manifest', 'get-prompt', 'get-status', 'list-projects'] },
      },
    },
    {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: { const: 'list-editor-commands' },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'list-editor-commands' },
        payload: AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-project-batch' },
        payload: {
          type: 'object',
          required: ['projectId', 'recipe'],
          additionalProperties: false,
          properties: {
            projectId: { type: 'string', minLength: 1 },
            idempotencyKey: { type: 'string', minLength: 8, maxLength: 96, pattern: '^[A-Za-z0-9_-]{8,96}$' },
            recipe: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
            variables: AUTOMATION_VARIABLES_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'preview-editor-command' },
        payload: AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-editor-command' },
        payload: AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA,
      },
    },
    {
      type: 'object', required: ['command', 'payload'], additionalProperties: false,
      properties: {
        command: { const: 'correct-photo-tone' },
        payload: {
          type: 'object', required: ['allowed', 'caps', 'target', 'holdIfUncertain'], additionalProperties: false,
          properties: {
            allowed: { type: 'object', required: ['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'], additionalProperties: false, properties: Object.fromEntries(['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'].map(key => [key, { type: 'boolean' }])) },
            caps: { type: 'object', required: ['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'], additionalProperties: false, properties: Object.fromEntries(['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'].map(key => [key, { type: 'integer', minimum: 0, maximum: 1000 }])) },
            target: { type: 'object', required: ['exposure', 'whiteBalance'], additionalProperties: false, properties: {
              exposure: { type: 'number', minimum: 0.01, maximum: 1 }, whiteBalance: { enum: ['neutral', 'keep-cast'] },
              whitePoint: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', exclusiveMinimum: 0, maximum: 1 } },
              backdrop: { type: 'object', required: ['region', 'target'], additionalProperties: false, properties: {
                region: { type: 'object', required: ['x', 'y', 'width', 'height'], additionalProperties: false, properties: Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, { type: 'number', minimum: 0, maximum: 1 }])) },
                target: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', exclusiveMinimum: 0, maximum: 1 } },
              } },
            } },
            holdIfUncertain: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-openai-mock-edit' },
        payload: AUTOMATION_OPENAI_EDIT_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'plan-creative-brief' },
        payload: {
          oneOf: [
            AUTOMATION_CREATIVE_BRIEF_SCHEMA,
            {
              type: 'object',
              required: ['brief'],
              additionalProperties: false,
              properties: {
                brief: AUTOMATION_CREATIVE_BRIEF_SCHEMA,
              },
            },
            { type: 'string', minLength: 1 },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'get-task-pack-command' },
        payload: AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-blank-document' },
        payload: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'open-image-data-url' },
        payload: AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-and-run-recipe-json' },
        payload: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-and-run-recipe-json-variants' },
        payload: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'delete-custom-recipe' },
        payload: { type: 'string', minLength: 1 },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-by-id' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['id'],
              additionalProperties: false,
              properties: {
                id: { type: 'string', minLength: 1 },
                variables: AUTOMATION_VARIABLES_SCHEMA,
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { enum: ['validate-recipe', 'import-recipe-json'] },
        payload: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-variants-by-id' },
        payload: {
          type: 'object',
          required: ['id', 'jobs'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1 },
            jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-json' },
        payload: {
          oneOf: [
            AUTOMATION_RECIPE_SCHEMA,
            {
              type: 'object',
              required: ['json'],
              additionalProperties: false,
              properties: {
                json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
                variables: AUTOMATION_VARIABLES_SCHEMA,
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-ai-treatment-artifact' },
        payload: {
          type: 'object',
          required: ['artifact'],
          additionalProperties: false,
          properties: {
            artifact: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-json-variants' },
        payload: {
          type: 'object',
          required: ['json', 'jobs'],
          additionalProperties: false,
          properties: {
            jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
            json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-task-pack-by-id' },
        payload: AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-project' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['name'],
              additionalProperties: false,
              properties: {
                name: { type: 'string', minLength: 1 },
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'get-project-analytics' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['projectId'],
              additionalProperties: false,
              properties: {
                projectId: { type: 'string', minLength: 1 },
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'get-project-photo-measurements' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['projectId'],
              additionalProperties: false,
              properties: {
                projectId: { type: 'string', minLength: 1 },
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'update-project-metadata' },
        payload: {
          type: 'object',
          required: ['projectId'],
          additionalProperties: false,
          properties: {
            colorTag: {
              type: ['string', 'null'],
              description: 'One of the eight project color tags (red, orange, yellow, green, blue, purple, pink, gray), or null to clear it. Validated at execution.',
            },
            notes: { type: 'string' },
            projectId: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  ],
} as const;

const AGENT_COMMAND_EXAMPLE_RECIPE: AutomationRecipe = {
  id: 'agent-command-proof',
  name: 'Agent Command Proof',
  description: 'Run from the visible Agent Command inbox.',
  loop: 'proofing-handoff',
  tags: ['agent', 'command'],
  parameters: [{ id: 'headline', label: 'Headline', required: true, defaultValue: 'Agent proof' }],
  steps: [
    { type: 'add-text-layer', text: { content: '{{headline}}', name: '{{headline}}', color: '#ffffff', fontSize: 42 } },
    { type: 'operator-note', note: 'Agent command completed for {{headline}}.' },
    { type: 'fit-to-window' },
  ],
};

export const AUTOMATION_AGENT_COMMAND_EXAMPLES = [
  {
    label: 'Run one visible command with variables',
    command: {
      command: 'run-recipe-json',
      payload: {
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        variables: { headline: 'Agent proof' },
      },
    },
  },
  {
    label: 'Run two visible command variants',
    command: {
      command: 'run-recipe-json-variants',
      payload: {
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        jobs: [
          { name: 'Square proof', variables: { headline: 'Square proof' } },
          { name: 'Story proof', variables: { headline: 'Story proof' } },
        ],
      },
    },
  },
  {
    label: 'Validate a recipe before running it',
    command: {
      command: 'validate-recipe',
      payload: AGENT_COMMAND_EXAMPLE_RECIPE,
    },
  },
  {
    label: 'List available recipes from the visible inbox',
    command: {
      command: 'list-recipes',
    },
  },
  {
    label: 'List designer loop task packs',
    command: {
      command: 'list-task-packs',
    },
  },
  {
    label: 'Get a creative brief example',
    command: {
      command: 'get-creative-brief-example',
    },
  },
  {
    label: 'Plan a creative brief into a job sheet',
    command: {
      command: 'plan-creative-brief',
      payload: automationCreativeBriefExample(),
    },
  },
  {
    label: 'Get a task pack command by id',
    command: {
      command: 'get-task-pack-command',
      payload: 'social-launch-variant-pack',
    },
  },
  {
    label: 'Check editor status before running',
    command: {
      command: 'get-status',
    },
  },
  {
    label: 'Run a mock OpenAI AI edit without a provider key',
    command: {
      command: 'run-openai-mock-edit',
      payload: {
        instruction: 'Remove haze from this foggy product photo.',
        includeImageContext: true,
      },
    },
  },
  {
    label: 'Create a blank document before running',
    command: {
      command: 'create-blank-document',
      payload: {
        width: 1080,
        height: 1080,
        name: 'Agent social canvas',
        dpi: 72,
      },
    },
  },
  {
    label: 'Create a document and run one visible recipe command',
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: {
          width: 1200,
          height: 630,
          name: 'Agent launch proof',
          dpi: 72,
        },
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        variables: { headline: 'Launch proof' },
      },
    },
  },
  {
    label: 'Run a saved recipe id with variables',
    command: {
      command: 'run-recipe-by-id',
      payload: {
        id: 'social-pack-starter',
        variables: { headline: 'Launch proof' },
      },
    },
  },
  {
    label: 'Run a designer loop task pack by id',
    command: {
      command: 'run-task-pack-by-id',
      payload: 'social-launch-variant-pack',
    },
  },
] as const;
