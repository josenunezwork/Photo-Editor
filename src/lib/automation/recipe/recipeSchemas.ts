/**
 * The JSON wire schemas a model provider is handed.
 */

import { APP_SHORT_NAME } from '@/lib/brand';
import { AUTOMATION_PHOTO_ACTIONS } from './recipeTypes';
import { MAX_AUTOMATION_TEXT_FONT_SIZE, MAX_AUTOMATION_TEXT_POSITION, MIN_AUTOMATION_TEXT_FONT_SIZE } from './recipeValidation';

export const AUTOMATION_RECIPE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: `${APP_SHORT_NAME} Automation Recipe`,
  type: 'object',
  required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    description: { type: 'string', minLength: 1 },
    loop: {
      type: 'string',
      enum: ['social-variants', 'product-cleanup', 'thumbnail-cover', 'watermark-branding', 'proofing-handoff'],
    },
    tags: { type: 'array', items: { type: 'string', minLength: 1 } },
    parameters: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        additionalProperties: false,
        properties: {
          defaultValue: { type: 'string' },
          description: { type: 'string' },
          id: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9._-]*$' },
          label: { type: 'string', minLength: 1 },
          required: { type: 'boolean' },
        },
      },
    },
    steps: {
      type: 'array',
      minItems: 1,
      items: {
        oneOf: [
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-look-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          { type: 'object', required: ['type', 'action'], properties: { type: { const: 'apply-photo-action' }, action: { type: 'string', enum: AUTOMATION_PHOTO_ACTIONS.map((action) => action.id) } }, additionalProperties: false },
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-layer-style-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-text-style-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          {
            type: 'object',
            required: ['type', 'text'],
            additionalProperties: false,
            properties: {
              type: { const: 'add-text-layer' },
              text: {
                type: 'object',
                required: ['content'],
                additionalProperties: false,
                properties: {
                  align: { type: 'string', enum: ['left', 'center', 'right'] },
                  bold: { type: 'boolean' },
                  color: { type: 'string', anyOf: [{ pattern: '^#[0-9a-fA-F]{6}$' }, { pattern: '{{\\s*[a-zA-Z][a-zA-Z0-9._-]*\\s*}}' }] },
                  content: { type: 'string', minLength: 1, pattern: '.*\\S.*' },
                  fontSize: { type: 'number', minimum: MIN_AUTOMATION_TEXT_FONT_SIZE, maximum: MAX_AUTOMATION_TEXT_FONT_SIZE },
                  italic: { type: 'boolean' },
                  name: { type: 'string', minLength: 1, pattern: '.*\\S.*' },
                  position: {
                    type: 'object',
                    required: ['x', 'y'],
                    properties: {
                      x: { type: 'number', minimum: 0, maximum: MAX_AUTOMATION_TEXT_POSITION, description: 'Zero-based document pixel coordinate; documents are limited to 16,384 px per side.' },
                      y: { type: 'number', minimum: 0, maximum: MAX_AUTOMATION_TEXT_POSITION, description: 'Zero-based document pixel coordinate; documents are limited to 16,384 px per side.' },
                    },
                    additionalProperties: false,
                  },
                },
              },
            },
          },
          { type: 'object', required: ['type', 'color'], properties: { type: { enum: ['set-foreground-color', 'set-background-color'] }, color: { type: 'string', anyOf: [{ pattern: '^#[0-9a-fA-F]{6}$' }, { pattern: '{{\\s*[a-zA-Z][a-zA-Z0-9._-]*\\s*}}' }] } }, additionalProperties: false },
          { type: 'object', required: ['type', 'width', 'height'], properties: { type: { const: 'resize-canvas' }, width: { type: 'number', exclusiveMinimum: 0 }, height: { type: 'number', exclusiveMinimum: 0 }, anchor: { type: 'string' } }, additionalProperties: false },
          { type: 'object', required: ['type'], properties: { type: { const: 'isolate-subject' } }, additionalProperties: false },
          { type: 'object', required: ['type'], properties: { type: { const: 'fit-to-window' } }, additionalProperties: false },
          {
            type: 'object',
            required: ['type', 'export'],
            additionalProperties: false,
            properties: {
              type: { const: 'export' },
              export: {
                type: 'object',
                required: ['fileSuffix', 'format'],
                additionalProperties: false,
                properties: {
                  background: { type: 'string', enum: ['transparent', 'white', 'black'] },
                  fileSuffix: { type: 'string', minLength: 1 },
                  format: { type: 'string', enum: ['png', 'jpeg', 'webp', 'avif', 'tiff', 'bmp', 'pdf'] },
                  preset: { type: 'string', enum: ['web', 'full-quality'] },
                  metadataPolicy: { type: 'string', enum: ['keep', 'strip-location', 'strip-all'] },
                  resize: { oneOf: [
                    { type: 'object', required: ['mode', 'value'], additionalProperties: false, properties: { mode: { enum: ['long-edge', 'percent'] }, value: { type: 'number', exclusiveMinimum: 0 } } },
                    { type: 'object', required: ['mode', 'width', 'height'], additionalProperties: false, properties: { mode: { const: 'pixels' }, width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 } } },
                  ] },
                  quality: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
                  scale: { type: 'number', exclusiveMinimum: 0 },
                },
              },
            },
          },
          { type: 'object', required: ['type', 'note'], properties: { type: { const: 'operator-note' }, note: { type: 'string', minLength: 1 } }, additionalProperties: false },
        ],
      },
    },
  },
} as const;

