import { describe, expect, it } from 'vitest';

import {
  AI_TREATMENT_PROVIDER_DTO_SCHEMA,
  AI_TREATMENT_PROVIDER_RECIPE_DESCRIPTION,
  AI_TREATMENT_PROVIDER_RECIPE_ID,
  AI_TREATMENT_PROVIDER_RECIPE_NAME,
  parseAiTreatmentPlanningDto,
} from './aiTreatmentPlanningContract';

describe('AI Treatment planning DTO', () => {
  it('constructs the canonical fixed-metadata recipe in local phase order', () => {
    const parsed = parseAiTreatmentPlanningDto({
      lookPresetIds: ['vivid'],
      photoActionIds: ['denoise', 'dehaze'],
      resizeSteps: [{ anchor: 'center', height: 1080, width: 1080 }],
      textLayers: [{ content: 'SALE', fontSize: 56, position: { x: 32, y: 48 } }],
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.recipe).toEqual({
      description: AI_TREATMENT_PROVIDER_RECIPE_DESCRIPTION,
      id: AI_TREATMENT_PROVIDER_RECIPE_ID,
      loop: 'product-cleanup',
      name: AI_TREATMENT_PROVIDER_RECIPE_NAME,
      tags: ['ai-treatment'],
      steps: [
        { anchor: 'center', height: 1080, type: 'resize-canvas', width: 1080 },
        { action: 'denoise', type: 'apply-photo-action' },
        { action: 'dehaze', type: 'apply-photo-action' },
        { presetId: 'vivid', type: 'apply-look-preset' },
        { text: { content: 'SALE', fontSize: 56, position: { x: 32, y: 48 } }, type: 'add-text-layer' },
        { export: { fileSuffix: 'ai-treatment', format: 'png' }, type: 'export' },
      ],
    });
  });

  it('rejects off-profile fields, unsafe actions, malformed text, and text without resize', () => {
    expect(parseAiTreatmentPlanningDto({ lookPresetIds: [], photoActionIds: [], resizeSteps: [], textLayers: [], id: 'model-owned' }).recipe).toBeNull();
    expect(parseAiTreatmentPlanningDto({ lookPresetIds: [], photoActionIds: ['content-aware-fill'], resizeSteps: [], textLayers: [] }).errors).toContain('AI Treatment DTO.photoActionIds must contain only supported safe photo actions.');
    expect(parseAiTreatmentPlanningDto({ lookPresetIds: [], photoActionIds: [], resizeSteps: [], textLayers: [{ content: 'x', position: { x: 1.5, y: 2 } }] }).recipe).toBeNull();
    expect(parseAiTreatmentPlanningDto({ lookPresetIds: [], photoActionIds: [], resizeSteps: [], textLayers: [{ content: 'x' }] }).errors).toContain('AI Treatment DTO.textLayers requires one leading resize step.');
  });

  it('keeps the provider schema flat and excludes locally supplied recipe authority', () => {
    const serialized = JSON.stringify(AI_TREATMENT_PROVIDER_DTO_SCHEMA);
    expect(serialized).not.toContain('anyOf');
    expect(serialized).not.toContain('oneOf');
    expect(serialized).not.toContain('const');
    expect(serialized).not.toContain('"id"');
    expect(serialized).not.toContain('"loop"');
    expect(serialized).not.toContain('"steps"');
    expect(serialized).not.toContain('"export"');
  });
});
