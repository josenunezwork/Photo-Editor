import { describe, expect, it } from 'vitest';

import {
  openAiAutomationEditQueueFromUnknown,
  openAiAutomationEditQueueJobId,
} from './openaiEditQueue';

describe('OpenAI edit queues', () => {
  it('parses valid instruction and image jobs', () => {
    const result = openAiAutomationEditQueueFromUnknown({
      jobs: [
        {
          id: 'Hazy Product Shot',
          image: './samples/product.png',
          instruction: 'Remove haze from this foggy product photo.',
          maxRounds: 3,
        },
        {
          id: 'copy-proof',
          instructionFile: './instructions/copy-proof.txt',
          model: 'gpt-test',
        },
      ],
      maxRounds: 4,
      mock: true,
      model: 'gpt-5-mini',
      outputDir: './openai-edit-queue',
    });

    expect(result.errors).toEqual([]);
    expect(result.queue).toMatchObject({
      jobs: [
        {
          id: 'hazy-product-shot',
          imagePath: './samples/product.png',
          instruction: 'Remove haze from this foggy product photo.',
          maxRounds: 3,
        },
        {
          id: 'copy-proof',
          instructionFilePath: './instructions/copy-proof.txt',
          model: 'gpt-test',
        },
      ],
      maxRounds: 4,
      mock: true,
      model: 'gpt-5-mini',
      outputDir: './openai-edit-queue',
    });
  });

  it('creates safe stable job ids', () => {
    expect(openAiAutomationEditQueueJobId('  Product / Haze: v1  ', 0)).toBe('product-haze-v1');
    expect(openAiAutomationEditQueueJobId('  ', 4)).toBe('job-05');
  });

  it('rejects invalid or ambiguous queue jobs', () => {
    const result = openAiAutomationEditQueueFromUnknown({
      jobs: [
        { id: 'same', instruction: 'Denoise.', instructionFile: './instructions.txt' },
        { id: 'same', instruction: 'Dehaze.' },
        { id: 'same', instruction: 'Remove haze.' },
        { image: './sample.png' },
      ],
      mock: 'yes',
    });

    expect(result.queue).toBeNull();
    expect(result.errors).toEqual(expect.arrayContaining([
      'jobs[0] cannot provide both instruction and instructionFile.',
      'jobs contains duplicate id: same',
      'jobs[3] requires instruction or instructionFile.',
      'mock must be a boolean when provided.',
    ]));
  });
});
