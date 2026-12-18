import { describe, expect, it, vi } from 'vitest';

import { CREATIVE_ASSIGNMENT_STEPS_V1, interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { describeCreativeAssignmentDraftReplyV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { createCommandPaletteRequestProbe, loadCommandPaletteRequestProbe } from './commandPaletteRequestProbe';

const probe = createCommandPaletteRequestProbe({ interpret: interpretCreativeAssignmentLocallyV1, describe: describeCreativeAssignmentDraftReplyV1 });

describe('MAGIC2 P1: the palette asks the on-device planner', () => {
  it.each([
    ['make it warmer', 'Warmer, +48 %'],
    ['brighter', 'Brighter, +0.35 EV'],
    ['more contrast', 'More contrast, +15 %'],
    ['  make the whole photo warmer ', 'Warmer, +48 %'],
    ['make it pop', 'More pop'],
    ['golden hour', CREATIVE_ASSIGNMENT_STEPS_V1.goldenHour.label],
    ['noir', CREATIVE_ASSIGNMENT_STEPS_V1.noir.label],
    ['pastel', CREATIVE_ASSIGNMENT_STEPS_V1.pastel.label],
    ['make it look like film', CREATIVE_ASSIGNMENT_STEPS_V1.film.label],
  ])('serves %j with the planner reply %j', (text, reply) => {
    expect(probe(text)).toEqual({ served: true, text: text.trim(), reply });
  });

  it.each([
    'enhance', 'auto enhance', 'auto', 'auto fix', 'fix it', 'fix this photo', 'make it better', 'improve it', 'improve this photo',
    'fix the lighting', 'fix the exposure', 'fix the colors', 'fix the white balance', 'remove the color cast', 'balance the colors', 'make it look professional',
    'remove the background', 'blur the background', 'select the subject', 'marketplace', 'straighten', 'levels',
    'make it look like a quiet autumn morning', 'vintage film look', 'less', 'undo that', 'warmer and remove the background', '',
  ])('does not present %j as served', (text) => {
    expect(probe(text)).toEqual({ served: false, text: text.trim() });
  });

  it('presents a mood combined with a finishing touch as served', () => {
    expect(probe('golden hour with grain')).toMatchObject({ served: true, reply: 'Golden hour, with grain' });
  });

  it('presents "black and white" as served now that the device can draft it', () => {
    expect(probe('black and white')).toMatchObject({ served: true });
  });

  it('treats a planner that throws, refuses, or describes nothing as unserved', () => {
    const throwing = createCommandPaletteRequestProbe({ interpret: () => { throw new Error('boom'); }, describe: describeCreativeAssignmentDraftReplyV1 });
    expect(throwing('make it warmer').served).toBe(false);
    const refusing = createCommandPaletteRequestProbe({ interpret: () => ({ code: 'refused', reason: 'invalid-input' }), describe: describeCreativeAssignmentDraftReplyV1 });
    expect(refusing('make it warmer').served).toBe(false);
    const silent = createCommandPaletteRequestProbe({ interpret: interpretCreativeAssignmentLocallyV1, describe: () => null });
    expect(silent('make it warmer').served).toBe(false);
    const throwingReply = createCommandPaletteRequestProbe({ interpret: interpretCreativeAssignmentLocallyV1, describe: () => { throw new Error('boom'); } });
    expect(throwingReply('make it warmer')).toEqual({ served: false, text: 'make it warmer' });
  });

  it('loads the planner through its own lazy import and sends nothing anywhere', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const loaded = await loadCommandPaletteRequestProbe();
    expect(loaded?.('make it warmer')).toEqual({ served: true, text: 'make it warmer', reply: 'Warmer, +48 %' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
