import { describe, expect, it } from 'vitest';
import { ASK_THREAD_COPY, askPointRequest, askRemovalTarget } from './askCopy';

describe('thread-truth: Ask names what it cannot remove and when it needs a point', () => {
  it.each([
    ['remove the cable', 'cable'],
    ['Erase the power cord.', 'power cord'],
    ['get rid of the wires in the corner', 'wires'],
    ['remove this', null],
    ['remove the cable and the plug', null],
    ['make it warmer', null],
    ['remove the blue cup', 'blue cup'],
    ['remove the picture frame', 'picture frame'],
    ['remove the shadows', null], ['remove the noise', null], ['remove the colour cast', null], ['clean up the skin', null],
    ['delete the layer', null], ['remove the background', null], ['remove the red eye', null], ['remove the yellow tint', null],
  ] as const)('%s → %s', (words, target) => {
    expect(askRemovalTarget(words)).toBe(target);
  });
  it.each([
    ['remove this', true], ['delete these', true], ['erase that one', true], ['brighten this part', true], ['blur these', true],
    ['make this look expensive', false], ['make this photo warmer', false], ['remove the cable', false],
  ] as const)('%s points: %s', (words, points) => {
    expect(askPointRequest(words)).toBe(points);
  });
  it('speaks in the first person, names the Healing Brush, and offers the engine only when there is one', () => {
    expect(ASK_THREAD_COPY.removeCannot('cable', false)).toBe('I can’t remove the cable on this device. Paint it out with the Healing Brush.');
    expect(ASK_THREAD_COPY.removeCannot('cable', true)).toContain('image engine');
    expect(ASK_THREAD_COPY.removeCannot('cable', false)).not.toMatch(/npm|engine/u);
    expect(ASK_THREAD_COPY.cannot).toBe('I can’t make that change on this device yet.');
  });
});
