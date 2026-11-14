import { describe, expect, it } from 'vitest';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';

describe('local subject and background words', () => {
  it.each([
    ['blur the background', 'background', 'gaussian-blur'], ['soften the background', 'background', 'gaussian-blur'],
    ['darken the background', 'background', 'exposure'], ['dim the background', 'background', 'exposure'],
    ['brighten the subject', 'subject', 'exposure'], ['brighten the person', 'subject', 'exposure'], ['brighten them', 'subject', 'exposure'],
    ['warm up the subject', 'subject', 'temperature'], ['make the background black and white', 'background', 'vibrance'],
    ['colour pop', 'background', 'vibrance'], ['color pop', 'background', 'vibrance'],
    ['keep only the subject in colour', 'background', 'vibrance'], ['desaturate the background', 'background', 'vibrance'],
  ])('reads %s as a proposal without a region identity', (words, target, kind) => {
    const result = readSubjectBackgroundRequest(words, 'local');
    expect(result?.[0]?.target).toBe(target);
    expect(result?.[0]?.operations[0]?.kind).toBe(kind);
    expect(result?.[0]).not.toHaveProperty('regionId');
    expect(readSubjectBackgroundRequest(words, 'model')).toBeNull();
  });
  it('uses a visible blur, a stronger request, and a smaller request', () => {
    expect(readSubjectBackgroundRequest('blur the background', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 8000 }]);
    expect(readSubjectBackgroundRequest('blur the background a lot', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 16000 }]);
    expect(readSubjectBackgroundRequest('soften the background a little', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 3000 }]);
  });
  it('keeps monochrome exact and separates both targets for subject pop', () => {
    expect(readSubjectBackgroundRequest('Please keep only the subject in color.', 'local')?.[0]?.operations)
      .toEqual([{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }]);
    const pop = readSubjectBackgroundRequest('make the subject pop', 'local');
    expect(pop?.map(request => request.target)).toEqual(['subject', 'background']);
    expect(pop?.[0]?.operations.map(operation => operation.kind)).toEqual(['exposure', 'brightness-contrast', 'vibrance']);
    expect(pop?.[1]?.operations).toEqual([{ kind: 'exposure', exposureMilliEv: -180 }]);
  });
  it.each(['blur the sky', 'darken the grass', 'brighten her dress', 'warm up the car', 'blur the background behind the car',
    'brighten the subject and erase the sign', 'do not blur the background', 'make it pop', 'keep the subject unchanged', 'more', 'less', ''])(
    'does not discard unserved meaning from %s', text => {
    expect(readSubjectBackgroundRequest(text, 'local')).toBeNull();
  });
});
