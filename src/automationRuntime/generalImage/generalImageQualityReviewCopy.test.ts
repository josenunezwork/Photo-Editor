import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TASK_TERMINAL_REASONS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_BEST_EFFORT_COPY, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY } from './generalImageBestEffortDelivery';
import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_COPY } from './generalImageGenerativeReview';
import { GENERAL_IMAGE_PREPARED_REFERENCE_COPY } from './generalImagePreparedReference';
import { GENERAL_IMAGE_VARIANTS_COPY } from './generalImageVariantsCopy';
import { GENERAL_IMAGE_QUALITY_REVIEW_COPY } from './generalImageQualityReviewCopy';

// The copy rules name the reviewing model "model review" and an engine output a "result"; the task panel already does.
describe('engine summaries and manual use plain words', () => {
  it('never call the model review a critic in a summary a person reads', () => {
    const tables = [GENERAL_IMAGE_QUALITY_REVIEW_COPY, GENERAL_IMAGE_BEST_EFFORT_COPY, GENERAL_IMAGE_TASK_TERMINAL_REASONS, GENERAL_IMAGE_VARIANTS_COPY,
      GENERAL_IMAGE_GENERATIVE_REVIEW_COPY, GENERAL_IMAGE_PREPARED_REFERENCE_COPY, { repeatRepair: COLLECTION_RUNTIME_COPY.repeatRepair, noGate: GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY }];
    for (const table of tables) {
      for (const sentence of Object.values(table)) if (typeof sentence === 'string') expect(sentence).not.toMatch(/\bcritics?\b|\bcandidates?\b/iu);
    }
    const finiteReview = readFileSync(resolve(process.cwd(), 'src/automationRuntime/generalImage/generalImageFiniteReview.ts'), 'utf8');
    expect(finiteReview).not.toMatch(/fail\('[^']*critic/iu);
    const keep = readFileSync(resolve(process.cwd(), 'src/automationRuntime/generalImage/generalImageTaskKeep.ts'), 'utf8');
    expect(keep).not.toMatch(/(?:summary|error): '[^']*\bcandidate/iu);
  });

  it.each(['automation-recipes.md', 'general-image-editing.md', 'ask.md', 'adjustments.md', 'layers.md', 'catalogue.md'])(
    'keeps “candidate” out of the prose of docs/manual/%s', file => {
      const prose = readFileSync(resolve(process.cwd(), 'docs/manual', file), 'utf8').replace(/`[^`]*`/gu, '');
      expect(prose).not.toMatch(/\bcandidates?\b|\bcritics?\b/iu);
    });
});
