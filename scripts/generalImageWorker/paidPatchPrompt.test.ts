import { expect, it } from 'vitest';
import { paidPatchPrompt } from './paidPatchPrompt';

it('starts with the finished surface and bounds the provider instruction', () => {
  const prompt = paidPatchPrompt('Remove the painted lettering.\nContinue the fine wood grain. '.repeat(40));
  expect(prompt).toMatch(/^Continue the adjacent surface, grain, and crossing edges/);
  expect(prompt).toContain('Keep the crop framing, unmarked pixels, and existing labels and hardware in place.');
  expect(prompt).toContain('Add no new text or objects.');
  expect(prompt).toContain('Remove the painted lettering.');
  expect(prompt).not.toContain('\n');
  expect(prompt.length).toBeLessThanOrEqual(400);
});