export const AUTOMATION_VARIABLES_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: `${APP_SHORT_NAME} Automation Variables`,
  type: 'object',
  additionalProperties: {
    anyOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
    ],
  },
} as const;

export const AUTOMATION_VARIANT_QUEUE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: `${APP_SHORT_NAME} Automation Variant Queue`,
  type: 'array',
  minItems: 1,
  items: {
    oneOf: [
      AUTOMATION_VARIABLES_SCHEMA,
      {
        type: 'object',
        required: ['variables'],
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    ],
  },
} as const;

export const AUTOMATION_RECIPE_JSON_VALUE_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    AUTOMATION_RECIPE_SCHEMA,
  ],
} as const;

export const AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA = {
  type: 'object',
  required: ['width', 'height'],
  additionalProperties: false,
  properties: {
    dpi: { type: 'number', exclusiveMinimum: 0 },
    height: { type: 'number', exclusiveMinimum: 0, maximum: 16384 },
    name: { type: 'string', minLength: 1 },
    width: { type: 'number', exclusiveMinimum: 0, maximum: 16384 },
  },
} as const;

export const AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA = {
  type: 'object',
  required: ['document', 'json'],
  additionalProperties: false,
  properties: {
    document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
    variables: AUTOMATION_VARIABLES_SCHEMA,
  },
} as const;

export const AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA = {
  type: 'object',
  required: ['document', 'json', 'jobs'],
  additionalProperties: false,
  properties: {
    document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
    json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
  },
} as const;

export const AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA = {
  type: 'object',
  required: ['dataUrl'],
  additionalProperties: false,
  properties: {
    dataUrl: { type: 'string', pattern: '^data:image/(png|jpe?g|webp);base64,' },
    mode: { type: 'string', enum: ['open', 'place'] },
    name: { type: 'string', minLength: 1 },
  },
} as const;

export const AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    {
      type: 'object',
      required: ['id'],
      additionalProperties: false,
      properties: {
        id: { type: 'string', minLength: 1 },
      },
    },
  ],
} as const;

export const AUTOMATION_OPENAI_EDIT_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    {
      type: 'object',
      required: ['instruction'],
      additionalProperties: false,
      properties: {
        document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
        includeImageContext: { type: 'boolean' },
        instruction: { type: 'string', minLength: 1 },
        maxRounds: { type: 'number', minimum: 1, maximum: 8 },
        model: { type: 'string', minLength: 1 },
        sourceImage: AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA,
      },
    },
  ],
} as const;
