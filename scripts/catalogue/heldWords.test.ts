import { expect, it } from 'vitest';
import { heldLabels, heldPhotosText, heldWords } from './heldWords';
import { message, shellQuote } from './storage';
import type { MethodRunRow } from './methodRun';
import { methodRowVerdict } from './methodVerdict';
import { methodContactSheet } from './proofSheet';
import { methodExceptionReport } from './report';

const finished = { source: 'bag.jpg', status: 'held', reasons: ['room-scene:lifestyle-source'], draft: { outputs: [{ path: 'method/0001-bag.jpg-result.gates' }, { path: 'method/0001-bag.jpg-result.png' }] } };

it('says in words what holds a photo, and which file to look at', () => {
  expect(heldPhotosText([finished, { source: 'ok.jpg', status: 'released', reasons: [] }])).toContain('  bag.jpg: It shows a scene or a person, not one product on a plain ground. Draft: method/0001-bag.jpg-result.png');
  expect(heldPhotosText([{ source: 'ok.jpg', status: 'released', reasons: [] }])).toBe('');
  expect(heldWords({ source: 'a', status: 'held', reasons: ['segmentation:fail', 'qualification:framing(fill=0.8,outputClipped=0)', 'background-residual'] })).toContain('old background');
  expect(heldWords({ source: 'broken.jpg', status: 'held', reasons: ['Unable to decode image "source.jpg".'] })).toContain('cannot be read as a picture');
  expect(heldWords({ source: 'b.jpg', status: 'held', reasons: ['run-incomplete'] })).toContain('did not finish');
  expect(heldWords({ source: 'c.jpg', status: 'held', reasons: ['paid-outline-refused: budget'] })).toContain('refused');
  expect(heldWords({ source: 'e.jpg', status: 'held', reasons: ['low-contrast'] })).toContain('contrast');
  expect(heldWords({ source: 'f.jpg', status: 'held', reasons: ['render:outline-soft-patch(share=0.05)'] })).toContain('uncertain');
  expect(heldLabels({ source: 'd.jpg', status: 'held', reasons: ['room-scene:lifestyle-source', 'vendor-mark-present', 'low-contrast', 'render:outline-soft-patch(x=1)', 'components:warn', 'qualification:framing(fill=0.8,outputClipped=0)'] }))
    .toEqual(['Scene or person, not one product', 'Logo or mark could not be removed', 'Low contrast against background', 'Uncertain product outline', 'Detached pieces outside product', 'Framing check failed']);
});

it('says what the last stage found, and calls only a person a scene', () => {
  const guess = 'qualification:framing(segmentation=needs-a-check:more-than-one-product,fill=0.8)';
  const held = (methodReasons: string[], ...prepared: string[]) => heldWords({ source: 'a.jpg', status: 'held', reasons: [...prepared, ...methodReasons], methodReasons });
  expect(held(['room-scene:ground-not-plain', 'not-separated'], guess)).toContain('background is not plain');
  expect(held(['not-separated'], guess)).toContain('could not be told from what is behind it');
  expect(held(['more-than-one-product'], guess)).toContain('more than one product');
  expect(held(['not-separated'], 'room-scene:lifestyle-source')).toContain('a scene or a person');
  expect(held(['loose-piece', 'more-than-one-product'])).toContain('something small');
  const residue = { source: 'a.jpg', status: 'held', reasons: ['render:background-residual', 'logo-uncertain'], methodReasons: ['logo-uncertain'] };
  expect(heldWords({ ...residue, draft: { stage: 'prepare', outputs: [] } })).toContain('old background');
  expect(heldWords({ ...residue, draft: { stage: 'first-outline', outputs: [] } })).toContain('may be a logo');
});

it('says where the thing lies that may be a logo, and names what else it may be', () => {
  const held = { source: 'a.jpg', status: 'held', reasons: ['logo-uncertain'], methodReasons: ['logo-uncertain'] };
  expect(heldWords({ ...held, logoPlace: { near: 'beside', at: 'bottom-left' } })).toBe('Something lies right beside the product, at the lower left: a logo, a scrap, a shadow, or a part of the product that the outline left out. Look over the rest of the photo too: only the first place found is named here.');
  expect(heldWords({ ...held, logoPlace: { near: 'outline', at: 'right' } })).toContain('A piece of the outline at the right floats');
  expect(heldWords({ ...held, reasons: ['no-subject'], methodReasons: ['no-subject'], logoPlace: { near: 'over', at: 'top' } })).toContain('could not be told from what is behind it');
});

it('says the place in the receipt and on the sheet of a folder run, and keeps the code for an old receipt', () => {
  const row = (execution: object): MethodRunRow => ({ source: 'a.jpg', sourceSha256: null, originalUnchanged: true, status: 'needs-check', failures: ['logo-uncertain'], outputs: [], execution, thresholdDistance: null });
  const sheet = (one: MethodRunRow) => methodContactSheet([one], methodExceptionReport('', [one]), '/in', '/out');
  const placed = row({ logoPlace: { near: 'outline', at: 'top' } });
  expect(methodRowVerdict(placed)).toMatchObject({ verdict: 'held', reason: expect.stringContaining('A piece of the outline at the top floats') as string });
  expect(sheet(placed)).toContain('A piece of the outline at the top floats');
  expect(sheet(row({ logoPlace: { near: 'outline', at: 'nowhere' } }))).toContain('<p>logo-uncertain</p>');
});

it('formats syscall permission errors accurately without hardcoding flags and quotes shell metacharacters', () => {
  expect(message(Object.assign(new Error('EACCES'), { code: 'EACCES', syscall: 'mkdir', path: '/ro/out' }))).toContain('Cannot write to "/ro/out"');
  expect(message(Object.assign(new Error('EACCES'), { code: 'EACCES', syscall: 'open', path: '/in/a.jpg' }))).toContain('Cannot access "/in/a.jpg"');
  expect(message(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))).toBe('disk full');
  expect(shellQuote('release')).toBe('release');
  expect(shellQuote("a $b (2) 'c'")).toBe("'a $b (2) '\\''c'\\'''");
});

it('does not call a finished product a scene when only the finder of people says so', () => {
  expect(heldWords({ ...finished, personCheck: { verdict: 'person', personShare: 0.28 } })).toContain('no second model is set up');
  expect(heldWords({ ...finished, personCheck: { verdict: 'person', personShare: 0.28, samSeesPerson: true } })).toContain('a scene or a person');
});
