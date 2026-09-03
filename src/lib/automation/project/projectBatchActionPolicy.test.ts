import { describe, expect, it } from 'vitest';

import type { AutomationPhotoActionId, AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import {
  PROJECT_BATCH_ACTION_POLICY_ERROR,
  PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS,
  projectBatchActionPolicyErrors,
} from './projectBatchActionPolicy';

function recipe(action: AutomationPhotoActionId): AutomationRecipe {
  return {
    id: 'policy-test', name: 'Policy test', description: 'Test durable batch policy.', loop: 'product-cleanup', tags: [],
    steps: [{ type: 'apply-photo-action', action }],
  };
}

describe('project batch action policy', () => {
  it('keeps context-free photo actions eligible', () => {
    expect(projectBatchActionPolicyErrors(recipe('denoise'))).toEqual([]);
  });

  it.each(PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS)('rejects %s with the stable actionable policy error', (action) => {
    expect(projectBatchActionPolicyErrors(recipe(action))).toEqual([PROJECT_BATCH_ACTION_POLICY_ERROR]);
  });
});
